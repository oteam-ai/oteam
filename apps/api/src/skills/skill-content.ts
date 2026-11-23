/**
 * Pure helpers for skill content.
 *
 * This module deliberately imports no project code (only Node built-ins) so
 * tests and tooling can load it directly without bootstrapping Nest or Prisma.
 *
 * Product rules implemented here:
 * - slugs are ASCII kebab-case, 1..64 chars, immutable after creation;
 * - names are at most 64 chars, descriptions are single-line, at most 1024;
 * - instruction bodies are at most 35565 chars and 140 KiB of UTF-8;
 * - a skill has at most 8 tags of at most 32 chars each.
 */
import { isAbsolute, relative, resolve } from 'node:path';

/** Canonical slug shape used by DTO validation and service-level checks. */
export const SKILL_SLUG_PATTERN: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Maximum skill display-name length, in characters. */
export const SKILL_NAME_MAX_CHARS = 64;

/** Maximum skill routing-description length, in characters. */
export const SKILL_DESCRIPTION_MAX_CHARS = 1024;

/** Maximum instruction-body length, in characters. */
export const SKILL_INSTRUCTIONS_MAX_CHARS = 35565;

/** Maximum instruction-body size, in UTF-8 bytes (140 KiB). Sized so the
    character limit binds first even for worst-case 4-byte code points. */
export const SKILL_INSTRUCTIONS_MAX_BYTES = 140 * 1024;

/** Maximum number of tags attached to one skill. */
export const SKILL_TAGS_MAX = 8;

/** Maximum length of a single tag, in characters. */
export const SKILL_TAG_MAX_CHARS = 32;

/** Maximum slug length, in characters (mirrors the unique key size). */
const SKILL_SLUG_MAX_CHARS = 64;

/**
 * Normalizes arbitrary user input into a candidate slug: lowercases, converts
 * whitespace and underscores to dashes, drops unsupported characters, collapses
 * runs of dashes, trims leading/trailing dashes and truncates to 64 chars.
 */
export function normalizeSkillSlug(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= SKILL_SLUG_MAX_CHARS) return slug;
  return slug.slice(0, SKILL_SLUG_MAX_CHARS).replace(/-+$/g, '');
}

/** True when `slug` is a canonical kebab-case slug of 1..64 chars. */
export function isValidSkillSlug(slug: string): boolean {
  return (
    typeof slug === 'string' &&
    slug.length >= 1 &&
    slug.length <= SKILL_SLUG_MAX_CHARS &&
    SKILL_SLUG_PATTERN.test(slug)
  );
}

/**
 * Suggests an ASCII slug for an uploaded package whose display `name` may be
 * non-English (e.g. CJK). Prefers the name itself when it normalizes to a valid
 * slug, then a fallback seed such as the archive filename, and finally a generic
 * placeholder the user can edit in the create form. The slug is always valid;
 * the display name is kept separately and is never constrained to ASCII.
 */
export function deriveSkillSlug(name: string, fallback = ''): string {
  const fromName = normalizeSkillSlug(name);
  if (isValidSkillSlug(fromName)) return fromName;
  const fromFallback = normalizeSkillSlug(fallback.replace(/\.zip$/i, ''));
  if (isValidSkillSlug(fromFallback)) return fromFallback;
  return 'imported-skill';
}

/** Collapses a description to one line and trims surrounding whitespace. */
export function normalizeSkillDescription(input: string): string {
  return input.replace(/\r\n?/g, ' ').replace(/\n/g, ' ').trim();
}

/**
 * Renders the persisted `SKILL.md` file: YAML frontmatter with the slug as
 * `name` and the routing description, followed by the instruction body.
 *
 * Frontmatter values are emitted with `JSON.stringify`, which is a valid YAML
 * double-quoted scalar (JSON string escapes are a subset of YAML's).
 */
export function buildSkillMarkdown(
  slug: string,
  description: string,
  instructions: string,
): string {
  const descriptionLine = normalizeSkillDescription(description);
  return [
    '---',
    `name: ${JSON.stringify(slug)}`,
    `description: ${JSON.stringify(descriptionLine)}`,
    '---',
    '',
    instructions.trim(),
    '',
  ].join('\n');
}

/**
 * Truncates `text` so its UTF-8 encoding fits in `maxBytes` bytes without
 * splitting a multi-byte code point (and therefore never splitting a surrogate
 * pair in the resulting string).
 */
export function sliceUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return text;
  let end = maxBytes;
  // Move back while the cut point sits on a UTF-8 continuation byte (10xxxxxx).
  while (end > 0 && (buffer[end] & 0b1100_0000) === 0b1000_0000) end -= 1;
  return buffer.subarray(0, end).toString('utf8');
}

/**
 * True when `child` resolves to a path strictly inside `parent` (or equal to
 * it). Used as a defense-in-depth check before removing a skill directory.
 */
