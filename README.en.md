# oteam

English · [中文](./README.md)

A multi-user, multi-agent AI workspace that integrates agents such as pi, codex, and opencode. Frontend: Next.js + Vercel AI SDK. Backend: NestJS. Storage: SQLite.

## Run with npx

No clone required; Node.js >= 20:

```bash
npx -y @oteam-ai/oteam
```

> npm rejects the unscoped `oteam` name due to its similarity policy, so the scoped package is used; the installed command is still `oteam`.

The first run installs dependencies, generates the Prisma client and initializes the database (network required), then opens `http://localhost:5080`.

- `--port <port>`: web port (default 5080; API stays on 5081); `--no-open`: do not open the browser
- `oteam doctor`: check Node, database, sandbox, ports, etc.
- Upgrade: `npx -y @oteam-ai/oteam@latest`
- Persistent command: the first run creates `~/.oteam/bin/oteam` and adds it to your shell PATH (zsh/bash); open a new terminal or `source ~/.zshrc` to run `oteam` directly. Set `OTEAM_NO_COMMAND_SETUP=1` to disable.

Commands:

| Command | Description |
| --- | --- |
| `oteam` / `oteam start` | Start in the foreground (default) |
| `oteam daemon` | Run in the background and keep running after the terminal closes; logs in `~/.oteam/logs/oteam.log` |
| `oteam stop` | Stop the foreground or background instance |
| `oteam status` | Show status, URLs, PIDs, data dir and sandbox config |
| `oteam init` | Initialize data, config and database, then exit |
| `oteam update` | Upgrade to the latest npm version and refresh the `oteam` command |
| `oteam doctor` | Check the runtime environment |

Data lives in `$OTEAM_HOME` (default `~/.oteam`); runtime config can be written to `~/.oteam/oteam.env` (a template is created on first run). npx runs default to `OTEAM_SANDBOX=auto`: agent tools fall back to the host backend with a warning when bubblewrap/docker is missing. For multi-user deployments install bubblewrap and set `OTEAM_SANDBOX=required`. PageIndex document indexing needs a Python runtime that is not bundled; point `OTEAM_PAGEINDEX_PYTHON` at an existing one. See [docs/release.md](docs/release.md) for the publishing flow.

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
│   │       ├── skills/       # skills: built-in catalog, install, sharing, per-turn activation
│   │       ├── conversations/# conversations and messages
│   │       └── chat/         # SSE streaming + WebSocket gateway
│   └── web/          # Next.js frontend
│       └── src/
│           ├── app/          # pages + /api/chat streaming proxy
│           ├── components/   # ui / chat / skills components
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

## Skills

