import { constants as fsConstants, accessSync, realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import type {
  TerminalSessionInfo,
  TerminalShellOption,
  TerminalShellsResponse,
} from '@oteam/shared';
import { canonicalUserHome, verifyRootInside } from '../common/safe-path';
import { getUserHome } from '../config/paths';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseSandboxMode, resolveSandboxPolicy } from '../agents/sandbox/policy';
import { createSandboxProvider, lazySandboxSession } from '../agents/sandbox/provider';
import { isSandboxBackend, sandboxSettingsEnvOverlay } from '../agents/sandbox/settings';
import type {
  SandboxPolicy,
  SandboxSession,
  SandboxTerminalHandle,
} from '../agents/sandbox/sandbox';

interface ShellDefinition {
  id: string;
  name: string;
  binary: string;
  paths?: string[];
}

const SHELL_DEFINITIONS: ShellDefinition[] = [
  { id: 'bash', name: 'Bash', binary: 'bash' },
  { id: 'zsh', name: 'Zsh', binary: 'zsh' },
  { id: 'sh', name: 'sh', binary: 'sh' },
  { id: 'fish', name: 'fish', binary: 'fish' },
  { id: 'dash', name: 'dash', binary: 'dash' },
  { id: 'ksh', name: 'ksh', binary: 'ksh' },
  { id: 'tcsh', name: 'tcsh', binary: 'tcsh' },
  { id: 'csh', name: 'csh', binary: 'csh' },
  { id: 'pwsh', name: 'PowerShell', binary: 'pwsh' },
  {
    id: 'powershell',
    name: 'Windows PowerShell',
    binary: 'powershell.exe',
    paths: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
  },
  {
    id: 'cmd',
    name: 'cmd',
    binary: 'cmd.exe',
    paths: ['C:\\Windows\\System32\\cmd.exe'],
  },
];

interface TerminalEntry {
  userId: string;
  shell: TerminalShellOption;
  backend: string;
  sandboxed: boolean;
  session: SandboxSession;
  terminal: SandboxTerminalHandle;
}

const DEFAULT_BASH_SHELL: TerminalShellOption = {
  id: 'bash',
  name: 'Bash',
  path: '/usr/bin/bash',
};

/** Direct run (host backend or sandbox disabled) is the only mode with shell choices. */
function isDirectRun(): boolean {
  const env = { ...process.env, ...sandboxSettingsEnvOverlay(process.env) };
  const rawBackend = env.OTEAM_SANDBOX_BACKEND;
  const backend = isSandboxBackend(rawBackend) ? rawBackend : 'bwrap';
  return backend === 'host' || parseSandboxMode(env.OTEAM_SANDBOX) === 'off';
}

