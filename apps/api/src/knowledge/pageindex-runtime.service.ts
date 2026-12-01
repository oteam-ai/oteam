import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { getOteamHome } from '../config/paths';
import { knowledgeIndexConcurrency } from './knowledge-settings';

export interface PageIndexBackend {
  apiKey?: string;
  apiBase?: string;
  apiVersion?: string;
  timeout?: number;
  maxRetries?: number;
}

export interface PageIndexConvertInput {
  sourcePath: string;
  outputPath: string;
  originalName: string;
}

export interface PageIndexConvertResult {
  format: string;
  characters: number;
  pageCount: number;
}

export interface PageIndexIndexInput {
  sourcePath: string;
  storagePath: string;
  documentId: string;
  version: number;
  displayName: string;
  indexModel: string;
  backend: PageIndexBackend;
  mode?: 'flash' | 'standard';
}

export interface PageIndexIndexResult {
  pageIndexDocId: string;
  name?: string;
  status?: string;
  pageCount?: number;
}

export interface PageIndexRetrieveInput {
  storagePath: string;
  docIds: string[];
  question: string;
  history?: { role: string; content: string }[];
  retrievalModel: string;
  backend: PageIndexBackend;
  maxTurns?: number;
  maxPages?: number;
  maxOutputTokens?: number;
}

export interface PageIndexEvidence {
  pageIndexDocId: string;
  nodeId: string | null;
  pageIndex: number;
  text: string;
  reason: string;
}

export interface PageIndexRetrieveResult {
  evidence: PageIndexEvidence[];
  usage?: Record<string, unknown>;
  toolRounds?: number;
  model?: string;
}

export class PageIndexRuntimeError extends Error {
  constructor(
    message: string,
    readonly code = 'PAGEINDEX_ERROR',
  ) {
    super(message);
    this.name = 'PageIndexRuntimeError';
  }
}

interface WorkerSuccess<T> {
  ok: true;
  result: T;
}

interface WorkerFailure {
  ok: false;
  error: { code: string; message: string };
}

type WorkerResponse<T> = WorkerSuccess<T> | WorkerFailure;

const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;

export class PageIndexRuntimeService {
  private activeIndex = 0;
  private activeRetrieve = 0;
  private readonly indexWaiters: Array<{
    resolve: () => void;
    reject: (error: Error) => void;
    signal?: AbortSignal;
    onAbort: () => void;
  }> = [];
  private readonly retrieveWaiters: Array<{
    resolve: () => void;
    reject: (error: Error) => void;
    signal?: AbortSignal;
    onAbort: () => void;
  }> = [];

  private workerPath(): string {
    return (
      process.env.OTEAM_PAGEINDEX_WORKER ??
      join(__dirname, '../../resources/pageindex/worker.py')
    );
  }

  private pythonPath(): string {
    if (process.env.OTEAM_PAGEINDEX_PYTHON) return process.env.OTEAM_PAGEINDEX_PYTHON;
    const suffix = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
    return join(__dirname, '../../resources/pageindex/runtime', suffix);
  }

