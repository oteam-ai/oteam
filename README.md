# oteam

[English](./README.en.md) · 中文

多用户、多智能体（pi / codex / opencode 等）集成的 AI 工作台。前端 Next.js + Vercel AI SDK，后端 NestJS，SQLite 存储。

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
│   │       ├── conversations/# 会话与消息
│   │       └── chat/         # SSE 流式 + WebSocket 网关
│   └── web/          # Next.js 前端
│       └── src/
│           ├── app/          # 页面 + /api/chat 流式代理
│           ├── components/   # ui / chat 组件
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

## 主要 API

- `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`、`POST /api/auth/logout`
- `GET /api/agents`、`POST /api/agents`
- `GET /api/conversations`、`POST /api/conversations`、`GET /api/conversations/:id`
- `POST /api/chat/stream`（SSE，鉴权后调用；前端经 `/api/chat` 由 Vercel AI SDK 流式代理）
- WebSocket：`/ws`，房间 `conversation:<id>`，事件 `chat:event`

## 架构决策（默认假设）

- **Agent 接入**：`AgentGateway`（`apps/api/src/agents/gateway/agent-gateway.ts`）作为 Web UI 与各 agent 之间的连接层，统一治理并适配不同 SDK；每个 agent 对应一个 `AgentAdapter` 实现。当前提供 `cli` 与 `pi`（Pi SDK），预留 HTTP/MCP。
- **认证**：本地邮箱/密码（bcrypt）+ 服务端不透明会话令牌（sha256 存储哈希），支持 Bearer 头或 `oteam_session` Cookie，便于后续替换为 SSO。
- **实时通信**：SSE 用于 token 流式输出，WebSocket 用于任务状态/广播。
- **数据库**：SQLite 单文件，位于数据目录 `$OTEAM_HOME/oteam.db`（默认 `~/.oteam`，Windows 为 `%USERPROFILE%\.oteam`，可用 `OTEAM_HOME` 环境变量重定向），适合单机部署与本地开发。
- **本地化**：前端通过轻量 i18n 提供中/英双语与语言切换；API 按请求的 `Accept-Language` 头返回对应语言的消息。

## 已知限制 / 后续方向

- 历史会话目前加载为新会话顶部的静态消息，尚未完全并入 `useChat` 的流式状态。
- WebSocket 连接尚未做 token 鉴权，生产环境需在握手阶段校验。
- CLI 适配器未做超时/取消/流式 JSON 解析，需按具体 agent 的输出协议细化。
