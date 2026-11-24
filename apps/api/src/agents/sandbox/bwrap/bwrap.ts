/**
 * bubblewrap argument construction + runtime preflight.
 * buildBwrapArgs is a pure function (unit-testable); detection probes run a
 * real minimal sandbox so a linuxbrew node that cannot start inside bwrap is
 * rejected in favor of a system-linked one.
 */
import { spawn } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { buildAgentEnv } from '../env';
import type { SandboxPolicy, SandboxPreflightResult, SandboxViewPaths } from '../sandbox';
import { SandboxError } from '../sandbox';

export const SANDBOX_MOUNT_DIR = '/opt/oteam/sandbox';
export const SANDBOX_NODE_DIR = '/opt/oteam/node';
export const CHILD_ENTRY = `${SANDBOX_MOUNT_DIR}/bwrap/tool-host.child.js`;
/** The user home is presented at this path inside the sandbox (HOME/~ point here). */
export const SANDBOX_WORKSPACE_DIR = '/workspace';

/** Map host user home/workspace to the in-sandbox /workspace view. */
export function bwrapViewPaths(policy: SandboxPolicy): SandboxViewPaths {
  const rel = relative(policy.userHome, policy.workspacePath);
  const workspace = rel === '' ? SANDBOX_WORKSPACE_DIR : join(SANDBOX_WORKSPACE_DIR, rel);
  return { home: SANDBOX_WORKSPACE_DIR, workspace };
}

export interface BwrapBuildOptions {
  mergedUsr: boolean;
  /** Host dist/agents/sandbox directory, ro-mounted at /opt/oteam/sandbox. */
  sandboxScriptDir: string;
  /** Host node version directory (contains bin/node), ro-mounted. */
  nodeDir: string;
  passwdFile: string;
  groupFile: string;
}

function assertBuildPaths(policy: SandboxPolicy): void {
  for (const p of [policy.userHome, policy.workspacePath, policy.oteamHome]) {
    if (!isAbsolute(p) || p === '/' || p.split('/').includes('..')) {
      throw new SandboxError('E_BAD_REQUEST', `invalid sandbox path: ${p}`);
    }
  }
  const rel = relative(policy.userHome, policy.workspacePath);
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    throw new SandboxError('E_BAD_REQUEST', 'workspace outside user home');
  }
}

export function buildBwrapArgs(policy: SandboxPolicy, opts: BwrapBuildOptions): string[] {
  assertBuildPaths(policy);
  const readOnly = policy.permission === 'read-only';
  const args: string[] = [
    '--unshare-all',
    '--die-with-parent',
    '--new-session',
    '--cap-drop', 'ALL',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--ro-bind', '/usr', '/usr',
  ];
  if (opts.mergedUsr) {
    args.push(
      '--symlink', 'usr/bin', '/bin',
      '--symlink', 'usr/lib', '/lib',
      '--symlink', 'usr/lib64', '/lib64',
    );
  } else {
    args.push(
      '--ro-bind-try', '/bin', '/bin',
      '--ro-bind-try', '/lib', '/lib',
      '--ro-bind-try', '/lib64', '/lib64',
    );
  }
  const view = bwrapViewPaths(policy);
  args.push(
    '--ro-bind', opts.sandboxScriptDir, SANDBOX_MOUNT_DIR,
    '--ro-bind', opts.nodeDir, SANDBOX_NODE_DIR,
    '--tmpfs', '/etc',
    '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache',
    '--ro-bind-try', '/etc/ssl', '/etc/ssl',
    '--ro-bind', opts.passwdFile, '/etc/passwd',
    '--ro-bind', opts.groupFile, '/etc/group',
  );
  // User home is presented at /workspace; the host path and sibling users stay invisible.
  if (readOnly) {
    args.push('--ro-bind', policy.userHome, view.home, '--remount-ro', '/tmp');
  } else {
    args.push('--bind', policy.userHome, view.home);
  }
  if (policy.network) {
    args.push('--share-net', '--ro-bind-try', '/etc/resolv.conf', '/etc/resolv.conf');
  }
  const env = buildAgentEnv({ home: view.home });
  for (const [key, value] of Object.entries(env)) {
    args.push('--setenv', key, value);
  }
  args.push('--chdir', view.workspace);
  const childConfig = JSON.stringify({
    userHome: view.home,
    workspacePath: view.workspace,
    writable: !readOnly,
    limits: policy.limits,
  });
  args.push(join(SANDBOX_NODE_DIR, 'bin', 'node'), CHILD_ENTRY, childConfig);
  assertNoForbiddenMounts(args, policy);
  return args;
}

const FORBIDDEN_SOURCES = new Set(['/', '/home', '/root', '/var/run/docker.sock', '/run/docker.sock']);

