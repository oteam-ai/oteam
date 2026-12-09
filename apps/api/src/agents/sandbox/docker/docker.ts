/**
 * Docker argument construction + runtime preflight.
 * buildDockerArgs is a pure function (unit-testable); detection probes the
 * daemon and requires the image to exist locally (no implicit pull).
 *
 * The container runs the same compiled tool-host child as bwrap over stdio
 * JSONL, with the user home presented at /workspace and nothing else mounted.
 */
import { isAbsolute, join, relative } from 'node:path';
import { buildAgentEnv } from '../env';
import { runProbe } from '../probe';
import type { SandboxPolicy, SandboxPreflightResult } from '../sandbox';
import { SandboxError, sandboxViewPaths } from '../sandbox';

export const DOCKER_MOUNT_DIR = '/opt/oteam/sandbox';
export const DOCKER_CHILD_ENTRY = `${DOCKER_MOUNT_DIR}/bwrap/tool-host.child.js`;
export const DEFAULT_DOCKER_IMAGE = 'oteamai/oteamos';

export interface DockerBuildOptions {
  /** Host dist/agents/sandbox directory, ro-mounted at /opt/oteam/sandbox. */
  sandboxScriptDir: string;
  passwdFile: string;
  groupFile: string;
  image: string;
  containerName: string;
  uid: number;
  gid: number;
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

/**
 * Isolation prefix shared by the tool host and sandboxed MCP stdio servers:
 * everything up to (and including) -w, without the image and child entrypoint.
 */
export function buildDockerIsolationArgs(policy: SandboxPolicy, opts: DockerBuildOptions): string[] {
  assertBuildPaths(policy);
  const readOnly = policy.permission === 'read-only';
  const view = sandboxViewPaths(policy);
  const args: string[] = [
    'run',
    '-i',
    '--rm',
    '--init',
    '--name', opts.containerName,
    '--network', policy.network ? 'bridge' : 'none',
    // Let sandboxed processes reach host services (e.g. the API) by name.
    '--add-host=host.docker.internal:host-gateway',
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--read-only',
    '--tmpfs', '/tmp:rw,nosuid,nodev',
    '--user', `${opts.uid}:${opts.gid}`,
  ];
  // User home is presented at /workspace; the host path and sibling users stay invisible.
  args.push('-v', `${policy.userHome}:${view.home}${readOnly ? ':ro' : ''}`);
  args.push(
    '-v', `${opts.sandboxScriptDir}:${DOCKER_MOUNT_DIR}:ro`,
    '-v', `${opts.passwdFile}:/etc/passwd:ro`,
    '-v', `${opts.groupFile}:/etc/group:ro`,
  );
  const env = buildAgentEnv({ home: view.home });
  for (const [key, value] of Object.entries(env)) {
    args.push('-e', `${key}=${value}`);
  }
  args.push('-w', view.workspace);
  assertNoForbiddenDockerMounts(args, policy);
  return args;
}

export function buildDockerArgs(policy: SandboxPolicy, opts: DockerBuildOptions): string[] {
  const args = buildDockerIsolationArgs(policy, opts);
  const view = sandboxViewPaths(policy);
  const childConfig = JSON.stringify({
    userHome: view.home,
    workspacePath: view.workspace,
    writable: policy.permission !== 'read-only',
    limits: policy.limits,
  });
  args.push(opts.image, 'node', DOCKER_CHILD_ENTRY, childConfig);
  return args;
}

const FORBIDDEN_SOURCES = new Set(['/', '/home', '/root', '/var/run/docker.sock', '/run/docker.sock']);

/** Self-check: no host root/home/runtime/docker-socket mounts; the only rw bind is userHome. */
export function assertNoForbiddenDockerMounts(args: string[], policy: SandboxPolicy): void {
  // Synthetic passwd/group live under runtimeDir but carry no secrets.
  const allowedRuntimeFiles = new Set([
    join(policy.runtimeDir, 'sandbox', 'passwd'),
    join(policy.runtimeDir, 'sandbox', 'group'),
  ]);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '-v' && args[i] !== '--volume') continue;
    const parts = args[i + 1].split(':');
    if (parts.length < 2 || parts.length > 3) {
      throw new SandboxError('E_BAD_REQUEST', `ambiguous mount spec: ${args[i + 1]}`);
    }
    const [source, , mode] = parts;
    const inRuntime = source === policy.runtimeDir || source.startsWith(`${policy.runtimeDir}/`);
    if (
      FORBIDDEN_SOURCES.has(source) ||
      source === policy.oteamHome ||
      (inRuntime && !allowedRuntimeFiles.has(source)) ||
      source.endsWith('docker.sock')
    ) {
      throw new SandboxError('E_BAD_REQUEST', `forbidden mount source: ${source}`);
    }
    if (mode !== 'ro' && source !== policy.userHome) {
      throw new SandboxError('E_BAD_REQUEST', `unexpected rw mount: ${source}`);
    }
    i += 1;
  }
}

export interface DockerRuntimeInfo {
  dockerPath: string;
  image: string;
}

export type DetectResult =
  | { ok: true; runtime: DockerRuntimeInfo; detail: string }
  | { ok: false; detail: string };

export interface DetectOptions {
  dockerPath?: string;
  image?: string;
}

const detectCache = new Map<string, Promise<DetectResult>>();

/** Drop cached probes so a settings switch re-checks live system conditions. */
export function clearDockerDetectCache(): void {
  detectCache.clear();
}

/** Process-level cached detection: daemon reachable + image present locally. */
export function detectDockerRuntime(opts: DetectOptions = {}): Promise<DetectResult> {
  const dockerPath = opts.dockerPath ?? 'docker';
  const image = opts.image ?? DEFAULT_DOCKER_IMAGE;
  const key = `${dockerPath}|${image}`;
  const cached = detectCache.get(key);
  if (cached) return cached;
  const promise = detectUncached(dockerPath, image);
  detectCache.set(key, promise);
  return promise;
}

async function detectUncached(dockerPath: string, image: string): Promise<DetectResult> {
  const version = await runProbe(dockerPath, ['version', '--format', '{{.Server.Version}}']);
  if (version.code !== 0) {
    return {
      ok: false,
      detail: `docker daemon not reachable (${dockerPath}): ${version.stderr.trim() || 'spawn failed'}`,
    };
  }
  const inspect = await runProbe(dockerPath, ['image', 'inspect', image, '--format', '{{.Id}}']);
  if (inspect.code !== 0) {
    return {
      ok: false,
      detail: `image ${image} not present locally — run: ${dockerPath} pull ${image}`,
    };
  }
  return {
    ok: true,
    runtime: { dockerPath, image },
    detail: `daemon reachable, image ${image} present`,
  };
}

export async function preflightDocker(opts: DetectOptions = {}): Promise<SandboxPreflightResult> {
  const result = await detectDockerRuntime(opts);
  return { ok: result.ok, detail: result.detail };
}