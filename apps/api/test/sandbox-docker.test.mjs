import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertNoForbiddenDockerMounts,
  buildDockerArgs,
  DEFAULT_DOCKER_IMAGE,
  detectDockerRuntime,
  DOCKER_CHILD_ENTRY,
  DOCKER_MOUNT_DIR,
} from '../src/agents/sandbox/docker/docker.ts';
import { DockerSandboxProvider } from '../src/agents/sandbox/docker/docker.provider.ts';
import { AGENT_ENV_KEYS } from '../src/agents/sandbox/env.ts';
import {
  DEFAULT_SANDBOX_LIMITS,
  sandboxViewPaths,
  SANDBOX_WORKSPACE_DIR,
} from '../src/agents/sandbox/sandbox.ts';

const OTEAM_HOME = '/home/host/.oteam';
const USER_HOME = `${OTEAM_HOME}/u1`;

function makePolicy(overrides = {}) {
  return {
    backend: 'docker',
    mode: 'required',
    permission: 'workspace-write',
    network: false,
    userHome: USER_HOME,
    workspacePath: `${USER_HOME}/ws`,
    oteamHome: OTEAM_HOME,
    runtimeDir: `${OTEAM_HOME}/.runtime`,
    limits: { ...DEFAULT_SANDBOX_LIMITS },
    ...overrides,
  };
}

const BUILD_OPTS = {
  sandboxScriptDir: '/app/dist/agents/sandbox',
  passwdFile: `${OTEAM_HOME}/.runtime/sandbox/passwd`,
  groupFile: `${OTEAM_HOME}/.runtime/sandbox/group`,
  image: DEFAULT_DOCKER_IMAGE,
  containerName: 'oteam-sbx-test',
  uid: 1001,
  gid: 1001,
};

function pairIndex(args, flag, value) {
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === flag && (value === undefined || args[i + 1] === value)) return i;
  }
  return -1;
}

function volumes(args) {
  const specs = [];
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === '-v') specs.push(args[i + 1]);
  }
  return specs;
}

function childConfig(args) {
  const entryIndex = args.indexOf(DOCKER_CHILD_ENTRY);
  assert.ok(entryIndex >= 0, 'child entry missing');
  return JSON.parse(args[entryIndex + 1]);
}

test('workspace-write mounts user home read-write at /workspace', () => {
  const args = buildDockerArgs(makePolicy(), BUILD_OPTS);
  assert.ok(volumes(args).includes(`${USER_HOME}:${SANDBOX_WORKSPACE_DIR}`));
  assert.ok(!volumes(args).includes(`${USER_HOME}:${SANDBOX_WORKSPACE_DIR}:ro`));
});

test('read-only mounts user home ro and marks the child config read-only', () => {
  const args = buildDockerArgs(makePolicy({ permission: 'read-only' }), BUILD_OPTS);
  assert.ok(volumes(args).includes(`${USER_HOME}:${SANDBOX_WORKSPACE_DIR}:ro`));
  assert.ok(!volumes(args).includes(`${USER_HOME}:${SANDBOX_WORKSPACE_DIR}`));
  assert.equal(childConfig(args).writable, false);
});

test('container hardening flags are always present', () => {
  for (const permission of ['read-only', 'workspace-write', 'danger-full-access']) {
    const args = buildDockerArgs(makePolicy({ permission }), BUILD_OPTS);
    assert.equal(args[0], 'run');
    for (const flag of ['-i', '--rm', '--init', '--read-only']) {
      assert.ok(args.includes(flag), `${permission}: missing ${flag}`);
    }
    assert.ok(pairIndex(args, '--cap-drop', 'ALL') >= 0);
    assert.ok(pairIndex(args, '--security-opt', 'no-new-privileges') >= 0);
    assert.ok(pairIndex(args, '--tmpfs', '/tmp:rw,nosuid,nodev') >= 0);
    assert.ok(pairIndex(args, '--user', '1001:1001') >= 0);
    assert.ok(pairIndex(args, '--name', BUILD_OPTS.containerName) >= 0);
  }
});

test('forbidden mount self-check rejects host roots, runtime dir and extra rw binds', () => {
  const policy = makePolicy();
  const args = buildDockerArgs(policy, BUILD_OPTS);
  assertNoForbiddenDockerMounts(args, policy); // built args pass
  for (const source of ['/', '/home', '/root', OTEAM_HOME, policy.runtimeDir, '/run/docker.sock']) {
    assert.throws(
      () => assertNoForbiddenDockerMounts(['-v', `${source}:/mnt/x:ro`], policy),
      /forbidden mount source/,
    );
  }
  assert.throws(
    () => assertNoForbiddenDockerMounts(['-v', '/etc:/etc'], policy),
    /unexpected rw mount/,
  );
  assert.throws(
    () => assertNoForbiddenDockerMounts(['-v', '/a:/b:ro:extra'], policy),
    /ambiguous mount spec/,
  );
  // synthetic identity files under runtimeDir are allowed
  assertNoForbiddenDockerMounts(
    ['-v', `${policy.runtimeDir}/sandbox/passwd:/etc/passwd:ro`],
    policy,
  );
});

