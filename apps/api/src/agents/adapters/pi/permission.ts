import { isAbsolute, relative, resolve } from 'node:path';
import type { PermissionMode } from '@oteam/shared';

/** Pi's read/inspect built-ins: the only tools allowed in read-only mode. */
export const READ_ONLY_TOOLS = ['read', 'ls', 'find', 'grep'] as const;

/** Tool-selection slice of CreateAgentSessionOptions implied by a permission mode. */
export interface PermissionSessionOptions {
  tools?: string[];
  noTools?: 'all' | 'builtin';
}

/**
 * Map a composer permission mode to Pi session tool options.
 *
 * Only read-only is hard-enforced (allowlist of inspection built-ins); the
 * writing modes keep the agent's configured/default toolset because the Pi SDK
 * has no path-level sandbox. `workspace-write` is additionally stated in the
 * prompt preamble returned by {@link permissionPromptPolicy}.
 */
export function permissionSessionOptions(
  mode: PermissionMode | undefined,
): PermissionSessionOptions {
  if (mode === 'read-only') {
    return { tools: [...READ_ONLY_TOOLS] };
  }
  return {};
}

/**
 * Prompt preamble stating the write scope for the turn (agents follow it as
 * turn-level policy; read-only mode is also enforced by the tool allowlist).
 */
export function permissionPromptPolicy(
  mode: PermissionMode | undefined,
  cwd: string,
): string | undefined {
  if (mode === 'read-only') {
    return 'Permission mode: read-only. Do not ask the user for confirmation in chat text. When a task needs a file write, a shell command or an external tool, call that tool directly: the system pauses it and shows the user a one-time approval prompt automatically. Only inspect-only tools run without a prompt.';
  }
  if (mode === 'workspace-write') {
    return `Permission mode: workspace-write. Read and modify files inside the working directory (${cwd}) directly. Do not ask the user for confirmation in chat text: when a tool touches something outside the working directory (for example an absolute path outside ${cwd}), the system pauses it and shows a one-time full-access approval prompt automatically.`;
  }
  return undefined;
}


/** Is `target` outside the agent's working directory? */
function isOutsideWorkspace(target: string, cwd: string): boolean {
  const trimmed = target.trim().replace(/^['"]|['"]$/g, '');
  if (trimmed === '') return false;
  if (trimmed === '~' || trimmed.startsWith('~/')) return true;
  const absolute = isAbsolute(trimmed) ? trimmed : resolve(cwd, trimmed);
  const rel = relative(cwd, absolute);
  return rel === '..' || rel.startsWith(`../`) || isAbsolute(rel);
}

/** Path-like fields of pi's write/edit tools. */
function toolPath(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') return undefined;
  const path = (input as Record<string, unknown>).path;
  return typeof path === 'string' && path !== '' ? path : undefined;
}

/** Path-like tokens inside a shell command (heuristic for sandbox escape). */
function shellTouchesOutsideWorkspace(command: string, cwd: string): boolean {
  const tokens = command
    .split(/[\s;&|()<>]+/)
    .map((token) => token.replace(/^['"]|['"]$/g, ''))
    .filter((token) => token !== '');
  return tokens.some((token) => {
    const candidate = token.includes('=') ? token.slice(token.indexOf('=') + 1) : token;
    const pathLike =
      candidate === '..' ||
      candidate.startsWith('../') ||
      candidate.startsWith('/') ||
      candidate.startsWith('~/') ||
      candidate.includes('/../');
    return pathLike && isOutsideWorkspace(candidate, cwd);
  });
}

/**
 * Whether `toolName` must pause for a one-time user approval under `mode`.
 * Read-only gates every non-inspection tool; workspace-write only gates writes
 * outside the working directory and shell commands that reference such paths.
 */
export function needsApproval(
  mode: PermissionMode | undefined,
  toolName: string,
  input: unknown,
  cwd: string,
): boolean {
  if (mode === undefined || mode === 'danger-full-access') return false;
  if (mode === 'read-only') {
    return !(READ_ONLY_TOOLS as readonly string[]).includes(toolName);
  }
  if (toolName === 'write' || toolName === 'edit') {
    const path = toolPath(input);
    return path !== undefined && isOutsideWorkspace(path, cwd);
  }
  if (toolName === 'bash' || toolName === 'powershell') {
    if (input === null || typeof input !== 'object') return false;
    const command = (input as Record<string, unknown>).command;
    return typeof command === 'string' && shellTouchesOutsideWorkspace(command, cwd);
  }
  return false;
}
