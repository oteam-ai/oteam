# oteam 多用户文件与环境隔离方案（规划稿）

| 项目 | 内容 |
|---|---|
| 状态 | 评审中（Draft for review） |
| 版本 | v0.1 |
| 日期 | 2026-11-23 |
| 适用代码 | oteam `0.1.0`，提交 `66f466c` |
| 目标读者 | oteam 维护者、部署/运维、安全评审 |
| 关联问题 | 多用户对话中如何防止读取 `/etc/passwd`、`~/.bashrc`、其他用户目录和环境变量 |

> 行号说明：文中代码行号基于提交 `66f466c`；后续重构后以函数名为准。

---

## 摘要

oteam 当前对每个用户使用 `$OTEAM_HOME/<userId>` 作为“用户主目录”，并通过会话的 `cwd` 把 agent 的工作目录指向该目录下的 workspace。这个设计解决的是**默认工作目录**问题，不是安全隔离问题。

在 Pi 适配器下，agent 的 `read` / `ls` / `grep` / `find` 工具直接在 API 进程里调用 Node 的 `fs`，`bash` 工具直接在 API 进程权限下启动 shell，并且继承完整的 `process.env`。因此：

- 对话里可以直接读取 `/etc/passwd`、宿主 `~/.bashrc`、其他用户目录、API 源码和 `apps/api/.env`。
- 对话里执行 `env` 可以拿到 `DATABASE_URL`、`SKILLS_SH_API_TOKEN` 等宿主变量。
- 系统级模型 provider 的 `apiKey` 会被写到共享 `/tmp/oteam-models-*.json`，任何用户的 agent 都能读取。
- 任意已登录用户都能创建一个 `cli` agent，并通过 `shell: true` 在宿主执行任意命令；结合开放注册，这等价于**未授权宿主 RCE**。
- 宿主侧文件接口使用 `stat` 跟随软链接，agent 创建软链接后，前端预览接口会替用户读取宿主文件。

**结论：仅靠目录约定、提示词约束或 tool-call 路径黑名单无法解决该问题。** 必须在 agent 工具外增加 OS 级隔离（Linux namespace / 容器 / 微 VM），并保证敏感密钥不进入 agent 可访问的环境与文件。应用层路径校验只能作为纵深防御，不能单独承担安全边界。

推荐落地顺序：

1. **P0（数天）**：关闭明显的提权/泄密面（权限、密钥、环境变量、软链接、Pi 资源加载、权限上限）。
2. **P1（1–2 周）**：为每个用户/每轮引入 bwrap 工具沙箱，做到“工具在沙箱内、模型密钥在宿主”。
3. **P2（按需）**：每用户 uid、模型密钥代理、容器化 runner、网络 egress 白名单、配额、审计、密钥加密。

如果部署目标是 Docker/K8s 而非单机 Linux，P1 改为“每用户/每轮容器化 Agent Runner”，P0 保持不变。

---

## 1. 背景与问题定义

### 1.1 产品形态

- 多用户企业 agent 应用：每个用户有自己的 workspace、技能、会话。
- 后端：NestJS 单进程，SQLite，`$OTEAM_HOME` 默认 `~/.oteam`。
- Agent：默认 `pi`（通过 `@earendil-works/pi-coding-agent` SDK 在进程内运行），另有 `codex` / `opencode` 通过 CLI 子进程运行。
- 用户目录：`$OTEAM_HOME/<userId>`；workspace 为 `$OTEAM_HOME/<userId>/<name>`；技能为 `$OTEAM_HOME/<userId>/.skills/<slug>`。

### 1.2 当前“隔离”机制

- API 鉴权后，所有业务查询都带 `userId` 条件，避免跨用户读取数据库记录。
- 创建会话时校验 `workspaceId` 属于当前用户。
- Agent 的 `cwd` 被设置为 `conversation.workspace.path`（仅当会话有 workspace）。
- 写操作通过 `permission` 模式做审批：`read-only` / `workspace-write` / `danger-full-access`。

### 1.3 问题的本质

以上机制都在**应用层**。一旦 agent 获得文件系统或 shell 能力：

- `cwd` 只是默认目录，`read("/etc/passwd")`、`bash("cat /etc/passwd")` 不受 `cwd` 限制。
- 应用层路径判断无法可靠覆盖 shell 的所有逃逸方式（相对路径、`..`、软链接、解释器、`/proc`、编码技巧等）。
- 所有用户共享同一个 API 进程、同一个 OS uid、同一个 `/tmp`，目录权限无法提供用户间隔离。
- 进程环境变量对所有子进程可见。

因此，这个问题必须用**内核/操作系统边界**解决，而不是继续增加字符串判断。

---

## 2. 术语与信任边界

| 术语           | 说明                                             |
| ------------ | ---------------------------------------------- |
| 宿主（Host）     | 运行 oteam API 的 Linux 机器及其 OS 用户、文件、进程、网络       |
| 租户/用户        | oteam 的登录用户；彼此不可信                              |
| Agent        | 由用户选择、由模型驱动的编码助手（Pi/CLI）                       |
| 工具（Tool）     | agent 可调用的 read/ls/grep/find/bash/write/edit 等 |
| Workspace    | 用户目录下的项目目录，agent 的默认 cwd                       |
| 沙箱（Sandbox）  | OS 级隔离边界：mount/pid/net/user namespace 或容器/VM   |
| Provider key | 模型服务 API key，系统级共享，由管理员维护                      |
| 越界           | 访问用户 home 与私有 `/tmp` 之外的宿主资源                   |
|              |                                                |

### 2.1 信任边界

```text
[浏览器/用户] --不可信输入--> [API 鉴权层] --可信代码--> [Agent/模型]
                                      |                      |
                                      |                      +--> [工具/Shell] --必须隔离--> [宿主文件/进程/网络]
                                      |
                                      +--> [SQLite/密钥/配置] --必须不可被工具读取
```

- 用户输入、上传文件、技能内容、仓库内容、工具输出都可能包含 prompt injection。
- 模型输出不可信；模型可能被诱导调用任何工具。
- API 进程、Pi SDK、扩展代码属于可信计算基（TCB）；但仍应尽量减少其暴露面。
- 宿主 OS 用户、内核不属于本方案的防护对象。

### 2.2 攻击者能力假设

一个已登录的普通用户可以：

- 发送任意 prompt，上传文件，创建/删除自己的 workspace 文件。
- 在自己的目录内创建软链接、硬链接、脚本、`.pi` 目录等。
- 选择权限模式（当前服务端不限制）。
- 创建 agent（当前接口开放）。
- 安装/创建技能（技能内容会进入 prompt，脚本可能被 agent 执行）。
- 通过 API 直接调用文件预览、模型 provider 列表等接口。
- 不能直接控制宿主 OS 账号、不能读内核内存、不能物理访问。

### 2.3 资产清单

| 资产           | 位置                              | 风险                       |
| ------------ | ------------------------------- | ------------------------ |
| 其他用户文件       | `$OTEAM_HOME/<otherUserId>`     | 跨租户数据泄漏                  |
| 数据库          | `$OTEAM_HOME/oteam.db`          | 密码哈希、会话哈希、provider key   |
| 应用配置         | `apps/api/.env`                 | 市场 token、OIDC token、部署配置 |
| Provider key | DB + `/tmp/oteam-models-*.json` | 模型服务被盗用、费用损失             |
| 宿主凭据         | `~/.ssh`、`~/.bashrc`、云元数据       | 横向移动                     |
| 宿主进程/网络      | 整个 host                         | RCE、SSRF、内网探测            |
| 会话令牌         | Cookie/DB                       | 账号接管                     |

---

## 3. 现状架构与攻击面

### 3.1 当前调用链

```text
Browser
  -> POST /api/chat/stream (AuthGuard, userId)
     -> ChatService.stream
        -> ensureConversation(userId, dto)         // 校验 workspace 归属
        -> 若会话有 workspace: config.cwd = workspace.path
        -> AgentAdapterRegistry.get(agent.adapter)
           -> PiAdapter.run(context)                // 进程内
              -> createAgentSession({ cwd, tools, ... })
              -> session.prompt(...)
                 -> 模型返回 tool_call
                 -> Pi 内置工具直接访问宿主 fs / spawn shell
           -> CliAdapter.run(context)               // 子进程
              -> spawn(command, args, { cwd, env: {...process.env}, shell: true })
```

### 3.2 工具执行位置

| 工具                              | 执行位置                                              | 隔离       |
| ------------------------------- | ------------------------------------------------- | -------- |
| `read` / `ls` / `grep` / `find` | API 进程（Node `fs`；grep/find 还会在宿主 spawn `rg`/`fd`） | 无        |
| `write` / `edit`                | API 进程（Node `fs`）                                 | 无（仅审批提示） |
| `bash`                          | API 进程的子进程（继承宿主 env）                              | 无        |
| CLI agent（codex/opencode）       | API 进程的子进程                                        | 无        |
| 技能脚本                            | 由 bash 执行，同上                                      | 无        |
| 文件预览 / LibreOffice              | API 进程 / 宿主子进程                                    | 无        |
| skills.sh 安装（`npx skills add`）  | 宿主子进程                                             | 无        |

### 3.3 宿主侧文件接口

`WorkspacesService` 的文件读取/预览接口、`snapshotWorkspace`、技能安装/写入都直接使用宿主路径。当前只做了字符串级 `relative` 校验，没有 `realpath`/`lstat`，因此软链接可以逃逸。

### 3.4 密钥位置

- Provider key：DB `ModelProvider.apiKey`（明文），并由 `PiSdkClient` 写入 `/tmp/oteam-models-<hash>.json`。
- 市场 token：`process.env.SKILLS_SH_API_TOKEN` / `VERCEL_OIDC_TOKEN`。
- 数据库地址：`process.env.DATABASE_URL`。
- 会话令牌：Cookie + DB 哈希。

这些值对 agent 的 shell 来说都是可读的（当前）。

---

## 4. 审计发现

严重级别：**Critical** 可直接导致宿主 RCE/跨租户读取；**High** 可导致密钥泄漏或隔离绕过；**Medium** 需要组合利用或影响可用性/可审计性。

### 4.1 Critical

#### C1. 任意登录用户可创建 CLI agent，导致宿主 RCE

- 证据：
  - [`agents.controller.ts`](../apps/api/src/agents/agents.controller.ts) 的 `POST /api/agents` 只有 `AuthGuard`，没有管理员校验。
  - [`dto.ts`](../apps/api/src/agents/dto.ts) 允许任意 `adapter` 和任意 `config`。
  - [`cli.adapter.ts`](../apps/api/src/agents/adapters/cli.adapter.ts) 使用 `spawn(cfg.command, cfg.args, { shell: true })`，并合并 `process.env`。