test('network is bridge only when policy.network is true', () => {
  const off = buildDockerArgs(makePolicy(), BUILD_OPTS);
  assert.ok(pairIndex(off, '--network', 'none') >= 0);
  const on = buildDockerArgs(makePolicy({ network: true }), BUILD_OPTS);
  assert.ok(pairIndex(on, '--network', 'bridge') >= 0);
});

test('host gateway alias is always present', () => {
  for (const network of [false, true]) {
    const args = buildDockerArgs(makePolicy({ network }), BUILD_OPTS);
    assert.ok(args.includes('--add-host=host.docker.internal:host-gateway'));
  }
});

test('-e is exactly the whitelist with HOME=/workspace', () => {
  const args = buildDockerArgs(makePolicy(), BUILD_OPTS);
  const env = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '-e') continue;
    const eq = args[i + 1].indexOf('=');
    env[args[i + 1].slice(0, eq)] = args[i + 1].slice(eq + 1);
    i += 1;
  }
  assert.deepEqual(Object.keys(env).sort(), [...AGENT_ENV_KEYS].sort());
  assert.equal(env.HOME, SANDBOX_WORKSPACE_DIR);
  assert.equal(env.DATABASE_URL, undefined);
});

test('script dir and identity files are ro-mounted; argv tail runs the child entry', () => {
  const args = buildDockerArgs(makePolicy(), BUILD_OPTS);
  const specs = volumes(args);
  assert.ok(specs.includes(`${BUILD_OPTS.sandboxScriptDir}:${DOCKER_MOUNT_DIR}:ro`));
  assert.ok(specs.includes(`${BUILD_OPTS.passwdFile}:/etc/passwd:ro`));
  assert.ok(specs.includes(`${BUILD_OPTS.groupFile}:/etc/group:ro`));
  const entryIndex = args.indexOf(DOCKER_CHILD_ENTRY);
  assert.equal(args[entryIndex - 1], 'node');
  assert.equal(args[entryIndex - 2], DEFAULT_DOCKER_IMAGE);
  const config = childConfig(args);
  assert.equal(config.userHome, SANDBOX_WORKSPACE_DIR);
  assert.equal(config.workspacePath, `${SANDBOX_WORKSPACE_DIR}/ws`);
  assert.equal(config.writable, true);
  assert.deepEqual(config.limits, DEFAULT_SANDBOX_LIMITS);
});

test('workdir targets the in-sandbox workspace view', () => {
  const args = buildDockerArgs(makePolicy(), BUILD_OPTS);
  assert.ok(pairIndex(args, '-w', `${SANDBOX_WORKSPACE_DIR}/ws`) >= 0);
});

test('provider viewPaths maps user home to /workspace', () => {
  const view = new DockerSandboxProvider().viewPaths(makePolicy());
  assert.equal(view.home, SANDBOX_WORKSPACE_DIR);
  assert.equal(view.workspace, `${SANDBOX_WORKSPACE_DIR}/ws`);
  assert.deepEqual(view, sandboxViewPaths(makePolicy()));
  const flat = new DockerSandboxProvider().viewPaths(makePolicy({ workspacePath: USER_HOME }));
  assert.equal(flat.workspace, SANDBOX_WORKSPACE_DIR);
});

test('invalid user home or workspace escape throws', () => {
  assert.throws(() => buildDockerArgs(makePolicy({ userHome: '/' }), BUILD_OPTS));
  assert.throws(() => buildDockerArgs(makePolicy({ userHome: '/home/../etc' }), BUILD_OPTS));
  assert.throws(() => buildDockerArgs(makePolicy({ workspacePath: '/home/other' }), BUILD_OPTS));
});

test('paths with spaces stay single argv items (no shell)', () => {
  const home = '/home/host name/.oteam/u 1';
  const args = buildDockerArgs(
    makePolicy({ userHome: home, workspacePath: `${home}/w s`, oteamHome: '/home/host name/.oteam' }),
    BUILD_OPTS,
  );
  assert.ok(volumes(args).includes(`${home}:${SANDBOX_WORKSPACE_DIR}`));
  assert.ok(pairIndex(args, '-w', `${SANDBOX_WORKSPACE_DIR}/w s`) >= 0);
});

test('preflight fails closed when the docker CLI is missing', async () => {
  const result = await detectDockerRuntime({ dockerPath: '/nonexistent/oteam-docker-probe' });
  assert.equal(result.ok, false);
  assert.match(result.detail, /daemon not reachable/);
});