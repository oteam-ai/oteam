import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PageIndexRuntimeService } from '../src/knowledge/pageindex-runtime.service.ts';

function withFakePython(source, run) {
  const directory = mkdtempSync(join(tmpdir(), 'oteam-pageindex-test-'));
  const python = join(directory, process.platform === 'win32' ? 'python.cmd' : 'python');
  writeFileSync(python, process.platform === 'win32' ? `@echo off\r\n${source}\r\n` : `#!/bin/sh\n${source}\n`, { mode: 0o700 });
  chmodSync(python, 0o700);
  const previousPython = process.env.OTEAM_PAGEINDEX_PYTHON;
  const previousWorker = process.env.OTEAM_PAGEINDEX_WORKER;
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_PAGEINDEX_PYTHON = python;
  process.env.OTEAM_PAGEINDEX_WORKER = join(directory, 'worker.py');
  process.env.OTEAM_HOME = directory;
  return Promise.resolve()
    .then(() => run(new PageIndexRuntimeService()))
    .finally(() => {
      if (previousPython === undefined) delete process.env.OTEAM_PAGEINDEX_PYTHON;
      else process.env.OTEAM_PAGEINDEX_PYTHON = previousPython;
      if (previousWorker === undefined) delete process.env.OTEAM_PAGEINDEX_WORKER;
      else process.env.OTEAM_PAGEINDEX_WORKER = previousWorker;
      if (previousHome === undefined) delete process.env.OTEAM_HOME;
      else process.env.OTEAM_HOME = previousHome;
      rmSync(directory, { recursive: true, force: true });
    });
}

test('worker failure responses reject instead of leaving the task pending', async () => {
  await withFakePython(`printf '%s' '{"ok":false,"error":{"code":"WORKER_REJECTED","message":"failed"}}'`, async (service) => {
    await assert.rejects(service.execute({ operation: 'test' }, 1000), { code: 'WORKER_REJECTED' });
  });
});

test('nonzero worker exits surface stderr as WORKER_EXIT', async () => {
  await withFakePython(`printf '%s' 'worker exploded' >&2\nexit 7`, async (service) => {
    await assert.rejects(service.execute({ operation: 'test' }, 1000), (error) => {
      assert.equal(error.code, 'WORKER_EXIT');
      assert.match(error.message, /worker exploded/);
      return true;
    });
  });
});

test('malformed worker output is rejected as INVALID_RESPONSE', async () => {
  await withFakePython(`printf '%s' 'not-json'`, async (service) => {
    await assert.rejects(service.execute({ operation: 'test' }, 1000), { code: 'INVALID_RESPONSE' });
  });
});

test('oversized worker output is terminated as OUTPUT_TOO_LARGE', async () => {
  await withFakePython(`node -e 'process.stdout.write("x".repeat(9 * 1024 * 1024))'`, async (service) => {
    await assert.rejects(service.execute({ operation: 'test' }, 5000), { code: 'OUTPUT_TOO_LARGE' });
  });
});

test('worker timeout rejects and terminates the process group', async () => {
  await withFakePython('exec sleep 30', async (service) => {
    await assert.rejects(service.execute({ operation: 'test' }, 50), { code: 'TIMEOUT' });
  });
});

test('aborted worker tasks reject as CANCELLED', async () => {
  await withFakePython('exec sleep 30', async (service) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 50);
    try {
      await assert.rejects(service.execute({ operation: 'test' }, 5000, controller.signal), { code: 'CANCELLED' });
    } finally {
      clearTimeout(timer);
    }
  });
});

test('cancelling a queued worker task does not consume a slot later', async () => {
  await withFakePython('exec sleep 30', async (service) => {
    const controllers = [0, 1, 2].map(() => new AbortController());
    const tasks = controllers.map((controller) =>
      service.retrieve({}, controller.signal).catch((error) => error),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    controllers[2].abort();
    assert.equal((await tasks[2]).code, 'CANCELLED');
    controllers[0].abort();
    controllers[1].abort();
    assert.equal((await tasks[0]).code, 'CANCELLED');
    assert.equal((await tasks[1]).code, 'CANCELLED');
  });
});

function countStarts(directory) {
  try {
    return readFileSync(join(directory, 'starts'), 'utf8').length;
  } catch {
    return 0;
  }
}

test('index tasks run three at a time by default', async () => {
  await withFakePython('printf x >> "$HOME/starts"\nexec sleep 30', async (service) => {
    const directory = process.env.OTEAM_HOME;
    const controllers = [0, 1, 2, 3].map(() => new AbortController());
    const tasks = controllers.map((controller) =>
      service.index({}, controller.signal).catch((error) => error),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(countStarts(directory), 3);
    for (const controller of controllers) controller.abort();
    for (const task of tasks) assert.equal((await task).code, 'CANCELLED');
  });
});

test('knowledge-settings.json overrides the index concurrency limit', async () => {
  await withFakePython('printf x >> "$HOME/starts"\nexec sleep 30', async (service) => {
    const directory = process.env.OTEAM_HOME;
    mkdirSync(join(directory, '.runtime'), { recursive: true });
    writeFileSync(join(directory, '.runtime', 'knowledge-settings.json'), JSON.stringify({ indexConcurrency: 1 }));
    const controllers = [0, 1].map(() => new AbortController());
    const tasks = controllers.map((controller) =>
      service.index({}, controller.signal).catch((error) => error),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(countStarts(directory), 1);
    for (const controller of controllers) controller.abort();
    for (const task of tasks) assert.equal((await task).code, 'CANCELLED');
  });
});
