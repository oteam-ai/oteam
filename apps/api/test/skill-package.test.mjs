// Pure unit tests for skill package extraction and the skills.sh CLI installer
// helpers. Runs on Node's native TypeScript type-stripping:
//
//   node --test test
//
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PACKAGE_MAX_BYTES,
  PACKAGE_MAX_FILES,
  extractSkillPackage,
  isSafePackageRelPath,
} from '../src/skills/market/zip.ts';
import {
  parseSkillsShInstallRef,
  readSkillPackageDir,
} from '../src/skills/market/skills-sh-installer.ts';

/** Builds a minimal ZIP (stored method, local headers) the reader accepts. */
function makeZip(entries) {
  const chunks = [];
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(0, 8);
    header.writeUInt32LE(0, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(body.length, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    chunks.push(header, nameBuf, body);
  }
  return Buffer.concat(chunks);
}

const MD = '---\nname: "demo"\ndescription: "d"\n---\n\nbody\n';

test('extractSkillPackage keeps root-level packages intact', () => {
  const zip = makeZip([
    { name: 'SKILL.md', data: MD },
    { name: 'references/a.md', data: 'alpha' },
    { name: 'scripts/run.py', data: 'print(1)' },
  ]);
  const files = extractSkillPackage(zip);
  assert.deepEqual(
    files.map((file) => file.relPath).sort(),
    ['SKILL.md', 'references/a.md', 'scripts/run.py'],
  );
  assert.equal(
    files.find((file) => file.relPath === 'references/a.md').data.toString('utf8'),
    'alpha',
  );
});

test('extractSkillPackage strips an author-version wrapper folder', () => {
  const zip = makeZip([
    { name: 'some-author-demo-1.2.0/SKILL.md', data: MD },
    { name: 'some-author-demo-1.2.0/references/a.md', data: 'alpha' },
    { name: 'unrelated.txt', data: 'outside the wrapper' },
  ]);
  const files = extractSkillPackage(zip);
  assert.deepEqual(
    files.map((file) => file.relPath).sort(),
    ['SKILL.md', 'references/a.md'],
  );
});

test('extractSkillPackage prefers the shallowest SKILL.md', () => {
  const zip = makeZip([
    { name: 'w/references/SKILL.md', data: 'decoy' },
    { name: 'w/SKILL.md', data: MD },
    { name: 'w/references/a.md', data: 'alpha' },
  ]);
  const files = extractSkillPackage(zip);
  assert.deepEqual(
    files.map((file) => file.relPath).sort(),
    ['SKILL.md', 'references/SKILL.md', 'references/a.md'],
  );
});

test('extractSkillPackage skips directory entries', () => {
  const zip = makeZip([
    { name: 'w/', data: '' },
    { name: 'w/SKILL.md', data: MD },
    { name: 'w/references/', data: '' },
  ]);
  const files = extractSkillPackage(zip);
  assert.deepEqual(files.map((file) => file.relPath), ['SKILL.md']);
});

test('extractSkillPackage rejects zip-slip and unsafe paths', () => {
  for (const evil of ['w/../evil.md', 'w//etc/passwd', 'w/\\evil.md', 'w/./x.md']) {
    const zip = makeZip([
      { name: 'w/SKILL.md', data: MD },
      { name: evil, data: 'x' },
    ]);
    assert.throws(() => extractSkillPackage(zip), /unsafe path/);
  }
  const rootLevel = makeZip([
    { name: 'SKILL.md', data: MD },
    { name: '/etc/passwd', data: 'x' },
  ]);
  assert.throws(() => extractSkillPackage(rootLevel), /unsafe path/);
});

test('extractSkillPackage drops entries outside the wrapper without extracting', () => {
  const zip = makeZip([
    { name: 'w/SKILL.md', data: MD },
    { name: '/etc/passwd', data: 'x' },
    { name: 'other/evil.md', data: 'x' },
  ]);
  const files = extractSkillPackage(zip);
  assert.deepEqual(files.map((file) => file.relPath), ['SKILL.md']);
});

test('extractSkillPackage requires SKILL.md', () => {
  const zip = makeZip([{ name: 'README.md', data: 'x' }]);
  assert.throws(() => extractSkillPackage(zip), /does not contain SKILL.md/);
});

test('extractSkillPackage enforces the file-count cap', () => {
  const entries = [{ name: 'SKILL.md', data: MD }];
  for (let index = 0; index < PACKAGE_MAX_FILES; index += 1) {
    entries.push({ name: `f${index}.txt`, data: 'x' });
  }
  assert.throws(() => extractSkillPackage(makeZip(entries)), /1000-file limit/);
});

test('extractSkillPackage enforces the uncompressed byte cap', () => {
  const zip = makeZip([
    { name: 'SKILL.md', data: MD },
    { name: 'big.bin', data: Buffer.alloc(PACKAGE_MAX_BYTES + 1) },
  ]);
  assert.throws(() => extractSkillPackage(zip), /25 MiB/);
});

test('isSafePackageRelPath accepts plain relative file paths only', () => {
  assert.equal(isSafePackageRelPath('references/a.md'), true);
  assert.equal(isSafePackageRelPath('a/b/c.txt'), true);
  assert.equal(isSafePackageRelPath(''), false);
  assert.equal(isSafePackageRelPath('/abs.md'), false);
  assert.equal(isSafePackageRelPath('../up.md'), false);
  assert.equal(isSafePackageRelPath('a/../up.md'), false);
  assert.equal(isSafePackageRelPath('a\\b.md'), false);
  assert.equal(isSafePackageRelPath('C:/x.md'), false);
  assert.equal(isSafePackageRelPath('a//b.md'), false);
  assert.equal(isSafePackageRelPath('a/./b.md'), false);
  assert.equal(isSafePackageRelPath('a\u0000b.md'), false);
});

test('parseSkillsShInstallRef accepts only three plain segments', () => {
  assert.deepEqual(parseSkillsShInstallRef('vercel-labs/agent-skills/web-design-guidelines'), {
    owner: 'vercel-labs',
    repo: 'agent-skills',
    skillId: 'web-design-guidelines',
  });
  assert.deepEqual(parseSkillsShInstallRef('a.b/c-d/e_f'), {
    owner: 'a.b',
    repo: 'c-d',
    skillId: 'e_f',
  });
  for (const bad of [
    '',
    'a/b',
    'a/b/c/d',
    '-x/b/c',
    'a/-b/c',
    'a/../c',
    'a/b/$(x)',
    'a/b/c;rm',
    'a/b/c d',
    'a//c',
    'a/b/..',
  ]) {
    assert.equal(parseSkillsShInstallRef(bad), null, `expected null for ${bad}`);
  }
});

test('readSkillPackageDir collects aux files, skipping SKILL.md and symlinks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oteam-pkg-test-'));
  try {
    await mkdir(join(dir, 'references'), { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), MD);
    await writeFile(join(dir, '.SKILL.md.tmp'), 'partial');
    await writeFile(join(dir, 'references', 'a.md'), 'alpha');
    await symlink(join(dir, 'references', 'a.md'), join(dir, 'link.md'));
    const files = await readSkillPackageDir(dir);
    assert.deepEqual(files.map((file) => file.relPath), ['references/a.md']);
    assert.equal(files[0].data.toString('utf8'), 'alpha');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readSkillPackageDir rejects a skill directory that is a symlink', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-pkg-link-'));
  try {
    const real = join(base, 'real');
    const link = join(base, 'link');
    await mkdir(real, { recursive: true });
    await writeFile(join(real, 'SKILL.md'), MD);
    await writeFile(join(real, 'hello.py'), 'print("Hello, World!")\n');
    await symlink(real, link);
    await assert.rejects(() => readSkillPackageDir(link));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
test('validateSkillPackageSpec allows non-English display names', async () => {
  const { validateSkillPackageSpec } = await import('../src/skills/skill-content.ts');
  assert.equal(validateSkillPackageSpec({ name: 'zip-demo', description: 'd' }), null);
  assert.equal(validateSkillPackageSpec({ name: '育儿专家', description: 'd' }), null);
  assert.equal(validateSkillPackageSpec({ name: '法律', description: 'd' }), null);
  assert.equal(validateSkillPackageSpec({ name: 'Zip_Demo', description: 'd' }), null);
  assert.equal(validateSkillPackageSpec({ name: '-bad', description: 'd' }), null);
  assert.equal(validateSkillPackageSpec({ name: '', description: 'd' }), 'packageName');
  assert.equal(validateSkillPackageSpec({ name: '   ', description: 'd' }), 'packageName');
  assert.equal(validateSkillPackageSpec({ name: 'a'.repeat(65), description: 'd' }), 'packageName');
  assert.equal(validateSkillPackageSpec({ name: 'ok', description: '' }), 'packageDescription');
  assert.equal(validateSkillPackageSpec({ name: 'ok', description: 'd'.repeat(1025) }), 'packageDescription');
  assert.equal(validateSkillPackageSpec({ name: 'ok', description: 'line one\nline two' }), null);
});

test('deriveSkillSlug suggests an ASCII slug for non-English names', async () => {
  const { deriveSkillSlug, isValidSkillSlug } = await import('../src/skills/skill-content.ts');
  assert.equal(deriveSkillSlug('Code Review'), 'code-review');
  assert.equal(deriveSkillSlug('法律', 'pro-legal-strategist-v2-1.0.3.zip'), 'pro-legal-strategist-v2-103');
  assert.equal(deriveSkillSlug('法律', 'package.zip'), 'package');
  assert.equal(deriveSkillSlug('法律'), 'imported-skill');
  assert.equal(deriveSkillSlug('育儿专家', '育儿.zip'), 'imported-skill');
  for (const slug of [
    deriveSkillSlug('法律'),
    deriveSkillSlug('法律', 'pro-legal-strategist-v2-1.0.3.zip'),
    deriveSkillSlug('Code Review'),
  ]) {
    assert.ok(isValidSkillSlug(slug), `expected valid slug, got ${slug}`);
  }
});
