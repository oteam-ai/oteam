// Unit tests for the skills.sh API mapping helpers (official API contract).
// Runs on Node's native TypeScript type stripping: node --test "test/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSkillsShSkillMarkdown,
  mapSkillsShApiSkill,
  flattenSkillsShCurated,
  parseSkillsShTopicSkills,
  parseSkillsShTopics,
  resolveSkillsShApiBase,
  toSkillsShApiPage,
} from '../src/skills/market/skills-sh-api.ts';

test('resolveSkillsShApiBase prefers the configured relay origin', () => {
  assert.equal(resolveSkillsShApiBase(undefined), 'https://skills.sh');
  assert.equal(resolveSkillsShApiBase(''), 'https://skills.sh');
  assert.equal(resolveSkillsShApiBase('https://oteam.ai'), 'https://oteam.ai');
  assert.equal(resolveSkillsShApiBase('https://oteam.ai/'), 'https://oteam.ai');
  assert.equal(resolveSkillsShApiBase('not a url'), 'https://skills.sh');
});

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

test('parseSkillsShTopics reads the public topic index', () => {
  const topics = parseSkillsShTopics(`
    <a href="/topic/react">React</a>
    <a href="/topic/react"><h2>Frontend &amp; React skills</h2></a>
    <a href="/topic/nextjs"><h2>Next.js skills</h2></a>
  `);
  assert.deepEqual(topics, [
    { key: 'react', name: 'Frontend & React' },
    { key: 'nextjs', name: 'Next.js' },
  ]);
});

test('flattenSkillsShCurated keeps owner order and drops duplicate skills', () => {
  const skills = flattenSkillsShCurated({
    data: [
      {
        owner: 'vercel-labs',
        skills: [
          {
            id: 'vercel-labs/skills/find-skills',
            name: 'find-skills',
            source: 'vercel-labs/skills',
            installs: 24531,
          },
        ],
      },
      {
        owner: 'expo',
        skills: [
          {
            id: 'vercel-labs/skills/find-skills',
            name: 'find-skills',
            source: 'vercel-labs/skills',
            installs: 1,
          },
          {
            id: 'expo/skills/react-native',
            name: 'React Native',
            source: 'expo/skills',
            installs: 3842,
          },
        ],
      },
    ],
  });
  assert.deepEqual(
    skills.map((item) => item.ref),
    ['vercel-labs/skills/find-skills', 'expo/skills/react-native'],
  );
  assert.equal(skills[0].description, 'vercel-labs/skills');
  assert.equal(skills[0].installs, 24531);
  assert.equal(skills[1].author, 'expo/skills');
});

test('parseSkillsShTopicSkills reads curated topic rows', () => {
  const skills = parseSkillsShTopicSkills(`
    <a class="group grid grid-cols-1" href="/vercel-labs/agent-skills/vercel-react-best-practices">
      <h3>vercel-react-best-practices</h3>
      <p class="lg:col-span-9 text-sm">69 prioritized React performance rules</p>
    </a>
    <a class="group grid" href="/about">skip</a>
  `);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].ref, 'vercel-labs/agent-skills/vercel-react-best-practices');
  assert.equal(skills[0].name, 'vercel-react-best-practices');
  assert.equal(skills[0].author, 'vercel-labs/agent-skills');
  assert.equal(skills[0].description, '69 prioritized React performance rules');
});
