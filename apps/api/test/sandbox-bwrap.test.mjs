import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertNoForbiddenMounts,
  buildBwrapArgs,
  CHILD_ENTRY,
  SANDBOX_NODE_DIR,
} from '../src/agents/sandbox/bwrap/bwrap.ts';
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
    backend: 'bwrap',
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
  mergedUsr: true,
  sandboxScriptDir: '/app/dist/agents/sandbox',
  nodeDir: '/home/host/.nvm/versions/node/v25.5.0',
  passwdFile: `${OTEAM_HOME}/.runtime/sandbox/passwd`,
  groupFile: `${OTEAM_HOME}/.runtime/sandbox/group`,
};

function pairIndex(args, flag, value) {
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === flag && (value === undefined || args[i + 1] === value)) return i;
  }
  return -1;
}

test('workspace-write binds user home read-write', () => {
  const args = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  assert.ok(pairIndex(args, '--bind', USER_HOME) >= 0);
  assert.equal(pairIndex(args, '--ro-bind', USER_HOME), -1);
});

test('read-only ro-binds user home and remounts /tmp read-only', () => {
  const args = buildBwrapArgs(makePolicy({ permission: 'read-only' }), BUILD_OPTS);
  assert.ok(pairIndex(args, '--ro-bind', USER_HOME) >= 0);
  assert.equal(pairIndex(args, '--bind', USER_HOME), -1);
  assert.ok(pairIndex(args, '--remount-ro', '/tmp') >= 0);
});

test('namespace hardening flags are always present', () => {
  for (const permission of ['read-only', 'workspace-write', 'danger-full-access']) {
    const args = buildBwrapArgs(makePolicy({ permission }), BUILD_OPTS);
    for (const flag of ['--unshare-all', '--die-with-parent', '--new-session']) {
      assert.ok(args.includes(flag), `${permission}: missing ${flag}`);
    }
    assert.ok(pairIndex(args, '--cap-drop', 'ALL') >= 0);
    assert.ok(pairIndex(args, '--proc', '/proc') >= 0);
    assert.ok(pairIndex(args, '--dev', '/dev') >= 0);
    assert.ok(pairIndex(args, '--tmpfs', '/tmp') >= 0);
  }
});

test('forbidden mount self-check rejects host roots and extra rw binds', () => {
  const policy = makePolicy();
  const args = buildBwrapArgs(policy, BUILD_OPTS);
  assertNoForbiddenMounts(args, policy); // built args pass
  for (const source of ['/', '/home', '/root', OTEAM_HOME, policy.runtimeDir, '/run/docker.sock']) {
    assert.throws(
      () => assertNoForbiddenMounts(['--ro-bind', source, '/mnt/x'], policy),
      /forbidden mount source/,
    );
  }
  assert.throws(
    () => assertNoForbiddenMounts(['--bind', '/etc', '/etc'], policy),
    /unexpected rw mount/,
  );
});

test('network is shared only when policy.network is true', () => {
  const off = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  assert.ok(!off.includes('--share-net'));
  const on = buildBwrapArgs(
    makePolicy({ permission: 'danger-full-access', network: true }),
    BUILD_OPTS,
  );
  assert.ok(on.includes('--share-net'));
});

test('merged-usr uses symlinks, split-usr uses ro-bind-try', () => {
  const merged = buildBwrapArgs(makePolicy(), { ...BUILD_OPTS, mergedUsr: true });
  assert.ok(pairIndex(merged, '--symlink', 'usr/bin') >= 0);
  assert.equal(merged[pairIndex(merged, '--symlink', 'usr/bin') + 2], '/bin');
  assert.ok(merged.includes('--symlink') && pairIndex(merged, '--symlink', 'usr/lib') >= 0);
  assert.ok(pairIndex(merged, '--symlink', 'usr/lib64') >= 0);
  const split = buildBwrapArgs(makePolicy(), { ...BUILD_OPTS, mergedUsr: false });
  assert.ok(!split.includes('--symlink'));
  assert.ok(pairIndex(split, '--ro-bind-try', '/bin') >= 0);
  assert.ok(pairIndex(split, '--ro-bind-try', '/lib') >= 0);
  assert.ok(pairIndex(split, '--ro-bind-try', '/lib64') >= 0);
});

test('setenv is exactly the whitelist with HOME=/workspace', () => {
  const args = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  const env = {};
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== '--setenv') continue;
    env[args[i + 1]] = args[i + 2];
    i += 2;
  }
  assert.deepEqual(Object.keys(env).sort(), [...AGENT_ENV_KEYS].sort());
  assert.equal(env.HOME, SANDBOX_WORKSPACE_DIR);
  assert.equal(env.DATABASE_URL, undefined);
});

test('node dir is ro-mounted and argv tail runs the child entry', () => {
  const args = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  assert.ok(pairIndex(args, '--ro-bind', BUILD_OPTS.nodeDir) >= 0);
  assert.equal(args[pairIndex(args, '--ro-bind', BUILD_OPTS.nodeDir) + 2], SANDBOX_NODE_DIR);
  const nodeBinIndex = args.indexOf(`${SANDBOX_NODE_DIR}/bin/node`);
  assert.ok(nodeBinIndex >= 0);
  assert.equal(args[nodeBinIndex + 1], CHILD_ENTRY);
  const config = JSON.parse(args[nodeBinIndex + 2]);
  assert.equal(config.userHome, SANDBOX_WORKSPACE_DIR);
  assert.equal(config.workspacePath, `${SANDBOX_WORKSPACE_DIR}/ws`);
  assert.equal(config.writable, true);
});

test('chdir targets the in-sandbox workspace view', () => {
  const args = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  assert.ok(pairIndex(args, '--chdir', `${SANDBOX_WORKSPACE_DIR}/ws`) >= 0);
});

test('user home binds to the /workspace view target', () => {
  const args = buildBwrapArgs(makePolicy(), BUILD_OPTS);
  const idx = pairIndex(args, '--bind', USER_HOME);
  assert.ok(idx >= 0);
  assert.equal(args[idx + 2], SANDBOX_WORKSPACE_DIR);
  const view = sandboxViewPaths(makePolicy());
  assert.equal(view.home, SANDBOX_WORKSPACE_DIR);
  assert.equal(view.workspace, `${SANDBOX_WORKSPACE_DIR}/ws`);
});

test('invalid user home or workspace escape throws', () => {
  assert.throws(() => buildBwrapArgs(makePolicy({ userHome: '/' }), BUILD_OPTS));
  assert.throws(() => buildBwrapArgs(makePolicy({ userHome: '/home/../etc' }), BUILD_OPTS));
  assert.throws(() =>
    buildBwrapArgs(makePolicy({ workspacePath: '/home/other' }), BUILD_OPTS),
  );
});

test('paths with spaces stay single argv items (no shell)', () => {
  const home = '/home/host name/.oteam/u 1';
  const args = buildBwrapArgs(
    makePolicy({ userHome: home, workspacePath: `${home}/w s`, oteamHome: '/home/host name/.oteam' }),
    BUILD_OPTS,
  );
  const idx = pairIndex(args, '--bind', home);
  assert.ok(idx >= 0);
  assert.equal(args[idx + 2], SANDBOX_WORKSPACE_DIR);
  assert.ok(pairIndex(args, '--chdir', `${SANDBOX_WORKSPACE_DIR}/w s`) >= 0);
});