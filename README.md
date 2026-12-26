**中文：** oteam 是可自托管的多 Agent 工作台：技能、MCP 服务与知识库全团队共享，会话与文件按用户隔离。安装需要 Node.js >= 20，运行 `npx -y @oteam-ai/oteam`，然后打开 http://localhost:5080。详见 [快捷安装](./README.zh-CN.md#快捷安装)。

未指定沙箱后端时默认为 `bwrap`。Linux 使用 bubblewrap。macOS 与 Windows 若未选择 Docker，则使用 host：工具在宿主进程中直接执行，不是隔离边界。bubblewrap 只在 Linux 上可用；Docker 可在 Linux、macOS 与 Windows 上通过 `OTEAM_SANDBOX_BACKEND=docker` 选用。

# oteam

English · [中文](./README.zh-CN.md)

**Enterprise agents built for teamwork. Multi-user & Multi-agent.**

oteam is a self-hosted AI workspace where your whole team works alongside AI agents (pi, codex, opencode) — shared configuration, skills, MCP servers and knowledge bases, with per-user isolation.

## Quick Install

Requires Node.js >= 20.

```bash
npx -y @oteam-ai/oteam
```

The first run installs dependencies, generates the Prisma client and initializes the database, then opens `http://localhost:5080`. It also creates the `oteam` command in `~/.oteam/bin` and adds it to your shell PATH (zsh/bash) — open a new terminal or `source ~/.zshrc` to use it.

**CLI commands:**

| Command | Description |
| --- | --- |
| `oteam start` | Start in the foreground (the default when no command is given) |
| `oteam daemon` | Run in the background and keep running after the terminal closes; logs in `~/.oteam/logs/oteam.log` |
| `oteam stop` | Stop the foreground or background instance |
| `oteam status` | Show status, URLs, PIDs, data directory and sandbox config |
| `oteam update` | Upgrade to the latest npm version and refresh the `oteam` command |
| `oteam doctor` | Check Node, database, sandbox and ports |
| `oteam --version` | Show the CLI version |

- `--port <port>` — web port (default 5080; the API stays on 5081); `--no-open` — don't open the browser
- `--lang <zh|en>` — CLI language; also `OTEAM_LANG` (environment variable or `~/.oteam/oteam.env`). Auto-detected from the shell locale (`LANG`/`LC_*`), falling back to English
- All data lives in `~/.oteam` (override with `OTEAM_HOME`)

## Build from Source

Requires Node.js >= 20 (22+ recommended) and pnpm >= 9.

```bash
# 1. Clone the repository
git clone https://github.com/oteam-ai/oteam.git
cd oteam

# 2. Install dependencies
pnpm install

# 3. Initialize the database
cp apps/api/.env.example apps/api/.env
pnpm db:push

# 4. Configure the frontend environment
cp apps/web/.env.example apps/web/.env.local

# 5. Start frontend and backend together (web: 5080, api: 5081)
pnpm dev
```

Both servers bind `0.0.0.0`, so other devices on the same LAN can open `http://<host-LAN-IP>:5080`. The stack is a pnpm + Turborepo monorepo: Next.js + Vercel AI SDK on the frontend, NestJS + Prisma/SQLite on the backend.

## Features

### Multi-user, Multi-agent

- Self-hosted accounts with email/password login — the first user becomes the admin and manages the rest.
- Ships with three agents: pi (Pi SDK), codex and opencode (CLI). The `AgentGateway` and `AgentAdapter` contract make further integrations pluggable.
- Every teammate chats with the agent of their choice; conversations and files are isolated per user.

### ACP Agents (Beta)

- Connect local subscription-backed coding agents over the [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) without configuring separate API keys.
- Ships with built-in presets for **Antigravity (`agy`)**, **Claude Code**, and **Codex** (disabled by default — enable and manage them in **Settings → ACP Agents**), plus support for adding custom local ACP CLIs (such as QoderCN, OpenCode, or Goose).
- Supports external CLI sign-in, host or per-user credential scoping, dynamic model & thinking-level discovery in the unified composer picker, and tool-permission approval.
- *Beta note:* ACP agents currently run as host subprocesses (outside the `bwrap`/Docker tool sandbox) and are recommended for local or trusted-team deployments.

### Unified Configuration, Team Sharing

- Admins configure OpenAI-compatible model providers once — API keys stay on the server, and members use the models without seeing them.
- Skills, MCP servers and knowledge bases can be published to the team and appear instantly for every member.
- One self-contained data directory (`~/.oteam`) hosts the whole team's setup.

### Usage & Quotas

- Every turn records input, output and cache-read tokens per user, provider and model.
- Admins see every member's usage: summary cards, a daily stacked bar chart (hourly for today/yesterday), quota progress, and filters by person, provider and model.
- Members can only see their own usage.
- Admins set a monthly token quota per member (blank = unlimited); once the quota is exhausted, new turns are rejected while in-flight turns finish.

### Skills

- Skills follow the [Agent Skills](https://agentskills.io/specification) standard — complete packages with `SKILL.md`, scripts and references.
- Browse a built-in market from two sources: SkillHub.cn (with 13 categories) and skills.sh, with search, sorting and install counts.
- A Team tab shows what colleagues installed (with installer avatars); install your own copy in one click.
- Upload `.zip` packages validated against the spec; share with colleagues; bind skills to agents as a personal preset or publish globally; pick skills per turn in the composer.
- The pi adapter loads skills natively; CLI agents receive them through prompt injection.

### MCP

- A built-in offline MCP market (7 categories) plus team servers published by admins.
- Install with credential fields (environment variables or HTTP headers); secrets stay masked for other members.
- A connection test snapshots the server's tools; enable or disable individual tools per server.
- Keep servers private, share them team-wide, or copy a colleague's setup; stdio servers run inside the sandbox.
- Agents see MCP tools as `mcp__<server>__<tool>`.

### Knowledge Base

- Upload PDFs, Office documents, Markdown, text and source files (up to 50 MB) — hashed for dedupe and converted automatically.
- PageIndex indexes documents locally; answers come with citations retrieved for the current question.
- Choose the index and retrieval models per knowledge base (OpenAI-compatible); keep bases private or team-visible, or share with colleagues.
- Preset knowledge bases per agent and select them per conversation.

### Sandbox

- Agent tool calls run in a bubblewrap sandbox on Linux, or a Docker backend on any platform.
- Each user only mounts their own home (as `/workspace`) and a private `/tmp`; host secrets, system config and other users' data are invisible.
- An environment whitelist, network switch and permission ceiling (`OTEAM_MAX_PERMISSION`) keep execution bounded.
- Fails closed (`OTEAM_SANDBOX=required`) when no sandbox is available; CLI agents are disabled by default and creating agents requires an admin.

## Community

Join the oteam community on Discord — questions, help, and what people are building: https://discord.gg/mm5Mmpm4M

## Star the Project

If oteam helps your team, give us a star — it helps more people find it.

[![GitHub stars](https://img.shields.io/github/stars/oteam-ai/oteam?style=social)](https://github.com/oteam-ai/oteam)

Repository: [github.com/oteam-ai/oteam](https://github.com/oteam-ai/oteam) · MIT License