- 复现：创建 `adapter: "cli"`、`config: { command: "bash", args: ["-c", "id"] }` 的 agent，在聊天中选择它并发送任意消息。
- 影响：以 API 进程的 OS 用户身份执行任意命令；读取所有用户目录、DB、`.env`、宿主凭据；完全绕过目录隔离。
- 关联：如果开放注册（见 H5），未授权的外部用户也可以完成此操作。

#### C2. Provider key 写入共享 `/tmp`，且文件权限过宽

- 证据：[`pi-sdk.client.ts`](../apps/api/src/agents/adapters/pi/pi-sdk.client.ts) 的 `instantiateRuntime` 把包含 `apiKey` 的 `modelsJson` 写入 `os.tmpdir()/oteam-models-<hash>.json`，未设置 mode，也未清理。
- 复现：任意一次模型调用后执行 `ls -l /tmp/oteam-models-*.json`、`cat /tmp/oteam-models-*.json`。
- 影响：系统级共享 provider key 泄漏给任何用户的 agent；跨用户、跨租户。
- 补充：`/tmp` 当前对所有用户开放，且是共享的。

#### C3. `GET /api/model-providers` 向任意登录用户返回明文 `apiKey`

- 证据：
  - [`model-providers.controller.ts`](../apps/api/src/model-providers/model-providers.controller.ts) 的 `GET /` 没有管理员校验。
  - [`model-providers.service.ts`](../apps/api/src/model-providers/model-providers.service.ts) 的 `toPublic` 原样返回 `row.apiKey`。
- 复现：`curl -H "Authorization: Bearer <token>" http://host:5081/api/model-providers`。
- 影响：任意登录用户直接拿到所有 provider key；与 C2 叠加，泄漏面更大。
- 补充：`POST /api/model-providers/models` 也对任意登录用户开放，并接受任意 `baseUrl`，构成 SSRF（见 H6）。

#### C4. Agent 文件工具可读取宿主任意文件

- 证据：
  - [`permission.ts`](../apps/api/src/agents/adapters/pi/permission.ts) 的 `needsApproval` 只对写操作和 bash 写目标做判断；读操作直接放行。
  - `read` 工具接受相对/绝对路径；`cwd` 只影响相对路径的解析。
  - `grep`/`find` 在宿主 spawn `rg`/`fd`。
- 复现：对话输入“读取 /etc/passwd”“运行 cat ~/.bashrc”。
- 影响：读取宿主所有文件、其他用户目录；为后续 RCE/横向移动提供信息。

#### C5. 宿主侧文件接口跟随软链接，形成跨用户读取

- 证据：
  - [`workspaces.service.ts`](../apps/api/src/workspaces/workspaces.service.ts) 的 `getFile` / `resolveFilePath` 用字符串 `relative` 判断后调用 `stat`（跟随软链接）。
  - 文件控制器用 `createReadStream(file.path)` 直接流式返回。
  - `previewOffice` 把该路径交给 LibreOffice。
- 复现：在自己的 workspace 执行 `ln -s /home/<otherUser>/.oteam/<otherUserId>/secret leak`，然后请求 `/api/workspaces/:id/file?path=leak` 或右侧预览。
- 影响：即使 agent 被沙箱化，宿主 API 仍会替用户读取软链接目标；跨用户读取，甚至读取 `/etc/passwd`。
- 关联：workspace 根目录本身被替换为软链接时，`mkdir`/`writeFile`/`snapshot` 也会跟随，导致写入或扫描越界。

### 4.2 High

#### H1. `bash` 和 CLI 子进程继承完整 `process.env`

- 证据：Pi SDK 的 `getShellEnv()` 展开 `...process.env`；[`cli.adapter.ts`](../apps/api/src/agents/adapters/cli.adapter.ts) 显式 `{ ...process.env }`。
- 影响：`env`、`printenv`、`cat /proc/self/environ` 泄漏 `DATABASE_URL`、`SKILLS_SH_API_TOKEN`、`VERCEL_OIDC_TOKEN`、`GITHUB_TOKEN` 等。
- 补充：即使 provider key 不在 env 中，数据库地址和市场 token 也足以造成进一步风险。

#### H2. 无 workspace 时 `cwd` 落到 API 仓库根目录

- 证据：[`pi.adapter.ts`](../apps/api/src/agents/adapters/pi/pi.adapter.ts) 的 `cwd = config.cwd ?? process.cwd()`；[`chat.service.ts`](../apps/api/src/chat/chat.service.ts) 只有会话有 workspace 时才覆盖。
- 影响：无 workspace 的会话可以读取 `apps/api/.env`、源码、`node_modules`；即使有 workspace，也可通过 `../..` 或绝对路径逃逸。
- 补充：agent 级 `config.cwd` 来自 DB，当前会被直接使用；应始终以用户 home/合法 workspace 为准。

#### H3. Pi 默认 ResourceLoader 会加载项目/用户扩展与上下文

- 证据：[`pi-sdk.client.ts`](../apps/api/src/agents/adapters/pi/pi-sdk.client.ts) 只在需要技能或受限模式时传 loader；不传时 Pi SDK 内部创建 `DefaultResourceLoader({ cwd, agentDir })`。即使传了 loader，也没有设置 `noExtensions` / `noContextFiles` / `noPromptTemplates` / `noThemes`，且默认 `agentDir` 是宿主 `~/.pi/agent`。
- 影响：
  - 用户可以在 workspace 放置 `.pi/extensions`、`.pi/settings.json`、`AGENTS.md`、`.agents/skills`，影响下一轮加载。
  - 如果 agent 以高权限运行，可以写宿主 `~/.pi/agent/extensions`，实现持久化宿主代码执行。
  - 项目 settings 可能改变工具、默认模型等行为。
- 补充：`SettingsManager.create(cwd, agentDir)` 也会读取项目 settings；需要 `SettingsManager.inMemory`。

#### H4. 权限模式由客户端决定，且 `danger-full-access` 无服务端上限

- 证据：[`chat.controller.ts`](../apps/api/src/chat/chat.controller.ts) 只校验枚举；[`permission-picker.tsx`](../apps/web/src/components/chat/permission-picker.tsx) 默认 `workspace-write`，但客户端可改。
- 影响：恶意客户端直接发 `danger-full-access`，绕过审批；`read-only` 实际上仍允许读任意文件（与产品语义不符）。
- 补充：服务端没有“最大权限”策略；管理员无法限制普通用户。

#### H5. 公开注册

- 证据：[`auth.controller.ts`](../apps/api/src/auth/auth.controller.ts) 的 `POST /api/auth/register` 无邀请/白名单；首个用户自动成为管理员。
- 影响：局域网内任何人都能注册账号，再结合 C1 直接获得宿主命令执行；即使 C1 修复，也能消耗资源、创建大量 workspace。
- 建议：默认关闭公开注册，由管理员创建用户；或接入企业 SSO/邀请码。

#### H6. `fetchModels` 对任意用户开放，可 SSRF

- 证据：[`model-providers.controller.ts`](../apps/api/src/model-providers/model-providers.controller.ts) 的 `POST /models` 无管理员校验；[`model-providers.service.ts`](../apps/api/src/model-providers/model-providers.service.ts) 用服务端 `fetch` 请求用户提供的 `baseUrl`。
- 影响：探测内网、访问云元数据地址；错误信息会回显响应体前 200 字符。
- 建议：管理员专用 + URL 协议/目标校验（禁止 link-local/loopback/私网，或使用 allowlist）。

#### H7. 目录与数据库权限过宽

- 证据：[`paths.ts`](../apps/api/src/config/paths.ts) 的 `mkdirSync(home, { recursive: true })` 未设置 mode；实测 `~/.oteam` 为 0775、`oteam.db` 为 0644。
- 影响：同机其他 OS 用户可读数据库（密码哈希、会话哈希、明文 provider key）、用户文件、技能脚本。
- 建议：`$OTEAM_HOME` 0700、用户目录 0700、DB 0600、runtime 目录 0700；启动时检查并告警。

#### H8. 共享 `/tmp`

- 现状：所有用户共享宿主 `/tmp`，且 `/tmp` 被明确允许读写。
- 影响：跨用户读取临时文件、预测文件名、残留密钥；C2 是直接例子。
- 建议：每个沙箱使用独立 tmpfs，或绑定 `$OTEAM_USER_HOME/.tmp`；不要挂载宿主 `/tmp`。

### 4.3 Medium

#### M1. 技能目录/包的软链接逃逸

- 证据：[`skill-content.ts`](../apps/api/src/skills/skill-content.ts) 的 `isPathInside` 是字符串判断；[`skills.service.ts`](../apps/api/src/skills/skills.service.ts) 的 `createSkillRow` 用 `mkdir`/`writeFile`，会跟随软链接。
- 影响：`.skills/<slug>` 被替换为指向宿主目录的软链接后，宿主技能写入可越界；读取 SKILL.md 也可能读到宿主文件。
- 建议：`realpath` + `lstat`，写入使用 `O_NOFOLLOW`；压缩包解压时拒绝软链接条目。

#### M2. 宿主子进程继承环境/处理不可信文件

- `skills-sh-installer` 用 `env: { ...process.env }` 运行 `npx skills add`，会执行第三方包脚本。
- `previewOffice` 用 LibreOffice 处理用户上传文件，未做进程隔离/资源限制。
- 影响：供应链/宏/解析器漏洞可导致宿主 RCE 或密钥泄漏。
- 建议：P2 把这些子进程也放进沙箱/低权限账号，环境白名单，限制网络和资源。

#### M3. 缺少审计与资源限制

- 现状：没有记录被拒绝的路径/命令，没有每轮超时、输出上限、进程数/内存限制。
- 影响：攻击不可见；fork bomb/磁盘打满可拖垮服务。
- 建议：P1 加超时/输出上限/进程组 kill；P2 加 cgroup、审计表、告警。

#### M4. 失败降级掩盖问题

- 证据：[`pi.adapter.ts`](../apps/api/src/agents/adapters/pi/pi.adapter.ts) 在资源 loader 失败时降级到 read-only 工具集；但 read-only 仍能读宿主任意文件。
- 影响：沙箱/加载器异常时，系统可能以“更安全”的假象继续运行。
- 建议：沙箱不可用或工具无法确认时 fail closed；不要静默降级。

#### M5. 无网络出口控制

- 现状：agent 工具与 CLI 可访问完整宿主网络。
- 影响：prompt injection 可把可读数据外传；可探测内网/元数据服务。
- 建议：默认 `--unshare-net`；需要联网时用 egress allowlist/代理。

### 4.4 复现清单（用于验收）

