import { tmpdir } from 'node:os';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import type { PermissionMode } from '@oteam/shared';

/** Pi's read/inspect built-ins (also the fallback toolset for restricted modes). */
export const READ_ONLY_TOOLS = ['read', 'ls', 'find', 'grep'] as const;

/** Tool-selection slice of CreateAgentSessionOptions implied by a permission mode. */
export interface PermissionSessionOptions {
  tools?: string[];
  noTools?: 'all' | 'builtin';
}

/**
 * Map a composer permission mode to Pi session tool options.
 *
 * Restricted modes stay unrestricted at the session level so the approval
 * extension can show a prompt; read-only keeps its allowlist only as the
 * fallback when that gate cannot be loaded.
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
 * Prompt preamble stating the write scope for the turn. Mirrors DSH's sandbox
 * policy wording: reads are unrestricted, writes are limited to the workspace
 * and platform temp areas, and only escaping writes ask for approval.
 */
export function permissionPromptPolicy(
  mode: PermissionMode | undefined,
  cwd: string,
): string | undefined {
  if (mode === 'read-only') {
    return 'Permission mode: read-only. Reading and inspecting files is unrestricted. Writes and commands that modify files are outside this mode; call the tool normally, the system pauses it and shows the user a one-time approval prompt automatically. Do not ask the user for confirmation in chat text.';
  }
  if (mode === 'workspace-write') {
    return `Permission mode: workspace-write. Read and inspect anywhere, and write freely inside the working directory (${cwd}) and the platform temporary directories (/tmp, os.tmpdir()). Only tools that modify files outside those locations are paused for a one-time approval prompt automatically. Do not ask the user for confirmation in chat text.`;
  }
  return undefined;
}

/** Directories where workspace-write may mutate files without approval. */
function writableRoots(cwd: string): string[] {
  const roots = [resolve(cwd), resolve(tmpdir()), '/tmp', '/var/tmp', '/private/tmp'];
  return [...new Set(roots)];
}

