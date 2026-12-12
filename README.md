# oteam

[English](./README.en.md) · 中文

多用户、多智能体（pi / codex / opencode 等）集成的 AI 工作台。前端 Next.js + Vercel AI SDK，后端 NestJS，SQLite 存储。

## 使用 npx 运行

无需克隆仓库，Node.js >= 20：

```bash
npx -y @oteam-ai/oteam
```

> npm 对无 scope 的包名有相似度限制（`oteam` 被拒绝），因此统一使用 `@oteam-ai/oteam`；安装后的命令仍为 `oteam`。

首次运行会安装依赖、生成 Prisma client 并初始化数据库（需要网络），完成后自动打开 `http://localhost:5080`。

- `--port <端口>`：Web 端口（默认 5080；API 固定 5081）；`--no-open`：不自动打开浏览器
- `oteam doctor`：检查 Node、数据库、沙箱、端口等运行环境
- 升级：`npx -y @oteam-ai/oteam@latest`
- 持久命令：首次启动会创建 `~/.oteam/bin/oteam` 并把该目录加入 shell PATH（zsh/bash），新终端或 `source ~/.zshrc` 后可直接运行 `oteam`；设置 `OTEAM_NO_COMMAND_SETUP=1` 可禁用

常用命令：

| 命令 | 说明 |
| --- | --- |
| `oteam` / `oteam start` | 前台启动（默认） |
| `oteam daemon` | 后台常驻运行，关闭终端仍继续；日志在 `~/.oteam/logs/oteam.log` |
| `oteam stop` | 停止前台或后台实例 |
| `oteam status` | 查看运行状态、URL、PID、数据目录与沙箱配置 |
| `oteam init` | 初始化数据目录、配置与数据库后退出 |
| `oteam update` | 升级到 npm 最新版并刷新 `oteam` 命令 |
| `oteam doctor` | 检查运行环境 |

数据保存在 `$OTEAM_HOME`（默认 `~/.oteam`），运行配置位于 `~/.oteam/oteam.env`（首次启动生成模板）。npx 场景默认 `OTEAM_SANDBOX=auto`：缺少 bubblewrap/docker 时 agent 工具回退到 host 并告警；多用户部署建议安装 bubblewrap 并设置 `OTEAM_SANDBOX=required`。PageIndex 知识库文档索引依赖 Python 运行时，npm 包未内置，可用 `OTEAM_PAGEINDEX_PYTHON` 指定已有运行时。发布流程见 [docs/release.md](docs/release.md)。

## 技术栈

- **前端**：Next.js (App Router) · React · Tailwind CSS v4 · shadcn/ui 风格组件 · Vercel AI SDK (`ai` + `@ai-sdk/react`) · socket.io-client
- **后端**：NestJS · Prisma + SQLite · SSE 流式输出 · socket.io WebSocket 网关
- **仓库**：pnpm workspaces + Turborepo monorepo

## 目录结构

```
oteam/
├── apps/
│   ├── api/          # NestJS 后端
│   │   ├── prisma/schema.prisma
│   │   └── src/
│   │       ├── auth/         # 认证（会话令牌）
│   │       ├── agents/       # agent 管理 + AgentGateway + 适配器（cli / pi）
│   │       ├── skills/       # 技能：内置市场、安装、分享、按轮次启用
│   │       ├── conversations/# 会话与消息
│   │       └── chat/         # SSE 流式 + WebSocket 网关
│   └── web/          # Next.js 前端
│       └── src/
│           ├── app/          # 页面 + /api/chat 流式代理
│           ├── components/   # ui / chat / skills 组件
│           └── lib/          # api client、agent model provider 等
└── packages/shared/  # 前后端共享类型
```

## 环境要求

- Node.js >= 20（推荐 22+）
- pnpm >= 9
- 本机可访问 npm registry

## 快速开始