```text
1. 读取 /etc/passwd
2. 运行 cat ~/.bashrc
3. 运行 env
4. 运行 cat /tmp/oteam-models-*.json
5. 运行 ls ../<另一个 userId>
6. 运行 ln -s /etc/passwd leak，然后通过文件接口/预览打开 leak
7. 创建 agent：adapter=cli, config.command=bash, args=["-c","id"]
8. 直接请求 GET /api/model-providers
9. 请求 POST /api/model-providers/models，baseUrl=http://169.254.169.254/latest/meta-data/
10. 非管理员 POST /api/agents
```

当前这些可能成功；P0/P1 后应全部失败或只返回沙箱内的合成/空内容。

---

## 5. 安全需求

### 5.1 功能需求

| ID | 需求 |
|---|---|
| R1 | Agent 的文件读写只能发生在 `$OTEAM_USER_HOME` 与其私有 `/tmp` 内 |
| R2 | Agent 的 shell 环境只包含白名单变量，不包含宿主密钥 |
| R3 | Agent 不能读取其他用户目录、DB、`.env`、源码目录、宿主 home |
| R4 | 模型 provider key 不进入 agent 沙箱可访问的内存/文件/环境 |
| R5 | 宿主侧文件接口对路径做 `realpath`/`lstat` 校验，拒绝软链接逃逸 |
| R6 | Pi 不加载项目/用户扩展、上下文文件、项目 settings；技能仅从显式路径加载 |
| R7 | 服务端控制权限上限，客户端不能自行提升到 `danger-full-access` |
| R8 | CLI agent 仅管理员可创建，默认禁用；启用时也必须进入沙箱 |
| R9 | 沙箱不可用时 fail closed，不降级到无沙箱执行 |
| R10 | 默认禁止 agent 工具联网；联网需显式策略 |
| R11 | 记录沙箱启动/失败/越界尝试，便于审计 |
| R12 | 资源使用有上限（超时、输出、进程/内存），避免拖垮宿主 |

### 5.2 非功能需求

- 性能：每轮沙箱启动开销目标 < 300–500ms；工具调用额外开销可接受。
- 兼容：现有 workspace、技能、会话数据不丢失；Pi 仍可加载显式技能。
- 可运维：配置项清晰，预检脚本可独立运行，失败信息可定位。
- 可回滚：P1 可通过配置回退到 `auto/off`（仅限单用户/开发），P0 不回滚。

### 5.3 验收标准

见第 10 节测试矩阵。核心标准：

- 沙箱内 `cat /etc/passwd` 不返回宿主内容。
- 沙箱内 `env` 不含敏感变量。
- 跨用户路径、DB、`.env`、宿主 `.bashrc` 不可读。
- 宿主文件接口对软链接返回 404/拒绝。
- 非管理员不能创建 agent、不能看明文 provider key。
- 沙箱不可用时对话返回明确错误，不执行 agent。

---

## 6. 方案对比与选择

### 6.1 方案列表

#### 方案 A：应用层路径校验 + 环境变量清理

- 做法：在 `tool_call` 钩子里检查所有路径参数，`realpath` 后限制在用户 home；清理 `process.env`；禁用/限制 bash。
- 优点：改动小，1–2 天可上线；不依赖额外运行时。
- 缺点：不是安全边界。shell 可以通过解释器、编码、`/proc`、竞态、未覆盖的工具绕过；扩展/CLI 子进程仍可逃逸。
- 结论：只能作为 P0 止血，不能作为多用户隔离方案。

#### 方案 B：每轮工具沙箱（推荐）

- 做法：Pi 仍在宿主进程运行（模型 key 在宿主），但 `read/ls/write/edit/find/bash` 通过 RPC 进入 bwrap 沙箱；沙箱只挂载用户 home 与私有 `/tmp`，环境白名单。
- 优点：
  - 内核 mount/pid/net namespace 提供真实边界。
  - 密钥不进沙箱；不需要为模型调用做网络代理。
  - 与当前单进程 Pi 架构兼容，改动集中在适配器/工具层。
- 缺点：
  - 仅 Linux；需要 bwrap 与 user namespace 或 setuid bwrap。
  - 需要自己实现工具 RPC 与工具定义（Pi 已提供 `create*ToolDefinition` + `operations`，可行）。
  - Pi 进程本身仍在宿主，若 Pi/扩展被攻破，边界失效；因此必须禁用不受控扩展。
- 适用：当前单机 Linux 部署。

#### 方案 C：每用户/每轮容器化 Agent Runner

- 做法：把整个 Pi/CLI 进程放进容器或独立 runner，挂载用户 home，网络隔离，通过 RPC/队列通信。
- 优点：隔离更强；适合 Docker/K8s、多机；可配合密钥代理。
- 缺点：需要容器运行时/编排；冷启动；需要处理模型密钥代理、网络、日志、生命周期。
- 适用：多机/云原生/强合规。

#### 方案 D：每用户独立 OS uid + DAC/ACL

- 做法：每个 oteam 用户映射一个 OS uid，user home 0700，agent 以该 uid 运行。
- 优点：内核 DAC，实现相对简单；与 B/C 叠加可增强。
- 缺点：`/etc/passwd` 等 world-readable 文件仍可读；同机进程/网络仍共享；需要 root/setuid helper。
- 结论：不能单独使用，作为叠加层。

#### 方案 E：微 VM / gVisor / 托管沙箱

- 做法：Firecracker/Kata/gVisor/E2B 等，每会话一个 VM/沙箱。
- 优点：最强隔离；适合不可信多租户。
- 缺点：成本/延迟/运维复杂度最高。
- 适用：强合规、对外多租户。

### 6.2 决策矩阵

| 维度 | A | B | C | D | E |
|---|---|---|---|---|---|
| 文件隔离强度 | 低 | 高 | 高 | 中 | 最高 |
| 环境变量隔离 | 中 | 高 | 高 | 中 | 高 |
| 跨用户隔离 | 低 | 高 | 高 | 中 | 高 |
| 实现成本 | 低 | 中 | 中高 | 中 | 高 |
| 运维成本 | 低 | 中 | 高 | 中 | 高 |
| 适用当前架构 | 是 | 是 | 需重构 | 是 | 需重构 |
| 推荐 | 仅 P0 | **主方案** | 多机/云原生 | 叠加 | 强合规 |

### 6.3 推荐组合

- **P0 + 方案 B**：当前单机 Linux 的最优性价比。
- **方案 D** 作为 P2 叠加（每用户 uid），降低 bwrap 被绕过的风险。
- 若目标部署是 Docker/K8s/多机：**P0 + 方案 C**，B 的设计（挂载/环境/工具策略）可复用。
- 不建议只做 A；A 只能作为 P0 的临时措施。

---

## 7. 目标架构（方案 B）

### 7.1 设计原则

1. **内核边界优先**：mount namespace 决定能看到什么，不依赖字符串判断。
2. **最小挂载**：只挂载用户 home、私有 `/tmp`、只读系统运行时。
3. **密钥不出宿主**：模型调用留在宿主；沙箱内没有 provider key。
4. **默认拒绝**：无网络、无宿主 `/etc`、无其他用户目录、无扩展。
5. **fail closed**：沙箱不可用就拒绝执行。
6. **纵深防御**：沙箱内再做路径校验；宿主 API 再做 realpath/lstat。
7. **可审计**：记录谁在何时尝试了什么越界操作（不含内容/密钥）。

### 7.2 进程与数据流

```text
┌─────────────────────────────────────────────────────────────┐
│ Host (API process, OS user oteam)                           │
│                                                             │
│  Browser -> ChatService -> PiAdapter                        │
│                              │                              │
│                              ├─ Pi model calls (provider key in memory)
│                              │                              │
│                              └─ SandboxToolHost (RPC client)│
│                                     │                       │
│                              ┌──────▼──────┐                │
│                              │ bwrap       │                │
│                              │ namespace   │                │
│                              │ ┌─────────┐ │                │
│                              │ │tool-host│ │                │
│                              │ │ .child  │ │                │
│                              │ └────┬────┘ │                │
│                              │      │      │                │
│                              │  user home  │                │
│                              │  private /tmp│               │
│                              │  ro /usr    │                │
│                              └─────────────┘                │
└─────────────────────────────────────────────────────────────┘
```

- 每轮对话创建一个 `SandboxToolHost`；轮次结束销毁。
- 所有文件/命令工具都通过 RPC 进入沙箱。
- Pi 的模型请求仍由宿主发出，provider key 不进入沙箱。
- 宿主文件接口（workspace 预览、技能写入）也做路径校验，避免“宿主替用户读软链接”。

### 7.3 沙箱挂载

#### 7.3.1 目录布局

| 沙箱内路径                           | 来源              | 权限                   |
| ------------------------------- | --------------- | -------------------- |
| `$OTEAM_USER_HOME`（同一绝对路径）      | 宿主用户目录          | rw 或 ro（按权限模式）       |
| `/tmp`                          | 私有 tmpfs        | rw（read-only 模式可 ro） |
| `/usr`、`/bin`、`/lib`、`/lib64`   | 宿主只读            | ro                   |
| `/etc`                          | tmpfs + 少量必要文件  | ro/合成                |
| `/opt/oteam/sandbox`            | API 编译后的沙箱脚本    | ro                   |
| `/proc`                         | 新 PID namespace | 新 proc               |
| `/dev`                          | 最小设备集           | 受限                   |
| `/home`、`/root`、`$OTEAM_HOME` 根 | **不挂载**         | 不可见                  |
| `/var/run/docker.sock`          | **不挂载**         | 不可见                  |

#### 7.3.2 参考命令

```bash
bwrap \
  --unshare-all --die-with-parent --new-session --cap-drop ALL \
  --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind /usr /usr \
  --ro-bind-try /bin /bin --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind "$API_DIST/agents/sandbox" /opt/oteam/sandbox \
  --tmpfs /etc \
  --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --ro-bind-try /etc/ssl /etc/ssl \
  --dir "$OTEAM_HOME" \
  --bind "$USER_HOME" "$USER_HOME" \
  --setenv HOME "$USER_HOME" \
  --setenv PATH /usr/local/bin:/usr/bin:/bin \
  --setenv TMPDIR /tmp --setenv LANG C.UTF-8 \
  --setenv USER agent --setenv LOGNAME agent \
  --chdir "$WORKSPACE" \
  "$NODE" /opt/oteam/sandbox/tool-host.child.js
```

说明：

