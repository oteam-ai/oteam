/**
 * Pure helpers for the official skills.sh HTTP API
 * (https://www.skills.sh/docs/api). Kept free of Nest/fetch imports so the
 * mapping rules can be unit-tested with plain Node.
 */
import type { MarketCategory, MarketSkillSummary } from '@oteam/shared';

/** Converts our 1-based page number into the API's 0-based page index. */
export function toSkillsShApiPage(page: number): number {
  if (!Number.isFinite(page)) return 0;
  return Math.max(0, Math.trunc(page) - 1);
}

const DEFAULT_SKILLS_SH_API_BASE = 'https://skills.sh';

/**
 * Official API origin. `SKILLS_SH_API_BASE` points at the oteam relay
 * (`https://oteam.ai`); an empty or invalid value stays on skills.sh.
 */
export function resolveSkillsShApiBase(envValue: string | undefined): string {
  const configured = (envValue ?? '').trim();
  if (configured === '') return DEFAULT_SKILLS_SH_API_BASE;
  try {
    const url = new URL(configured);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return DEFAULT_SKILLS_SH_API_BASE;
    }
    return url.origin;
  } catch {
    return DEFAULT_SKILLS_SH_API_BASE;
  }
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

function decodeTopicText(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Topic chips from https://www.skills.sh/topic.
 * The official API has no topic catalog, so this reads the public page.
 */
export function parseSkillsShTopics(html: string): MarketCategory[] {
  const items: MarketCategory[] = [];
  const seen = new Set<string>();
  const pattern =
    /href="\/topic\/([a-z0-9-]+)"[\s\S]*?<h2[^>]*>([^<]+)<\/h2>/gi;
  for (const match of html.matchAll(pattern)) {
    const key = match[1]?.toLowerCase() ?? '';
    if (key === '' || seen.has(key)) continue;
    const heading = decodeTopicText(match[2] ?? '').replace(/ skills$/i, '');
    if (heading === '') continue;
    seen.add(key);
    items.push({ key, name: heading });
  }
  return items;
}

/**
 * Curated skills on one topic page (`/topic/<slug>`).
 * Rows are the same `group grid` cards as the homepage, limited to
 * `owner/repo/skill` links.
 */
export function parseSkillsShTopicSkills(html: string): MarketSkillSummary[] {
  const items: MarketSkillSummary[] = [];
  const seen = new Set<string>();
  for (const rawBlock of html.split('<a class="group grid').slice(1)) {
    const block = rawBlock.split('</a>')[0] ?? rawBlock;
    const href = /href="\/([^"]+)"/.exec(block)?.[1];
    if (href === undefined) continue;
    const ref = decodeTopicText(href);
    const parts = ref.split('/').filter((part) => part.length > 0);
    if (parts.length < 3 || seen.has(ref)) continue;
    const name = decodeTopicText(/<h3[^>]*>([^<]+)<\/h3>/.exec(block)?.[1] ?? '');
    const description = decodeTopicText(
      /<p class="lg:col-span-9[^"]*">([^<]*)<\/p>/.exec(block)?.[1] ?? '',
    );
    seen.add(ref);
    items.push({
      source: 'skills-sh',
      ref,
      name: name || parts[parts.length - 1] || ref,
      description,
      author: parts.slice(0, 2).join('/'),
      installs: null,
      downloads: null,
      category: null,
      iconUrl: null,
      localSkillId: null,
    });
  }
  return items;
}

/** Stable category key for the skills.sh Official makers directory. */
export const SKILLS_SH_OFFICIAL_KEY = 'official';

/**
 * Flattens `GET /api/v1/skills/curated` into skill cards.
 * Owners stay in response order; skills inside an owner stay in response order.
 */
export function flattenSkillsShCurated(payload: unknown): MarketSkillSummary[] {
  const root =
    payload !== null && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as { data?: unknown })
      : null;
  const owners = Array.isArray(root?.data) ? root.data : [];
  const items: MarketSkillSummary[] = [];
  const seen = new Set<string>();
  for (const owner of owners) {
    if (owner === null || typeof owner !== 'object') continue;
    const skills = (owner as { skills?: unknown }).skills;
    if (!Array.isArray(skills)) continue;
    for (const skill of skills) {
      if (skill === null || typeof skill !== 'object' || Array.isArray(skill)) continue;
      const mapped = mapSkillsShApiSkill(skill as Record<string, unknown>);
      if (mapped === null || seen.has(mapped.ref)) continue;
      seen.add(mapped.ref);
      items.push(mapped);
    }
  }
  return items;
}