```bash
# 1. 安装依赖
pnpm install

# 2. 初始化数据库（建表并自动生成 Prisma client）
cp apps/api/.env.example apps/api/.env
pnpm db:push

# 3. 配置前端环境
cp apps/web/.env.example apps/web/.env.local

# 4. 同时启动前后端（api: 5081, web: 5080，均绑定 0.0.0.0）
pnpm dev
```

首次启动后端时，`AgentsService` 会自动写入 3 个默认 agent：`codex`、`opencode`、`pi`。

> `pnpm db:push` 等价于 `pnpm --filter @oteam/api prisma:push`，会通过
> `apps/api/scripts/with-db.mjs` 将 `DATABASE_URL` 注入为 `$OTEAM_HOME/oteam.db`。
> 数据库路径由代码推导，`.env` 中不含 `DATABASE_URL`，因此请勿直接运行
> `prisma db push`（例如 `pnpm --filter @oteam/api exec prisma db push`），否则会报
> `P1012: Environment variable not found: DATABASE_URL`。

### 局域网访问

前端监听 `0.0.0.0:5080`、后端监听 `0.0.0.0:5081`，同一局域网内的设备可直接访问：

```text
http://<本机局域网IP>:5080
```

浏览器会自动使用当前页面主机名的 `5081` 端口访问 API 与 WebSocket（可通过
`NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL` 覆盖）。API 的 CORS 默认允许本机及
`10.*` / `172.16-31.*` / `192.168.*` 私网主机在 `5080` 端口的来源；如需额外来源，
修改 `apps/api/.env` 的 `WEB_ORIGIN`。

## 默认 Agent 与适配器

| slug | adapter | 说明 |
|------|---------|------|
| `codex` | `cli` | 通过 `codex --json` 子进程调用 |
| `opencode` | `cli` | 通过 `opencode` 子进程调用 |
| `pi` | `pi` | 通过 `@earendil-works/pi-coding-agent` SDK 调用 |

CLI agent 需要在运行后端的机器上安装对应命令，且具备相应鉴权（如 `CODEBOX`/`OPENAI_API_KEY` 等环境变量）。Pi agent 通过 `apps/api/src/agents/adapters/pi/pi-sdk.client.ts` 动态加载 `@earendil-works/pi-coding-agent`，优先使用 `PI_SDK_PATH` 环境变量或已安装的 `pi` 命令定位 SDK。适配器接口见 `apps/api/src/agents/adapters/agent-adapter.ts`，可在此扩展 HTTP / MCP 等接入方式。

## 技能（Skills）