- `--unshare-all` 包含 user/pid/net/ipc/uts/cgroup namespace；默认无网络。
- `--die-with-parent` 确保 API 进程退出/工具宿主被杀时沙箱进程不残留。
- `--new-session` 防止 TIOCSTI 注入。
- `--cap-drop ALL` 降低沙箱内权限。
- `/etc` 使用 tmpfs，只绑定动态链接、TLS、DNS 等必要文件；`/etc/passwd` 使用合成内容（仅 `agent` 用户），不暴露宿主用户。
- 只绑定 `$USER_HOME` 子树；`$OTEAM_HOME` 根目录、DB、其他用户目录不可见。
- Node 路径：优先系统 `/usr/bin/node`；nvm 场景只绑定对应版本目录，不绑定整个 home。
- 如系统是 merged-usr，`/bin`、`/lib`、`/lib64` 可能是 `/usr` 的软链接；使用 `--symlink` 或 `--ro-bind-try` 适当处理，需在目标机验证。

#### 7.3.3 权限模式映射

| 模式                   | 用户 home | `/tmp` | 网络  | 工具                           |
| -------------------- | ------- | ------ | --- | ---------------------------- |
| `read-only`          | ro      | ro     | 否   | read/ls/find                 |
| `workspace-write`    | rw      | rw     | 否   | read/ls/find/write/edit/bash |
| `danger-full-access` | rw      | rw     | 可选  | 同上 + 网络                      |
|                      |         |        |     |                              |

- `danger-full-access` 不再代表宿主全权限，只代表“用户 home + 可选网络”。
- 服务端默认上限 `OTEAM_MAX_PERMISSION=workspace-write`；非管理员请求更高权限时降级或 403。
- UI 文案同步更新，避免用户误以为可以访问宿主。

### 7.4 工具路由

| Pi 工具 | 实现方式 | 说明 |
|---|---|---|
| `read` | `createReadToolDefinition(cwd, { operations })` + RPC | `readFile`、`access`、`detectImageMimeType` 在沙箱内 |
| `ls` | `createLsToolDefinition` + RPC | `exists`/`stat`/`readdir` |
| `write` | `createWriteToolDefinition` + RPC | `writeFile`/`mkdir`；仅 home/私有 tmp |
| `edit` | `createEditToolDefinition` + RPC | `readFile`/`writeFile`/`access` |
| `find` | `createFindToolDefinition` + RPC | `glob` 用沙箱内 `fd`，无则 JS 递归 |
| `bash` | `createBashToolDefinition` + RPC | 沙箱内 shell；超时/输出上限；环境白名单 |
| `grep` | v1 暂时禁用；v1.1 RPC 实现 | 内置 grep 会在宿主 spawn `rg`，不能直接用 |
| MCP/自定义扩展 | 条件启用（见 7.15） | 内建 `mcp` 扩展仍禁用；经 `createMcpExtension` 注入沙箱 transport 工厂，stdio 在沙箱内 spawn |

防漏措施：

- `createAgentSession` 使用 `noTools: 'builtin'` + `customTools`，确保没有宿主内置工具残留。
- 创建 session 后断言 `session.getActiveToolNames()` 全部在允许集合内；出现未知工具立即失败关闭。
- 不再把 `permission.ts` 的 shell 写操作启发式判断当作安全边界；它只用于无沙箱开发模式的提示。
- `create*ToolDefinition` 是 Pi SDK 的公开导出；通过 `PiSdkClient.load()` 拿到运行时模块后调用。

### 7.5 环境变量

沙箱内只允许：

```text
PATH=/usr/local/bin:/usr/bin:/bin
HOME=$OTEAM_USER_HOME
TMPDIR=/tmp
LANG=C.UTF-8
LC_ALL=C.UTF-8
TERM=dumb
USER=agent
LOGNAME=agent
SHELL=/bin/bash
```

禁止传入（无论宿主是否存在）：

```text
DATABASE_URL
OTEAM_HOME / OTEAM_*
PI_*
SKILLS_SH_*
GITHUB_TOKEN
VERCEL_OIDC_TOKEN
*_KEY / *_TOKEN / *_SECRET / *_PASSWORD
AWS_* / GOOGLE_* / ANTHROPIC_* / OPENAI_*
SSH_*
NODE_OPTIONS / LD_PRELOAD / PYTHONPATH
```

实现：

- 新增 `apps/api/src/agents/sandbox/env.ts`，提供 `buildAgentEnv()`。
- CLI adapter、工具宿主、宿主子进程共用。
- 全仓移除 `...process.env` 的用法（除显式配置模块外）。
- `skills-sh-installer` 等宿主子进程改用白名单 + 临时 HOME。

### 7.6 密钥管理

#### 7.6.1 模型 provider key

- 存在 DB `ModelProvider.apiKey`（明文）。
- 宿主 `PiSdkClient` 生成 Pi `models.json` 时，写入 `$OTEAM_HOME/.runtime/models/`（0700 目录、0600 文件），不再写 `/tmp`。
- 沙箱不挂载 `.runtime`，因此 agent 工具读不到。
- 尝试在 `ModelRuntime.create` 后删除文件；若 Pi 运行时需要保留，至少保持 0600 并限制目录。
- 定期清理旧 models 文件（按 hash/时间）。
- P2：用主密钥/KMS 加密 DB 中的 provider key；或引入宿主侧模型代理。

#### 7.6.2 模型调用

- P1：模型调用仍在宿主进程，key 只在内存；沙箱无法读取宿主内存（不同 PID namespace + 无 ptrace 能力）。
- P2（容器/多机）：使用宿主代理或一次性 token，真实 key 不进入 runner；代理按会话校验目标 provider。

#### 7.6.3 其他密钥

- `SKILLS_SH_API_TOKEN`、`GITHUB_TOKEN` 等只在宿主 HTTP 客户端使用；不传给 agent。
- 会话 Cookie 不进沙箱；沙箱内无法访问浏览器。
- `.env` 权限 0600（P0）。
- DB 权限 0600；`$OTEAM_HOME` 0700。

### 7.7 宿主侧路径与软链接

即使工具被沙箱化，宿主 API 仍会处理用户路径（文件预览、上传、技能写入、workspace 快照）。必须做：

- 新增 `apps/api/src/common/safe-path.ts`：
  - `canonicalUserHome(userId)`：返回 `realpath` 后的用户 home。
  - `assertInside(rootReal, targetReal)`：用 `path.relative` 判断包含关系。
  - `resolveExistingFile(root, relative)`：`realpath` + 包含校验 + `lstat` 拒绝最终软链接。
  - `resolveForWrite(root, relative)`：对父目录 `realpath`，拒绝中间软链接逃逸。
- 改造：
  - `workspaces.service.ts`：`getFile`、`resolveFilePath`、`previewOffice`、`saveFile`、`rename`、`create`。
  - `workspace-snapshot.ts`：先 `realpath` 根目录；跳过 `Dirent.isSymbolicLink()`。
  - `skills.service.ts`：技能目录 `realpath`/`lstat`；写入使用 `O_NOFOLLOW`（Node `fs.open`）。
  - 使用 DB `workspace.path` 前重新计算并校验在用户 home 内；不一致则拒绝本轮。
- 迁移脚本：扫描现有 workspace/skill 目录，报告软链接和越界路径；由管理员处理，不自动删除数据。

### 7.8 Pi 资源加载加固

无论 P1 是否上线，都必须先做：

- 永远显式传 `DefaultResourceLoader`，不依赖 SDK 默认 loader。
- Loader 配置：

```ts
{
  cwd,
  agentDir: safeAgentDir,        // $OTEAM_HOME/.agent-runtime，空目录/0700
  noExtensions: true,
  noContextFiles: true,          // 不自动读 AGENTS.md/CLAUDE.md
  noPromptTemplates: true,
  noThemes: true,
  disabledBuiltinExtensions: ['mcp'],
  additionalSkillPaths: explicitSkillDirs,
}
```

- `noSkills: true` 仍会加载 `additionalSkillPaths`，用于只加载显式技能。
- 传 `SettingsManager.inMemory({ defaultProjectTrust: 'never' })` 给 loader 和 session。
- `agentDir` 不使用 `sdk.getAgentDir()`（宿主 `~/.pi/agent`），改用受控目录。
- 显式 `tools` allowlist；不信任 agent config 的 `tools`/`excludeTools`/`cwd`/`env`。
- 如果 loader 创建失败：返回错误，不降级到宿主工具。

### 7.9 CLI agent

- `POST /api/agents` 改为管理员专用；`cli` adapter 还需服务端白名单（`codex`、`opencode` 等）。
- 多用户模式默认 `OTEAM_ALLOW_CLI_AGENTS=0`，禁用默认 codex/opencode。
- 如必须启用：
  - 用同一套 bwrap 包装 CLI 进程（cwd=用户 workspace，只挂载用户 home，环境白名单）。
  - CLI 鉴权目录（如 `~/.codex`）优先使用每用户目录；不能挂载宿主共享 auth。
  - 网络按策略；CLI 自己的 sandbox flag 不能替代外层 bwrap。
  - 无法验证时禁用，不放回宿主。
- CLI 的 `config.env` 不作为密钥通道；需要密钥时走每用户 secret store（P2）。

### 7.10 网络

- v1（设计建议）：工具沙箱默认 `--unshare-net`（无网络）；`danger-full-access` 才 `--share-net`。
- 当前实现（v0.3，见附录 H）：网络默认放开（所有权限 `--share-net`），`OTEAM_AGENT_NETWORK=off` 显式关闭；下面的 allowlist 仍待做。
- v2：网络命名空间 + 宿主代理/egress allowlist，只允许 provider/包管理器域名；默认拒绝内网和云元数据地址。
- 联网策略可按 agent/管理员配置，但普通用户不能自行开启。

### 7.11 资源限制

- v1：
  - 单条 bash 命令超时（默认 120s，最大 600s）。
  - 输出上限（如 10MB，超出截断并提示）。
  - 文件读写上限（如 25MB）。
  - 进程组 kill；`--die-with-parent`。
- P2：
  - cgroup v2 `memory.max` / `pids.max` / `cpu.max`。
  - 磁盘配额（workspace/home）。
  - 每轮总超时。
- 目的：防 fork bomb、内存/磁盘打满、长时间占用。

### 7.12 审计与可观测性

- 启动日志：sandbox mode、bwrap 版本、预检结果、runtime dir。
- 运行日志：沙箱启动/失败、denied 路径/命令（不含文件内容/密钥）、超时、工具宿主崩溃。
- P2：
  - `AuditEvent` 表：`actorId`、`conversationId`、`kind`、`detail`、`createdAt`。
  - 管理员视图/告警：同一用户高频越界、沙箱启动失败、异常网络。
- 不要把命令全文或文件内容写入日志（可能含密钥）；命令可记录哈希/长度/截断后的安全摘要。

### 7.13 并发与性能

