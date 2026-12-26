/**
 * Host-side RPC client implementing SandboxSession over the bwrap child's
 * stdio. Fail closed: once the child dies every pending and future request
 * rejects with E_SANDBOX_DEAD — never a host fallback.
 */
import type { ChildProcess } from 'node:child_process';
import { SandboxError } from '../sandbox';
import type {
  SandboxExecOptions,
  SandboxExecResult,
  SandboxGlobOptions,
  SandboxLimits,
  SandboxSession,
  SandboxTerminalHandle,
  SandboxTerminalOptions,
} from '../sandbox';
import { createFrameDecoder, encodeFrame } from './rpc';

export interface ToolHostClientOptions {
  limits: SandboxLimits;
  audit?: (message: string) => void;
  helloTimeoutMs?: number;
}

interface Pending {
  resolve: (result: unknown) => void;
  reject: (err: SandboxError) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

export class ToolHostClient implements SandboxSession {
  private dead = false;
  private nextId = 1;
  private nextTermId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly execSubscribers = new Map<number, (chunk: Buffer) => void>();
  private readonly terminalSubscribers = new Map<
    number,
    { onData: (chunk: Buffer) => void; onExit: (exitCode: number | null) => void }
  >();
  private stderrTail = '';
  private readonly child: ChildProcess;
  private readonly opts: ToolHostClientOptions;
  readonly hello: Promise<{ pid: number }>;
  private helloResolve!: (value: { pid: number }) => void;
  private helloReject!: (err: SandboxError) => void;

  constructor(child: ChildProcess, opts: ToolHostClientOptions) {
    this.child = child;
    this.opts = opts;
    this.hello = new Promise<{ pid: number }>((res, rej) => {
      this.helloResolve = res;
      this.helloReject = rej;
    });
    const helloTimer = setTimeout(() => {
      this.helloReject(new SandboxError('E_SANDBOX_START', 'tool host hello timeout'));
      this.killGroup();
    }, opts.helloTimeoutMs ?? 5000);
    helloTimer.unref?.();
    this.hello.finally(() => clearTimeout(helloTimer)).catch(() => undefined);

    const decoder = createFrameDecoder({
      onFrame: (frame) => {
        if ('event' in frame) {
          if (frame.event === 'hello') {
            this.helloResolve({ pid: frame.pid });
          } else if (frame.event === 'exec.data') {
            this.execSubscribers.get(frame.execId)?.(Buffer.from(frame.dataB64, 'base64'));
          } else if (frame.event === 'term.data') {
            this.terminalSubscribers.get(frame.termId)?.onData(Buffer.from(frame.dataB64, 'base64'));
          } else if (frame.event === 'term.exit') {
            const subscriber = this.terminalSubscribers.get(frame.termId);
            this.terminalSubscribers.delete(frame.termId);
            subscriber?.onExit(frame.exitCode);
          }
          return;
        }
        if ('method' in frame) return;
        const entry = this.pending.get(frame.id);
        if (!entry) return;
        this.pending.delete(frame.id);
        if (frame.ok) {
          entry.resolve(frame.result);
        } else {
          const code = frame.error.code;
          if (code === 'E_PATH_DENIED' || code === 'E_TIMEOUT') {
            this.opts.audit?.(`denied/timeout code=${code}`);
          }
          entry.reject(new SandboxError(code as SandboxError['code'], frame.error.message));
        }
      },
      onError: (err) => {
        this.opts.audit?.(`bad frame from child: ${err.code}`);
      },
    });

    this.child.stdout?.on('data', (chunk: Buffer) => decoder.push(chunk));
    this.child.stderr?.on('data', (chunk: Buffer) => {
      if (this.stderrTail.length < 4096) this.stderrTail += chunk.toString('utf8');
    });
    this.child.on('exit', (code, signal) => {
      this.markDead(`child exited code=${code} signal=${signal ?? ''} ${this.stderrTail.trim()}`);
    });
    this.child.on('error', (err) => {
      this.markDead(`child error: ${err.message}`);
    });
  }

  private markDead(reason: string): void {
    if (this.dead) return;
    this.dead = true;
    this.opts.audit?.(`dead: ${reason}`);
    const err = new SandboxError('E_SANDBOX_DEAD', 'sandbox tool host is gone');
    this.helloReject(err);
    for (const entry of this.pending.values()) entry.reject(err);
    this.pending.clear();
    this.execSubscribers.clear();
    const terminals = [...this.terminalSubscribers.values()];
    this.terminalSubscribers.clear();
    for (const terminal of terminals) terminal.onExit(null);
  }