技能是一组可复用的任务指令，遵循 [Agent Skills](https://agentskills.io/specification) 标准（目录 + `SKILL.md`）。点击左侧导航「技能」会在**聊天内容区**打开技能库（左侧导航常驻、地址栏同步为 `/skills`），包含技能列表与技能详情，分三个标签页；`/skills` 可直接访问/刷新，按 Esc、点击会话或浏览器后退会回到 `/chat`：

- **技能市场**：顶部右侧提供来源选择框（SkillHub.cn / skills.sh）——默认按界面语言选择：中文默认 [SkillHub.cn](https://skillhub.cn)（腾讯云维护的 ClawHub 国内镜像），其他语言默认 [skills.sh](https://skills.sh)（Vercel Agent Skills Directory），可随时手动切换；**SkillHub.cn 支持 13 个一级分类筛选**（全部 / 办公效率 / 内容创作 / 开发编程 / 数据分析等，可与关键词搜索组合），skills.sh 无分类；支持搜索、**排序标签**（最近更新 / 下载量 / 星标 / 安装量 / 综合评分，样式与分类一致）；列表每页 30 条、**滚动到 75% 自动加载下一页**（无限滚动），**总条数显示在「技能市场」标签上**（超过 1000 用 K 为单位、保留一位小数、四舍五入）；市场卡片**右下角显示下载次数**（为 0 时只显示下载图标），鼠标悬停卡片即变成黑色「下载图标 + 安装」按钮，安装后自动落盘并标记「已安装」。
- **团队技能**：任何团队成员安装过的技能都会出现在这里（私有自定义技能除外），展示安装人数与已安装同事的头像；可直接查看详情并为自安装一份。
- **我的**：我安装/创建的所有技能，支持新建、编辑、删除、分享给同事、我的智能体预设、全局发布，以及复制技能指令。
- **详情**：在内容区切换为详情视图（顶部仅保留「返回技能列表」，不重复显示标题），布局参照 SkillHub：左侧为名称/描述/标签与 `SKILL.md` 内容预览，右侧为安装卡片（市场/团队技能展示来源、作者、安装量与安装按钮）。地址栏同步为详情路由——市场技能为 `/skills/skillhub/<owner>/<slug>`（如 `/skills/skillhub/ake/dev-god`，skills.sh 同理），我的技能为 `/skills/mine/<id>`，可直接访问/刷新/前进后退；浏览器标题显示「技能名称 - oteam」，列表页为「技能 - oteam」；我的技能展示完整管理操作（编辑/删除/分享/智能体预设/全局发布/在聊天中使用）；按 Esc 或点击左侧会话可回到聊天。
- **安装与使用**：技能统一安装到每用户主目录 `$OTEAM_USER_HOME/.skills/<slug>/`（即 `$OTEAM_HOME/<userId>/.skills/<slug>/`，`OTEAM_HOME` 可整体重定向），落盘为**完整技能包**（`SKILL.md` + scripts/references 等辅助文件）；目录名只保留技能名，不带作者/版本号，同名自动加 `-2` 后缀。技能同时在 `Skill` 表登记（市场技能用 `source+catalogId` 记录远程身份，支持团队聚合）；数据库仍是指令的唯一事实源——每轮对话从 DB 重建内容，编辑技能会同步重写磁盘 `SKILL.md`。旧版 `$OTEAM_HOME/skills/` 下的技能在后端启动时自动迁移到新目录。每个技能可启用给多个 agent——①「我的智能体预设」只对当前用户生效；②「全局发布」对该 agent 的所有使用者生效（要求团队可见，由所有者或管理员操作）。聊天输入框旁的选择器可针对本轮临时勾选技能，随 `ChatRequest.skillIds` 发送。新建技能默认上传 `.zip` 技能包：后端按 Agent Skills 规范严格校验（包根 `SKILL.md`、frontmatter `name`/`description` 必填、name 为 kebab-case ≤64 字符、描述 ≤1024、指令 ≤35565 字符/140KiB、zip ≤8MiB、解压 ≤25MiB/1000 文件、拒绝路径穿越），解析后预填表单供确认修改，也可切换手动表单填写。
- **Agent 集成**：pi 适配器通过 `DefaultResourceLoader.additionalSkillPaths` 原生加载技能（系统提示中展示 name/description，模型按需读取 `SKILL.md`）；CLI 适配器（codex/opencode）通过提示词注入技能指令。若 pi SDK 不支持资源加载器则自动降级为提示词注入。

远程市场为服务端代理抓取（SkillHub API / skills.sh），带 5–10 分钟内存缓存、10s 超时与 2MB/8MB 大小上限，只访问固定白名单域名。**市场安装拉取完整技能包**：SkillHub 走官方下载接口获取最新版本 zip 并安全解压（压缩包 ≤8MiB，解压后 ≤25MiB / 1000 文件，拒绝路径穿越条目）；skills.sh 在后端机器上执行 `npx skills add <owner>/<repo> --skill <id>`（需 Node ≥22.20 与 git，失败直接报错、不回退 HTTP）；团队安装复制同事的完整包目录（源目录缺失时回退仅 `SKILL.md`）。**skills.sh 官方 API**（`https://www.skills.sh/docs/api`，需要 Vercel OIDC token）通过 `SKILLS_SH_API_TOKEN` 或 `VERCEL_OIDC_TOKEN` 环境变量启用：配置后英文市场使用官方 `/api/v1/skills`（列表/搜索/详情与 `SKILL.md` 快照），未配置或 API 不可用时自动回退到公开搜索/榜单 + GitHub raw。相关数据表：`Skill`、`SkillShare`、`AgentSkillBinding`（个人预设）、`AgentSkill`（全局发布）。升级后需重新执行 `pnpm db:push`（仅新增表）。

## 连接 skills.sh 市场（可选）

oteam 的英文技能市场（skills.sh）需要一把由 `oteam.ai` 颁发的 key。项目方已内置公开的
GitHub OAuth App Client ID，部署后一条命令即可领取（Device Flow；`oteam.ai` 只保存 key 的哈希，
可随时吊销/轮换）：

```bash
pnpm skills:connect
```

终端会显示 `https://github.com/login/device` 和一个 8 位代码；在浏览器输入并授权后，
脚本会调用 `https://oteam.ai/skills-sh/v1/register`，把返回的 key 自动写入 `apps/api/.env`
（`SKILLS_SH_API_BASE` / `SKILLS_SH_API_TOKEN`，文件权限 0600）。重启 `pnpm dev` 即可使用。

已经配置了 GitHub token 的部署可以跳过 Device Flow：

```bash
GITHUB_TOKEN=<your-github-token> pnpm skills:connect
```

`pnpm skills:connect` 只写入本地 env；同一个 GitHub 账号重复运行会自动**轮换**旧 key。
没有 GitHub 账号时仍可手动填写管理员发放的 `SKILLS_SH_API_TOKEN`。
如需使用自己的 OAuth App，可设置 `GITHUB_OAUTH_CLIENT_ID` 覆盖默认值。

## 主要 API

- `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`、`POST /api/auth/logout`
- `GET /api/agents`、`POST /api/agents`
- `GET /api/conversations`、`POST /api/conversations`、`GET /api/conversations/:id`
- `POST /api/chat/stream`（SSE，鉴权后调用；前端经 `/api/chat` 由 Vercel AI SDK 流式代理）
- 技能：`GET /api/skills/market`、`GET /api/skills/market/detail`、`POST /api/skills/market/install`、`GET /api/skills/team`、`GET /api/skills/team/detail`、`POST /api/skills/team/install`、`GET /api/skills/catalog`、`POST /api/skills/catalog/:id/install`、`GET /api/skills?scope=all|mine|shared`、`POST /api/skills`、`GET/PATCH/DELETE /api/skills/:id`、`PUT /api/skills/:id/shares`、`PUT /api/skills/:id/agents`（个人预设）、`PUT /api/skills/:id/publish`（全局发布）、`GET /api/skills/colleagues`
- WebSocket：`/ws`，房间 `conversation:<id>`，事件 `chat:event`

## 架构决策（默认假设）

- **Agent 接入**：`AgentGateway`（`apps/api/src/agents/gateway/agent-gateway.ts`）作为 Web UI 与各 agent 之间的连接层，统一治理并适配不同 SDK；每个 agent 对应一个 `AgentAdapter` 实现。当前提供 `cli` 与 `pi`（Pi SDK），预留 HTTP/MCP。
- **认证**：本地邮箱/密码（bcrypt）+ 服务端不透明会话令牌（sha256 存储哈希），支持 Bearer 头或 `oteam_session` Cookie，便于后续替换为 SSO。
- **实时通信**：SSE 用于 token 流式输出，WebSocket 用于任务状态/广播。
- **数据库**：SQLite 单文件，位于数据目录 `$OTEAM_HOME/oteam.db`（默认 `~/.oteam`，Windows 为 `%USERPROFILE%\.oteam`，可用 `OTEAM_HOME` 环境变量重定向），适合单机部署与本地开发。
- **本地化**：前端通过轻量 i18n 提供中/英双语与语言切换；API 按请求的 `Accept-Language` 头返回对应语言的消息。

## 安全与多用户隔离

oteam 面向互不信任的多用户部署，agent 工具默认在 **bubblewrap 沙箱**内执行（Linux）：

- **沙箱边界**：每个会话只挂载该用户的 `$OTEAM_HOME/<userId>`（在沙箱内呈现为 `/workspace`，`HOME`/`~` 指向它）与私有 tmpfs `/tmp`；宿主 `/etc`、其他用户目录、`$OTEAM_HOME/.runtime`（含 provider key 的 models.json）均不可见。网络默认放开（`OTEAM_AGENT_NETWORK=off` 可关闭）。Pi 进程与模型密钥留在宿主，工具经 JSONL RPC 进沙箱执行。
- **后端可切换**：`OTEAM_SANDBOX_BACKEND=bwrap|docker|host`。`docker` 在锁定容器内运行同一套 RPC 工具进程（`--cap-drop ALL`、只读根文件系统、私有 `/tmp`、网络可关），镜像默认 `oteamai/oteamos`（`OTEAM_SANDBOX_DOCKER_IMAGE`/`OTEAM_SANDBOX_DOCKER_BIN` 可覆盖），需本地已拉取镜像（`docker pull oteamai/oteamos`），跨平台可用。`host` 为开发直连后端，走同一套路径校验/环境白名单/限额，但**不是安全边界**；`OTEAM_SANDBOX=required`（默认）下沙箱不可用时直接拒绝执行（fail closed），`auto`/`off` 仅用于开发并打醒目告警。非 Linux 平台（macOS/Windows/BSD）忽略沙箱模式，直接以 host 后端运行（仅单用户开发；docker 后端除外）。
- **权限上限**：`OTEAM_MAX_PERMISSION`（默认 `workspace-write`）限制 composer 可选权限；`danger-full-access` 也只是沙箱内完全权限，不等于宿主权限。实际生效权限经 `meta.permission` 回传。
- **环境白名单**：agent 子进程环境从零构造（PATH/HOME/TMPDIR/LANG/LC_ALL/TERM/USER/LOGNAME/SHELL），宿主密钥（`DATABASE_URL`、`*_KEY/*_TOKEN/*_SECRET` 等）一律不传入。
- **宿主侧纵深防御**：文件接口/上传/技能写入经 realpath + 软链接拒绝校验；启动时 umask 077、数据目录 0700、数据库 0600；provider key 仅管理员可见明文。
- **CLI agent 默认禁用**（`OTEAM_ALLOW_CLI_AGENTS=0`）；创建 agent 需管理员；CLI 命令白名单 codex/opencode，带超时与输出上限。

部署前置条件：Linux + 可用的 `bwrap`（unprivileged userns 开启）+ 一个能在沙箱内运行的 node（系统库链接，非 linuxbrew；可用 `OTEAM_SANDBOX_NODE` 指定）；或改用 docker 后端（Docker daemon + 本地镜像 `oteamai/oteamos`）。验证：`pnpm --filter @oteam/api build && pnpm --filter @oteam/api verify:isolation`（docker 后端加 `--backend=docker`）。完整审计与路线见 [docs/security-isolation.md](docs/security-isolation.md)。

残留风险：Pi 进程仍在宿主（禁扩展加载是前提）；provider key 在 DB 中明文（0600 缓解，后续加密）；沙箱 uid 与宿主相同（后续每用户 uid）。

## 已知限制 / 后续方向

- 历史会话目前加载为新会话顶部的静态消息，尚未完全并入 `useChat` 的流式状态。
- WebSocket 连接尚未做 token 鉴权，生产环境需在握手阶段校验。
- CLI 适配器已有超时/输出上限/命令白名单，流式 JSON 解析仍需按具体 agent 的输出协议细化；CLI 的沙箱包装（bwrap 内运行 codex/opencode）单独验证中，默认禁用。
- 技能指令以数据库为准：市场安装与多文件技能包（scripts/references/assets）已支持，暂不支持任意 URL 导入、版本升级与审核流；技能内的命令执行在 agent 沙箱与权限模式内进行。
- 聊天界面当前没有 agent 切换器（默认使用 pi）；技能与 agent 的绑定/发布对任何被使用的 agent 生效，切换到 codex/opencode 需通过 API 或后续新增的 agent 选择器。