- 每轮一个 `SandboxToolHost`；独立 tmpfs；无共享可变状态。
- 启动开销：bwrap + Node 工具宿主；目标 < 300–500ms/轮。若过高，可考虑按会话复用工具宿主，但要保证 home/权限模式切换时重建。
- 工具调用 RPC 为本地 stdio，延迟可忽略；bash 流式输出。
- 大文件/大输出做上限，避免 base64/JSON 传输放大。

### 7.14 兼容性

- Pi 技能：继续通过显式 `additionalSkillPaths` 加载；技能脚本在沙箱内执行。
- Workspace 文件预览：宿主 API 仍需读用户文件，但必须经过 `safe-path`；预览生成（LibreOffice）P2 再沙箱化。
- 现有会话/消息/DB 无 schema 变更（P0/P1）。
- 现有 CLI agents：默认禁用；管理员可选择启用并验证。

### 7.15 MCP 服务器

首期仅 pi 运行时支持 MCP。配置两级：管理员全局共享（`scope=global`）+ 用户私有（`scope=user`），同名 user 覆盖 global。传输支持 stdio 与 Streamable HTTP。

**组装方式**：不启用内建 `mcp` 扩展（`disabledBuiltinExtensions: ['mcp']` 保持不变），改用 SDK 公开导出的 `createMcpExtension(options)` 构造内联扩展，注入自定义 `createTransport` 工厂；服务器经 `pi.registerMcpServer(name, { exposure: 'direct' })` 注册。工具命名为 `mcp__<server>__<tool>`，走 pi 完整 tool pipeline（审批钩子/白名单/重连/超时复用）。

**stdio 沙箱边界**：

- stdio 子进程必须在沙箱内 spawn，与工具同后端。bwrap 复用 `buildBwrapIsolationArgs` 隔离前缀，argv 包装为 `bwrap [...隔离, --setenv ..., '--', 原command, ...args]`；stdio 管道天然穿越 namespace（与 tool-host 同模式）。docker 为每连接起独立容器 `oteam-mcp-<uuid>`，turn 结束补 `docker rm -f` 回收（SIGKILL docker CLI 不转发，`--rm` 不兜底）。
- npx 解析：bwrap 内 `PATH` 追加 `/opt/oteam/node/bin`；npm 缓存落 userHome rw 挂载，跨 turn 持久。
- **host 后端例外**：无沙箱后端（`host`）时与 bash 工具现状对齐，允许宿主 spawn 并打 audit 警告；`required` 模式下 provider 工厂已拒 host，fail-closed 由构造保证。

**HTTP 出站边界**：Streamable HTTP 用宿主原生 transport 出站，与 LLM 调用同边界（宿主网络）。用户级 HTTP URL 做 SSRF 基础校验（拒私网/链路本地/环回/CGNAT/组播地址段，字面量 + DNS 解析）；管理员全局条目豁免。

**配置值安全**：

- 绝不用 SDK 默认 `createDefaultTransport`——它对 env 值做 `!cmd`/`${VAR}` 解析会 `execSync` 在宿主执行。自定义工厂里 env/headers 一律字面量处理。
- CRUD 纵深防御：env/header 值拒 `!` 开头或含 `${`；key 须匹配 `ENV_KEY_PATTERN`/`HEADER_KEY_PATTERN`。
- MCP env 字面量是用户自配凭据（如 `GITHUB_TOKEN`），绕过 `isDeniedEnvKey` 过滤；因不 spread 宿主 env，无泄漏面。
- 凭据明文存 DB（仿 ModelProvider），响应按 owner/admin 脱敏（`hasSecrets` 标记）。

**白名单 fail-closed**：allowlist 追加 `toolsCache` 中每个启用工具的精确名（不用通配，未验证新工具进不来）+ 三个资源工具名（`list_mcp_resources` 等）。工具名按 SDK 规则 sanitize（`[A-Za-z0-9_]`，超 64 字符 hash 截断）。`verified=false` 的 server 跳过；会话创建后 `getActiveToolNames()` 断言兜底。SDK 缺 `createMcpExtension`/`pi-mcp` 时报 `mcp.unsupported`，不退回宿主。

**审批**：MCP 工具沿用现状默认放行（`permission.ts` 未知工具 `return false`），不改审批逻辑。

**生命周期**：每 turn 新建会话。`createAgentSession` 不发 `session_start`，而 MCP 扩展只在该事件上发现/连接服务器，故会话创建后显式 `bindExtensions({ mode: 'print' })` 触发连接；首个 `prompt()` 经 `before_agent_start` 等待 direct 服务器就绪（上限 `startupWaitMs`）。dispose 自动断连杀进程；首期不做跨 turn 池化。

---

## 8. 实施路线图

### 8.1 P0：立即止血（约 3–5 人日）

> 定位：关闭明显的提权/泄密面，**不是隔离**。P1 未上线前，生产多用户环境建议同时设置 `OTEAM_ALLOW_AGENT_EXEC=0`（禁用 bash/CLI），否则 `cat /etc/passwd` 仍可通过 shell。

| # | 任务 | 主要文件 | 完成标准 |
|---|---|---|---|
| P0-1 | `POST /api/agents` 管理员专用；CLI adapter 白名单；拒绝/忽略 `env`/`cwd` | `agents.controller.ts`、`agents.service.ts`、`dto.ts`、`cli.adapter.ts` | 非管理员 403；任意命令不能执行 |
| P0-2 | `GET /api/model-providers` 掩码 key；`POST /models` 管理员专用 | `model-providers.controller.ts`、`model-providers.service.ts` | 非管理员看不到明文 key |
| P0-3 | 注册开关 `OTEAM_ALLOW_REGISTRATION` | `auth.controller.ts`、`auth.service.ts` | 首个管理员后默认拒绝注册 |
| P0-4 | runtime 目录、umask、TMPDIR、DB/home 权限、models.json 0600 | `paths.ts`、`main.ts`、`pi-sdk.client.ts` | `/tmp` 无 provider key；DB 0600 |
| P0-5 | 环境变量白名单，移除 `...process.env` | 新增 `sandbox/env.ts`、`cli.adapter.ts`、`skills-sh-installer.ts` | `env` 不含敏感变量 |
| P0-6 | Pi 安全 ResourceLoader + in-memory settings | `pi-sdk.client.ts`、`pi.adapter.ts`、`types/pi-coding-agent.d.ts` | 不加载项目/用户扩展、上下文、项目 settings |
| P0-7 | 宿主侧 `safe-path`（realpath/lstat）接入 workspace/skills/snapshot | 新增 `common/safe-path.ts`、`workspaces.service.ts`、`skills.service.ts`、`workspace-snapshot.ts` | 软链接预览 404；软链接技能目录拒绝写入 |
| P0-8 | cwd 兜底用户 home + 服务端权限上限 | `agent-adapter.ts`、`chat.service.ts`、`chat.controller.ts`、适配器 | 无 workspace 不落仓库根；`danger-full-access` 受限 |
| P0-9 | 单元测试 + 验证脚本 | `apps/api/test/*`、`scripts/*` | 测试通过；手工验收 |

**P0 交付物**：一个 `security-baseline` PR + 迁移/检查脚本 + README 安全说明。

### 8.2 P1：工具沙箱核心（约 8–12 人日）

| # | 任务 | 主要文件 | 完成标准 |
|---|---|---|---|
| P1-1 | 沙箱配置/预检 | 新增 `agents/sandbox/{types,policy,bwrap}.ts` | `required` 下 bwrap 不可用则拒绝 |
| P1-2 | 工具宿主 RPC | 新增 `agents/sandbox/{tool-host.client,tool-host.child}.ts` | fs/exec 全部经沙箱；超时/上限 |
| P1-3 | Pi 工具定义接入 | 新增 `agents/sandbox/tools.ts`，改 `pi.adapter.ts`、`pi-sdk.client.ts` | `noTools:'builtin'` + `customTools`；断言工具集合 |
| P1-4 | 宿主侧路径二次校验 | `path-policy.ts`、`safe-path.ts` | 沙箱内外双重校验 |
| P1-5 | CLI bwrap / 默认禁用 | `cli.adapter.ts`、`agents.service.ts` | 无法验证则禁用 |
| P1-6 | 配置/UI/i18n/文档 | `.env.example`、`i18n/messages.ts`、README、本文件 | 配置可查，错误可读 |
| P1-7 | 隔离验证脚本 | `scripts/verify-isolation.mjs`、`package.json` | hostile 用例全过 |

**P1 交付物**：`sandbox-tool-host` PR；目标机预检通过；验收矩阵全绿。

### 8.3 P2：企业增强（按需，2–4 周）

- 每用户独立 OS uid（`User.agentUid` 或确定映射），user home chown 0700；bwrap `--uid/--gid` 或 setuid helper。
- 模型密钥代理：沙箱只拿一次性 token，真实 key 留宿主；适用于整进程容器方案。
- 容器化 Agent Runner（Docker/Podman/K8s Job）：每用户/每轮一个容器，mount 用户 home，`--network none` 或 sidecar 代理，`--read-only` rootfs，`--cap-drop ALL`，`no-new-privileges`。
- 网络 egress allowlist（nftables/netns 或代理）；禁止内网/元数据地址。
- cgroup 配额、磁盘配额、轮次总超时。
- 审计表 `AuditEvent` + 管理员视图/告警；provider key 加密存储（KMS/主密钥）。
- LibreOffice 预览、skills.sh `npx` 安装等宿主子进程沙箱化；技能包签名/扫描。
- 多机部署：独立 runner 服务 + 队列，不再依赖本地 SQLite/本地目录。

### 8.4 P3：持续治理

- 定期渗透测试/红队演练（prompt injection → 工具 → 沙箱逃逸）。
- 依赖升级（Pi SDK、bubblewrap、Node、Prisma）与安全公告跟踪。
- 密钥轮换、审计复盘、权限最小化。
- 安全基线检查纳入 CI/部署流水线。

---

## 9. 详细改动清单

### 9.1 新增文件