  private killGroup(): void {
    try {
      if (this.child.pid !== undefined) process.kill(-this.child.pid, 'SIGKILL');
    } catch {
      try {
        this.child.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }

  private sendRequest(method: string, params: Record<string, unknown>, id: number): Promise<unknown> {
    if (this.dead) return Promise.reject(new SandboxError('E_SANDBOX_DEAD', 'sandbox tool host is gone'));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin?.write(encodeFrame({ v: 1, id, method, params }));
    });
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    return this.sendRequest(method, params, this.nextId++);
  }

  async readFile(path: string): Promise<Buffer> {
    const result = asRecord(await this.request('fs.readFile', { path }));
    return Buffer.from(String(result.dataB64 ?? ''), 'base64');
  }

  async access(path: string, mode: 'r' | 'rw'): Promise<void> {
    await this.request('fs.access', { path, mode });
  }

  async writeFile(path: string, content: string): Promise<void> {
    await this.request('fs.writeFile', { path, content });
  }

  async mkdir(path: string): Promise<void> {
    await this.request('fs.mkdir', { path });
  }

  async exists(path: string): Promise<boolean> {
    const result = asRecord(await this.request('fs.exists', { path }));
    return result.exists === true;
  }

  async stat(path: string): Promise<{ isDirectory: boolean }> {
    const result = asRecord(await this.request('fs.stat', { path }));
    return { isDirectory: result.isDirectory === true };
  }

  async readdir(path: string): Promise<string[]> {
    const result = asRecord(await this.request('fs.readdir', { path }));
    return Array.isArray(result.entries) ? (result.entries as string[]) : [];
  }

  async detectImageMimeType(path: string): Promise<string | null> {
    const result = asRecord(await this.request('fs.detectImageMimeType', { path }));
    return typeof result.mime === 'string' ? result.mime : null;
  }

  async glob(pattern: string, cwd: string, opts: SandboxGlobOptions): Promise<string[]> {
    const result = asRecord(
      await this.request('fs.glob', { pattern, cwd, ignore: opts.ignore, limit: opts.limit }),
    );
    return Array.isArray(result.paths) ? (result.paths as string[]) : [];
  }

  async exec(command: string, opts: SandboxExecOptions): Promise<SandboxExecResult> {
    const id = this.nextId++;
    this.execSubscribers.set(id, opts.onData);
    const requested = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : this.opts.limits.bashTimeoutMs;
    const effective = Math.min(requested, this.opts.limits.bashMaxTimeoutMs);
    // Child is the timeout authority; host timer is a +2s backstop only.
    const backstop = setTimeout(() => {
      const entry = this.pending.get(id);
      if (entry) {
        this.pending.delete(id);
        entry.reject(new SandboxError('E_TIMEOUT', 'exec timed out (host backstop)'));
        this.request('exec.kill', { execId: id }).catch(() => undefined);
      }
    }, effective + 2000);
    backstop.unref?.();
    const onAbort = (): void => {
      this.request('exec.kill', { execId: id }).catch(() => undefined);
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const result = asRecord(await this.sendRequest('exec.start', {
        command,
        cwd: opts.cwd,
        timeoutMs: effective,
      }, id));
      return {
        exitCode: typeof result.exitCode === 'number' ? result.exitCode : null,
        truncated: result.truncated === true,
      };
    } finally {
      clearTimeout(backstop);
      opts.signal?.removeEventListener('abort', onAbort);
      this.execSubscribers.delete(id);
    }
  }

  async openTerminal(opts: SandboxTerminalOptions): Promise<SandboxTerminalHandle> {
    const termId = this.nextTermId++;
    this.terminalSubscribers.set(termId, {
      onData: opts.onData,
      onExit: (exitCode) => {
        this.terminalSubscribers.delete(termId);
        opts.onExit(exitCode);
      },
    });
    try {
      await this.request('term.start', {
        termId,
        shell: opts.shellPath,
        cwd: opts.cwd,
      });
    } catch (err) {
      this.terminalSubscribers.delete(termId);
      throw err;
    }
    return {
      write: (data: string | Buffer): void => {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
        void this.request('term.input', {
          termId,
          dataB64: bytes.toString('base64'),
        }).catch(() => undefined);
      },
      kill: (): void => {
        void this.request('term.kill', { termId }).catch(() => undefined);
      },
    };
  }

  async dispose(): Promise<void> {
    if (this.dead) {
      this.killGroup();
      return;
    }
    this.opts.audit?.('stopping');
    await Promise.race([
      this.request('shutdown', {}).catch(() => undefined),
      new Promise((r) => setTimeout(r, 1000)),
    ]);
    if (!this.dead) {
      await Promise.race([
        new Promise((r) => this.child.once('exit', r)),
        new Promise((r) => setTimeout(r, 1000)),
      ]);
    }
    this.killGroup();
    this.markDead('disposed');
  }
}