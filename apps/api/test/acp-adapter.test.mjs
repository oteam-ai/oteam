import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sanitizeAgentConfig, hasAllowedAcpConfig } from '../src/agents/agent-config.ts';
import { AcpRpcClient } from '../src/agents/adapters/acp/acp-client.ts';
import { acpSessionPool } from '../src/agents/adapters/acp/acp-session-pool.ts';
import { buildAcpEnv, extractAcpUsage } from '../src/agents/adapters/acp/acp.adapter.ts';

test('sanitizeAgentConfig validates acp presets, commands, authScope and strips unsafe keys', () => {
  const clean = sanitizeAgentConfig('acp', {
    preset: 'agy',
    command: 'agy',
    args: ['acp', 123],
    authScope: 'user',
    cwd: '/etc',
    env: { FOO: 'bar' },
  });

  assert.equal(clean.preset, 'agy');
  assert.equal(clean.command, 'agy');
  assert.deepEqual(clean.args, ['acp']);
  assert.equal(clean.authScope, 'user');
  assert.equal(clean.cwd, undefined);
  assert.equal(clean.env, undefined);
  assert.equal(hasAllowedAcpConfig(clean), true);

  const custom = sanitizeAgentConfig('acp', {
    command: 'qodercn',
    args: ['--acp'],
    allowedModels: ['dfmodel', 'qmodel_latest', 'dfmodel', '', 42],
  });
  assert.equal(custom.command, 'qodercn');
  assert.deepEqual(custom.args, ['--acp']);
  assert.deepEqual(custom.allowedModels, ['dfmodel', 'qmodel_latest']);
  assert.equal(hasAllowedAcpConfig(custom), true);

  const disallowed = sanitizeAgentConfig('acp', {
    preset: 'unknown',
    command: 'rm -rf /; evil',
    args: ['-rf', '/'],
  });
  assert.equal(disallowed.preset, undefined);
  assert.equal(disallowed.command, undefined);
  assert.equal(disallowed.authScope, 'host');
  assert.equal(hasAllowedAcpConfig(disallowed), false);
});

test('buildAcpEnv strips server secrets in host scope and isolates HOME in user scope', () => {
  const prevSecret = process.env.OTEAM_TEST_SECRET;
  const prevDb = process.env.DATABASE_URL;
  process.env.OTEAM_TEST_SECRET = 'top-secret';
  process.env.DATABASE_URL = 'file:./dev.db';
  try {
    const hostEnv = buildAcpEnv('host', '/tmp/user-home');
    assert.equal(hostEnv.OTEAM_TEST_SECRET, undefined);
    assert.equal(hostEnv.DATABASE_URL, undefined);
    assert.equal(hostEnv.HOME, process.env.HOME || '/tmp/user-home');

    const userEnv = buildAcpEnv('user', '/tmp/user-home');
    assert.equal(userEnv.HOME, '/tmp/user-home');
    assert.equal(userEnv.OTEAM_TEST_SECRET, undefined);
    assert.equal(userEnv.DATABASE_URL, undefined);
  } finally {
    if (prevSecret === undefined) delete process.env.OTEAM_TEST_SECRET;
    else process.env.OTEAM_TEST_SECRET = prevSecret;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
  }
});

test('extractAcpUsage parses standard and snake_case ACP usage payloads', () => {
  const parsed = extractAcpUsage({
    inputTokens: 9193,
    outputTokens: 17,
    cachedReadTokens: 120,
    totalTokens: 9330,
  });
  assert.deepEqual(parsed, {
    inputTokens: 9193,
    outputTokens: 17,
    cacheReadTokens: 120,
    totalTokens: 9330,
  });

  const snake = extractAcpUsage({
    input_tokens: 100,
    output_tokens: 50,
  });
  assert.deepEqual(snake, {
    inputTokens: 100,
    outputTokens: 50,
    totalTokens: 150,
  });

  assert.equal(extractAcpUsage({ totalTokens: 0 }), null);
  assert.equal(extractAcpUsage(null), null);
});

test('AcpRpcClient completes initialize, session/new, session/prompt, notifications and permission request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'oteam-acp-test-'));
  const scriptPath = join(dir, 'mock-acp.mjs');
  writeFileSync(
    scriptPath,
    `
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\\n');
let pendingPromptId = null;

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-1' } });
  } else if (msg.method === 'session/prompt') {
    pendingPromptId = msg.id;
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking...' } }
      }
    });
    send({
      jsonrpc: '2.0',
      id: 'perm-1',
      method: 'session/request_permission',
      params: {
        sessionId: 'sess-1',
        toolCall: { title: 'run_shell', rawInput: { cmd: 'echo hi' } },
        options: [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }]
      }
    });
  } else if (msg.id === 'perm-1' && msg.result) {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello from mock ACP!' } }
      }
    });
    send({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'end_turn' } });
  }
});
`,
    'utf8',
  );

  const notifications = [];
  const permissionRequests = [];
  const client = new AcpRpcClient({
    command: process.execPath,
    args: [scriptPath],
    cwd: dir,
    env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: dir },
    onNotification: (method, params) => notifications.push({ method, params }),
    onRequest: async (method, params) => {
      permissionRequests.push({ method, params });
      return { outcome: { outcome: 'selected', optionId: 'allow' } };
    },
  });

  try {
    const init = await client.request('initialize', { protocolVersion: 1 });
    assert.equal(init.protocolVersion, 1);

    const sess = await client.request('session/new', { cwd: dir, mcpServers: [] });
    assert.equal(sess.sessionId, 'sess-1');

    const promptRes = await client.request('session/prompt', {
      sessionId: 'sess-1',
      prompt: [{ type: 'text', text: 'hi' }],
    });
    assert.equal(promptRes.stopReason, 'end_turn');
    assert.equal(permissionRequests.length, 1);
    assert.equal(permissionRequests[0].method, 'session/request_permission');
    assert.equal(notifications.length, 2);

    // Hybrid session pool: same provider reuses live session; cross-provider switch disposes it.
    acpSessionPool.set({
      conversationId: 'conv-hybrid',
      agentId: 'agent-a',
      commandKey: 'cmd-a',
      cwd: dir,
      client,
      sessionId: 'sess-1',
      lastUsedAt: Date.now(),
    });
    assert.ok(acpSessionPool.getReusable('conv-hybrid', 'agent-a', 'cmd-a', dir));
    assert.equal(acpSessionPool.getReusable('conv-hybrid', 'agent-b', 'cmd-b', dir), null);
    assert.equal(client.isClosed, true);
  } finally {
    acpSessionPool.disposeAll();
    client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
