// Unit tests for the agent subprocess environment whitelist.
// Runs on Node's native TypeScript type-stripping: node --test test
import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_ENV_KEYS, buildAgentEnv, isDeniedEnvKey } from '../src/agents/sandbox/env.ts';

const HOST_SECRETS = {
  DATABASE_URL: 'file:/home/u/.oteam/oteam.db',
  SKILLS_SH_API_TOKEN: 'secret-token',
  GITHUB_TOKEN: 'ghp_secret',
  VERCEL_OIDC_TOKEN: 'oidc-secret',
  OTEAM_HOME: '/home/u/.oteam',
  PI_SDK_PATH: '/opt/pi',
};

function withHostSecrets(fn) {
  const saved = {};
  for (const [key, value] of Object.entries(HOST_SECRETS)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('buildAgentEnv never inherits host secrets', () => {
  withHostSecrets(() => {
    const env = buildAgentEnv({ home: '/h/u1' });
    for (const key of Object.keys(HOST_SECRETS)) {
      assert.equal(env[key], undefined, `${key} must not leak`);
    }
    const allowed = new Set(AGENT_ENV_KEYS);
    for (const key of Object.keys(env)) {
      assert.ok(allowed.has(key), `unexpected key ${key}`);
    }
  });
});

test('buildAgentEnv constructs the whitelist from scratch', () => {
  withHostSecrets(() => {
    const env = buildAgentEnv({ home: '/h/u1' });
    assert.equal(env.HOME, '/h/u1');
    assert.equal(env.TMPDIR, '/tmp');
    assert.equal(env.PATH, '/usr/local/bin:/usr/bin:/bin');
    assert.equal(env.LANG, 'C.UTF-8');
    assert.equal(env.LC_ALL, 'C.UTF-8');
    assert.equal(env.USER, 'agent');
    assert.equal(env.LOGNAME, 'agent');
    assert.equal(env.SHELL, '/bin/bash');
    assert.equal(env.TERM, 'dumb');
  });
});

test('host PATH is ignored', () => {
  const saved = process.env.PATH;
  process.env.PATH = '/evil/bin';
  try {
    const env = buildAgentEnv({ home: '/h/u1' });
    assert.equal(env.PATH, '/usr/local/bin:/usr/bin:/bin');
  } finally {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  }
});

test('extra entries matching denied patterns are dropped', () => {
  const extra = {
    FOO_API_KEY: 'x',
    BAR_TOKEN: 'x',
    X_SECRET: 'x',
    DB_PASSWORD: 'x',
    AWS_SECRET_ACCESS_KEY: 'x',
    ANTHROPIC_API_KEY: 'x',
    SSH_AUTH_SOCK: '/tmp/sock',
    NODE_OPTIONS: '--require /evil.js',
    LD_PRELOAD: '/evil.so',
    PYTHONPATH: '/evil',
  };
  const env = buildAgentEnv({ home: '/h/u1', extra });
  for (const key of Object.keys(extra)) {
    assert.equal(env[key], undefined, `${key} must be dropped`);
    assert.equal(isDeniedEnvKey(key), true);
  }
});

test('safe extra entries are kept', () => {
  const env = buildAgentEnv({ home: '/h/u1', extra: { MY_SAFE: '1' } });
  assert.equal(env.MY_SAFE, '1');
});

test('whitelist keys cannot be overridden via extra', () => {
  const env = buildAgentEnv({ home: '/h/u1', extra: { HOME: '/evil', PATH: '/evil' } });
  assert.equal(env.HOME, '/h/u1');
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin:/bin');
});

test('home with spaces and CJK is preserved verbatim', () => {
  const home = '/h/用户 一/home dir';
  const env = buildAgentEnv({ home });
  assert.equal(env.HOME, home);
});

test('all values are strings', () => {
  const env = buildAgentEnv({
    home: '/h/u1',
    extra: { GOOD: '1', BAD: undefined, ALSO_BAD: 3 },
  });
  for (const value of Object.values(env)) {
    assert.equal(typeof value, 'string');
  }
  assert.equal(env.BAD, undefined);
  assert.equal(env.ALSO_BAD, undefined);
});

test('pathPrefix is host-side only and prepends to the fixed PATH', () => {
  const env = buildAgentEnv({ home: '/h/u1', pathPrefix: '/opt/node/bin' });
  assert.equal(env.PATH, '/opt/node/bin:/usr/local/bin:/usr/bin:/bin');
});