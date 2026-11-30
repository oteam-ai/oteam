import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(tmpdir(), 'oteam-pi-prompt-'));
process.env.OTEAM_HOME = home;

const { PiSdkClient } = await import('../src/agents/adapters/pi/pi-sdk.client.ts');

test('system prompt addendum is loaded through the Pi resource loader', async () => {
  let loaderOptions;
  let sessionOptions;
  class ResourceLoader {
    constructor(options) {
      loaderOptions = options;
    }
    async reload() {}
  }
  const client = new PiSdkClient();
  client.sdk = {
    SessionManager: { inMemory: () => ({}) },
    DefaultResourceLoader: ResourceLoader,
    SettingsManager: { inMemory: () => ({}) },
    createAgentSession: async (options) => {
      sessionOptions = options;
      return { session: {} };
    },
  };

  await client.createSession(
    { cwd: home },
    { appendSystemPrompt: 'Knowledge evidence and permission policy' },
  );

  assert.deepEqual(loaderOptions.appendSystemPrompt, [
    'Knowledge evidence and permission policy',
  ]);
  assert.equal(Object.hasOwn(sessionOptions, 'appendSystemPrompt'), false);
});

test.after(() => rmSync(home, { recursive: true, force: true }));
