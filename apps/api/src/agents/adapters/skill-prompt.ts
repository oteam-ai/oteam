import type { AgentSkillRef } from './agent-adapter';

/** Upper bound of the skill preamble added to one prompt, in UTF-8 bytes. */
export const SKILL_PROMPT_MAX_BYTES = 64 * 1024;

/** Marker appended when the preamble had to be truncated. */
const TRUNCATED_SUFFIX = '\n\n[skills truncated: prompt size limit reached]';

const PREAMBLE_HEADER = [
  '## Enabled skills',
  '',
  'The user enabled the following skills for this turn. Read each skill\'s',
  'instructions and follow them when the task matches. Prefer the skill files in',
  'the listed directories when you need the full instructions.',
].join('\n');

/**
 * Truncates `text` to at most `maxBytes` UTF-8 bytes without splitting a code
 * point (so surrogate pairs and multi-byte characters stay intact).
 */
function sliceUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;

  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > maxBytes) break;
    bytes += size;
    end += char.length;
  }
  return text.slice(0, end);
}

/**
 * Renders the instructions block for the skills activated on this turn.
 *
 * Empty input yields an empty string so adapters can inject the preamble
 * unconditionally. Oversized preambles are truncated on a UTF-8 character
 * boundary and marked as truncated instead of failing the turn.
 */
export function formatSkillPreamble(skills: readonly AgentSkillRef[]): string {
  if (skills.length === 0) return '';

  const blocks: string[] = [PREAMBLE_HEADER];
  for (const skill of skills) {
    blocks.push(
      [
        `### Skill: ${skill.name}`,
        skill.description,
        `Directory: ${skill.dir}`,
        '',
        skill.content,
      ].join('\n'),
    );
  }

  const preamble = blocks.join('\n\n');
  if (Buffer.byteLength(preamble, 'utf8') <= SKILL_PROMPT_MAX_BYTES) {
    return preamble;
  }
  return `${sliceUtf8(preamble, SKILL_PROMPT_MAX_BYTES)}${TRUNCATED_SUFFIX}`;
}
