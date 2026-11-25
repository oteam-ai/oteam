import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveSandboxPolicy } from '../src/agents/sandbox/policy.ts';
import {
  createSandboxProvider,
  lazySandboxSession,
} from '../src/agents/sandbox/provider.ts';
import { DEFAULT_SANDBOX_LIMITS } from '../src/agents/sandbox/sandbox.ts';
import { HostSandboxProvider } from '../src/agents/sandbox/host/host.provider.ts';
import { BwrapSandboxProvider } from '../src/agents/sandbox/bwrap/bwrap.provider.ts';
import { DockerSandboxProvider } from '../src/agents/sandbox/docker/docker.provider.ts';

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url));
const SESSION_METHODS = [
  'readFile', 'access', 'writeFile', 'mkdir', 'exists', 'stat', 'readdir',
  'detectImageMimeType', 'glob', 'exec', 'dispose',
];

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'oteam-prov-'));
  const userHome = join(base, 'u1');
  mkdirSync(userHome);
  return { base, userHome };
}

function policyFor(overrides = {}, env = {}) {
  const { base, userHome } = fixture();
  return resolveSandboxPolicy(
    { OTEAM_HOME: base, ...env },
    { permission: 'workspace-write', userHome, workspacePath: userHome, ...overrides },
  );
}

function fakeProvider(name, preflightOk) {
  const session = Object.fromEntries(SESSION_METHODS.map((m) => [m, async () => undefined]));
  return {
    name,
    preflight: async () => ({ ok: preflightOk, detail: preflightOk ? 'ok' : 'probe failed' }),
    start: async () => session,
  };
}

test('policy defaults: bwrap backend, required mode, network open by default', () => {
  const policy = policyFor();
  assert.equal(policy.backend, 'bwrap');
  assert.equal(policy.mode, 'required');
  assert.equal(policy.network, true);
  assert.deepEqual(policy.limits, DEFAULT_SANDBOX_LIMITS);
  const danger = policyFor({ permission: 'danger-full-access' });
  assert.equal(danger.network, true);
  const off = policyFor({}, { OTEAM_AGENT_NETWORK: 'off' });
  assert.equal(off.network, false);
  const badMode = policyFor({}, { OTEAM_SANDBOX: 'whatever' });
  assert.equal(badMode.mode, 'required');
});

test('required + passing preflight returns the preferred backend', async () => {
  const bwrap = fakeProvider('bwrap', true);
  const provider = await createSandboxProvider(policyFor(), { providers: { bwrap } });
  assert.equal(provider, bwrap);
});

test('required + failing preflight throws, never falls back', async () => {
  const bwrap = fakeProvider('bwrap', false);
  const host = fakeProvider('host', true);
  await assert.rejects(
    createSandboxProvider(policyFor(), { providers: { bwrap, host } }),
    (err) => err.code === 'E_SANDBOX_START',
  );
});

test('host backend is rejected under required', async () => {
  await assert.rejects(
    createSandboxProvider(policyFor({}, { OTEAM_SANDBOX_BACKEND: 'host' }), {
      providers: { host: fakeProvider('host', true) },
    }),
    (err) => err.code === 'E_SANDBOX_START',
  );
});

test('auto falls back to host with a loud warning', async () => {
  const warnings = [];
  const host = fakeProvider('host', true);
  const provider = await createSandboxProvider(
    policyFor({}, { OTEAM_SANDBOX: 'auto' }),
    { providers: { bwrap: fakeProvider('bwrap', false), host }, audit: (m) => warnings.push(m) },
  );
  assert.equal(provider, host);
  assert.ok(warnings.some((w) => w.includes('NOT A SECURITY BOUNDARY')));
});

test('off always uses host with a warning', async () => {
  const warnings = [];
  const host = fakeProvider('host', true);
  const provider = await createSandboxProvider(
    policyFor({}, { OTEAM_SANDBOX: 'off' }),
    { providers: { host }, audit: (m) => warnings.push(m) },
  );
  assert.equal(provider, host);
  assert.ok(warnings.some((w) => w.includes('NOT A SECURITY BOUNDARY')));
});

test('unknown backend throws an explicit error', async () => {
  await assert.rejects(
    createSandboxProvider(policyFor({}, { OTEAM_SANDBOX_BACKEND: 'vm' })),
    (err) => err.code === 'E_BAD_REQUEST' && /unknown sandbox backend/.test(err.message),
  );
});

test('docker backend is selected when its preflight passes', async () => {
  const docker = fakeProvider('docker', true);
  const provider = await createSandboxProvider(
    policyFor({}, { OTEAM_SANDBOX_BACKEND: 'docker' }),
    { providers: { docker } },
  );
  assert.equal(provider, docker);
});

test('docker preflight failure under required throws, never falls back', async () => {
  await assert.rejects(
    createSandboxProvider(policyFor({}, { OTEAM_SANDBOX_BACKEND: 'docker' }), {
      providers: { docker: fakeProvider('docker', false), host: fakeProvider('host', true) },
    }),
    (err) => err.code === 'E_SANDBOX_START',
  );
});

