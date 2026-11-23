// Pure unit tests for the skill content helpers.
//
// Runs directly on Node's native TypeScript type-stripping (Node >= 22.18 /
// 23.6, `process.features.typescript === 'strip'`), so no test framework or
// transpiler is required:
//
//   node --test test
//
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SKILL_DESCRIPTION_MAX_CHARS,
  SKILL_INSTRUCTIONS_MAX_CHARS,
  SKILL_INSTRUCTIONS_MAX_BYTES,
  SKILL_NAME_MAX_CHARS,
  buildSkillMarkdown,
  isPathInside,
  isValidSkillSlug,
  normalizeSkillSlug,
  sliceUtf8,
  validateSkillFields,
} from '../src/skills/skill-content.ts';

test('normalizeSkillSlug produces kebab-case identifiers', () => {
  assert.equal(normalizeSkillSlug('PDF Tools'), 'pdf-tools');
  assert.equal(normalizeSkillSlug('  Code_Review!! '), 'code-review');
  assert.equal(normalizeSkillSlug('a---b'), 'a-b');
  assert.equal(normalizeSkillSlug('--Leading and trailing--'), 'leading-and-trailing');
  assert.equal(normalizeSkillSlug('代码审查'), '');
  assert.equal(normalizeSkillSlug(''), '');
  assert.ok(normalizeSkillSlug('x'.repeat(200)).length <= SKILL_NAME_MAX_CHARS);
});

test('isValidSkillSlug accepts only kebab-case ids', () => {
  assert.equal(isValidSkillSlug('code-review'), true);
  assert.equal(isValidSkillSlug('v2'), true);
  assert.equal(isValidSkillSlug('Code-Review'), false);
  assert.equal(isValidSkillSlug('-code'), false);
  assert.equal(isValidSkillSlug('code--review'), false);
  assert.equal(isValidSkillSlug('code review'), false);
  assert.equal(isValidSkillSlug(''), false);
  assert.equal(isValidSkillSlug('x'.repeat(SKILL_NAME_MAX_CHARS + 1)), false);
});

test('buildSkillMarkdown writes a valid frontmatter block', () => {
  const markdown = buildSkillMarkdown(
    'code-review',
    'Review code. Use when "diff" is ready --- before merge.',
    '\n# Steps\n\n1. Read the diff.\n',
  );
  assert.ok(markdown.startsWith('---\n'));
  assert.match(markdown, /name: "code-review"/);
  assert.match(
    markdown,
    /description: "Review code\. Use when \\"diff\\" is ready --- before merge\."/,
  );
  assert.match(markdown, /\n---\n/);
  assert.match(markdown, /# Steps\n\n1\. Read the diff\./);
  assert.ok(markdown.trimEnd().endsWith('1. Read the diff.'));
});

test('buildSkillMarkdown normalizes descriptions to a single YAML-safe line', () => {
  const markdown = buildSkillMarkdown('x', 'line one\nline two', 'body');
  // Internal newlines are folded to spaces; JSON escaping keeps YAML valid.
  assert.match(markdown, /description: "line one line two"/);
});

test('sliceUtf8 truncates on code point boundaries', () => {
  // "你好" = 6 UTF-8 bytes, "世" = 3 bytes.
  assert.equal(sliceUtf8('你好世界', 5), '你');
  assert.equal(sliceUtf8('你好世界', 6), '你好');
  assert.equal(sliceUtf8('你好世界', 0), '');
  const emoji = '😀😀';
  const sliced = sliceUtf8(emoji, 5);
  assert.equal(sliced, '😀');
  assert.ok(Buffer.byteLength(sliced, 'utf8') <= 5);
  assert.equal(sliceUtf8('abc', 100), 'abc');
});

test('isPathInside only accepts contained paths', () => {
  const home = '/home/oteam/skills';
  assert.equal(isPathInside(home, '/home/oteam/skills'), true);
  assert.equal(isPathInside(home, '/home/oteam/skills/u1/code-review'), true);
  assert.equal(isPathInside(home, '/home/oteam/skills2/u1'), false);
  assert.equal(isPathInside(home, '/home/oteam/skills/../evil'), false);
  assert.equal(isPathInside(home, '/etc/passwd'), false);
});

test('validateSkillFields reports each invalid field', () => {
  const valid = {
    slug: 'code-review',
    description: 'Review code changes.',
    instructions: '# Steps\n\nRead the diff.',
    tags: ['review', 'git'],
  };
  assert.equal(validateSkillFields(valid), null);
  assert.equal(validateSkillFields({ ...valid, slug: 'Code Review' }), 'invalidSlug');
  assert.equal(validateSkillFields({ ...valid, slug: '' }), 'invalidSlug');
  assert.equal(
    validateSkillFields({
      ...valid,
      description: 'x'.repeat(SKILL_DESCRIPTION_MAX_CHARS + 1),
    }),
    'invalidDescription',
  );
  assert.equal(
    validateSkillFields({
      ...valid,
      instructions: 'x'.repeat(SKILL_INSTRUCTIONS_MAX_CHARS + 1),
    }),
    'instructionsTooLong',
  );
  assert.equal(validateSkillFields({ ...valid, instructions: '' }), 'instructionsEmpty');
  assert.equal(validateSkillFields({ ...valid, instructions: '   \n ' }), 'instructionsEmpty');
  assert.equal(
    validateSkillFields({
      ...valid,
      // CJK costs 3 UTF-8 bytes per char: a full char-limit body must still fit
      // the byte budget, so the character limit is the binding constraint.
      instructions: '中'.repeat(SKILL_INSTRUCTIONS_MAX_CHARS),
    }),
    null,
  );
  assert.equal(
    validateSkillFields({
      ...valid,
      // Emoji are surrogate pairs: MAX_CHARS of them spans 2×MAX_CHARS UTF-16
      // units and therefore exceeds the character limit.
      instructions: '😀'.repeat(SKILL_INSTRUCTIONS_MAX_CHARS),
    }),
    'instructionsTooLong',
  );
  assert.equal(
    validateSkillFields({ ...valid, tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }),
    'tagsTooLong',
  );
  assert.equal(
    validateSkillFields({ ...valid, tags: ['x'.repeat(33)] }),
    'tagsTooLong',
  );
  assert.ok(SKILL_INSTRUCTIONS_MAX_BYTES === 140 * 1024);
  assert.ok(SKILL_INSTRUCTIONS_MAX_BYTES >= SKILL_INSTRUCTIONS_MAX_CHARS * 3);
});
