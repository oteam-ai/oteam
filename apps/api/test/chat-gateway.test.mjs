import test from 'node:test';
import assert from 'node:assert/strict';
import { ChatGateway } from '../src/chat/chat.gateway.ts';

function socket(token = 'token') {
  const calls = [];
  return {
    handshake: { auth: { token } },
    data: {},
    calls,
    disconnect(value) { calls.push(['disconnect', value]); },
    async join(room) { calls.push(['join', room]); },
    async leave(room) { calls.push(['leave', room]); },
    emit(event, payload) { calls.push(['emit', event, payload]); },
  };
}

test('websocket connection rejects missing and invalid tokens', async () => {
  const auth = { resolveToken: async () => null };
  const gateway = new ChatGateway(auth, {});
  const missing = socket('');
  await gateway.handleConnection(missing);
  assert.deepEqual(missing.calls, [['disconnect', true]]);
  const invalid = socket();
  await gateway.handleConnection(invalid);
  assert.deepEqual(invalid.calls, [['disconnect', true]]);
});

test('websocket subscription requires conversation ownership', async () => {
  const auth = { resolveToken: async () => ({ id: 'user-1' }) };
  const prisma = {
    conversation: {
      findFirst: async ({ where }) => where.id === 'owned' ? { id: 'owned' } : null,
    },
  };
  const gateway = new ChatGateway(auth, prisma);
  const client = socket();
  await gateway.handleConnection(client);
  assert.equal(client.data.userId, 'user-1');
  await gateway.handleSubscribe(client, 'owned');
  await gateway.handleSubscribe(client, 'other');
  assert.deepEqual(client.calls, [
    ['join', 'conversation:owned'],
    ['emit', 'chat:subscription-error', { message: 'Conversation not found' }],
  ]);
});