test('docker preflight failure under auto falls back to host with a warning', async () => {
  const warnings = [];
  const host = fakeProvider('host', true);
  const provider = await createSandboxProvider(
    policyFor({}, { OTEAM_SANDBOX_BACKEND: 'docker', OTEAM_SANDBOX: 'auto' }),
    { providers: { docker: fakeProvider('docker', false), host }, audit: (m) => warnings.push(m) },
  );
  assert.equal(provider, host);
  assert.ok(warnings.some((w) => w.includes('NOT A SECURITY BOUNDARY')));
});

test('policy carries docker image and CLI overrides from env', () => {
  const policy = policyFor({}, {
    OTEAM_SANDBOX_BACKEND: 'docker',
    OTEAM_SANDBOX_DOCKER_IMAGE: 'node:22-bookworm-slim',
    OTEAM_SANDBOX_DOCKER_BIN: '/usr/bin/docker',
  });
  assert.equal(policy.backend, 'docker');
  assert.equal(policy.dockerImage, 'node:22-bookworm-slim');
  assert.equal(policy.dockerPath, '/usr/bin/docker');
});

test('lazy session defers start and disposes cleanly', async () => {
  let starts = 0;
  const inner = Object.fromEntries(SESSION_METHODS.map((m) => [m, async () => undefined]));
  const provider = {
    name: 'bwrap',
    preflight: async () => ({ ok: true, detail: '' }),
    start: async () => {
      starts += 1;
      return inner;
    },
  };
  const lazy = lazySandboxSession(provider, policyFor());
  assert.equal(starts, 0);
  await lazy.exists('/x');
  assert.equal(starts, 1);
  await lazy.readFile('/y');
  assert.equal(starts, 1);
  await lazy.dispose();
  await assert.rejects(lazy.readFile('/z'), (err) => err.code === 'E_SANDBOX_DEAD');
});

test('viewPaths: host is identity, bwrap maps user home to /workspace', () => {
  const policy = policyFor({ workspacePath: undefined });
  const hostView = new HostSandboxProvider().viewPaths(policy);
  assert.equal(hostView.home, policy.userHome);
  assert.equal(hostView.workspace, policy.workspacePath);

  const bwrapView = new BwrapSandboxProvider().viewPaths(policy);
  assert.equal(bwrapView.home, '/workspace');
  assert.equal(bwrapView.workspace, '/workspace');

  const nested = policyFor();
  nested.workspacePath = `${nested.userHome}/ws`;
  const nestedView = new BwrapSandboxProvider().viewPaths(nested);
  assert.equal(nestedView.home, '/workspace');
  assert.equal(nestedView.workspace, '/workspace/ws');

  const dockerView = new DockerSandboxProvider().viewPaths(nested);
  assert.deepEqual(dockerView, nestedView);
});

test('both backends return objects implementing the full SandboxSession', async (t) => {
  const policy = policyFor();
  const hostSession = await new HostSandboxProvider().start(policy);
  for (const method of SESSION_METHODS) {
    assert.equal(typeof hostSession[method], 'function', `host missing ${method}`);
  }
  await hostSession.dispose();

  const distChild = join(TEST_DIR, '../dist/agents/sandbox/bwrap/tool-host.child.js');
  if (!existsSync(distChild)) {
    t.skip('dist child missing — run pnpm build first');
    return;
  }
  const bwrap = new BwrapSandboxProvider(
    process.env.OTEAM_SANDBOX_NODE ? { nodePath: process.env.OTEAM_SANDBOX_NODE } : {},
  );
  const preflight = await bwrap.preflight();
  if (!preflight.ok) {
    t.skip(`bwrap preflight failed: ${preflight.detail}`);
    return;
  }
  let bwrapSession;
  try {
    bwrapSession = await bwrap.start(policy);
  } catch (err) {
    t.skip(`bwrap start unavailable in unit context: ${err.message}`);
    return;
  }
  for (const method of SESSION_METHODS) {
    assert.equal(typeof bwrapSession[method], 'function', `bwrap missing ${method}`);
  }
  await bwrapSession.dispose();
});

test('docker backend returns a full SandboxSession when available', async (t) => {
  const distChild = join(TEST_DIR, '../dist/agents/sandbox/bwrap/tool-host.child.js');
  if (!existsSync(distChild)) {
    t.skip('dist child missing — run pnpm build first');
    return;
  }
  const docker = new DockerSandboxProvider();
  const preflight = await docker.preflight();
  if (!preflight.ok) {
    t.skip(`docker preflight failed: ${preflight.detail}`);
    return;
  }
  const policy = policyFor();
  let session;
  try {
    session = await docker.start(policy);
  } catch (err) {
    t.skip(`docker start unavailable in unit context: ${err.message}`);
    return;
  }
  for (const method of SESSION_METHODS) {
    assert.equal(typeof session[method], 'function', `docker missing ${method}`);
  }
  assert.match(session.containerName, /^oteam-sbx-/);
  const view = docker.viewPaths(policy);
  await session.writeFile(`${view.workspace}/docker-probe.txt`, 'docker ok');
  assert.equal(
    (await session.readFile(`${view.workspace}/docker-probe.txt`)).toString(),
    'docker ok',
  );
  assert.equal(readFileSync(join(policy.userHome, 'docker-probe.txt'), 'utf8'), 'docker ok');
  await session.dispose();
});