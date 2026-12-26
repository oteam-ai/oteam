# oteam

[English](./README.md) · 中文

**为企业团队协作而生的企业级 Agent。多用户、多 Agent。**

oteam 是一个可自托管的 AI 工作台，让整个团队与 AI Agent（pi、codex、opencode）并肩工作——配置、技能、MCP 服务与知识库全团队共享，数据按用户隔离。

## 快捷安装

需要 Node.js >= 20。

```bash
npx -y @oteam-ai/oteam
```

首次运行会自动安装依赖、生成 Prisma client 并初始化数据库，完成后打开 `http://localhost:5080`。同时会在 `~/.oteam/bin` 创建 `oteam` 命令并加入 shell PATH（zsh/bash）——新开终端或 `source ~/.zshrc` 后即可直接使用。

**常用命令：**

| 命令 | 说明 |
| --- | --- |
| `oteam start` | 前台启动（不带命令时的默认行为） |
| `oteam daemon` | 后台常驻运行，关闭终端仍继续；日志在 `~/.oteam/logs/oteam.log` |
| `oteam stop` | 停止前台或后台实例 |
| `oteam status` | 查看运行状态、URL、PID、数据目录与沙箱配置 |
| `oteam update` | 升级到 npm 最新版并刷新 `oteam` 命令 |
| `oteam doctor` | 检查 Node、数据库、沙箱与端口 |
| `oteam --version` | 显示 CLI 版本 |

- `--port <端口>` —— Web 端口（默认 5080；API 固定 5081）；`--no-open` —— 不自动打开浏览器
- `--lang <zh|en>` —— CLI 语言；也可用 `OTEAM_LANG`（环境变量或 `~/.oteam/oteam.env`）。默认按 shell locale（`LANG`/`LC_*`）自动检测，无法识别时回退英文
- 所有数据保存在 `~/.oteam`（可用 `OTEAM_HOME` 重定向）

## 源码安装

需要 Node.js >= 20（推荐 22+）与 pnpm >= 9。

```bash
# 1. 克隆项目
git clone https://github.com/oteam-ai/oteam.git
cd oteam

# 2. 安装依赖
pnpm install

# 3. 初始化数据库
cp apps/api/.env.example apps/api/.env
pnpm db:push

# 4. 配置前端环境
cp apps/web/.env.example apps/web/.env.local

# 5. 同时启动前后端（web: 5080，api: 5081）
pnpm dev
```

前后端均绑定 `0.0.0.0`，同一局域网内的设备可直接访问 `http://<本机局域网IP>:5080`。技术栈为 pnpm + Turborepo monorepo：前端 Next.js + Vercel AI SDK，后端 NestJS + Prisma/SQLite。

## 功能介绍

### 多用户、多 Agent

- 自托管账号体系，邮箱密码登录——第一个注册的用户成为管理员，并可管理其他成员。
- 内置三种 Agent：pi（Pi SDK）、codex 与 opencode（CLI）。`AgentGateway` 与 `AgentAdapter` 接口让更多接入方式可插拔扩展。
- 每位同事用自己的 Agent 对话；会话与文件按用户隔离。

### ACP 智能体（Beta）

- 通过 [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) 接入本机外部编码智能体，直接复用已有订阅登录态，无需单独配置 API Key。
- 内置 **Antigravity (`agy`)**、**Claude Code** 与 **Codex** 三个预设（默认关闭，需管理员在 **设置 → ACP 智能体** 中手动开启），并支持自定义添加本地 ACP CLI（如 QoderCN、OpenCode、Goose 等）。
- 支持外部 CLI 登录授权、凭据作用域切换（复用本机 / 按用户隔离）、统一三栏选择器中动态发现模型与思考深度（Thinking Level / Reasoning Effort），以及工具权限审批。
- *Beta 说明*：ACP 智能体目前以宿主机本地子进程方式运行（尚未套用 `bwrap`/Docker 工具沙箱），建议用于本机或可信内网团队场景。

### 统一配置，团队共享

