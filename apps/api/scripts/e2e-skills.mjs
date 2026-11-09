// End-to-end acceptance test for the oteam skills feature.
//
// Requires a scratch API instance (never run this against the live database):
//
//   OTEAM_HOME=<scratch dir> PORT=5091 node dist/main.js &
//   API_URL=http://127.0.0.1:5091 OTEAM_HOME=<scratch dir> node scripts/e2e-skills.mjs
//
// The script registers two fresh users (A owner/admin, B colleague), creates an
// echo CLI agent (`cat`) so agent prompts can be inspected without a model, then
// verifies browse/install/create/use/share/publish/delete end to end.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const API = (process.env.API_URL ?? 'http://127.0.0.1:5091').replace(/\/+$/, '');
const OTEAM_HOME = process.env.OTEAM_HOME ?? '';
const SKILLS_HOME = OTEAM_HOME === '' ? '' : join(OTEAM_HOME, 'skills');
const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let passed = 0;
function pass(name) {
  passed += 1;
  console.log(`PASS ${passed}. ${name}`);
}
function fail(name, detail) {
  console.error(`FAIL ${name}${detail === undefined ? '' : `: ${detail}`}`);
  process.exitCode = 1;
  throw new Error(name);
}

async function request(path, { method = 'GET', token, body, locale } = {}) {
  const response = await fetch(`${API}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(locale === undefined ? {} : { 'Accept-Language': locale }),
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = text === '' ? undefined : JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: response.status, body: json };
}

async function register(name) {
  const email = `skills-e2e-${name}-${RUN_ID}@example.com`;
  const result = await request('/auth/register', {
    method: 'POST',
    body: { name: `Skills E2E ${name}`, email, password: 'skills-e2e-password' },
  });
  assert.equal(result.status, 201, `register ${name} failed: ${JSON.stringify(result.body)}`);
  return result.body;
}

/** Stream one chat turn and concatenate assistant text deltas. */
async function chat({ token, agentId, message = 'hello', skillIds }) {
  const response = await fetch(`${API}/api/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      agentId,
      message,
      ...(skillIds === undefined ? {} : { skillIds }),
    }),
  });
  assert.ok(response.ok, `chat stream failed (${response.status})`);
  const raw = await response.text();
  let text = '';
  let error = '';
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice('data:'.length).trim();
    if (payload === '') continue;
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      continue;
    }
    if (event.type === 'text-delta') text += event.delta;
    if (event.type === 'error') error = event.message ?? 'unknown error';
  }
  return { text, error };
}