export function isPathInside(parent: string, child: string): boolean {
  const base = resolve(parent);
  const target = resolve(child);
  const rel = relative(base, target);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
    return false;
  }
  return !isAbsolute(rel);
}

/** Parsed frontmatter and instruction body of one SKILL.md document. */
export interface ParsedSkillMarkdown {
  name: string;
  description: string;
  instructions: string;
}

/**
 * Parses one frontmatter scalar. JSON double-quoted strings are unescaped with
 * `JSON.parse` (JSON escapes are a subset of YAML's), single-quoted YAML
 * strings unescape doubled quotes, and plain scalars lose trailing comments.
 */
function parseFrontmatterScalar(raw: string): string {
  const value = raw.trim();
  if (value.length === 0) return '';
  if (value.startsWith('"')) {
    const quoted = /^("(?:[^"\\]|\\.)*")/.exec(value);
    if (quoted !== null) {
      try {
        const parsed: unknown = JSON.parse(quoted[1]);
        if (typeof parsed === 'string') return parsed;
      } catch {
        // Fall through to the unquoted handling below.
      }
    }
  }
  if (value.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'/.exec(value);
    if (quoted !== null) return quoted[1].replace(/''/g, "'");
  }
  return value.replace(/\s+#.*$/, '').trim();
}

/**
 * Parses a complete SKILL.md document: leading `---` frontmatter (only the
 * single-line `name:` and `description:` keys are used) followed by the
 * markdown instruction body. Documents without frontmatter keep their whole
 * text as instructions and an empty name.
 */
export function parseSkillMarkdown(content: string): ParsedSkillMarkdown {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[0].trim() === '---') {
    let closing = -1;
    for (let index = 1; index < lines.length; index += 1) {
      if (lines[index].trim() === '---') {
        closing = index;
        break;
      }
    }
    if (closing > 0) {
      let name = '';
      let description = '';
      for (let index = 1; index < closing; index += 1) {
        const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[index]);
        if (match === null) continue;
        const key = match[1].toLowerCase();
        if (key !== 'name' && key !== 'description') continue;
        const value = parseFrontmatterScalar(match[2]);
        if (key === 'name') name = value;
        else description = value;
      }
      return {
        name,
        description,
        instructions: lines.slice(closing + 1).join('\n').trim(),
      };
    }
  }
  return { name: '', description: '', instructions: normalized.trim() };
}

/** A stable error code for one invalid skill field. */
export type SkillFieldError =
  | 'invalidSlug'
  | 'invalidDescription'
  | 'instructionsEmpty'
  | 'instructionsTooLong'
  | 'tagsTooLong';

/** A stable error code for a SKILL.md frontmatter that violates the spec. */
export type SkillPackageSpecError = 'packageName' | 'packageDescription';

/**
 * Spec check of a parsed SKILL.md frontmatter: `name` is the display name and
 * is required, at most 64 chars, and may be non-English (the ASCII slug is
 * derived separately); `description` is required and at most 1024 chars once
 * collapsed to a single line.
 */
export function validateSkillPackageSpec(parsed: {
  name: string;
  description: string;
}): SkillPackageSpecError | null {
  const name = parsed.name.trim();
  if (name.length === 0 || name.length > SKILL_NAME_MAX_CHARS) {
    return 'packageName';
  }
  const description = normalizeSkillDescription(parsed.description);
  if (
    description.length === 0 ||
    description.length > SKILL_DESCRIPTION_MAX_CHARS
  ) {
    return 'packageDescription';
  }
  return null;
}

/**
 * Validates the user-editable skill fields. Returns `null` when everything is
 * acceptable, otherwise the first failing field code.
 *
 * The caller is expected to have normalized the description (single line) and
 * trimmed the instructions; this function still normalizes the description for
 * its length check so direct calls behave consistently.
 */
export function validateSkillFields(input: {
  slug: string;
  description: string;
  instructions: string;
  tags: string[];
}): SkillFieldError | null {
  if (!isValidSkillSlug(input.slug)) return 'invalidSlug';

  const description = normalizeSkillDescription(input.description);
  if (description.length > SKILL_DESCRIPTION_MAX_CHARS) {
    return 'invalidDescription';
  }

  const instructions = input.instructions.trim();
  if (instructions.length === 0) return 'instructionsEmpty';
  if (
    instructions.length > SKILL_INSTRUCTIONS_MAX_CHARS ||
    Buffer.byteLength(instructions, 'utf8') > SKILL_INSTRUCTIONS_MAX_BYTES
  ) {
    return 'instructionsTooLong';
  }

  if (input.tags.length > SKILL_TAGS_MAX) return 'tagsTooLong';
  if (input.tags.some((tag) => tag.trim().length > SKILL_TAG_MAX_CHARS)) {
    return 'tagsTooLong';
  }

  return null;
}
