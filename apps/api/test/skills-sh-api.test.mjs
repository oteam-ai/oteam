// Unit tests for the skills.sh API mapping helpers (official API contract).
// Runs on Node's native TypeScript type stripping: node --test "test/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSkillsShSkillMarkdown,
  mapSkillsShApiSkill,
  toSkillsShApiPage,
} from '../src/skills/market/skills-sh-api.ts';

test('toSkillsShApiPage converts 1-based pages to the 0-based API index', () => {
  assert.equal(toSkillsShApiPage(1), 0);
  assert.equal(toSkillsShApiPage(2), 1);
  assert.equal(toSkillsShApiPage(0), 0);
  assert.equal(toSkillsShApiPage(Number.NaN), 0);
  assert.equal(toSkillsShApiPage(3.9), 2);
});

test('mapSkillsShApiSkill maps a V1Skill listing entry', () => {
  const mapped = mapSkillsShApiSkill({
    id: 'vercel-labs/skills/find-skills',
    slug: 'find-skills',
    name: 'find-skills',
    source: 'vercel-labs/skills',
    installs: 24531,
    url: 'https://skills.sh/vercel-labs/skills/find-skills',
  });
  assert.deepEqual(mapped, {
    source: 'skills-sh',
    ref: 'vercel-labs/skills/find-skills',
    name: 'find-skills',
    description: 'vercel-labs/skills',
    author: 'vercel-labs/skills',
    installs: 24531,
    downloads: null,
    category: null,
    iconUrl: null,
    localSkillId: null,
  });
});

test('mapSkillsShApiSkill tolerates missing optional fields', () => {
  const mapped = mapSkillsShApiSkill({ id: 'expo/skills/react-native' });
  assert.equal(mapped?.ref, 'expo/skills/react-native');
  assert.equal(mapped?.name, 'react-native');
  assert.equal(mapped?.installs, null);
  assert.equal(mapSkillsShApiSkill({}), null);
});

test('extractSkillsShSkillMarkdown finds the shallowest SKILL.md', () => {
  const content = extractSkillsShSkillMarkdown([
    { path: 'examples/SKILL.md', contents: 'deep' },
    { path: 'SKILL.md', contents: '---\nname: x\n---\nbody' },
    { path: 'readme.md', contents: 'ignored' },
  ]);
  assert.equal(content, '---\nname: x\n---\nbody');
});

test('extractSkillsShSkillMarkdown handles nested and missing files', () => {
  const nested = extractSkillsShSkillMarkdown([
    { path: 'skill.md', contents: 'case-insensitive' },
  ]);
  assert.equal(nested, 'case-insensitive');
  assert.equal(extractSkillsShSkillMarkdown(null), null);
  assert.equal(extractSkillsShSkillMarkdown([{ path: 'other.md', contents: 'x' }]), null);
});

test('mapSkillsShApiSkill rejects empty ids', () => {
  assert.equal(mapSkillsShApiSkill({ id: '', name: 'x' }), null);
  assert.equal(mapSkillsShApiSkill({ name: 'x' }), null);
});
