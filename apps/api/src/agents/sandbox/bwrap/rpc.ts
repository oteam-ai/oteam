/**
 * JSONL RPC codec for the sandbox tool host (stdio transport).
 * Self-contained: node builtins + sandbox error types only, so both the host
 * client and the sandboxed child can use it.
 *
 * Frames: request {v:1,id,method,params}, response {v:1,id,ok,result|error},
 * events {v:1,event:'hello'|'exec.data',...}. One frame per line, ≤32MB.
 */
import { SandboxError } from '../sandbox';

export const RPC_VERSION = 1;
export const MAX_FRAME_BYTES = 32 * 1024 * 1024;
export const MAX_CHUNK_BYTES = 64 * 1024;

export interface RpcRequest {
  v: 1;
  id: number;
  method: string;
  params: Record<string, unknown>;
}

export interface RpcSuccess {
  v: 1;
  id: number;
  ok: true;
  result: unknown;
}

export interface RpcFailure {
  v: 1;
  id: number;
  ok: false;
  error: { code: string; message: string };
}

export type RpcResponse = RpcSuccess | RpcFailure;

export interface RpcHelloEvent {
  v: 1;
  event: 'hello';
  pid: number;
  version: string;
}

export interface RpcExecDataEvent {
  v: 1;
  event: 'exec.data';
  execId: number;
  dataB64: string;
}

export interface RpcTermDataEvent {
  v: 1;
  event: 'term.data';
  termId: number;
  dataB64: string;
}

export interface RpcTermExitEvent {
  v: 1;
  event: 'term.exit';
  termId: number;
  exitCode: number | null;
}

export type RpcEvent =
  | RpcHelloEvent
  | RpcExecDataEvent
  | RpcTermDataEvent
  | RpcTermExitEvent;
export type RpcFrame = RpcRequest | RpcResponse | RpcEvent;

export function encodeFrame(frame: RpcFrame): string {
  return `${JSON.stringify(frame)}\n`;
}

function badRequest(message: string): SandboxError {
  return new SandboxError('E_BAD_REQUEST', message);
}

/** Parses one line into a validated frame; throws SandboxError on bad input. */
export function parseFrame(line: string): RpcFrame {
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    throw badRequest('invalid JSON');
  }
  if (typeof obj !== 'object' || obj === null) throw badRequest('frame not an object');
  const rec = obj as Record<string, unknown>;
  if (rec.v !== RPC_VERSION) throw badRequest('unsupported protocol version');

  if (typeof rec.event === 'string') {
    if (rec.event === 'hello' && typeof rec.pid === 'number') {
      return { v: 1, event: 'hello', pid: rec.pid, version: String(rec.version ?? '') };
    }
    if (
      rec.event === 'exec.data' &&
      typeof rec.execId === 'number' &&
      typeof rec.dataB64 === 'string'
    ) {
      return { v: 1, event: 'exec.data', execId: rec.execId, dataB64: rec.dataB64 };
    }
    if (
      rec.event === 'term.data' &&
      typeof rec.termId === 'number' &&
      typeof rec.dataB64 === 'string'
    ) {
      return { v: 1, event: 'term.data', termId: rec.termId, dataB64: rec.dataB64 };
    }
    if (
      rec.event === 'term.exit' &&
      typeof rec.termId === 'number' &&
      (rec.exitCode === null || typeof rec.exitCode === 'number')
    ) {
      return {
        v: 1,
        event: 'term.exit',
        termId: rec.termId,
        exitCode: rec.exitCode as number | null,
      };
    }
    throw badRequest('malformed event');
  }

  if (typeof rec.id !== 'number' || !Number.isInteger(rec.id)) {
    throw badRequest('missing or invalid id');
  }
  if (typeof rec.method === 'string') {
    const params =
      typeof rec.params === 'object' && rec.params !== null
        ? (rec.params as Record<string, unknown>)
        : {};
    return { v: 1, id: rec.id, method: rec.method, params };
  }
  if (rec.ok === true) {
    return { v: 1, id: rec.id, ok: true, result: rec.result };
  }
  if (rec.ok === false) {
    const err = rec.error as Record<string, unknown> | undefined;
    if (err && typeof err.code === 'string' && typeof err.message === 'string') {
      return { v: 1, id: rec.id, ok: false, error: { code: err.code, message: err.message } };
    }
    throw badRequest('malformed error');
  }
  throw badRequest('unrecognized frame');
}

export interface FrameDecoderHandlers {
  onFrame: (frame: RpcFrame) => void;
  onError: (err: SandboxError) => void;
}

/**
 * Streaming line decoder. Bad frames are reported via onError without killing
 * the stream; oversized lines are dropped whole (E_SIZE_LIMIT).
 */
export function createFrameDecoder(handlers: FrameDecoderHandlers): {
  push: (chunk: Buffer) => void;
} {
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  let overflow = false;

  function handleLine(line: Buffer): void {
    if (line.length === 0) return;
    if (line.length > MAX_FRAME_BYTES) {
      handlers.onError(new SandboxError('E_SIZE_LIMIT', 'frame too large'));
      return;
    }
    let frame: RpcFrame;
    try {
      frame = parseFrame(line.toString('utf8'));
    } catch (err) {
      handlers.onError(
        err instanceof SandboxError ? err : badRequest('invalid frame'),
      );
      return;
    }
    handlers.onFrame(frame);
  }

  return {
    push(chunk: Buffer): void {
      let start = 0;
      for (let i = 0; i < chunk.length; i += 1) {
        if (chunk[i] !== 0x0a) continue;
        const line = Buffer.concat([...pending, chunk.subarray(start, i)]);
        pending = [];
        pendingBytes = 0;
        start = i + 1;
        if (overflow) {
          overflow = false;
          continue;
        }
        handleLine(line);
      }
      if (start >= chunk.length || overflow) return;
      const rest = chunk.subarray(start);
      pendingBytes += rest.length;
      if (pendingBytes > MAX_FRAME_BYTES) {
        overflow = true;
        pending = [];
        pendingBytes = 0;
        handlers.onError(new SandboxError('E_SIZE_LIMIT', 'frame too large'));
        return;
      }
      pending.push(rest);
    },
  };
}