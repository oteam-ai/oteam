/**
 * Pure helpers for the official skills.sh HTTP API
 * (https://www.skills.sh/docs/api). Kept free of Nest/fetch imports so the
 * mapping rules can be unit-tested with plain Node.
 */
import type { MarketSkillSummary } from '@oteam/shared';

/** Converts our 1-based page number into the API's 0-based page index. */
export function toSkillsShApiPage(page: number): number {
  if (!Number.isFinite(page)) return 0;
  return Math.max(0, Math.trunc(page) - 1);
}

/** Maps one V1Skill object from a skills.sh listing/search response. */
export function mapSkillsShApiSkill(
  raw: Record<string, unknown>,
): MarketSkillSummary | null {
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (id === '') return null;
  const source =
    typeof raw.source === 'string' && raw.source !== ''
      ? raw.source
      : id.split('/').slice(0, 2).join('/');
  const name =
    typeof raw.name === 'string' && raw.name !== ''
      ? raw.name
      : (typeof raw.slug === 'string' ? raw.slug : id.split('/').pop() ?? id);
  const installs =
    typeof raw.installs === 'number' && Number.isFinite(raw.installs)
      ? raw.installs
      : null;
  return {
    source: 'skills-sh',
    ref: id,
    name,
    description: source,
    author: source,
    installs,
    downloads: null,
    category: null,
    iconUrl: null,
    localSkillId: null,
  };
}

/**
 * Picks the SKILL.md entry from the API detail `files` array. Prefers the
 * shallowest `SKILL.md`, falling back to any case-insensitive match.
 */
export function extractSkillsShSkillMarkdown(files: unknown): string | null {
  if (!Array.isArray(files)) return null;
  let best: { path: string; contents: string } | null = null;
  for (const entry of files) {
    if (entry === null || typeof entry !== 'object') continue;
    const file = entry as { path?: unknown; contents?: unknown };
    const filePath = typeof file.path === 'string' ? file.path : '';
    const contents = typeof file.contents === 'string' ? file.contents : '';
    if (filePath === '' || contents === '') continue;
    if (!/skill\.md$/i.test(filePath)) continue;
    if (best === null || filePath.length < best.path.length) {
      best = { path: filePath, contents };
    }
  }
  return best?.contents ?? null;
}