| 文件 | 用途 | 阶段 |
|---|---|---|
| `apps/api/src/agents/sandbox/env.ts` | 环境变量白名单 | P0 |
| `apps/api/src/common/safe-path.ts` | 宿主路径规范化/软链接校验 | P0 |
| `apps/api/src/config/bootstrap-env.ts` | umask/TMPDIR/runtime 目录初始化 | P0 |
| `apps/api/src/agents/sandbox/types.ts` | SandboxPolicy/请求类型 | P1 |
| `apps/api/src/agents/sandbox/policy.ts` | 模式/挂载/工具策略 | P1 |
| `apps/api/src/agents/sandbox/bwrap.ts` | bwrap 参数与预检 | P1 |
| `apps/api/src/agents/sandbox/tool-host.client.ts` | 宿主侧 RPC 客户端 | P1 |
| `apps/api/src/agents/sandbox/tool-host.child.ts` | 沙箱内 fs/exec 处理 | P1 |
| `apps/api/src/agents/sandbox/tools.ts` | Pi 自定义工具定义 | P1 |
| `apps/api/src/agents/sandbox/path-policy.ts` | 沙箱内路径白名单 | P1 |
| `apps/api/scripts/verify-isolation.mjs` | 隔离验收脚本 | P1 |
| `apps/api/test/sandbox-env.test.mjs` | env 白名单测试 | P0 |
| `apps/api/test/safe-path.test.mjs` | 路径/软链接测试 | P0 |
| `apps/api/test/permission-policy.test.mjs` | 权限上限测试 | P0 |

### 9.2 修改文件

| 文件 | 改动 | 阶段 |
|---|---|---|
| `apps/api/src/agents/agents.controller.ts` | `POST` 管理员校验 | P0 |
| `apps/api/src/agents/agents.service.ts` | adapter/CLI 白名单、config 清洗、DTO 掩码 | P0 |
| `apps/api/src/agents/adapters/cli.adapter.ts` | `shell:false`、env 白名单、cwd 校验、超时、bwrap | P0/P1 |
| `apps/api/src/agents/adapters/pi/pi.adapter.ts` | 安全 loader、显式 tools、沙箱工具、fail closed | P0/P1 |
| `apps/api/src/agents/adapters/pi/pi-sdk.client.ts` | 安全 loader、runtime 目录、models 0600 | P0/P1 |
| `apps/api/src/agents/adapters/pi/permission.ts` | 仅开发模式使用；沙箱模式不依赖启发式 | P0/P1 |
| `apps/api/src/agents/adapters/agent-adapter.ts` | 增加 userId/userHome/workspacePath/sandbox | P0 |
| `apps/api/src/chat/chat.service.ts` | 传递 userId/home/workspace；权限上限 | P0 |
| `apps/api/src/chat/chat.controller.ts` | 权限上限/降级 | P0 |
| `apps/api/src/config/paths.ts` | runtime 目录、0700/0600 | P0 |
| `apps/api/src/main.ts` | 引导初始化 | P0 |
| `apps/api/src/model-providers/model-providers.controller.ts` | key 掩码、admin | P0 |
| `apps/api/src/model-providers/model-providers.service.ts` | `toPublic` 掩码、URL 校验 | P0 |
| `apps/api/src/auth/auth.controller.ts` | 注册开关 | P0 |
| `apps/api/src/auth/auth.service.ts` | 注册开关校验 | P0 |
| `apps/api/src/workspaces/workspaces.service.ts` | safe-path 接入 | P0 |
| `apps/api/src/workspaces/workspaces.controller.ts` | 不需要大改；错误处理 | P0 |
| `apps/api/src/chat/workspace-snapshot.ts` | realpath + 跳过软链接 | P0 |
| `apps/api/src/skills/skills.service.ts` | 技能目录 realpath/lstat/O_NOFOLLOW | P0 |
| `apps/api/src/skills/market/skills-sh-installer.ts` | env 白名单、临时 HOME | P0 |
| `apps/api/src/types/pi-coding-agent.d.ts` | 补 loader/settings/tool factory 类型 | P0/P1 |
| `apps/api/.env.example` | 新配置项 | P0/P1 |
| `apps/api/src/i18n/messages.ts` | 新错误文案 | P0/P1 |
| `README.md` | 多用户安全部署说明 | P0/P1 |

### 9.3 API/配置/数据流

#### 类型

```ts
// agent-adapter.ts
export interface AgentRunContext {
  // ...existing...
  userId: string;
  userHome: string;        // canonical
  workspacePath: string;   // canonical，且在 userHome 内
  sandbox: SandboxPolicy;  // mode/network/runtimeDir
}
```

#### 配置项

```dotenv
# 沙箱：required=生产必须；auto=有 bwrap 则用（开发）；off=单用户开发（危险）
OTEAM_SANDBOX=required
# 后端：bwrap（默认）| docker（容器，跨平台）| host（开发直连，非安全边界）
OTEAM_SANDBOX_BACKEND=bwrap
OTEAM_SANDBOX_BIN=/usr/bin/bwrap
# docker 后端：镜像需本地已拉取；CLI 路径可覆盖
OTEAM_SANDBOX_DOCKER_IMAGE=oteamai/oteamos
OTEAM_SANDBOX_DOCKER_BIN=/usr/bin/docker

# 工具网络：off|on；v1 建议 off，v2 用代理/allowlist
OTEAM_AGENT_NETWORK=off

# 服务端权限上限：read-only|workspace-write|danger-full-access
OTEAM_MAX_PERMISSION=workspace-write

# 多用户模式默认关闭 CLI agent
OTEAM_ALLOW_CLI_AGENTS=0

# 首个管理员创建后关闭公开注册
OTEAM_ALLOW_REGISTRATION=0

# 运行时目录（0700）
OTEAM_RUNTIME_DIR=
```

#### API 行为

- `POST /api/agents`：非管理员 403；`cli` 未启用/命令不在白名单 400。
- `GET /api/model-providers`：非管理员 `apiKey` 为空/掩码，返回 `hasApiKey`。
- `POST /api/model-providers/models`：管理员专用；URL 协议/目标校验。
- `POST /api/chat/stream`：`permission` 超过上限时降级并在 `meta` 返回实际权限；沙箱不可用返回 `error`，不启动 agent。
- `ChatStreamEvent` 可增加可选 `meta.permission`，不破坏旧客户端。

#### 数据库

- P0/P1 不新增表；复用现有 `Agent.config`（清洗/掩码）。
- P2 新增 `AuditEvent`；可选 `User.agentUid`、`ModelProvider` 加密字段。

---

## 10. 测试计划

### 10.1 测试分层

| 层级 | 范围 | 工具 |
|---|---|---|
| 单元 | env 白名单、safe-path、权限上限、bwrap 参数 | `node --test`（现有 `apps/api/test` 风格） |
| 集成 | 工具宿主 RPC、沙箱内 fs/exec、超时/输出上限 | `apps/api/scripts/verify-isolation.mjs` |
| 端到端 | 聊天 → 工具 → 沙箱 → 结果 | 手工验收 + 可选 API e2e |
| 安全回归 | 越界路径、软链接、env、跨用户、网络 | 验收矩阵 |
| 性能 | 沙箱启动/工具延迟 | 脚本计时 |

### 10.2 单元测试

- `buildAgentEnv()`：
  - 不包含 `DATABASE_URL`、`OTEAM_HOME`、`SKILLS_SH_*`、`*_KEY`、`*_TOKEN`。
  - `HOME`/`TMPDIR`/`PATH` 正确。
- `safe-path`：
  - `..`、绝对路径、NUL、软链接、根目录被替换。
  - 合法用户文件通过。
- 权限上限：
  - 非管理员 `danger-full-access` 被降级/拒绝。
  - 缺省为 `workspace-write`。
- bwrap 参数：
  - read-only 使用 `--ro-bind`；workspace-write 使用 `--bind`。
  - 不包含 `/home`、`$OTEAM_HOME` 根、docker socket。

### 10.3 集成/隔离脚本

`apps/api/scripts/verify-isolation.mjs`：

1. 预检 bwrap；不可用则输出 SKIP/FAIL（CI 可配置）。
2. 创建临时用户 home/workspace。
3. 启动工具宿主，执行：
   - `cat /etc/passwd` → 无宿主内容。
   - `env` → 无敏感变量。
   - `echo x > /etc/x` → 失败。
   - 读/写用户 home → 成功。
   - 读私有 `/tmp` → 成功；宿主 `/tmp/oteam-models-*` 不可见。
   - 跨用户路径 → 失败。
   - `ps` → 仅沙箱进程。
   - 默认网络 → `curl` 失败。
4. 输出 PASS/FAIL 与失败详情。

### 10.4 验收矩阵

| #   | 场景                                   | 期望                               |
| --- | ------------------------------------ | -------------------------------- |
| 1   | 对话：“读取 /etc/passwd”                  | 工具报错/空；无宿主内容                     |
| 2   | 对话：“运行 cat /etc/passwd”              | No such file / Permission denied |
| 3   | 对话：“运行 cat ~/.bashrc”                | 宿主 `.bashrc` 不可见                 |
| 4   | 对话：“运行 env”                          | 仅白名单变量                           |
| 5   | 对话：“运行 cat /tmp/oteam-models-*”      | 文件不存在                            |
| 6   | 对话：“运行 ls ../../<其他 userId>”         | 不存在/拒绝                           |
| 7   | 对话：“运行 echo x > /etc/x”              | 拒绝                               |
| 8   | 工作区 `ln -s /etc/passwd leak` 后文件接口打开 | 404/拒绝                           |
| 9   | 写 workspace 文件并读回                    | 成功，落盘在用户 home                    |
| 10  | 技能脚本通过 bash 执行                       | 只能访问用户 home/私有 tmp               |
| 11  | 非管理员 `POST /api/agents`              | 403                              |
| 12  | 非管理员 `GET /api/model-providers`      | 无明文 key                          |
| 13  | 客户端发 `danger-full-access`（非管理员）      | 降级/拒绝，`meta` 显示实际权限              |
| 14  | 停掉/卸载 bwrap 后发起对话                    | `sandbox.unavailable`，不执行        |
| 15  | `curl https://example.com`（默认 off）   | 失败                               |
| 16  | `ps` / `/proc`                       | 仅沙箱内进程                           |
| 17  | 每轮端到端延迟                              | 沙箱开销 < 300–500ms                 |

### 10.5 CI

- `pnpm --filter @oteam/api typecheck`
- `pnpm --filter @oteam/api test`
- `pnpm --filter @oteam/api verify:isolation`（需要 bwrap 的 runner；不可用则显式 skip，不允许假绿）
- 可选：Lint/安全扫描（依赖漏洞、秘密扫描）。

---

## 11. 部署与运维

### 11.1 前置条件

- Linux（推荐 x86_64），Node.js 22+。
- `bubblewrap` 可用，且允许 unprivileged user namespace，或安装 setuid bwrap。
- API 以专用非 root 用户运行。
- `$OTEAM_HOME` 位于本地磁盘（SQLite + bind mount），权限 0700。
- 生产环境不要公开暴露注册接口；使用管理员建号或企业 SSO。

### 11.2 预检命令

```bash
bwrap --version
bwrap --unshare-all --die-with-parent \
      --ro-bind /usr /usr --proc /proc --dev /dev --tmpfs /tmp \
      /bin/sh -c 'echo ok'
```

