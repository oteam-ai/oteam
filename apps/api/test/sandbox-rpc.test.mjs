import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  createFrameDecoder,
  encodeFrame,
  MAX_FRAME_BYTES,
  parseFrame,
} from '../src/agents/sandbox/bwrap/rpc.ts';
import { DEFAULT_SANDBOX_LIMITS } from '../src/agents/sandbox/sandbox.ts';

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url));

function collect() {
  const frames = [];
  const errors = [];
  const decoder = createFrameDecoder({
    onFrame: (frame) => frames.push(frame),
    onError: (err) => errors.push(err),
  });
  return { frames, errors, decoder };
}

test('request/response/event roundtrip', () => {
  const frames = [
    { v: 1, id: 1, method: 'fs.readFile', params: { path: '/x' } },
    { v: 1, id: 1, ok: true, result: { dataB64: 'aGk=' } },
    { v: 1, id: 2, ok: false, error: { code: 'E_PATH_DENIED', message: 'no' } },
    { v: 1, event: 'hello', pid: 42, version: '1' },
    { v: 1, event: 'exec.data', execId: 3, dataB64: 'aGk=' },
  ];
  for (const frame of frames) {
    assert.deepEqual(parseFrame(encodeFrame(frame).trimEnd()), frame);
  }
});

test('invalid JSON line reports E_BAD_REQUEST without killing the stream', () => {
  const { frames, errors, decoder } = collect();
  decoder.push(Buffer.from('{not json}\n'));
  decoder.push(Buffer.from(encodeFrame({ v: 1, id: 9, ok: true, result: 1 })));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'E_BAD_REQUEST');
  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, 9);
});

test('missing id, wrong version, non-string method are E_BAD_REQUEST', () => {
  for (const bad of [
    '{"v":1,"method":"ping"}',
    '{"v":2,"id":1,"method":"ping"}',
    '{"v":1,"id":1,"method":123}',
    '{"v":1,"id":"x","ok":true}',
    '"just a string"',
  ]) {
    assert.throws(() => parseFrame(bad), (err) => err.code === 'E_BAD_REQUEST');
  }
});

test('unknown method gets E_UNKNOWN_METHOD from a live child', async () => {
  const home = mkdtempSync(join(tmpdir(), 'oteam-rpc-'));
  const config = { userHome: home, workspacePath: home, writable: true, limits: DEFAULT_SANDBOX_LIMITS };
  const child = spawn(
    process.execPath,
    [
      '--import', join(TEST_DIR, 'ts-resolve.mjs'),
      join(TEST_DIR, '../src/agents/sandbox/bwrap/tool-host.child.ts'),
      JSON.stringify(config),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  try {
    const { frames, decoder } = collect();
    child.stdout.on('data', (chunk) => decoder.push(chunk));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('hello timeout')), 5000);
      const wait = setInterval(() => {
        if (frames.some((f) => f.event === 'hello')) {
          clearTimeout(timer);
          clearInterval(wait);
          resolve();
        }
      }, 20);
    });
    child.stdin.write(encodeFrame({ v: 1, id: 7, method: 'no.such.method', params: {} }));
    child.stdin.write(encodeFrame({ v: 1, id: 8, method: 'ping', params: {} }));
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('response timeout')), 5000);
      const wait = setInterval(() => {
        const failure = frames.find((f) => f.id === 7 && f.ok === false);
        const pong = frames.find((f) => f.id === 8 && f.ok === true);
        if (failure && pong) {
          clearTimeout(timer);
          clearInterval(wait);
          resolve(failure);
        }
      }, 20);
    });
    assert.equal(response.error.code, 'E_UNKNOWN_METHOD');
  } finally {
    child.kill('SIGKILL');
  }
});

test('oversized frame reports E_SIZE_LIMIT and the stream survives', () => {
  const { frames, errors, decoder } = collect();
  decoder.push(Buffer.from(`${'x'.repeat(MAX_FRAME_BYTES + 1)}\n`));
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'E_SIZE_LIMIT');
  decoder.push(Buffer.from(encodeFrame({ v: 1, id: 5, ok: true, result: null })));
  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, 5);
});

test('binary payload survives base64 roundtrip byte-for-byte', () => {
  const raw = Buffer.from([0xff, 0x00, 0xfe, 0x80, 0x0a, 0x22, 0x5c]);
  const frame = { v: 1, id: 1, ok: true, result: { dataB64: raw.toString('base64') } };
  const parsed = parseFrame(encodeFrame(frame).trimEnd());
  assert.deepEqual(Buffer.from(parsed.result.dataB64, 'base64'), raw);
});

test('split and coalesced chunks decode correctly', () => {
  const { frames, decoder } = collect();
  const line = Buffer.from(encodeFrame({ v: 1, id: 1, ok: true, result: 'a' }));
  const third = Math.ceil(line.length / 3);
  decoder.push(line.subarray(0, third));
  decoder.push(line.subarray(third, third * 2));
  assert.equal(frames.length, 0);
  decoder.push(line.subarray(third * 2));
  assert.equal(frames.length, 1);

  const two = Buffer.concat([
    Buffer.from(encodeFrame({ v: 1, id: 2, ok: true, result: 'b' })),
    Buffer.from(encodeFrame({ v: 1, id: 3, ok: true, result: 'c' })),
  ]);
  decoder.push(two);
  assert.equal(frames.length, 3);
  assert.deepEqual(frames.map((f) => f.id), [1, 2, 3]);
});

test('interleaved exec.data events stay ordered per execId', () => {
  const { frames, decoder } = collect();
  const events = [
    { execId: 1, dataB64: 'MQ==' },
    { execId: 2, dataB64: 'Mg==' },
    { execId: 1, dataB64: 'Mw==' },
    { execId: 2, dataB64: 'NA==' },
  ];
  decoder.push(Buffer.from(events.map((e) => encodeFrame({ v: 1, event: 'exec.data', ...e })).join('')));
  const byExec = new Map();
  for (const frame of frames) {
    if (frame.event !== 'exec.data') continue;
    const list = byExec.get(frame.execId) ?? [];
    list.push(Buffer.from(frame.dataB64, 'base64').toString());
    byExec.set(frame.execId, list);
  }
  assert.deepEqual(byExec.get(1), ['1', '3']);
  assert.deepEqual(byExec.get(2), ['2', '4']);
});