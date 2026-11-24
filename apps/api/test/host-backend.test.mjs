import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveSandboxPolicy } from '../src/agents/sandbox/policy.ts';
import { AGENT_ENV_KEYS } from '../src/agents/sandbox/env.ts';
import { HostSandboxProvider } from '../src/agents/sandbox/host/host.provider.ts';

// bash -c adds a few of its own exported variables on top of the whitelist.
const BASH_EXTRAS = new Set(['PWD', 'SHLVL', '_', 'OLDPWD', 'OPTERR', 'PS1']);

// Fixtures must live OUTSIDE /tmp: the host backend whitelists the real /tmp,
// so a sibling dir under /tmp would legitimately be readable.
const FIXTURES = [];
process.once('exit', () => {
  for (const base of FIXTURES) {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
});

function fixture(permission = 'workspace-write') {
  const base = mkdtempSync(join(homedir(), '.oteam-host-test-'));
  FIXTURES.push(base);
  const userHome = join(base, 'u1');
  mkdirSync(userHome);
  mkdirSync(join(base, 'u10'));
  writeFileSync(join(userHome, 'a.txt'), 'hello');
  writeFileSync(join(base, 'u10', 'secret.txt'), 'other user');
  const policy = resolveSandboxPolicy(
    { OTEAM_HOME: base },
    { permission, userHome, workspacePath: userHome },
  );
  return { base, userHome, policy };
}

async function start(permission) {
  const { base, userHome, policy } = fixture(permission);
  const session = await new HostSandboxProvider().start(policy);
  return { base, userHome, session };
}

function capture() {
  const chunks = [];
  return { chunks, onData: (chunk) => chunks.push(chunk), text: () => Buffer.concat(chunks).toString('utf8') };
}

test('readFile inside the user home succeeds', async () => {
  const { userHome, session } = await start();
  assert.equal((await session.readFile(join(userHome, 'a.txt'))).toString(), 'hello');
  await session.dispose();
});

test('host files and sibling users are denied in-process', async () => {
  const { base, userHome, session } = await start();
  await assert.rejects(session.readFile('/etc/passwd'), (err) => err.code === 'E_PATH_DENIED');
  await assert.rejects(
    session.readFile(join(base, 'u10', 'secret.txt')),
    (err) => err.code === 'E_PATH_DENIED',
  );
  await assert.rejects(
    session.readFile(join(userHome, '../u10/secret.txt')),
    (err) => err.code === 'E_PATH_DENIED',
  );
  await session.dispose();
});

test('read-only mode denies writes but allows reads', async () => {
  const { userHome, session } = await start('read-only');
  await assert.rejects(
    session.writeFile(join(userHome, 'new.txt'), 'x'),
    (err) => err.code === 'E_PATH_DENIED',
  );
  assert.equal((await session.readFile(join(userHome, 'a.txt'))).toString(), 'hello');
  await session.dispose();
});

test('exec timeout rejects with E_TIMEOUT', async () => {
  const { userHome, session } = await start();
  const out = capture();
  const startedAt = Date.now();
  await assert.rejects(
    session.exec('sleep 5', { cwd: userHome, onData: out.onData, timeoutMs: 1000 }),
    (err) => err.code === 'E_TIMEOUT',
  );
  assert.ok(Date.now() - startedAt < 4000);
  await session.dispose();
});

test('exec abort rejects with E_ABORTED', async () => {
  const { userHome, session } = await start();
  const controller = new AbortController();
  const out = capture();
  const promise = session.exec('sleep 5', {
    cwd: userHome,
    onData: out.onData,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(promise, (err) => err.code === 'E_ABORTED');
  await session.dispose();
});

test('exec environment is the whitelist, never host secrets', async () => {
  const { userHome, session } = await start();
  const out = capture();
  const result = await session.exec('env', { cwd: userHome, onData: out.onData });
  assert.equal(result.exitCode, 0);
  const keys = out.text().split('\n').filter(Boolean).map((line) => line.split('=')[0]);
  for (const key of keys) {
    assert.ok(
      AGENT_ENV_KEYS.includes(key) || BASH_EXTRAS.has(key),
      `unexpected env key: ${key}`,
    );
  }
  assert.ok(!keys.includes('DATABASE_URL'));
  assert.ok(out.text().includes(`HOME=${userHome}`));
  await session.dispose();
});

test('calls after dispose fail with E_SANDBOX_DEAD', async () => {
  const { userHome, session } = await start();
  await session.dispose();
  await assert.rejects(
    session.readFile(join(userHome, 'a.txt')),
    (err) => err.code === 'E_SANDBOX_DEAD',
  );
});

test('write/mkdir/stat/readdir/glob/exists roundtrip', async () => {
  const { userHome, session } = await start();
  await session.mkdir(join(userHome, 'sub'));
  await session.writeFile(join(userHome, 'sub', 'b.ts'), 'export const x = 1;');
  assert.equal(readFileSync(join(userHome, 'sub', 'b.ts'), 'utf8'), 'export const x = 1;');
  assert.deepEqual(await session.stat(join(userHome, 'sub')), { isDirectory: true });
  assert.deepEqual(await session.stat(join(userHome, 'a.txt')), { isDirectory: false });
  assert.ok((await session.readdir(join(userHome, 'sub'))).includes('b.ts'));
  assert.equal(await session.exists(join(userHome, 'sub', 'b.ts')), true);
  assert.equal(await session.exists(join(userHome, 'missing')), false);
  assert.deepEqual(
    await session.glob('**/*.ts', userHome, { ignore: [], limit: 100 }),
    ['sub/b.ts'],
  );
  await session.dispose();
});

test('detectImageMimeType sniffs png and rejects text', async () => {
  const { userHome, session } = await start();
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  writeFileSync(join(userHome, 'x.png'), png);
  assert.equal(await session.detectImageMimeType(join(userHome, 'x.png')), 'image/png');
  assert.equal(await session.detectImageMimeType(join(userHome, 'a.txt')), null);
  await session.dispose();
});