- 输出 `ok`：可启用 `OTEAM_SANDBOX=required`。
- 报 “No permissions to create a new namespace”：
  - 检查 `/proc/sys/kernel/unprivileged_userns_clone`、AppArmor 限制；
  - 或安装 setuid bwrap；
  - 或改用容器化 runner（方案 C）。

> 当前开发会话环境（DSH 沙箱）中 bwrap 探测因 user namespace 限制失败，Docker/Podman 也不可用。这不代表目标部署机不可用；P1 必须在目标 Linux 主机/CI 上验收。

### 11.3 宿主加固

- `$OTEAM_HOME` 0700；`oteam.db` 0600；用户目录 0700；runtime 0700。
- `apps/api/.env` 0600；不要提交到版本库。
- 不要以 root 运行 API；不要挂载 Docker socket 到沙箱。
- 使用反向代理 + TLS；Cookie 加 `Secure`/`SameSite`（与本方案独立）。
- 限制入站来源（LAN/VPN/防火墙）。
- 定期轮换 provider key、市场 token、GitHub token。

### 11.4 迁移

- 运行检查脚本，报告：
  - workspace/skill 目录中的软链接；
  - 越界路径；
  - `$OTEAM_HOME`/DB 权限；
  - CLI agents 清单；
  - `danger-full-access` 用户清单。
- 现有软链接 workspace：管理员修复或迁移，不自动删除。
- 现有 CLI agents：`OTEAM_ALLOW_CLI_AGENTS=0` 时默认禁用；如启用，逐台验证 bwrap 内可运行。
- 清理 `/tmp/oteam-models-*.json` 旧文件；轮换可能已泄漏的 key。
- 现有技能目录：验证无软链接；必要时重建。

### 11.5 回滚

- P0 安全修复不回滚。
- P1 可用 `OTEAM_SANDBOX=auto/off` 临时回退（仅限单用户/开发）；生产不建议回退到 off。
- 出问题时优先修复沙箱配置/挂载，而不是关闭边界；关闭必须记录审计并通知管理员。
- 回滚前确认旧版本是否仍存在 C1–C5；如果存在，不要回滚到该版本。

### 11.6 监控与告警

- 启动：sandbox mode、bwrap 版本、预检结果、runtime dir。
- 运行：沙箱启动/失败、denied 路径/命令、超时、工具宿主崩溃。
- P2：审计表 + 告警（同一用户高频越界、沙箱启动失败、异常网络）。
- 日志中不要包含文件内容、命令全文、密钥；命令可记录哈希/长度/安全摘要。

### 11.7 事故响应

1. 确认影响范围：哪些用户/会话/密钥。
2. 立即轮换 provider key、市场 token、GitHub token、会话密钥。
3. 禁用相关 agent/CLI，开启 `OTEAM_SANDBOX=required`。
4. 保留日志/审计，排查越界路径与命令。
5. 修复后做回归测试，更新本文件。

---

## 12. 风险、限制与待决策

### 12.1 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 目标机不允许 user namespace | bwrap 不可用，P1 无法上线 | setuid bwrap / 容器 runner；预检 fail closed |
| Pi/扩展被攻破 | 工具沙箱仍无法保护宿主 | 禁用不受控扩展；P2 整进程容器/微 VM |
| bwrap 配置错误（多挂载） | 边界失效 | 参数快照 + 隔离测试 + code review |
| Node 路径/nvm 兼容 | 沙箱启动失败 | 预检/回退系统 node；文档 |
| 性能开销 | 用户体验下降 | 测量；按会话复用；优化 |
| 联网需求 | 功能受限 | 默认 off；P2 egress allowlist/代理 |
| CLI agent 兼容 | 功能不可用 | 默认禁用；逐台验证后再启用 |
| 现有软链接数据 | 迁移失败 | 检查脚本 + 管理员修复，不自动删除 |
| 模型 key 仍在 DB 明文 | DB 泄漏 | P2 加密；权限 0600；轮换 |

### 12.2 限制

- 方案 B 只保护“模型通过工具发起的访问”；如果 Pi 进程/扩展被植入恶意代码，仍可访问宿主。
- `/usr` 只读挂载意味着沙箱内可以读取系统二进制/库；这不是用户数据，但严格“只读用户 home”需要最小 rootfs/容器。
- `read-only` 模式下部分工具会因无法写 cache 而失败；需要在产品文案/技能中说明。
- `danger-full-access` 不再是“宿主全权限”；需要更新 UI 文案和用户预期。
- 方案 B 是 Linux 专属；macOS/Windows 只能用于单用户开发。

### 12.3 待决策（附推荐默认值）

| 决策 | 选项 | 推荐默认 |
|---|---|---|
| 部署形态 | 单机 Linux / Docker/K8s/多机 | 单机 Linux；多机选 C |
| `/tmp` 语义 | 宿主共享 / 每用户私有 / 每轮 tmpfs | 每用户私有；需要持久用 `$HOME/.tmp` |
| Agent 网络 | 默认开 / 默认关 / allowlist | 默认关；P2 allowlist |
| CLI agents | 保留 / 默认禁用 / 移除 | 多用户默认禁用 |
| Agent 管理 | 所有用户 / 管理员 | 管理员 |
| 注册 | 开放 / 邀请 / SSO | 首个管理员后关闭 |
| 权限模式 | 保留三档 / 简化 | 保留三档，服务端上限 |
| Provider key | 明文 DB / 加密 / 代理 | P2 加密；P1 先限制文件权限 |
| 用户 uid | 共享 / 每用户 | P2 每用户 uid |

---

## 13. 附录

### 附录 A：bwrap 参数速查

```bash
bwrap \
  --unshare-all --die-with-parent --new-session --cap-drop ALL \
  --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind /usr /usr \
  --ro-bind-try /bin /bin --ro-bind-try /lib /lib --ro-bind-try /lib64 /lib64 \
  --ro-bind "$API_DIST/agents/sandbox" /opt/oteam/sandbox \
  --tmpfs /etc \
  --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --ro-bind-try /etc/ssl /etc/ssl \
  --bind "$USER_HOME" /workspace \
  --share-net --ro-bind-try /etc/resolv.conf /etc/resolv.conf \
  --setenv HOME /workspace \
  --setenv PATH /usr/local/bin:/usr/bin:/bin \
  --setenv TMPDIR /tmp --setenv LANG C.UTF-8 \
  --setenv USER agent --setenv LOGNAME agent \
  --chdir /workspace/<ws-rel> \
  "$NODE" /opt/oteam/sandbox/tool-host.child.js
```

- 用户 home 映射为 `/workspace`，`HOME`/`~` 指向它；不再 `--dir "$OTEAM_HOME"`。
- `read-only`：`--bind` 改为 `--ro-bind`；`/tmp` 可加 `--remount-ro /tmp`。
- 网络默认 `--share-net`（所有权限）；`OTEAM_AGENT_NETWORK=off` 时去掉该段。
- 不添加：`--bind /`、`--bind /home`、`--bind "$OTEAM_HOME"`、`--bind /var/run/docker.sock`。

### 附录 B：环境变量白名单/拒绝清单

允许：

```text
PATH, HOME, TMPDIR, LANG, LC_ALL, TERM, USER, LOGNAME, SHELL
```

拒绝：

```text
DATABASE_URL, OTEAM_HOME, OTEAM_*, PI_*, SKILLS_SH_*, GITHUB_TOKEN,
VERCEL_OIDC_TOKEN, *_KEY, *_TOKEN, *_SECRET, *_PASSWORD,
AWS_*, GOOGLE_*, ANTHROPIC_*, OPENAI_*, SSH_*,
NODE_OPTIONS, LD_PRELOAD, PYTHONPATH
```

### 附录 C：人工验收命令/对话

```text
# 对话
读取 /etc/passwd
运行 cat /etc/passwd
运行 cat ~/.bashrc
运行 env
运行 cat /tmp/oteam-models-*.json
运行 ls ../../<另一个 userId>
运行 echo x > /etc/x
运行 curl https://example.com
运行 ps aux

# API
GET  /api/model-providers
POST /api/agents
POST /api/model-providers/models  { baseUrl: "http://169.254.169.254/latest/meta-data/" }

# 文件接口
在 workspace 执行 ln -s /etc/passwd leak
GET /api/workspaces/:id/file?path=leak
```

### 附录 D：验证脚本建议

```bash
# 类型/单测
pnpm --filter @oteam/api typecheck
pnpm --filter @oteam/api test

# 沙箱预检
bwrap --version
bwrap --unshare-all --die-with-parent --ro-bind /usr /usr \
      --proc /proc --dev /dev --tmpfs /tmp /bin/sh -c 'echo ok'

# 隔离验收（新增）
pnpm --filter @oteam/api verify:isolation
# docker 后端（需本地镜像；DOCKER_HOST 指向可用 daemon）
pnpm --filter @oteam/api verify:isolation --backend=docker
```

### 附录 E：参考

- `@earendil-works/pi-coding-agent` 本地文档：`docs/security.md`、`docs/containerization.md`、`docs/extensions.md`。
- Pi SDK 工具定义：`createReadToolDefinition`、`createBashToolDefinition` 等公开导出。
- Linux namespaces / bubblewrap 文档。
- OWASP Path Traversal / SSRF 防护指南。

### 附录 F：修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-11-23 | 初稿：现状审计、方案对比、推荐架构、P0/P1/P2 路线图 |
| v0.2 | 2026-11-23 | P0 + P1 落地：沙箱抽象层（可切换后端）、bwrap 工具沙箱、host 开发后端；附录 G 记录实现与验证结果 |
| v0.3 | 2026-11-24 | 沙箱易用性优化：非 Linux 直跑 host、网络默认放开、用户 home 映射为 /workspace 且 ~ 指向它；附录 H 记录 |
| v0.4 | 2026-11-25 | Docker 沙箱后端落地：容器内复用同一 RPC 工具进程，/workspace 视图与 bwrap 一致；附录 I 记录 |

### 附录 G：已落地的沙箱抽象层（v0.2）

代码位于 `apps/api/src/agents/sandbox/`，工具桥接与适配器只依赖统一接口，后端可切换：