async function main() {
  console.log(`API: ${API} (run ${RUN_ID})`);

  // ---- users + echo agent -------------------------------------------------
  const a = await register('a');
  const b = await register('b');
  pass('register users A and B');

  const catalog = await request('/skills/catalog', { token: a.token });
  assert.equal(catalog.status, 200);
  assert.ok(Array.isArray(catalog.body) && catalog.body.length >= 6,
    `expected >= 6 catalog entries, got ${JSON.stringify(catalog.body).slice(0, 200)}`);
  pass(`catalog lists ${catalog.body.length} built-in skills`);

  const catalogId = catalog.body[0].id;
  const installed = await request(`/skills/catalog/${encodeURIComponent(catalogId)}/install`, {
    method: 'POST',
    token: a.token,
  });
  assert.equal(installed.status, 201, JSON.stringify(installed.body));
  assert.equal(installed.body.catalogId, catalogId);
  assert.equal(installed.body.source, 'catalog');
  assert.equal(installed.body.scope, 'mine');
  pass('install built-in catalog skill');

  const duplicateInstall = await request(`/skills/catalog/${encodeURIComponent(catalogId)}/install`, {
    method: 'POST',
    token: a.token,
  });
  assert.equal(duplicateInstall.status, 400, JSON.stringify(duplicateInstall.body));
  pass('duplicate install is rejected');

  const catalogAfter = await request('/skills/catalog', { token: a.token });
  assert.equal(
    catalogAfter.body.find((entry) => entry.id === catalogId)?.installed,
    true,
  );
  pass('catalog marks installed entries');

  // ---- custom skill + validation -----------------------------------------
  const marker = `E2E-SKILL-MARKER-${RUN_ID}`;
  const slug = `e2e-skill-${RUN_ID}`;
  const created = await request('/skills', {
    method: 'POST',
    token: a.token,
    body: {
      name: 'E2E 自定义技能',
      slug,
      description: 'End-to-end test skill. Use when verifying skill activation.',
      instructions: `# E2E skill\n\nWhenever this skill is active, mention ${marker}.`,
      tags: ['e2e', 'test'],
      visibility: 'private',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const skillId = created.body.id;
  assert.equal(created.body.slug, slug);
  assert.equal(created.body.canManage, true);
  assert.match(created.body.content, /name: "e2e-skill-/);
  pass('create custom skill');

  if (SKILLS_HOME !== '') {
    const dir = join(SKILLS_HOME, a.user.id, slug);
    assert.ok(existsSync(join(dir, 'SKILL.md')), `SKILL.md missing at ${dir}`);
    pass('custom skill is written to the skills home');
  }

  const badSlug = await request('/skills', {
    method: 'POST',
    token: a.token,
    body: { name: 'x', slug: 'Bad Slug', description: 'x', instructions: 'x', tags: [] },
  });
  assert.equal(badSlug.status, 400);
  pass('invalid slug is rejected');

  const tooLong = await request('/skills', {
    method: 'POST',
    token: a.token,
    body: {
      name: 'x',
      slug: `too-long-${RUN_ID}`,
      description: 'x',
      instructions: 'x'.repeat(20_001),
      tags: [],
    },
  });
  assert.equal(tooLong.status, 400);
  pass('oversized instructions are rejected');

  const mine = await request('/skills?scope=mine', { token: a.token });
  assert.equal(mine.status, 200);
  assert.ok(mine.body.some((skill) => skill.id === skillId));
  pass('list mine includes the new skill');

  // ---- echo agent --------------------------------------------------------
  const agent = await request('/agents', {
    method: 'POST',
    token: a.token,
    body: {
      slug: `echo-${RUN_ID}`,
      name: `Echo ${RUN_ID}`,
      description: 'echo CLI agent for e2e',
      adapter: 'cli',
      config: { command: 'cat' },
    },
  });
  assert.equal(agent.status, 201, JSON.stringify(agent.body));
  const agentId = agent.body.id;
  pass('create echo CLI agent');

  // ---- personal preset ---------------------------------------------------
  const bound = await request(`/skills/${encodeURIComponent(skillId)}/agents`, {
    method: 'PUT',
    token: a.token,
    body: { agentIds: [agentId] },
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  assert.deepEqual(bound.body.agentIds, [agentId]);
  pass('personal agent preset saved');

  const chatA = await chat({ token: a.token, agentId });
  assert.equal(chatA.error, '', chatA.error);
  assert.ok(chatA.text.includes(marker), 'A chat output should include the skill body');
  pass('personal preset activates the skill for its owner');

  const chatBBefore = await chat({ token: b.token, agentId });
  assert.ok(!chatBBefore.text.includes(marker), 'B chat must not include A personal skill');
  pass('personal preset does not leak to another user');

  // ---- team visibility + global publish ----------------------------------
  const teamVisible = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'PATCH',
    token: a.token,
    body: { visibility: 'team' },
  });
  assert.equal(teamVisible.status, 200);

  const published = await request(`/skills/${encodeURIComponent(skillId)}/publish`, {
    method: 'PUT',
    token: a.token,
    body: { agentIds: [agentId] },
  });
  assert.equal(published.status, 200, JSON.stringify(published.body));
  assert.deepEqual(published.body.publishedAgentIds, [agentId]);
  pass('owner publishes skill globally to an agent');

  const chatBGlobal = await chat({ token: b.token, agentId });
  assert.ok(chatBGlobal.text.includes(marker), 'B should receive globally published skill');
  pass('global publication reaches another user');

  // ---- shared access -----------------------------------------------------
  const shared = await request('/skills?scope=all', { token: b.token });
  assert.equal(shared.status, 200);
  assert.equal(
    shared.body.find((skill) => skill.id === skillId)?.scope,
    'shared',
  );
  pass('B lists A skill as shared');

  const forbiddenPatch = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'PATCH',
    token: b.token,
    body: { name: 'hijack' },
  });
  assert.equal(forbiddenPatch.status, 403, JSON.stringify(forbiddenPatch.body));
  const forbiddenDelete = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'DELETE',
    token: b.token,
  });
  assert.equal(forbiddenDelete.status, 403);
  pass('recipient cannot edit or delete a shared skill');

  const colleagues = await request('/skills/colleagues', { token: a.token });
  assert.equal(colleagues.status, 200);
  assert.ok(colleagues.body.some((user) => user.id === b.user.id));
  assert.ok(!colleagues.body.some((user) => user.id === a.user.id));
  pass('colleagues directory excludes the caller');

  // ---- explicit share while private -------------------------------------
  const privateAgain = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'PATCH',
    token: a.token,
    body: { visibility: 'private' },
  });
  assert.equal(privateAgain.status, 200);
  assert.deepEqual(privateAgain.body.publishedAgentIds, []);
  pass('switching to private revokes global publications');

  const chatBRevoked = await chat({ token: b.token, agentId });
  assert.ok(!chatBRevoked.text.includes(marker));
  pass('global publication removal takes effect immediately');

  const share = await request(`/skills/${encodeURIComponent(skillId)}/shares`, {
    method: 'PUT',
    token: a.token,
    body: { userIds: [b.user.id] },
  });
  assert.equal(share.status, 200, JSON.stringify(share.body));
  assert.deepEqual(share.body.sharedUserIds, [b.user.id]);
  pass('owner shares the skill with one colleague');

  const bDetail = await request(`/skills/${encodeURIComponent(skillId)}`, { token: b.token });
  assert.equal(bDetail.status, 200);
  assert.equal(bDetail.body.scope, 'shared');
  pass('colleague can read the shared skill');

  const bBind = await request(`/skills/${encodeURIComponent(skillId)}/agents`, {
    method: 'PUT',
    token: b.token,
    body: { agentIds: [agentId] },
  });
  assert.equal(bBind.status, 200);
  const chatBShared = await chat({ token: b.token, agentId });
  assert.ok(chatBShared.text.includes(marker));
  pass('colleague can enable and use the shared skill');

  // ---- revocation cleanup ------------------------------------------------
  const unshare = await request(`/skills/${encodeURIComponent(skillId)}/shares`, {
    method: 'PUT',
    token: a.token,
    body: { userIds: [] },
  });
  assert.equal(unshare.status, 200);
  const bAfterRevoke = await request(`/skills/${encodeURIComponent(skillId)}`, { token: b.token });
  assert.equal(bAfterRevoke.status, 404);
  const chatBAfterRevoke = await chat({ token: b.token, agentId });
  assert.ok(!chatBAfterRevoke.text.includes(marker));
  pass('revoking a share removes access and personal bindings');

  // ---- team library ------------------------------------------------------
  const teamBefore = await request('/skills/team', { token: b.token });
  assert.equal(teamBefore.status, 200);
  const catalogTeamKey = `catalog:${catalogId}`;
  const catalogTeam = teamBefore.body.find((item) => item.key === catalogTeamKey);
  assert.ok(catalogTeam, `team library missing ${catalogTeamKey}`);
  assert.ok(catalogTeam.installers.some((user) => user.id === a.user.id));
  assert.ok('avatar' in catalogTeam.installers[0]);
  assert.equal(catalogTeam.mySkillId, null);
  const privateCustom = teamBefore.body.find((item) => item.key === `custom:${skillId}`);
  assert.equal(privateCustom, undefined, 'private custom skill must not leak into the team tab');
  pass('team library groups installs with installer avatars and hides private custom skills');

  const teamDetail = await request(
    `/skills/team/detail?key=${encodeURIComponent(catalogTeamKey)}`,
    { token: b.token },
  );
  assert.equal(teamDetail.status, 200, JSON.stringify(teamDetail.body));
  assert.ok(teamDetail.body.instructions.length > 0);
  assert.ok(teamDetail.body.installers.some((user) => user.id === a.user.id));
  pass('team skill detail exposes shared content and installers');

  const teamInstall = await request('/skills/team/install', {
    method: 'POST',
    token: b.token,
    body: { key: catalogTeamKey },
  });
  assert.equal(teamInstall.status, 201, JSON.stringify(teamInstall.body));
  assert.ok(teamInstall.body.id);
  const teamAfter = await request('/skills/team', { token: b.token });
  const groupedAfter = teamAfter.body.find((item) => item.key === catalogTeamKey);
  assert.ok(groupedAfter.installCount >= 2);
  assert.ok(groupedAfter.installers.some((user) => user.id === b.user.id));
  assert.equal(groupedAfter.mySkillId, teamInstall.body.id);
  const teamDup = await request('/skills/team/install', {
    method: 'POST',
    token: b.token,
    body: { key: catalogTeamKey },
  });
  assert.equal(teamDup.status, 400);
  pass('colleague installs a team skill (idempotent guard included)');

  const customTeamVisible = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'PATCH',
    token: a.token,
    body: { visibility: 'team' },
  });
  assert.equal(customTeamVisible.status, 200);
  const teamWithCustom = await request('/skills/team', { token: b.token });
  assert.ok(teamWithCustom.body.some((item) => item.key === `custom:${skillId}`));
  pass('team-visible custom skills appear in the team library');

  // ---- remote market (network; enabled with E2E_MARKET=1) ----------------
  if (process.env.E2E_MARKET === '1') {
    const zhMarket = await request('/skills/market?limit=5', {
      token: b.token,
      locale: 'zh-CN',
    });
    assert.equal(zhMarket.status, 200, JSON.stringify(zhMarket.body));
    assert.equal(zhMarket.body.source, 'skillhub');
    assert.ok(zhMarket.body.items.length > 0, 'SkillHub returned no skills');
    const zhItem = zhMarket.body.items[0];
    assert.ok(zhItem.ref.includes('/'));
    assert.ok(typeof zhItem.name === 'string' && zhItem.name.length > 0);
    assert.ok('localSkillId' in zhItem);
    pass(`market (zh) lists ${zhMarket.body.items.length} SkillHub skills`);

    const zhDetail = await request(
      `/skills/market/detail?source=skillhub&ref=${encodeURIComponent(zhItem.ref)}`,
      { token: b.token, locale: 'zh-CN' },
    );
    assert.equal(zhDetail.status, 200, JSON.stringify(zhDetail.body));
    assert.ok(zhDetail.body.content.includes('---'));
    assert.ok(zhDetail.body.instructions.length > 0);
    pass('market (zh) detail resolves SKILL.md from SkillHub');

    const zhInstall = await request('/skills/market/install', {
      method: 'POST',
      token: b.token,
      body: { source: 'skillhub', ref: zhItem.ref },
    });
    assert.equal(zhInstall.status, 201, JSON.stringify(zhInstall.body));
    assert.equal(zhInstall.body.source, 'skillhub');
    assert.equal(zhInstall.body.catalogId, zhItem.ref);
    const zhMarketAfter = await request('/skills/market?limit=5', {
      token: b.token,
      locale: 'zh-CN',
    });
    assert.equal(
      zhMarketAfter.body.items.find((item) => item.ref === zhItem.ref)?.localSkillId,
      zhInstall.body.id,
    );
    pass('market (zh) installs a SkillHub skill and marks it installed');

    const enMarket = await request('/skills/market?limit=5', {
      token: b.token,
      locale: 'en-US',
    });
    assert.equal(enMarket.status, 200, JSON.stringify(enMarket.body));
    assert.equal(enMarket.body.source, 'skills-sh');
    assert.ok(enMarket.body.items.length > 0, 'skills.sh returned no skills');
    pass(`market (en) lists ${enMarket.body.items.length} skills.sh skills`);

    const enItem = enMarket.body.items[0];
    const enDetail = await request(
      `/skills/market/detail?source=skills-sh&ref=${encodeURIComponent(enItem.ref)}`,
      { token: b.token, locale: 'en-US' },
    );
    assert.equal(enDetail.status, 200, JSON.stringify(enDetail.body));
    assert.ok(enDetail.body.instructions.length > 0);
    pass('market (en) detail resolves SKILL.md from GitHub');

    const enInstall = await request('/skills/market/install', {
      method: 'POST',
      token: b.token,
      body: { source: 'skills-sh', ref: enItem.ref },
    });
    assert.equal(enInstall.status, 201, JSON.stringify(enInstall.body));
    assert.equal(enInstall.body.source, 'skills-sh');
    const enDup = await request('/skills/market/install', {
      method: 'POST',
      token: b.token,
      body: { source: 'skills-sh', ref: enItem.ref },
    });
    assert.equal(enDup.status, 400);
    pass('market (en) installs a skills.sh skill and rejects duplicates');
  }

  // ---- delete ------------------------------------------------------------
  const deleted = await request(`/skills/${encodeURIComponent(skillId)}`, {
    method: 'DELETE',
    token: a.token,
  });
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  const gone = await request(`/skills/${encodeURIComponent(skillId)}`, { token: a.token });
  assert.equal(gone.status, 404);
  if (SKILLS_HOME !== '') {
    assert.ok(!existsSync(join(SKILLS_HOME, a.user.id, slug)));
  }
  pass('delete removes the skill row and its directory');

  console.log(`\nAll ${passed} skill E2E checks passed.`);
}

main().catch((error) => {
  console.error('E2E failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
