import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: JsonRpcError;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface AcpClientOptions {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  onNotification?: (method: string, params: Record<string, unknown>) => void;
  onRequest?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  onStderr?: (chunk: string) => void;
}

const DEFAULT_RPC_TIMEOUT_MS = 10 * 60 * 1000;
const STDERR_CAP = 8_192;

/**
 * Lightweight NDJSON JSON-RPC 2.0 client for Agent Client Protocol (ACP)
 * over stdio. Dependency-free so it works identically in NestJS CJS builds
 * and native Node ESM tests.
 */
export class AcpRpcClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private closed = false;
  private stderrBuf = '';

  constructor(private readonly opts: AcpClientOptions) {
    this.child = spawn(opts.command, opts.args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (this.stderrBuf.length < STDERR_CAP) {
        this.stderrBuf += text.slice(0, STDERR_CAP - this.stderrBuf.length);
      }
      this.opts.onStderr?.(text);
    });

    const rl = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: JsonRpcMessage;
      try {
        msg = JSON.parse(trimmed) as JsonRpcMessage;
      } catch {
        // Ignore non-JSON diagnostic lines emitted on stdout by noisy CLIs.
        return;
      }
      this.handleMessage(msg);
    });

    this.child.on('error', (err) => {
      this.failAll(new Error(`ACP process error (${opts.command}): ${err.message}`));
    });

    this.child.on('close', (code, signal) => {
      this.closed = true;
      const detail = this.stderrBuf.trim();
      const suffix = detail ? `: ${detail.slice(0, 400)}` : '';
      this.failAll(
        new Error(
          `ACP process (${opts.command}) exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})${suffix}`,
        ),
      );
    });
  }

  get stderr(): string {
    return this.stderrBuf.trim();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  setHandlers(handlers: {
    onNotification?: (method: string, params: Record<string, unknown>) => void;
    onRequest?: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  }): void {
    this.opts.onNotification = handlers.onNotification;
    this.opts.onRequest = handlers.onRequest;
  }

  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error(`ACP process (${this.opts.command}) is already closed`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP request timed out: ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      this.writeMessage({
        jsonrpc: '2.0',
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });
    });
  }

  notify(method: string, params?: Record<string, unknown>): void {
    if (this.closed) return;
    this.writeMessage({
      jsonrpc: '2.0',
      method,
      ...(params !== undefined ? { params } : {}),
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // ignore
    }
    try {
      this.child.kill('SIGTERM');
    } catch {
      // ignore
    }
    this.failAll(new Error('ACP client closed'));
  }

  private writeMessage(payload: Record<string, unknown>): void {
    try {
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    } catch (err) {
      this.failAll(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private handleMessage(msg: JsonRpcMessage): void {
    const hasId = msg.id !== undefined && msg.id !== null;
    const hasMethod = typeof msg.method === 'string';

    // Response to one of our outgoing requests.
    if (hasId && !hasMethod && typeof msg.id === 'number') {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        const extra = msg.error.data ? ` (${JSON.stringify(msg.error.data)})` : '';
        entry.reject(new Error(`${msg.error.message || 'ACP error'}${extra}`));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    // Incoming JSON-RPC request from the agent (e.g. session/request_permission).
    if (hasId && hasMethod) {
      const params = (msg.params && typeof msg.params === 'object'
        ? msg.params
        : {}) as Record<string, unknown>;
      const handler = this.opts.onRequest;
      if (!handler) {
        this.writeMessage({
          jsonrpc: '2.0',
          id: msg.id as string | number,
          error: { code: -32601, message: `Method not implemented: ${msg.method}` },
        });
        return;
      }
      void handler(msg.method!, params)
        .then((result) => {
          this.writeMessage({
            jsonrpc: '2.0',
            id: msg.id as string | number,
            result: result ?? {},
          });
        })
        .catch((err) => {
          this.writeMessage({
            jsonrpc: '2.0',
            id: msg.id as string | number,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : String(err),
            },
          });
        });
      return;
    }

    // Incoming JSON-RPC notification (e.g. session/update).
    if (!hasId && hasMethod) {
      const params = (msg.params && typeof msg.params === 'object'
        ? msg.params
        : {}) as Record<string, unknown>;
      this.opts.onNotification?.(msg.method!, params);
    }
  }

  private failAll(err: Error): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }
}
