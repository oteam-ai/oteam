// Contract smoke test for the official skills.sh API integration.
//
// Requires `nest build` output (dist/). It mocks global fetch, sets a fake
// Vercel OIDC token and asserts the provider calls the documented endpoints
// (/api/v1/skills, /api/v1/skills/search, /api/v1/skills/{id}) with the bearer
// header and maps the response into oteam's market shape. Then it removes the
// token and verifies the public fallback is used.
//
// Usage: node scripts/verify-skills-sh-api.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.SKILLS_SH_API_TOKEN = 'test-oidc-token';
delete process.env.VERCEL_OIDC_TOKEN;

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  calls.push({ url: target, auth: init.headers?.Authorization ?? null });
  const json = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  if (target.includes('/api/v1/skills/search')) {
    return json({
      data: [
        {
          id: 'expo/skills/react-native',
          slug: 'react-native',
          name: 'React Native',
          source: 'expo/skills',
          installs: 3842,
        },
      ],
      query: 'react native',
      count: 42,
    });
  }
  if (target.includes('/api/v1/skills/vercel-labs/skills/find-skills')) {
    return json({
      id: 'vercel-labs/skills/find-skills',
      source: 'vercel-labs/skills',
      slug: 'find-skills',
      installs: 24531,
      files: [
        { path: 'SKILL.md', contents: '---\nname: find-skills\ndescription: Find skills\n---\n\n# Body\nContent.' },
      ],
    });
  }
  if (target.includes('/api/v1/skills?')) {
    return json({
      data: [
        {
          id: 'vercel-labs/skills/find-skills',
          slug: 'find-skills',
          name: 'find-skills',
          source: 'vercel-labs/skills',
          installs: 24531,
        },
      ],
      pagination: { page: 1, perPage: 30, total: 8420, hasMore: true },
    });
  }
  if (target.includes('/api/search?')) {
    return json({
      skills: [
        {
          id: 'owner/repo/x',
          source: 'owner/repo',
          skillId: 'x',
          name: 'x',
          installs: 5,
        },
      ],
      count: 1,
    });
  }
  throw new Error(`unexpected fetch: ${target}`);
};

const { SkillsShProvider } = require('../dist/skills/market/skills-sh.provider.js');
const provider = new SkillsShProvider();

let passed = 0;
const pass = (msg) => {
  passed += 1;
  console.log(`PASS ${passed}. ${msg}`);
};

// 1) leaderboard page (1-based page 2 -> API page=1)
const list = await provider.list('', 30, 'en', { page: 2 });
assert.equal(list.total, 8420);
assert.equal(list.items.length, 1);
assert.equal(list.items[0].ref, 'vercel-labs/skills/find-skills');
assert.equal(list.items[0].installs, 24531);
const listCall = calls.find((call) => call.url.includes('/api/v1/skills?'));
assert.ok(listCall.url.includes('view=all-time'));
assert.ok(listCall.url.includes('page=1'));
assert.ok(listCall.url.includes('per_page=30'));
assert.equal(listCall.auth, 'Bearer test-oidc-token');
pass('official list endpoint called with bearer token + 0-based page');

// 2) search endpoint
const search = await provider.list('react native', 5, 'en', { page: 1 });
assert.equal(search.total, 42);
assert.equal(search.items[0].ref, 'expo/skills/react-native');
const searchCall = calls.find((call) => call.url.includes('/api/v1/skills/search'));
assert.ok(searchCall.url.includes('q=react%20native'));
assert.ok(searchCall.url.includes('limit=5'));
assert.equal(searchCall.auth, 'Bearer test-oidc-token');
pass('official search endpoint called and mapped');

// 3) detail includes the SKILL.md snapshot
const detail = await provider.detail('vercel-labs/skills/find-skills', 'en');
assert.equal(detail.name, 'find-skills');
assert.equal(detail.description, 'Find skills');
assert.match(detail.instructions, /# Body/);
assert.equal(detail.installs, 24531);
assert.equal(detail.homepage, 'https://skills.sh/vercel-labs/skills/find-skills');
const detailCall = calls.find((call) =>
  call.url.endsWith('/api/v1/skills/vercel-labs/skills/find-skills'),
);
assert.ok(detailCall, 'detail endpoint called');
pass('official detail endpoint returns SKILL.md files');

// 4) without a token the provider falls back to the public search endpoint
process.env.SKILLS_SH_API_TOKEN = '';
delete process.env.VERCEL_OIDC_TOKEN;
const fallback = await provider.list('react', 5, 'en', { page: 1 });
assert.equal(fallback.items.length, 1);
assert.equal(fallback.items[0].ref, 'owner/repo/x');
assert.ok(calls.some((call) => call.url.includes('/api/search')));
pass('public fallback is used when no token is configured');

console.log(`\nAll ${passed} skills.sh official API checks passed.`);