- 管理员统一配置 OpenAI 兼容的模型供应商，API 密钥留在服务端，成员直接使用模型而看不到密钥。
- 技能、MCP 服务与知识库可发布到团队，对所有成员即时可见。
- 单一自包含数据目录（`~/.oteam`），一台机器承载整个团队的使用。

### 用量与配额

- 每一轮对话都会按用户、供应商与模型记录输入、输出与缓存命中的 token。
- 管理员可查看每个成员的用量：汇总卡片、按天（今天/昨天按小时）的堆叠柱状图、配额进度，并可按成员、供应商与模型筛选。
- 普通成员只能查看自己的用量。
- 管理员可为每个成员设置每月 token 配额（留空为不限）；用尽后新的对话回合会被拒绝，进行中的回合正常完成。

### 技能

- 技能遵循 [Agent Skills](https://agentskills.io/specification) 标准——包含 `SKILL.md`、脚本与参考资料在内的完整技能包。
- 内置技能市场支持两个来源：SkillHub.cn（13 个分类）与 skills.sh，可搜索、排序并查看下载量。
- 「团队技能」页展示同事安装过的技能（附安装者头像），一键安装同款。
- 支持上传经规范严格校验的 `.zip` 技能包；分享给同事；按 Agent 绑定（个人预设）或全局发布；在输入框旁按轮勾选技能。
- pi 适配器原生加载技能；CLI Agent 通过提示词注入使用技能。

### MCP

- 内置离线 MCP 市场（7 个分类），并支持管理员发布团队服务。
- 安装时填写凭据（环境变量或 HTTP Header），密钥对其他成员打码显示。
- 连接测试会快照服务器的工具清单；可按工具启用或禁用。
- 服务可保持私有、团队共享，或从同事处复制一份；stdio 服务在沙箱内运行。
- Agent 侧以 `mcp__<server>__<tool>` 的形式使用 MCP 工具。

### 知识库

- 上传 PDF、Office 文档、Markdown、文本与源代码文件（不超过 50 MB）——按哈希去重并自动转换。
- PageIndex 在本地建立索引；回答会附带针对当前问题的引用来源。
- 每个知识库可单独选择索引与检索模型（OpenAI 兼容）；知识库可私有、团队可见或分享给指定同事。
- 可按 Agent 预设知识库，并在对话中按需选择。

### 沙箱

- 未指定后端时默认为 `bwrap`。Linux 使用 bubblewrap。macOS 与 Windows 若未选择 Docker，则使用 host：工具在宿主进程中直接执行，不是隔离边界，并忽略 `OTEAM_SANDBOX`。
- bubblewrap 只在 Linux 上可用。Docker 可在 Linux、macOS 与 Windows 上通过 `OTEAM_SANDBOX_BACKEND=docker` 选用；本机 Docker 需可用，且镜像已在本地。
- bwrap 与 Docker 只把该用户的主目录挂到 `/workspace`，并提供私有 `/tmp`。
- `OTEAM_SANDBOX` 未设置或取值无效时，API 按 `required` 处理。Linux 上预检失败，或后端为 host，会拒绝执行，不回退到宿主。已选择 Docker 时，任何平台预检失败也同样拒绝。
- 用 `oteam` 启动时，若 `OTEAM_SANDBOX` 仍为空，会设成 `auto`；首次写出的 `oteam.env` 也是 `OTEAM_SANDBOX=auto`。`auto` 在 Linux（或已选 Docker）上预检失败时改用 host。`off` 始终使用 host。

## 社区

加入 oteam 的 Discord 社区——提问、求助、看大家在做什么：https://discord.gg/mm5Mmpm4M

## Star 项目

如果 oteam 帮助了你的团队，欢迎点一个 Star——这会让更多人发现它。

[![GitHub stars](https://img.shields.io/github/stars/oteam-ai/oteam?style=social)](https://github.com/oteam-ai/oteam)

仓库：[github.com/oteam-ai/oteam](https://github.com/oteam-ai/oteam) · MIT License