Skills are reusable task instructions that follow the [Agent Skills](https://agentskills.io/specification) standard (a directory with `SKILL.md`). Clicking Skills in the left navigation opens the skill library **inside the chat content block** (the left navigation stays visible and the address bar updates to `/skills`), with list and detail views split into three tabs. `/skills` can be opened or refreshed directly; pressing Esc, selecting a conversation or using the browser Back button returns to `/chat`:

- **Skill market**: a source selector in the top-right corner switches between [SkillHub.cn](https://skillhub.cn) (Tencent's ClawHub mirror) and [skills.sh](https://skills.sh) (Vercel's Agent Skills directory). The default follows the UI language — Chinese defaults to SkillHub.cn, any other language defaults to skills.sh — and can be changed at any time. **SkillHub.cn supports 13 first-level category filters** (All, Office Efficiency, Content Creation, Development, Data Analysis, …) that combine with keyword search; skills.sh has no categories. Search and **sort pills** (last updated / downloads / stars / installs / best match, styled like the category filters); the list loads 30 cards per page and **automatically fetches the next page at 75% scroll** (infinite scroll), with the **total count shown on the "Skill market" tab** (values over 1000 use K with one rounded decimal); each market card shows its download count in the **bottom-right** corner (icon only when the count is zero) and turns it into a black "download icon + Install" button on hover; installed entries are marked and written to disk.
- **Team skills**: every skill installed by a team member appears here (private custom skills excluded) with installer avatars and installation counts; open the detail page and install your own copy.
- **Mine**: everything I installed or authored, with create, edit, delete, share with colleagues, personal agent presets, global publication and content copy.
- **Detail**: the content block switches to a detail view whose top bar keeps only the back link (no duplicated title). The layout follows SkillHub: the left column shows the name, description, tags and the rendered `SKILL.md`; the right column holds the install card (source, author, installs and the install button for market/team skills). The address bar mirrors the detail route — market skills use `/skills/skillhub/<owner>/<slug>` (e.g. `/skills/skillhub/ake/dev-god`, likewise for skills.sh) and your own skills use `/skills/mine/<id>`; all can be opened, refreshed and traversed with back/forward directly. The browser title shows "skill name - oteam" on details and "Skills - oteam" on the list; your own skills expose the full management actions (edit/delete/share/agent presets/global publish/use in chat). Press Esc or click a conversation in the left navigation to return to chat.
- **Install & use**: skills are installed as **complete packages** (`SKILL.md` plus auxiliary files such as scripts/references) under `$OTEAM_USER_HOME/.skills/<slug>/` — the per-user home `$OTEAM_HOME/<userId>/.skills/<slug>/`, redirected wholesale by `OTEAM_HOME`. Directory names keep only the skill name — no author/version segments — and same-name collisions get a `-2` suffix. Installs are recorded in the `Skill` table (market skills keep their remote identity in `source` + `catalogId` so installs can be grouped per team); the database remains the source of truth for instructions — every turn rebuilds content from the DB and editing a skill rewrites the canonical `SKILL.md` on disk. Skills from older versions under `$OTEAM_HOME/skills/` are migrated to the new root automatically on backend startup. Each skill can be enabled for several agents — ① a personal agent preset only affects the current user; ② a global publication affects every user of that agent (requires team visibility; performed by the owner or an admin). A composer picker can also select skills for a single turn and sends them as `ChatRequest.skillIds`. Creation defaults to uploading a `.zip` skill package: the backend strictly validates it against the Agent Skills spec (root `SKILL.md`, required `name`/`description` frontmatter, kebab-case name ≤64 chars, description ≤1024, instructions ≤35565 chars/140KiB, zip ≤8MiB, ≤25MiB uncompressed / 1000 files, path traversal rejected), then prefills the form for review and editing; a manual form remains available.
- **Agent integration**: the pi adapter loads skills natively through `DefaultResourceLoader.additionalSkillPaths` (the name/description appear in the system prompt and the model reads `SKILL.md` on demand); CLI adapters (codex/opencode) receive the instructions through prompt injection. If the pi SDK lacks resource-loader support the adapter falls back to prompt injection.

The remote market is fetched server-side (SkillHub API / skills.sh) with a 5–10 minute in-memory cache, 10s timeouts, 2MB/8MB response caps, and a fixed host allowlist. **Market installs fetch the full skill package**: SkillHub downloads the latest version zip through its official download API and extracts it safely (≤8MiB archive, ≤25MiB / 1000 files uncompressed, path-traversal entries rejected); skills.sh runs `npx skills add <owner>/<repo> --skill <id>` on the backend machine (requires Node ≥22.20 and git; failures surface as errors with no HTTP fallback); team installs copy the colleague's full package directory (falling back to `SKILL.md` only when the source directory is missing). The **official skills.sh API** (https://www.skills.sh/docs/api, requires a Vercel OIDC token) is enabled with the `SKILLS_SH_API_TOKEN` or `VERCEL_OIDC_TOKEN` environment variable: with a token the English market uses the official `/api/v1/skills` list/search/detail (including the `SKILL.md` snapshot); without a token (or when the API is unavailable) it falls back to the public search/leaderboard + GitHub raw. Related tables: `Skill`, `SkillShare`, `AgentSkillBinding` (personal preset), `AgentSkill` (global publication). Run `pnpm db:push` after upgrading (additive tables only).

## Main API

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- `GET /api/agents`, `POST /api/agents`
- `GET /api/conversations`, `POST /api/conversations`, `GET /api/conversations/:id`
- `POST /api/chat/stream` (SSE, authenticated; the frontend proxies through `/api/chat` with the Vercel AI SDK)
- Skills: `GET /api/skills/market`, `GET /api/skills/market/detail`, `POST /api/skills/market/install`, `GET /api/skills/team`, `GET /api/skills/team/detail`, `POST /api/skills/team/install`, `GET /api/skills/catalog`, `POST /api/skills/catalog/:id/install`, `GET /api/skills?scope=all|mine|shared`, `POST /api/skills`, `GET/PATCH/DELETE /api/skills/:id`, `PUT /api/skills/:id/shares`, `PUT /api/skills/:id/agents` (personal preset), `PUT /api/skills/:id/publish` (global publication), `GET /api/skills/colleagues`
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
- Skill instructions are DB-backed: market installs and multi-file skill bundles (scripts/references/assets) are supported; arbitrary URL imports, version upgrades and review workflows are out of scope. Commands requested by a skill still run under the agent's existing permission mode and approval gate.
- The chat UI currently has no agent switcher (it defaults to pi); skill bindings/publications apply to whichever agent a conversation uses, and switching to codex/opencode requires the API or a future agent selector.