  private async acquire(kind: 'index' | 'retrieve', signal?: AbortSignal): Promise<() => void> {
    const cancelled = () => new PageIndexRuntimeError('PageIndex task cancelled.', 'CANCELLED');
    if (signal?.aborted) throw cancelled();
    const isIndex = kind === 'index';
    const active = () => (isIndex ? this.activeIndex : this.activeRetrieve);
    const waiters = isIndex ? this.indexWaiters : this.retrieveWaiters;
    const limit = isIndex ? knowledgeIndexConcurrency(process.env) : 2;
    let acquired = false;
    if (active() < limit) {
      acquired = true;
    } else {
      await new Promise<void>((resolve, reject) => {
        const waiter = {
          resolve,
          reject,
          signal,
          onAbort: () => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            reject(cancelled());
          },
        };
        waiters.push(waiter);
        signal?.addEventListener('abort', waiter.onAbort, { once: true });
      });
      acquired = false;
    }
    if (acquired) {
      if (isIndex) this.activeIndex += 1;
      else this.activeRetrieve += 1;
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (isIndex) this.activeIndex -= 1;
      else this.activeRetrieve -= 1;
      let next = waiters.shift();
      while (next) {
        next.signal?.removeEventListener('abort', next.onAbort);
        if (!next.signal?.aborted) {
          if (isIndex) this.activeIndex += 1;
          else this.activeRetrieve += 1;
          next.resolve();
          break;
        }
        next.reject(cancelled());
        next = waiters.shift();
      }
    };
    if (signal?.aborted) {
      release();
      throw cancelled();
    }
    return release;
  }

  private async execute<T>(
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> {
    const python = this.pythonPath();
    mkdirSync(join(getOteamHome(), 'tmp'), { recursive: true, mode: 0o700 });
    try {
      accessSync(python, constants.X_OK);
    } catch {
      throw new PageIndexRuntimeError(
        'PageIndex runtime is missing. Build it with pnpm --filter @oteam/api knowledge:runtime:build.',
        'RUNTIME_MISSING',
      );
    }

    return new Promise<T>((resolve, reject) => {
      const child = spawn(python, ['-I', '-u', this.workerPath()], {
        cwd: getOteamHome(),
        env: {
          PATH: process.env.PATH ?? '',
          HOME: getOteamHome(),
          TMPDIR: join(getOteamHome(), 'tmp'),
          LANG: 'C.UTF-8',
          LC_ALL: 'C.UTF-8',
          PYTHONNOUSERSITE: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          LITELLM_LOCAL_MODEL_COST_MAP: 'True',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;

      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const kill = () => {
        if (child.pid === undefined || child.killed) return;
        try {
          if (process.platform === 'win32') child.kill('SIGKILL');
          else process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      };
      const onAbort = () => {
        kill();
        fail(new PageIndexRuntimeError('PageIndex task cancelled.', 'CANCELLED'));
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
        fail(new PageIndexRuntimeError('PageIndex task timed out.', 'TIMEOUT'));
      }, timeoutMs);

      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
        if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
          kill();
          fail(new PageIndexRuntimeError('PageIndex output exceeds limit.', 'OUTPUT_TOO_LARGE'));
        }
      });
      child.stderr.on('data', (chunk: string) => {
        if (Buffer.byteLength(stderr) < MAX_STDERR_BYTES) stderr += chunk;
      });
      child.on('error', (error) => fail(new PageIndexRuntimeError(error.message, 'SPAWN_ERROR')));
      child.on('close', (code) => {
        if (settled) return;
        cleanup();
        if (timedOut) return;
        if (code !== 0) {
          fail(
            new PageIndexRuntimeError(
              `PageIndex worker exited with ${code}. ${stderr.trim().slice(-1000)}`,
              'WORKER_EXIT',
            ),
          );
          return;
        }
        try {
          const response = JSON.parse(stdout.trim()) as WorkerResponse<T>;
          if (response.ok) {
            settled = true;
            resolve(response.result);
          } else fail(new PageIndexRuntimeError(response.error.message, response.error.code));
        } catch (error) {
          fail(
            new PageIndexRuntimeError(
              error instanceof Error ? error.message : 'Invalid PageIndex worker response.',
              'INVALID_RESPONSE',
            ),
          );
        }
      });
      child.stdin.on('error', () => undefined);
      child.stdin.end(JSON.stringify(payload));
    });
  }

  async convert(input: PageIndexConvertInput): Promise<PageIndexConvertResult> {
    return this.execute<PageIndexConvertResult>(
      { operation: 'convert', ...input },
      120_000,
    );
  }

  async health(): Promise<{ ready: boolean; version?: string; sdk?: string; converter?: string; error?: string }> {
    const python = this.pythonPath();
    try {
      accessSync(python, constants.X_OK);
      const result = await this.execute<{ version: string; sdk: string; converter?: string }>(
        { operation: 'health' },
        10_000,
      );
      return { ready: true, version: result.version, sdk: result.sdk, converter: result.converter };
    } catch (error) {
      return {
        ready: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async pageContent(input: {
    storagePath: string;
    pageIndexDocId: string;
    pageIndex: number;
  }): Promise<{ pageIndex: number; text: string }> {
    return this.execute<{ pageIndex: number; text: string }>(
      { operation: 'page', ...input },
      15_000,
    );
  }

  async deleteDocument(input: {
    storagePath: string;
    pageIndexDocId: string;
  }): Promise<{ deleted: boolean }> {
    return this.execute<{ deleted: boolean }>(
      { operation: 'delete', ...input },
      30_000,
    );
  }

  async index(input: PageIndexIndexInput, signal?: AbortSignal): Promise<PageIndexIndexResult> {
    const release = await this.acquire('index', signal);
    try {
      return await this.execute<PageIndexIndexResult>(
        { operation: 'index', ...input },
        30 * 60 * 1000,
        signal,
      );
    } finally {
      release();
    }
  }

  async retrieve(
    input: PageIndexRetrieveInput,
    signal?: AbortSignal,
  ): Promise<PageIndexRetrieveResult> {
    const release = await this.acquire('retrieve', signal);
    try {
      return await this.execute<PageIndexRetrieveResult>(
        { operation: 'retrieve', ...input },
        120_000,
        signal,
      );
    } finally {
      release();
    }
  }
}