/** Self-check: no host root/home/runtime mounts; the only rw bind is userHome. */
export function assertNoForbiddenMounts(args: string[], policy: SandboxPolicy): void {
  // Synthetic passwd/group live under runtimeDir but carry no secrets.
  const allowedRuntimeFiles = new Set([
    join(policy.runtimeDir, 'sandbox', 'passwd'),
    join(policy.runtimeDir, 'sandbox', 'group'),
  ]);
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag !== '--bind' && flag !== '--ro-bind' && flag !== '--ro-bind-try') continue;
    const source = args[i + 1];
    const inRuntime = source === policy.runtimeDir || source.startsWith(`${policy.runtimeDir}/`);
    if (
      FORBIDDEN_SOURCES.has(source) ||
      source === policy.oteamHome ||
      (inRuntime && !allowedRuntimeFiles.has(source)) ||
      source.endsWith('docker.sock')
    ) {
      throw new SandboxError('E_BAD_REQUEST', `forbidden mount source: ${source}`);
    }
    if (flag === '--bind' && source !== policy.userHome) {
      throw new SandboxError('E_BAD_REQUEST', `unexpected rw mount: ${source}`);
    }
    i += 2;
  }
}

export interface SandboxRuntimeInfo {
  bwrapPath: string;
  nodeDir: string;
  mergedUsr: boolean;
}

export type DetectResult =
  | { ok: true; runtime: SandboxRuntimeInfo; detail: string }
  | { ok: false; detail: string };

export interface DetectOptions {
  bwrapPath?: string;
  nodePath?: string;
}

function runProbe(cmd: string, args: string[], timeoutMs = 5000): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let done = false;
    const finish = (code: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code, stderr });
    };
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
      finish(null);
    }, timeoutMs);
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    child.stdout?.resume();
    child.on('error', () => finish(null));
    child.on('exit', (code) => finish(code));
  });
}

function mergedUsrLayout(): boolean {
  try {
    return lstatSync('/bin').isSymbolicLink();
  } catch {
    return false;
  }
}

function baseProbeArgs(mergedUsr: boolean): string[] {
  const args = ['--unshare-all', '--dev', '/dev', '--proc', '/proc', '--ro-bind', '/usr', '/usr'];
  if (mergedUsr) {
    args.push('--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64');
  } else {
    args.push('--ro-bind-try', '/bin', '/bin', '--ro-bind-try', '/lib', '/lib', '--ro-bind-try', '/lib64', '/lib64');
  }
  return args;
}

function nodeCandidates(opts: DetectOptions): string[] {
  const dirs: string[] = [];
  if (opts.nodePath) dirs.push(resolve(dirname(opts.nodePath), '..'));
  dirs.push(resolve(dirname(process.execPath), '..'));
  dirs.push('/usr');
  return [...new Set(dirs)].filter((dir) => existsSync(join(dir, 'bin', 'node')));
}

const detectCache = new Map<string, Promise<DetectResult>>();

/** Process-level cached detection; the node probe runs inside a real bwrap. */
export function detectSandboxRuntime(opts: DetectOptions = {}): Promise<DetectResult> {
  const key = `${opts.bwrapPath ?? ''}|${opts.nodePath ?? ''}`;
  const cached = detectCache.get(key);
  if (cached) return cached;
  const promise = detectUncached(opts);
  detectCache.set(key, promise);
  return promise;
}

async function detectUncached(opts: DetectOptions): Promise<DetectResult> {
  if (process.platform !== 'linux') {
    return { ok: false, detail: 'bwrap sandbox requires Linux' };
  }
  const bwrapPath = opts.bwrapPath ?? 'bwrap';
  const version = await runProbe(bwrapPath, ['--version']);
  if (version.code !== 0) {
    return { ok: false, detail: `bwrap not usable (${bwrapPath}): ${version.stderr.trim() || 'spawn failed'}` };
  }
  const mergedUsr = mergedUsrLayout();

  const userns = await runProbe(bwrapPath, [...baseProbeArgs(mergedUsr), '--', '/bin/true']);
  if (userns.code !== 0) {
    return { ok: false, detail: `user namespaces unavailable: ${userns.stderr.trim() || 'probe failed'}` };
  }

  const candidates = nodeCandidates(opts);
  for (const nodeDir of candidates) {
    const probe = await runProbe(bwrapPath, [
      ...baseProbeArgs(mergedUsr),
      '--ro-bind', nodeDir, SANDBOX_NODE_DIR,
      '--', join(SANDBOX_NODE_DIR, 'bin', 'node'), '--version',
    ]);
    if (probe.code === 0) {
      return { ok: true, runtime: { bwrapPath, nodeDir, mergedUsr }, detail: `node ok in ${nodeDir}` };
    }
  }
  return {
    ok: false,
    detail: candidates.length === 0
      ? 'no candidate node binary found (set OTEAM_SANDBOX_NODE)'
      : `no candidate node runs inside bwrap (tried: ${candidates.join(', ')}); set OTEAM_SANDBOX_NODE to a system-linked node`,
  };
}

export async function preflightSandbox(opts: DetectOptions = {}): Promise<SandboxPreflightResult> {
  const result = await detectSandboxRuntime(opts);
  return { ok: result.ok, detail: result.detail };
}