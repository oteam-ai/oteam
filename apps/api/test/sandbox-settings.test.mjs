import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  SANDBOX_BACKENDS,
  clearSandboxSettingsCache,
  isSandboxBackend,
  readSandboxSettings,
  sandboxSettingsEnvOverlay,
  sandboxSettingsPath,
  writeSandboxSettings,
} from '../src/agents/sandbox/settings.ts';

function fixture() {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'oteam-sbx-settings-'));
  return { OTEAM_RUNTIME_DIR: runtimeDir };
}

test('isSandboxBackend accepts only known backends', () => {
  for (const backend of SANDBOX_BACKENDS) assert.equal(isSandboxBackend(backend), true);
  for (const bad of ['vm', '', null, undefined, 1, {}]) {
    assert.equal(isSandboxBackend(bad), false);
  }
});

test('sandboxSettingsPath honors OTEAM_RUNTIME_DIR and OTEAM_HOME', () => {
  const env = fixture();
  assert.equal(
    sandboxSettingsPath(env),
    join(env.OTEAM_RUNTIME_DIR, 'sandbox-settings.json'),
  );
  assert.equal(
    sandboxSettingsPath({ OTEAM_HOME: '/tmp/oteam-home' }),
    join('/tmp/oteam-home', '.runtime', 'sandbox-settings.json'),
  );
});

test('read returns null when no settings file exists', () => {
  const env = fixture();
  assert.equal(readSandboxSettings(env), null);
  assert.deepEqual(sandboxSettingsEnvOverlay(env), {});
});

test('write then read round-trips and file is 0600', () => {
  const env = fixture();
  writeSandboxSettings(env, { backend: 'docker' });
  const path = sandboxSettingsPath(env);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  clearSandboxSettingsCache();
  assert.deepEqual(readSandboxSettings(env), { backend: 'docker' });
  assert.deepEqual(sandboxSettingsEnvOverlay(env), { OTEAM_SANDBOX_BACKEND: 'docker' });
});

test('read serves from cache and invalidates on external change', () => {
  const env = fixture();
  writeSandboxSettings(env, { backend: 'bwrap' });
  const path = sandboxSettingsPath(env);
  assert.deepEqual(readSandboxSettings(env), { backend: 'bwrap' });

  const future = new Date(Date.now() + 5000);
  writeFileSync(path, JSON.stringify({ backend: 'host' }));
  utimesSync(path, future, future);
  assert.deepEqual(readSandboxSettings(env), { backend: 'host' });
});

test('invalid JSON or unknown backend reads as null', () => {
  const env = fixture();
  const path = sandboxSettingsPath(env);
  writeSandboxSettings(env, { backend: 'host' });

  const future = new Date(Date.now() + 5000);
  writeFileSync(path, '{not json');
  utimesSync(path, future, future);
  assert.equal(readSandboxSettings(env), null);

  const later = new Date(Date.now() + 10000);
  writeFileSync(path, JSON.stringify({ backend: 'vm' }));
  utimesSync(path, later, later);
  assert.equal(readSandboxSettings(env), null);
  assert.deepEqual(sandboxSettingsEnvOverlay(env), {});
});

test('deleting the file clears the cached selection', () => {
  const env = fixture();
  writeSandboxSettings(env, { backend: 'docker' });
  assert.deepEqual(readSandboxSettings(env), { backend: 'docker' });
  rmSync(sandboxSettingsPath(env));
  assert.equal(readSandboxSettings(env), null);
});

test('write replaces the previous selection atomically', () => {
  const env = fixture();
  writeSandboxSettings(env, { backend: 'bwrap' });
  writeSandboxSettings(env, { backend: 'host' });
  clearSandboxSettingsCache();
  assert.deepEqual(
    JSON.parse(readFileSync(sandboxSettingsPath(env), 'utf8')),
    { backend: 'host' },
  );
  assert.deepEqual(readSandboxSettings(env), { backend: 'host' });
});