function isExecutableFile(path: string): boolean {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return false;
    accessSync(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function shellCandidates(def: ShellDefinition): string[] {
  const fromPath = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '')
    .map((dir) => join(dir, def.binary));
  const defaults = [
    `/bin/${def.binary}`,
    `/usr/bin/${def.binary}`,
    `/usr/local/bin/${def.binary}`,
  ];
  return [...(def.paths ?? []), ...fromPath, ...defaults];
}

@Injectable()
export class TerminalService implements OnModuleDestroy {
  private readonly sessions = new Map<string, TerminalEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  describeShells(): TerminalShellsResponse {
    if (!isDirectRun()) {
      return { direct: false, shells: [DEFAULT_BASH_SHELL] };
    }
    return { direct: true, shells: this.listShells() };
  }

  listShells(): TerminalShellOption[] {
    const shells: TerminalShellOption[] = [];
    const seen = new Set<string>();
    const seenIds = new Set<string>();
    const add = (def: ShellDefinition, path: string): void => {
      if (seenIds.has(def.id) || !isExecutableFile(path)) return;
      let canonical: string;
      try {
        canonical = realpathSync(path);
      } catch {
        return;
      }
      if (seen.has(canonical)) return;
      seen.add(canonical);
      seenIds.add(def.id);
      shells.push({ id: def.id, name: def.name, path });
    };

    for (const def of SHELL_DEFINITIONS) {
      for (const candidate of shellCandidates(def)) {
        if (isExecutableFile(candidate)) {
          add(def, candidate);
          break;
        }
      }
    }

    const configured = process.env.SHELL;
    if (typeof configured === 'string' && isAbsolute(configured)) {
      const name = basename(configured);
      const id = name.toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'shell';
      add({ id, name, binary: name }, configured);
    }
    return shells;
  }

  async openTerminal(
    userId: string,
    id: string,
    rawShellId: string,
    rawWorkspaceId: string | undefined,
    handlers: {
      onData: (chunk: Buffer) => void;
      onExit: (exitCode: number | null) => void;
    },
  ): Promise<TerminalSessionInfo> {
    const existing = this.sessions.get(id);
    if (existing !== undefined) {
      await this.closeEntry(id, existing);
    }

    const direct = isDirectRun();
    const shell = direct
      ? this.listShells().find((option) => option.id === rawShellId)
      : rawShellId === DEFAULT_BASH_SHELL.id
        ? DEFAULT_BASH_SHELL
        : undefined;
    if (shell === undefined) {
      throw new BadRequestException(this.i18n.t('terminal.invalidShell'));
    }

    const homePath = getUserHome(userId);
    await mkdir(homePath, { recursive: true, mode: 0o700 });
    const userHome = await canonicalUserHome(userId);
    let workspacePath = userHome;
    if (rawWorkspaceId !== undefined && rawWorkspaceId !== '') {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: rawWorkspaceId, userId },
      });
      if (workspace === null) {
        throw new BadRequestException(this.i18n.t('workspace.notFound'));
      }
      try {
        workspacePath = await verifyRootInside(userId, workspace.path);
      } catch {
        throw new BadRequestException(this.i18n.t('workspace.notFound'));
      }
    }

    const policy: SandboxPolicy = resolveSandboxPolicy(
      { ...process.env, ...sandboxSettingsEnvOverlay(process.env) },
      { permission: 'workspace-write', userHome, workspacePath },
    );
    try {
      const provider = await createSandboxProvider(policy, {
        audit: (message) => console.warn(`[terminal] user=${userId} ${message}`),
      });
      const view = provider.viewPaths(policy);
      const session = lazySandboxSession(provider, policy);
      let handleRef: SandboxTerminalHandle | null = null;
      let exited = false;
      const handle = await session.openTerminal({
        cwd: view.workspace,
        shellPath: shell.path,
        onData: handlers.onData,
        onExit: (exitCode) => {
          exited = true;
          const current = this.sessions.get(id);
          if (current !== undefined && (handleRef === null || current.terminal === handleRef)) {
            this.sessions.delete(id);
          }
          void session.dispose().catch(() => undefined);
          handlers.onExit(exitCode);
        },
      });
      handleRef = handle;
      if (!exited) {
        this.sessions.set(id, {
          userId,
          shell,
          backend: provider.name,
          sandboxed: provider.name !== 'host',
          session,
          terminal: handle,
        });
      }
      return {
        id,
        shellId: shell.id,
        shellName: shell.name,
        backend: provider.name,
        sandboxed: provider.name !== 'host',
      };
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('terminal.startFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  writeInput(userId: string, id: string, data: string): void {
    const entry = this.sessions.get(id);
    if (entry === undefined || entry.userId !== userId) return;
    entry.terminal.write(data);
  }

  async closeSession(userId: string, id: string): Promise<{ ok: true }> {
    const entry = this.sessions.get(id);
    if (entry === undefined) return { ok: true };
    if (entry.userId !== userId) return { ok: true };
    await this.closeEntry(id, entry);
    return { ok: true };
  }

  async onModuleDestroy(): Promise<void> {
    const entries = [...this.sessions.entries()];
    this.sessions.clear();
    await Promise.all(entries.map(([id, entry]) => this.closeEntry(id, entry)));
  }

  private async closeEntry(id: string, entry: TerminalEntry): Promise<void> {
    if (this.sessions.get(id) === entry) this.sessions.delete(id);
    entry.terminal.kill();
    await entry.session.dispose().catch(() => undefined);
  }
}
