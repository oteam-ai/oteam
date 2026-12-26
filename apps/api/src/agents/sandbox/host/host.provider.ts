/**
 * Host direct-execution backend — DEVELOPMENT ONLY, NOT A SECURITY BOUNDARY.
 * Implements the same SandboxSession contract with the same path policy, env
 * whitelist, and limits enforced in-process (defense in depth), so the whole
 * tool chain is testable without bwrap. The provider factory refuses this
 * backend under mode=required.
 */
import { constants } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { buildAgentEnv } from '../env';
import { runExec } from '../exec-runner';
import type { RunningExec } from '../exec-runner';
import { detectMime, walkGlob } from '../fs-util';
import { createPathPolicy } from '../path-policy';
import type { PathPolicy } from '../path-policy';
import { SandboxError } from '../sandbox';
import type {
  SandboxExecOptions,
  SandboxExecResult,
  SandboxGlobOptions,
  SandboxPolicy,
  SandboxPreflightResult,
  SandboxProvider,
  SandboxSession,
  SandboxTerminalHandle,
  SandboxTerminalOptions,
  SandboxViewPaths,
} from '../sandbox';

export const HOST_WARNING = '[sandbox] HOST BACKEND — NOT A SECURITY BOUNDARY (development only)';

class HostSession implements SandboxSession {
  private dead = false;
  private readonly execs = new Set<RunningExec>();
  private readonly terminals = new Set<SandboxTerminalHandle>();
  private readonly env: Record<string, string>;
  private readonly policy: PathPolicy;
  private readonly limits: SandboxPolicy['limits'];

  constructor(policy: PathPolicy, limits: SandboxPolicy['limits'], userHome: string) {
    this.policy = policy;
    this.limits = limits;
    this.env = buildAgentEnv({ home: userHome });
  }

  private assertAlive(): void {
    if (this.dead) throw new SandboxError('E_SANDBOX_DEAD', 'sandbox session disposed');
  }

  async readFile(path: string): Promise<Buffer> {
    this.assertAlive();
    const p = await this.policy.resolveRead(path);
    const info = await fsp.stat(p);
    if (info.size > this.limits.fileMaxBytes) throw new SandboxError('E_SIZE_LIMIT', 'file too large');
    return fsp.readFile(p);
  }

  async access(path: string, mode: 'r' | 'rw'): Promise<void> {
    this.assertAlive();
    const p = mode === 'rw'
      ? await this.policy.resolveWrite(path)
      : await this.policy.resolveRead(path);
    await fsp.access(p, mode === 'rw' ? constants.W_OK : constants.R_OK);
  }

  async writeFile(path: string, content: string): Promise<void> {
    this.assertAlive();
    const p = await this.policy.resolveWrite(path);
    if (Buffer.byteLength(content, 'utf8') > this.limits.fileMaxBytes) {
      throw new SandboxError('E_SIZE_LIMIT', 'content too large');
    }
    const handle = await fsp.open(
      p,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(content, 'utf8');
    } finally {
      await handle.close();
    }
  }

  async mkdir(path: string): Promise<void> {
    this.assertAlive();
    const p = await this.policy.resolveWriteDir(path);
    await fsp.mkdir(p, { recursive: true });
  }

  async exists(path: string): Promise<boolean> {
    this.assertAlive();
    try {
      await this.policy.resolveRead(path);
      return true;
    } catch (err) {
      if (err instanceof SandboxError && err.code === 'E_NOT_FOUND') return false;
      throw err;
    }
  }

  async stat(path: string): Promise<{ isDirectory: boolean }> {
    this.assertAlive();
    const p = await this.policy.resolveRead(path);
    const info = await fsp.lstat(p);
    return { isDirectory: info.isDirectory() };
  }

  async readdir(path: string): Promise<string[]> {
    this.assertAlive();
    const p = await this.policy.resolveDir(path);
    return fsp.readdir(p);
  }

