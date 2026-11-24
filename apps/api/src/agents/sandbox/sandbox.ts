/**
 * Core sandbox abstraction. Tool bridges and adapters depend only on these
 * interfaces — never on bwrap/RPC details — so backends are switchable
 * (bwrap default, host for development, docker reserved for P2).
 *
 * Dependency-free and type-strip compatible so .mjs tests can import it
 * directly; the sandbox child may also import the error types.
 */
import type { PermissionMode } from '@oteam/shared';

export type SandboxErrorCode =
  | 'E_BAD_REQUEST'
  | 'E_UNKNOWN_METHOD'
  | 'E_PATH_DENIED'
  | 'E_NOT_FOUND'
  | 'E_IO'
  | 'E_SIZE_LIMIT'
  | 'E_OUTPUT_LIMIT'
  | 'E_TIMEOUT'
  | 'E_ABORTED'
  | 'E_INTERNAL'
  | 'E_SANDBOX_DEAD'
  | 'E_SANDBOX_START';

export class SandboxError extends Error {
  readonly code: SandboxErrorCode;
  constructor(code: SandboxErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'SandboxError';
    this.code = code;
  }
}

export interface SandboxExecOptions {
  cwd: string;
  onData: (chunk: Buffer) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface SandboxExecResult {
  exitCode: number | null;
  truncated: boolean;
}

export interface SandboxGlobOptions {
  ignore: string[];
  limit: number;
}

/** A running sandbox bound to one user turn. All paths are absolute. */
export interface SandboxSession {
  readFile(path: string): Promise<Buffer>;
  access(path: string, mode: 'r' | 'rw'): Promise<void>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<{ isDirectory: boolean }>;
  readdir(path: string): Promise<string[]>;
  detectImageMimeType(path: string): Promise<string | null>;
  glob(pattern: string, cwd: string, opts: SandboxGlobOptions): Promise<string[]>;
  exec(command: string, opts: SandboxExecOptions): Promise<SandboxExecResult>;
  dispose(): Promise<void>;
}

export interface SandboxPreflightResult {
  ok: boolean;
  detail: string;
}

/** The path view a backend presents to tools (bwrap maps home to /workspace). */
export interface SandboxViewPaths {
  home: string;
  workspace: string;
}

export interface SandboxProvider {
  /** 'bwrap' | 'host' (P2: 'docker'). */
  readonly name: string;
  preflight(): Promise<SandboxPreflightResult>;
  start(policy: SandboxPolicy): Promise<SandboxSession>;
  /** In-sandbox view of user home/workspace; tools and approval use these paths. */
  viewPaths(policy: SandboxPolicy): SandboxViewPaths;
}

export type SandboxMode = 'required' | 'auto' | 'off';

export interface SandboxLimits {
  bashTimeoutMs: number;
  bashMaxTimeoutMs: number;
  outputMaxBytes: number;
  fileMaxBytes: number;
}

export interface SandboxPolicy {
  /** Raw backend name; the provider factory rejects unknown values. */
  backend: string;
  mode: SandboxMode;
  permission: PermissionMode;
  /** Open by default; OTEAM_AGENT_NETWORK=off disables it. */
  network: boolean;
  userHome: string;
  workspacePath: string;
  oteamHome: string;
  runtimeDir: string;
  bwrapPath?: string;
  nodePath?: string;
  limits: SandboxLimits;
}

export const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  bashTimeoutMs: 120_000,
  bashMaxTimeoutMs: 600_000,
  outputMaxBytes: 10 * 1024 * 1024,
  fileMaxBytes: 25 * 1024 * 1024,
};

/** Tool allowlist per permission. grep is never registered (no ops injection). */
export function sandboxToolNames(permission: PermissionMode): string[] {
  return permission === 'read-only'
    ? ['read', 'ls', 'find']
    : ['read', 'ls', 'find', 'write', 'edit', 'bash'];
}