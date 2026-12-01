import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT,
  clearKnowledgeSettingsCache,
  knowledgeIndexConcurrency,
  knowledgeSettingsPath,
  readKnowledgeSettings,
} from '../src/knowledge/knowledge-settings.ts';

function withTempHome(run) {
  const directory = mkdtempSync(join(tmpdir(), 'oteam-knowledge-settings-'));
  const env = { OTEAM_HOME: directory };
  clearKnowledgeSettingsCache();
  try {
    return run(env, directory);
  } finally {
    clearKnowledgeSettingsCache();
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeSettings(directory, value) {
  const path = knowledgeSettingsPath({ OTEAM_HOME: directory });
  mkdirSync(join(directory, '.runtime'), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
  return path;
}

test('index concurrency defaults to 3 without a settings file', () => {
  withTempHome((env) => {
    assert.equal(readKnowledgeSettings(env), null);
    assert.equal(knowledgeIndexConcurrency(env), KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT);
    assert.equal(KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT, 3);
  });
});

test('settings file overrides index concurrency and changes apply without restart', () => {
  withTempHome((env, directory) => {
    writeSettings(directory, { indexConcurrency: 5 });
    assert.equal(knowledgeIndexConcurrency(env), 5);
    writeSettings(directory, { indexConcurrency: 1 });
    assert.equal(knowledgeIndexConcurrency(env), 1);
  });
});

test('invalid concurrency values fall back to the default', () => {
  withTempHome((env, directory) => {
    for (const value of [0, -1, 9, 2.5, '3', null, {}]) {
      writeSettings(directory, { indexConcurrency: value });
      assert.equal(knowledgeIndexConcurrency(env), KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT, String(value));
    }
    const path = knowledgeSettingsPath(env);
    writeFileSync(path, 'not-json');
    assert.equal(knowledgeIndexConcurrency(env), KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT);
  });
});