  async detectImageMimeType(path: string): Promise<string | null> {
    this.assertAlive();
    const p = await this.policy.resolveRead(path);
    const handle = await fsp.open(p, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const buf = Buffer.alloc(32);
      const { bytesRead } = await handle.read(buf, 0, 32, 0);
      return detectMime(buf.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  }

  async glob(pattern: string, cwd: string, opts: SandboxGlobOptions): Promise<string[]> {
    this.assertAlive();
    const cwdReal = await this.policy.resolveDir(cwd);
    return walkGlob(cwdReal, pattern, opts.ignore, opts.limit);
  }

  async exec(command: string, opts: SandboxExecOptions): Promise<SandboxExecResult> {
    this.assertAlive();
    const cwdReal = await this.policy.resolveDir(opts.cwd);
    const requested = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : this.limits.bashTimeoutMs;
    const timeoutMs = Math.min(requested, this.limits.bashMaxTimeoutMs);
    let aborted = false;
    const running = runExec({
      command,
      cwd: cwdReal,
      env: this.env,
      timeoutMs,
      outputMaxBytes: this.limits.outputMaxBytes,
      onData: opts.onData,
    });
    this.execs.add(running);
    const onAbort = (): void => {
      aborted = true;
      running.kill();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    if (opts.signal?.aborted) onAbort();
    try {
      const result = await running.promise;
      if (aborted) throw new SandboxError('E_ABORTED', 'exec aborted');
      return result;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
      this.execs.delete(running);
    }
  }

  async openTerminal(opts: SandboxTerminalOptions): Promise<SandboxTerminalHandle> {
    this.assertAlive();
    const cwdReal = await this.policy.resolveDir(opts.cwd);
    const env = { ...this.env, TERM: 'xterm-256color', SHELL: opts.shellPath };
    const child = spawn('script', ['-e', '-q', '-f', '-c', opts.shellPath, '/dev/null'], {
      cwd: cwdReal,
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let exited = false;
    let handle: SandboxTerminalHandle | null = null;
    const killGroup = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
      }
    };
    const finish = (code: number | null): void => {
      if (exited) return;
      exited = true;
      if (handle !== null) this.terminals.delete(handle);
      opts.onExit(code);
    };
    child.stdout?.on('data', (chunk: Buffer) => opts.onData(chunk));
    child.stderr?.on('data', (chunk: Buffer) => opts.onData(chunk));
    child.stdin?.on('error', () => undefined);
    child.on('error', (err) => {
      opts.onData(Buffer.from(`\r\n[terminal error] ${err.message}\r\n`));
      finish(null);
    });
    child.on('exit', (code, signal) => finish(code ?? (signal ? 128 : null)));
    handle = {
      write: (data: string | Buffer): void => {
        if (!exited) child.stdin?.write(data);
      },
      kill: (): void => {
        if (!exited) killGroup();
      },
    };
    this.terminals.add(handle);
    return handle;
  }

  async dispose(): Promise<void> {
    this.dead = true;
    for (const running of this.execs) running.kill();
    this.execs.clear();
    for (const terminal of this.terminals) terminal.kill();
    this.terminals.clear();
  }
}

export class HostSandboxProvider implements SandboxProvider {
  readonly name = 'host';

  async preflight(): Promise<SandboxPreflightResult> {
    return { ok: true, detail: 'host backend available (not a security boundary)' };
  }

  viewPaths(policy: SandboxPolicy): SandboxViewPaths {
    // No mapping: the host backend operates on real paths.
    return { home: policy.userHome, workspace: policy.workspacePath };
  }

  async start(policy: SandboxPolicy): Promise<SandboxSession> {
    console.warn(HOST_WARNING);
    const pathPolicy = await createPathPolicy({
      roots: [policy.userHome, '/tmp'],
      writable: policy.permission !== 'read-only',
    });
    return new HostSession(pathPolicy, policy.limits, policy.userHome);
  }
}