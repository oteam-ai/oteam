# oteam

English · [中文](./README.md)

A multi-user, multi-agent AI workspace that integrates agents such as pi, codex, and opencode. Frontend: Next.js + Vercel AI SDK. Backend: NestJS. Storage: SQLite.

## Tech Stack

- **Frontend**: Next.js (App Router) · React · Tailwind CSS v4 · shadcn/ui-style components · Vercel AI SDK (`ai` + `@ai-sdk/react`) · socket.io-client
- **Backend**: NestJS · Prisma + SQLite · SSE streaming · socket.io WebSocket gateway
- **Repo**: pnpm workspaces + Turborepo monorepo

## Project Layout

```
oteam/
├── apps/
│   ├── api/          # NestJS backend
│   │   ├── prisma/schema.prisma
│   │   └── src/
│   │       ├── auth/         # authentication (session tokens)
│   │       ├── agents/       # agent management + AgentGateway + adapters (cli / pi)
│   │       ├── conversations/# conversations and messages
│   │       └── chat/         # SSE streaming + WebSocket gateway
│   └── web/          # Next.js frontend
│       └── src/
│           ├── app/          # pages + /api/chat streaming proxy
│           ├── components/   # ui / chat components
│           └── lib/          # api client, agent model provider, etc.
└── packages/shared/  # shared types between frontend and backend
```

## Requirements

- Node.js >= 20 (22+ recommended)
- pnpm >= 9
- Access to the npm registry

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Initialize the database (generate the Prisma client and create tables)
cp apps/api/.env.example apps/api/.env
pnpm --filter @oteam/api exec prisma generate
pnpm --filter @oteam/api prisma:push

# 3. Configure the frontend environment
cp apps/web/.env.example apps/web/.env.local

# 4. Start frontend and backend together (api: 5081, web: 5080, both bound to 0.0.0.0)
pnpm dev
```

On first backend startup, `AgentsService` seeds three default agents: `codex`, `opencode`, and `pi`.

### LAN access

The web app listens on `0.0.0.0:5080` and the API on `0.0.0.0:5081`, so other devices on
the same LAN can open:

```text
http://<host-LAN-IP>:5080
```

The browser derives the API/WebSocket origin from the current hostname on port `5081`
(override with `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL`). API CORS allows localhost
plus `10.*` / `172.16-31.*` / `192.168.*` origins on web port `5080`; add extra origins
through `WEB_ORIGIN` in `apps/api/.env`.

## Default Agents and Adapters

| slug | adapter | Description |
|------|---------|-------------|
| `codex` | `cli` | Invoked via the `codex --json` subprocess |
| `opencode` | `cli` | Invoked via the `opencode` subprocess |
| `pi` | `pi` | Invoked via the `@earendil-works/pi-coding-agent` SDK |

CLI agents require the corresponding command to be installed on the backend machine, together with the required credentials (e.g. `CODEBOX` / `OPENAI_API_KEY` environment variables). The Pi agent loads `@earendil-works/pi-coding-agent` dynamically through `apps/api/src/agents/adapters/pi/pi-sdk.client.ts`, preferring the `PI_SDK_PATH` environment variable or the installed `pi` command to locate the SDK. The adapter contract lives in `apps/api/src/agents/adapters/agent-adapter.ts`, where HTTP / MCP and other integrations can be added.

## Main API

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- `GET /api/agents`, `POST /api/agents`
- `GET /api/conversations`, `POST /api/conversations`, `GET /api/conversations/:id`
- `POST /api/chat/stream` (SSE, authenticated; the frontend proxies through `/api/chat` with the Vercel AI SDK)
- WebSocket: `/ws`, room `conversation:<id>`, event `chat:event`

## Architecture Decisions (Current Assumptions)

- **Agent integration**: `AgentGateway` (`apps/api/src/agents/gateway/agent-gateway.ts`) is the connection layer between the Web UI and the individual agents, governing unified adaptation across different SDKs; each agent maps to one `AgentAdapter` implementation. Currently `cli` and `pi` (Pi SDK) are provided, with HTTP/MCP reserved.
- **Authentication**: local email/password (bcrypt) + opaque server-side session tokens (sha256 hashes stored), accepted via a Bearer header or the `oteam_session` cookie, so it can be swapped for SSO later.
- **Real-time**: SSE for token streaming, WebSocket for task status/broadcasts.
- **Database**: a single SQLite file at `$OTEAM_HOME/oteam.db` (defaults to `~/.oteam`, or `%USERPROFILE%\.oteam` on Windows; override with the `OTEAM_HOME` environment variable), suitable for single-machine deployment and local development.
- **Localization**: the UI is bilingual (Chinese/English) via a lightweight frontend i18n provider; API messages are localized per request using the `Accept-Language` header.

## Known Limitations / Next Steps

- Conversation history currently loads as static messages at the top of a new chat and is not yet fully merged into the `useChat` streaming state.
- The WebSocket connection does not yet authenticate tokens; production should validate at the handshake stage.
- The CLI adapter does not yet implement timeout/cancellation/streaming JSON parsing and should be refined per each agent's output protocol.