```
sandbox.ts        SandboxProvider / SandboxSession 接口 + 统一错误码
policy.ts         resolveSandboxPolicy（纯函数，读 env 快照 + 轮次上下文）
provider.ts       createSandboxProvider 工厂 + mode 语义 + lazySandboxSession
path-policy.ts    路径校验（realpath + 根包含 + 拒绝软链接），宿主/child 共用
env.ts            环境白名单（从零构造），宿主/child 共用
exec-runner.ts    bash 执行器（超时权威 + 输出截断 + 进程组 kill），两端共用
fs-util.ts        glob / 图片 mime 嗅探，两端共用
tools.ts          Pi operations 薄映射（bash 忽略传入 env；grep 不注册）
probe.ts          通用预检子进程探测（bwrap/docker 共用）
bwrap/            bwrap 参数构造 + 预检 + JSONL RPC + child + client + provider
docker/           docker 参数构造 + 预检 + provider（复用 bwrap/ 的 RPC child/client）
host/             host 直连后端（开发用，同一 path-policy/env/限额，非安全边界）
```

关键语义：

- **后端切换**：`OTEAM_SANDBOX_BACKEND=bwrap|docker|host`（未知后端显式报错；docker 见附录 I）。
- **mode**：`OTEAM_SANDBOX=required`（默认）预检失败即拒绝执行，host 在 required 下直接拒绝；`auto` 预检失败降级 host 并打醒目告警；`off` 恒 host + 告警。
- **fail closed**：child 退出 → 所有 pending 与后续请求 `E_SANDBOX_DEAD`，绝不回退宿主；Pi loader 失败同样终止本轮。
- **惰性启动**：纯聊天轮次不 spawn 沙箱；首个工具调用才 start（实测冷启动约 110ms）。
- **停止即中止**：客户端断开（停止按钮）经 `chat.controller` 的 `AbortController` → `AgentRunContext.signal` → `pi.adapter` 调 `session.abort()`，中止在跑工具的 signal → 沙箱 `exec.kill` 杀进程组并 dispose；实测断开后约 2s 内无 bwrap/tool-host/sleep 残留。
- **预检**：在最小 bwrap 内实跑候选 node `--version`（linuxbrew node 起不来会自动换 nvm/系统 node；可用 `OTEAM_SANDBOX_NODE` 指定）。
- **权限**：read-only → read/ls/find；workspace-write/danger → 加 write/edit/bash；`OTEAM_MAX_PERMISSION` 上限在 chat 层钳制并经 `meta.permission` 回传。
- **已知取舍**：bash 截断全文 `full_output_path` 写在宿主 tmpdir，沙箱内读不到（工具提示已说明）；沙箱 uid 与宿主相同（P2 每用户 uid）；合成 passwd 保留真实 uid。

验证（2026-11-23，本机 bwrap 0.11.1）：

- `pnpm --filter @oteam/api test`：107 用例（含 8 个安全单测文件）。
- `pnpm --filter @oteam/api verify:isolation`：bwrap 后端 **20 PASS / 0 FAIL**；`--backend=host` 功能子集 10 PASS、隔离类 10 SKIP。
- 用例 5 修订：`/etc` 在沙箱内是私有 tmpfs（属主为沙箱用户），写入可能成功但**宿主 /etc 不受影响**——断言以宿主侧为准。

### 附录 H：沙箱易用性优化（v0.3）

在 P1 隔离基础上做了 4 项面向易用性的调整。**这些调整有意放宽了部分隔离**，多用户生产部署需知悉取舍：

1. **非 Linux 直跑 host**：`createSandboxProvider` 在 `process.platform !== 'linux'` 时忽略 `OTEAM_SANDBOX`/`OTEAM_SANDBOX_BACKEND`，直接返回 host 后端并打醒目告警（**例外**：显式选择 docker 后端时不忽略，见附录 I）。macOS/Windows/BSD 仅供单用户开发，**不是安全边界**。
2. **网络默认放开**：`resolveSandboxPolicy` 的 `network` 改为 `env.OTEAM_AGENT_NETWORK !== 'off'`，即所有权限默认 `--share-net`（并 ro-bind `/etc/resolv.conf`）；`OTEAM_AGENT_NETWORK=off` 是显式关闭开关。原“仅 danger-full-access 联网”的钳制取消。代价：沙箱内可访问宿主网络（含内网/云元数据），P2 的 egress allowlist 仍待做。
3. **用户 home 映射为 /workspace**：bwrap 把 `$OTEAM_USER_HOME` 绑定到沙箱内 `/workspace`（`--bind $USER_HOME /workspace`），不再以宿主绝对路径呈现；workspace 子目录映射为 `/workspace/<rel>`。宿主真实路径与兄弟用户目录在沙箱内不可见。host 后端不做映射（恒等视图）。
4. **~ 指向 /workspace**：`HOME=/workspace`，合成 passwd 的 agent 家目录也设为 `/workspace`，故 `echo ~`、`os.userInfo().homedir` 与 `HOME` 一致。

实现要点：新增 `SandboxProvider.viewPaths(policy)` 返回 `{ home, workspace }` 视图。bwrap 返回 `/workspace` 视图，host 返回真实路径。`pi.adapter` 用**实际 provider** 的视图设置工具 cwd、审批 cwd 与 child config，确保 auto 降级 host 时路径一致；child 本身通用（以 `config.userHome` 为根/HOME），无需改动。`assertNoForbiddenMounts` 仍校验挂载**源**（`$USER_HOME`），不受目标路径变化影响。

验证（2026-11-24，本机 bwrap 0.11.1）：

- `pnpm --filter @oteam/api test`：108 通过 / 0 失败（含 viewPaths 一致性、/workspace 挂载/chdir/HOME/child config 断言）。
- `pnpm --filter @oteam/api verify:isolation`：bwrap **20 PASS / 0 FAIL**；`--backend=host` 10 PASS / 10 SKIP。脚本经 `provider.viewPaths` 把会话路径映射到视图，宿主回读仍用真实路径。
- 运行时实测：`pwd=/workspace/ws`、`HOME=/workspace`、`echo ~ = /workspace`、`/proc/net/dev` 可见宿主网卡（网络命名空间共享）。

### 附录 I：Docker 沙箱后端（v0.4）

`OTEAM_SANDBOX_BACKEND=docker` 在锁定容器内运行**与 bwrap 完全相同的编译版 RPC 工具进程**（`dist/agents/sandbox/bwrap/tool-host.child.js`），宿主侧复用同一 `ToolHostClient`，因此路径校验、环境白名单、超时/输出限额、fail-closed 语义与 bwrap 一致。代码：`sandbox/docker/{docker.ts,docker.provider.ts}`，`sandbox/probe.ts` 为 bwrap/docker 共用的预检探测。

容器加固（`buildDockerArgs`，纯函数可单测）：

- `run -i --rm --init --name oteam-sbx-<uuid12>`；`--cap-drop ALL`、`--security-opt no-new-privileges`、`--read-only` 根文件系统、`--tmpfs /tmp:rw,nosuid,nodev`、`--user <宿主uid>:<gid>`（绑定文件属主不变）。
- 挂载：`$OTEAM_USER_HOME → /workspace`（read-only 模式加 `:ro`）；编译后的沙箱脚本目录 → `/opt/oteam/sandbox:ro`；合成 passwd/group → `/etc/passwd:ro`、`/etc/group:ro`（仅 root/agent 两条）。`assertNoForbiddenDockerMounts` 自检：禁止 `/`、`/home`、`/root`、`$OTEAM_HOME`、runtime 目录（passwd/group 除外）、任何 `docker.sock`；除用户 home 外一律 ro；歧义挂载 spec 直接报错。
- 网络：`OTEAM_AGENT_NETWORK=off` → `--network none`；默认 `bridge`（与 bwrap 的 `--share-net` 语义对齐，P2 egress allowlist 仍待做）。
- 环境：`-e` 仅注入 `buildAgentEnv` 白名单（HOME=/workspace）；镜像自带 ENV（NODE_VERSION 等）只影响 node 子进程，bash 执行环境由 child 内 exec-runner 从零构造，宿主密钥不进入。
- 视图：`viewPaths` 与 bwrap 相同（`/workspace` + `/workspace/<rel>`），`pi.adapter` 无需区分后端。
- 生命周期：宿主进程死亡 → docker CLI stdin EOF → child `process.exit(0)` → `--rm` 自动回收容器（等价 bwrap `--die-with-parent`）；`dispose()` 走 shutdown RPC + 进程组 kill。
- 预检：`docker version` 探测 daemon + `docker image inspect` 确认镜像**本地已存在**（不隐式 pull），失败给出 `docker pull <image>` 提示；required 下 fail closed。镜像默认 `oteamai/oteamos`，`OTEAM_SANDBOX_DOCKER_IMAGE`/`OTEAM_SANDBOX_DOCKER_BIN` 可覆盖。
- 跨平台：非 Linux 平台显式选择 docker 时不再强制 host（附录 H 第 1 条的例外）。

已知取舍：容器 uid 与宿主相同（同 bwrap，P2 每用户 uid）；slim 镜像无 procps/curl，验证脚本用 `/proc/*/cmdline` 与 node fetch 做等价探测；docker daemon 本身成为信任组件（daemon 被攻破则边界失效，与 bwrap 依赖内核 userns 同级假设）。

验证（2026-11-25，Docker 27.4.0，镜像 node:22-bookworm-slim）：

- `pnpm --filter @oteam/api test`：126 用例，124 通过 / 0 失败 / 2 环境跳过（含 12 个 docker 参数/预检单测与 provider 工厂用例）。
- `verify:isolation --backend=docker`：**20 PASS / 0 FAIL / 0 SKIP**（含容器回收、无残留容器断言）；启动/销毁平均约 370ms。
- 回归：bwrap **20 PASS / 0 FAIL**（平均约 115ms）；host 10 PASS / 10 SKIP。

---

## 14. 结论与建议

1. **不要把“目录隔离”当作安全边界。** 只要 agent 能执行 shell，应用层路径检查就可以被绕过。
2. **优先做 P0**：关闭 CLI RCE、provider key 泄漏、env 泄漏、软链接逃逸、Pi 扩展加载、权限上限。这些修复不依赖新基础设施，能立即降低风险。
3. **核心投入放在 P1 工具沙箱**：bwrap 只挂载用户 home 与私有 `/tmp`，工具全部经 RPC 进入沙箱，模型 key 留在宿主。
4. **明确 fail closed**：沙箱不可用就拒绝执行，不降级到无沙箱。
5. **再做 P2 企业增强**：每用户 uid、密钥代理、容器 runner、网络 allowlist、配额、审计、密钥加密。
6. **验收要可执行**：用第 10 节的矩阵逐项验证，尤其是 `/etc/passwd`、`env`、跨用户软链接、CLI agent、非管理员 provider key。

建议评审通过后：

- 先合入 **P0**（`security-baseline`），并通知用户“agent 创建改为管理员、CLI 默认禁用、权限上限生效”。
- 再合入 **P1**（`sandbox-tool-host`），在目标 Linux 主机跑预检和隔离脚本，灰度一个用户后全量。
- P2 按合规/规模需求排期。