function stripQuotes(value: string): string {
  return value.replace(/^['"]|['"]$/g, '');
}

/** Exact device paths that are safe to write even outside the workspace. */
function isHarmlessDevice(target: string): boolean {
  return ['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin'].includes(target);
}

/** Whether `target` is inside one of the writable roots (or a harmless device). */
function isWritableTarget(
  target: string,
  roots: string[],
  base: string = roots[0],
): boolean {
  const trimmed = stripQuotes(target.trim());
  if (trimmed === '') return true;
  if (isHarmlessDevice(trimmed)) return true;
  if (trimmed === '~' || trimmed.startsWith('~/')) return false;
  const absolute = isAbsolute(trimmed) ? resolve(trimmed) : resolve(base, trimmed);
  return roots.some((root) => {
    const rel = relative(root, absolute);
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  });
}

/** Path-like fields of pi's write/edit/apply_patch tools. */
function toolPath(input: unknown): string | undefined {
  if (input === null || typeof input !== 'object') return undefined;
  const record = input as Record<string, unknown>;
  for (const key of ['path', 'file_path', 'filePath', 'filename']) {
    const value = record[key];
    if (typeof value === 'string' && value !== '') return value;
  }
  return undefined;
}

/** Shell words with quotes/escapes removed; operators stay separate. */
function shellWords(source: string): string[] {
  const words: string[] = [];
  const pattern = /"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\s;&|()]+)/g;
  let match = pattern.exec(source);
  while (match !== null) {
    const word = match[1] ?? match[2] ?? match[3] ?? '';
    words.push(word.replace(/\\(["'\\])/g, '$1'));
    match = pattern.exec(source);
  }
  return words;
}

/** Commands that mutate through argument paths rather than redirection. */
const ARG_TARGET_COMMANDS = new Set([
  'rm', 'rmdir', 'mkdir', 'touch', 'chmod', 'chown', 'chgrp', 'truncate', 'unlink', 'tee',
]);
const LAST_ARG_TARGET_COMMANDS = new Set(['cp', 'mv', 'install', 'ln', 'rsync']);
const PACKAGE_COMMANDS = new Set([
  'npm', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'uv', 'apt', 'apt-get', 'dnf', 'yum', 'brew',
]);
const INTERPRETER_COMMANDS = new Set(['python', 'python3', 'node', 'ruby', 'php', 'deno']);
const SHELL_COMMANDS = new Set(['bash', 'sh', 'zsh', 'dash']);

interface ShellWriteAnalysis {
  writes: boolean;
  outside: boolean;
}

/**
 * Heuristic shell write detector. We cannot deny/retry inside a real OS sandbox
 * like DSH, so we only pause commands that demonstrably mutate a path outside
 * the workspace/temp roots. Read-only commands (cat/ls/git diff/...) and
 * absolute paths used as inputs do not trigger approval any more.
 */
function analyzeShellWrites(command: string, cwd: string): ShellWriteAnalysis {
  const roots = writableRoots(cwd);
  let writes = false;
  let outside = false;

  // Paths resolve against the current cwd, following simple `cd` segments.
  let activeCwd = resolve(cwd);
  const segments = command.split(/\s*(?:&&|\|\||[;|\n])\s*/);
  for (const segment of segments) {
    const words = shellWords(segment);
    while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
    if (words[0] === 'sudo' || words[0] === 'command') words.shift();
    const commandName = words.length > 0 ? basename(words[0]) : '';
    const args = words.slice(1);

    if (commandName === 'cd') {
      if (args[0] !== undefined) activeCwd = resolve(activeCwd, stripQuotes(args[0]));
      continue;
    }

    const record = (target: string): void => {
      if (isHarmlessDevice(stripQuotes(target))) return;
      writes = true;
      if (!isWritableTarget(target, roots, activeCwd)) outside = true;
    };

    // Redirections belong to this segment and therefore this cwd.
    const redirect = /(?:^|[\s;&|])(?:\d?>{1,2}|&>{1,2})\s*("([^"]*)"|'([^']*)'|([^\s;&|()]+))/g;
    let redirectMatch = redirect.exec(segment);
    while (redirectMatch !== null) {
      const target = stripQuotes(redirectMatch[2] ?? redirectMatch[3] ?? redirectMatch[4] ?? '');
      if (target !== '' && !target.startsWith('&')) record(target);
      redirectMatch = redirect.exec(segment);
    }

    const nonOptionArgs = args.filter((arg) => !arg.startsWith('-'));
    const lastArg = args.length > 0 ? args[args.length - 1] : undefined;

    if (ARG_TARGET_COMMANDS.has(commandName)) {
      for (const target of nonOptionArgs) record(target);
    } else if (LAST_ARG_TARGET_COMMANDS.has(commandName)) {
      if (lastArg !== undefined) record(lastArg);
    } else if (commandName === 'dd') {
      for (const arg of args) {
        if (arg.startsWith('of=')) record(arg.slice('of='.length));
      }
    } else if (commandName === 'sed' || commandName === 'perl') {
      if (args.some((arg) => arg === '-i' || arg.startsWith('-i') || arg === '--in-place')) {
        for (const target of nonOptionArgs.slice(1)) record(target);
      }
    } else if (commandName === 'find') {
      if (args.some((arg) => arg === '-delete' || arg === '-exec' || arg === '-execdir')) {
        for (const target of args.filter((arg) => !arg.startsWith('-'))) record(target);
      }
    } else if (commandName === 'tar') {
      if (args.some((arg) => arg === '-x' || arg === '--extract')) {
        const index = args.findIndex((arg) => arg === '-C' || arg === '--directory');
        record(index >= 0 ? (args[index + 1] ?? activeCwd) : activeCwd);
      }
    } else if (commandName === 'unzip') {
      const index = args.findIndex((arg) => arg === '-d');
      record(index >= 0 ? (args[index + 1] ?? activeCwd) : activeCwd);
    } else if (commandName === 'curl') {
      for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];
        if (arg === '-O' || arg === '--remote-name') {
          record(activeCwd);
        } else if (arg === '-o' || arg === '--output' || arg === '--output-document') {
          const target = args[index + 1];
          if (target !== undefined && target !== '-') record(target);
        } else if (arg.startsWith('--output=')) {
          record(arg.slice('--output='.length));
        }
      }
    } else if (commandName === 'wget') {
      // Default wget writes into the current directory; -O - streams to stdout.
      const index = args.findIndex((arg) => arg === '-O' || arg === '--output-document');
      if (index >= 0 && args[index + 1] === '-') {
        // stdout only
      } else if (index >= 0) {
        const target = args[index + 1];
        if (target !== undefined) record(target);
      } else {
        record(activeCwd);
      }
    } else if (commandName === 'git') {
      if (args[0] === 'clone') {
        const paths = args.filter((arg) => !arg.startsWith('-'));
        const target = paths.length >= 2 ? paths[1] : activeCwd;
        record(target);
      } else if (args.length > 0 && !['status', 'log', 'diff', 'show', 'rev-parse', 'branch'].includes(args[0])) {
        record(activeCwd);
      }
    } else if (SHELL_COMMANDS.has(commandName)) {
      const flag = args.findIndex((arg) => arg === '-c');
      if (flag >= 0 && args[flag + 1] !== undefined) {
        const nested = analyzeShellWrites(args[flag + 1], activeCwd);
        if (nested.writes) writes = true;
        if (nested.outside) outside = true;
      } else if (args.length === 0) {
        // An interactive shell would mutate through its stdin; treat as project-local.
        record(activeCwd);
      }
    } else if (INTERPRETER_COMMANDS.has(commandName)) {
      // Version/probe invocations do not run user code; scripts/modules do and
      // are project-local by default.
      if (args.some((arg) => !arg.startsWith('-'))) record(activeCwd);
    } else if (PACKAGE_COMMANDS.has(commandName)) {
      const positional = args.filter((arg) => !arg.startsWith('-'));
      const subcommand = (positional[0] ?? '').toLowerCase();
      const readsOnly = ['ls', 'list', 'view', 'info', 'show', 'why', 'outdated', 'config']
        .includes(subcommand);
      const versionOnly = positional.length === 0
        && args.some((arg) => ['--version', '-v', '-V'].includes(arg));
      if (!readsOnly && !versionOnly) record(activeCwd);
    }
  }

  return { writes, outside };
}

/**
 * Whether `toolName` must pause for a one-time user approval under `mode`.
 * Mirrors DSH: reads never ask; writes ask only when they escape the workspace
 * (or always under read-only); bash is inspected for concrete write targets
 * instead of treating every absolute path as an escape.
 */
export function needsApproval(
  mode: PermissionMode | undefined,
  toolName: string,
  input: unknown,
  cwd: string,
): boolean {
  if (mode === undefined || mode === 'danger-full-access') return false;

  if (toolName === 'write' || toolName === 'edit' || toolName === 'apply_patch') {
    if (mode === 'read-only') return true;
    const path = toolPath(input);
    return path !== undefined && !isWritableTarget(path, writableRoots(cwd));
  }

  if (toolName === 'bash' || toolName === 'powershell') {
    if (input === null || typeof input !== 'object') return false;
    const command = (input as Record<string, unknown>).command;
    if (typeof command !== 'string' || command.trim() === '') return false;
    const analysis = analyzeShellWrites(command, cwd);
    return mode === 'read-only' ? analysis.writes : analysis.outside;
  }

  // Other tools are read-oriented by default (DSH's sandbox only fences file
  // mutations); do not interrupt the agent for them.
  return false;
}
