import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = fileURLToPath(new URL('../', import.meta.url));
const runtimePython = join(
  apiRoot,
  'resources',
  'pageindex',
  'runtime',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
);

test('retrieval forces a final selection and short-circuits duplicate tool calls', () => {
  const result = spawnSync(
    runtimePython,
    ['-I', join(apiRoot, 'test', 'fixtures', 'knowledge_retrieve_probe.py')],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout.trim());
  assert.deepEqual(report.loop.toolChoices, ['auto', 'auto', 'none']);
  assert.equal(report.loop.toolRounds, 2);
  assert.equal(report.loop.evidence, 1);
  assert.equal(report.duplicate.realCalls, 1);
  assert.equal(report.duplicate.duplicateMessages, 1);
  assert.equal(report.duplicate.evidence, 1);
  assert.deepEqual(report.truncated, { evidence: 2, pages: [1, 2] });
  assert.deepEqual(report.prose.toolChoices, ['auto', 'none']);
  assert.equal(report.prose.evidence, 1);
});