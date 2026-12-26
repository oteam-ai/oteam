/**
 * Sandbox-side tool host. Executed by the sandbox node inside bwrap; the host
 * API process talks to it over stdin/stdout JSONL.
 *
 * SELF-CONTAINED: only node builtins and sibling sandbox modules may be
 * imported — no common/, config/, or @oteam/shared runtime values. Compiled
 * to CJS by nest build and ro-mounted at /opt/oteam/sandbox.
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
import type { SandboxLimits } from '../sandbox';
import { createFrameDecoder, encodeFrame, MAX_CHUNK_BYTES } from './rpc';
import type { RpcFrame, RpcRequest } from './rpc';

interface ChildConfig {
  userHome: string;
  workspacePath: string;
  writable: boolean;
  limits: SandboxLimits;
}

interface ExecEntry {
  running: RunningExec;
  aborted: boolean;
}

function send(frame: RpcFrame): void {
  process.stdout.write(encodeFrame(frame));
}

function respond(id: number, result: unknown): void {
  send({ v: 1, id, ok: true, result });
}

function toSandboxError(err: unknown): SandboxError {
  if (err instanceof SandboxError) return err;
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return new SandboxError('E_NOT_FOUND', 'path not found');
  if (code === 'EACCES' || code === 'EPERM') return new SandboxError('E_PATH_DENIED', 'permission denied');
  return new SandboxError('E_IO', err instanceof Error ? err.message : 'io error');
}

function fail(id: number, err: unknown): void {
  const e = toSandboxError(err);
  send({ v: 1, id, ok: false, error: { code: e.code, message: e.message } });
}

function requireString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value === '') {
    throw new SandboxError('E_BAD_REQUEST', `missing ${key}`);
  }
  return value;
}

async function main(): Promise<void> {
  const config = JSON.parse(process.argv[2] ?? '{}') as ChildConfig;
  const limits = config.limits;
  const policy: PathPolicy = await createPathPolicy({
    roots: [config.userHome, '/tmp'],
    writable: config.writable,
  });
  const env = buildAgentEnv({ home: config.userHome });
  const execs = new Map<number, ExecEntry>();
  const terminals = new Map<number, ReturnType<typeof spawn>>();

  function killProcessGroup(child: ReturnType<typeof spawn>): void {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }

  function killAllTerminals(): void {
    for (const child of terminals.values()) killProcessGroup(child);
    terminals.clear();
  }

  function sendTermData(termId: number, chunk: Buffer): void {
    for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK_BYTES) {
      send({
        v: 1,
        event: 'term.data',
        termId,
        dataB64: chunk.subarray(offset, offset + MAX_CHUNK_BYTES).toString('base64'),
      });
    }
  }

  function sendExecData(execId: number, chunk: Buffer): void {
    for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK_BYTES) {
      send({
        v: 1,
        event: 'exec.data',
        execId,
        dataB64: chunk.subarray(offset, offset + MAX_CHUNK_BYTES).toString('base64'),
      });
    }
  }

  async function handle(req: RpcRequest): Promise<void> {
    const { id, method, params } = req;
    switch (method) {
      case 'ping':
        respond(id, { pong: true });
        return;
      case 'shutdown':
        respond(id, {});
        for (const entry of execs.values()) entry.running.kill();
        killAllTerminals();
        setTimeout(() => process.exit(0), 50).unref();
        return;
      case 'fs.readFile': {
        const p = await policy.resolveRead(requireString(params, 'path'));
        const info = await fsp.stat(p);
        if (info.size > limits.fileMaxBytes) throw new SandboxError('E_SIZE_LIMIT', 'file too large');
        const data = await fsp.readFile(p);
        respond(id, { dataB64: data.toString('base64') });
        return;
      }
      case 'fs.access': {
        const mode = params.mode === 'rw' ? 'rw' : 'r';
        const p = mode === 'rw'
          ? await policy.resolveWrite(requireString(params, 'path'))
          : await policy.resolveRead(requireString(params, 'path'));
        await fsp.access(p, mode === 'rw' ? constants.W_OK : constants.R_OK);
        respond(id, {});
        return;
      }
      case 'fs.writeFile': {
        const p = await policy.resolveWrite(requireString(params, 'path'));
        const content = requireString(params, 'content');
        if (Buffer.byteLength(content, 'utf8') > limits.fileMaxBytes) {
          throw new SandboxError('E_SIZE_LIMIT', 'content too large');
        }
        const handle2 = await fsp.open(
          p,
          constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
          0o600,
        );
        try {
          await handle2.writeFile(content, 'utf8');
        } finally {
          await handle2.close();
        }
        respond(id, {});
        return;
      }
      case 'fs.mkdir': {
        const p = await policy.resolveWriteDir(requireString(params, 'path'));
        await fsp.mkdir(p, { recursive: true });
        respond(id, {});
        return;
      }
      case 'fs.exists': {
        try {
          await policy.resolveRead(requireString(params, 'path'));
          respond(id, { exists: true });
        } catch (err) {
          if (err instanceof SandboxError && err.code === 'E_NOT_FOUND') respond(id, { exists: false });
          else throw err;
        }
        return;
      }
      case 'fs.stat': {
        const p = await policy.resolveRead(requireString(params, 'path'));
        const info = await fsp.lstat(p);
        respond(id, { isDirectory: info.isDirectory() });
        return;
      }
      case 'fs.readdir': {
        const p = await policy.resolveDir(requireString(params, 'path'));
        respond(id, { entries: await fsp.readdir(p) });
        return;
      }
      case 'fs.detectImageMimeType': {
        const p = await policy.resolveRead(requireString(params, 'path'));
        const handle2 = await fsp.open(p, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const buf = Buffer.alloc(32);
          const { bytesRead } = await handle2.read(buf, 0, 32, 0);
          respond(id, { mime: detectMime(buf.subarray(0, bytesRead)) });
        } finally {
          await handle2.close();
        }
        return;
      }
      case 'fs.glob': {
        const cwdReal = await policy.resolveDir(requireString(params, 'cwd'));
        const pattern = requireString(params, 'pattern');
        const ignore = Array.isArray(params.ignore) ? params.ignore.filter((x): x is string => typeof x === 'string') : [];
        const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.floor(params.limit) : 1000;
        respond(id, { paths: await walkGlob(cwdReal, pattern, ignore, limit) });
        return;
      }
      case 'exec.start': {
        const command = requireString(params, 'command');
        const cwdReal = await policy.resolveDir(requireString(params, 'cwd'));
        const requested = typeof params.timeoutMs === 'number' && params.timeoutMs > 0
          ? params.timeoutMs
          : limits.bashTimeoutMs;
        const timeoutMs = Math.min(requested, limits.bashMaxTimeoutMs);
        const entry: ExecEntry = {
          aborted: false,
          running: runExec({
            command,
            cwd: cwdReal,
            env,
            timeoutMs,
            outputMaxBytes: limits.outputMaxBytes,
            onData: (chunk) => sendExecData(id, chunk),
          }),
        };
        execs.set(id, entry);
        try {
          const result = await entry.running.promise;
          if (entry.aborted) throw new SandboxError('E_ABORTED', 'exec aborted');
          respond(id, result);
        } finally {
          execs.delete(id);
        }
        return;
      }
      case 'exec.kill': {
        const execId = params.execId;
        if (typeof execId === 'number') {
          const entry = execs.get(execId);
          if (entry) {
            entry.aborted = true;
            entry.running.kill();
          }
        }
        respond(id, {});
        return;
      }
      case 'term.start': {
        const termId = params.termId;
        if (typeof termId !== 'number' || !Number.isInteger(termId)) {
          throw new SandboxError('E_BAD_REQUEST', 'missing termId');
        }
        const shellPath = requireString(params, 'shell');
        const cwdReal = await policy.resolveDir(requireString(params, 'cwd'));
        const termEnv = { ...env, TERM: 'xterm-256color', SHELL: shellPath };
        const child = spawn('script', ['-e', '-q', '-f', '-c', shellPath, '/dev/null'], {
          cwd: cwdReal,
          env: termEnv,
          detached: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        terminals.set(termId, child);
        let exited = false;
        const finish = (exitCode: number | null): void => {
          if (exited) return;
          exited = true;
          if (terminals.get(termId) === child) terminals.delete(termId);
          send({ v: 1, event: 'term.exit', termId, exitCode });
        };
        child.stdout?.on('data', (chunk: Buffer) => sendTermData(termId, chunk));
        child.stderr?.on('data', (chunk: Buffer) => sendTermData(termId, chunk));
        child.stdin?.on('error', () => undefined);
        child.on('error', (err) => {
          sendTermData(termId, Buffer.from(`\r\n[terminal error] ${err.message}\r\n`));
          finish(null);
        });
        child.on('exit', (code, signal) => finish(code ?? (signal ? 128 : null)));
        respond(id, {});
        return;
      }
      case 'term.input': {
        const termId = params.termId;
        const dataB64 = params.dataB64;
        if (typeof termId !== 'number' || typeof dataB64 !== 'string') {
          throw new SandboxError('E_BAD_REQUEST', 'invalid terminal input');
        }
        const child = terminals.get(termId);
        if (child?.stdin !== null && child?.stdin !== undefined && !child.stdin.destroyed) {
          child.stdin.write(Buffer.from(dataB64, 'base64'));
        }
        respond(id, {});
        return;
      }
      case 'term.kill': {
        const termId = params.termId;
        if (typeof termId === 'number') {
          const child = terminals.get(termId);
          if (child !== undefined) {
            killProcessGroup(child);
            terminals.delete(termId);
          }
        }
        respond(id, {});
        return;
      }
      default:
        throw new SandboxError('E_UNKNOWN_METHOD', `unknown method: ${method}`);
    }
  }

  const decoder = createFrameDecoder({
    onFrame(frame) {
      if ('method' in frame) {
        handle(frame).catch((err) => fail(frame.id, err));
      }
    },
    onError(err) {
      send({ v: 1, id: 0, ok: false, error: { code: err.code, message: err.message } });
    },
  });

  process.stdin.on('data', (chunk: Buffer) => decoder.push(chunk));
  process.stdin.on('end', () => {
    for (const entry of execs.values()) entry.running.kill();
    killAllTerminals();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    for (const entry of execs.values()) entry.running.kill();
    killAllTerminals();
    process.exit(0);
  });
  process.on('uncaughtException', (err) => {
    process.stderr.write(`[tool-host] uncaught: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  });

  send({ v: 1, event: 'hello', pid: process.pid, version: '1' });
}

main().catch((err) => {
  process.stderr.write(`[tool-host] startup failed: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});