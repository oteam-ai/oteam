/**
 * skills.sh market provider (English source).
 *
 * Official API (https://www.skills.sh/docs/api), used when a token is
 * configured via `SKILLS_SH_API_TOKEN` or `VERCEL_OIDC_TOKEN`. Requests go to
 * `SKILLS_SH_API_BASE` (the oteam.ai relay) when that is set, otherwise
 * `https://skills.sh`:
 * - list: `GET /api/v1/skills?view=all-time&page=&per_page=` (0-based page;
 *   `pagination.total` drives the same infinite scroll as SkillHub);
 * - official: `GET /api/v1/skills/curated` (makers directory, paged locally);
 * - search: `GET /api/v1/skills/search?q=&limit=`;
 * - detail/content: `GET /api/v1/skills/{id}` (returns the SKILL.md files).
 *
 * Without a token (or when the API rejects it) the provider falls back to:
 * - search: `GET https://skills.sh/api/search?q=...&limit=30` (requires q ≥ 2
 *   chars; shorter queries fall back to the default ranking);
 * - default ranking: parse `https://www.skills.sh/` HTML rows
 *   (`<a class="group grid ...">`) into name/source/installs;
 * - detail description: parse `https://www.skills.sh/<owner>/<repo>/<skill>` HTML;
 * - content: try well-known raw GitHub paths, then fall back to the GitHub tree
 *   API to locate the skill's `SKILL.md`.
 *
 * A market ref is `<owner>/<repo>/<skillId>`.
 */
import { Injectable } from '@nestjs/common';
import type {
  MarketCategory,
  MarketSkillDetail,
  MarketSkillSummary,
} from '@oteam/shared';
import type { Locale } from '../../i18n/messages';
import { parseSkillMarkdown } from '../skill-content';
import type { MarketListOptions, MarketListResult } from './provider-contract';
import {
  extractSkillsShSkillMarkdown,
  flattenSkillsShCurated,
  mapSkillsShApiSkill,
  parseSkillsShTopicSkills,
  parseSkillsShTopics,
  resolveSkillsShApiBase,
  SKILLS_SH_OFFICIAL_KEY,
  toSkillsShApiPage,
} from './skills-sh-api';
import {
  asArray,
  asNumber,
  asRecord,
  asString,
  cached,
  CATEGORY_CACHE_TTL_MS,
  DETAIL_CACHE_TTL_MS,
  fetchJson,
  fetchText,
  LIST_CACHE_TTL_MS,
  MarketFetchError,
  MarketNotFoundError,
  MarketUnavailableError,
} from './http';

/** Public skills.sh origin used by the unauthenticated search fallback. */
const SKILLS_SH_PUBLIC = 'https://skills.sh';
const SKILLS_SH_WEB = 'https://www.skills.sh';
const RAW_GITHUB = 'https://raw.githubusercontent.com';
const GITHUB_API = 'https://api.github.com';

/** Maximum number of homepage rows parsed per refresh. */
const HOMEPAGE_LIMIT = 30;

/** Maps transport errors to the two market-level failure modes. */
function marketError(err: unknown, context: string): Error {
  if (err instanceof MarketNotFoundError || err instanceof MarketUnavailableError) {
    return err;
  }
  if (err instanceof MarketFetchError && err.status === 404) {
    return new MarketNotFoundError(`${context}: not found`);
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new MarketUnavailableError(`${context}: ${detail}`);
}

/** Splits a ref into its owner/repo and skill id parts. */
function parseRef(ref: string): { ownerRepo: string; skillId: string } | null {
  const parts = ref.split('/').filter((part) => part.length > 0);
  if (parts.length < 3) return null;
  const owner = parts[0];
  const repo = parts[1];
  return {
    ownerRepo: `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    skillId: parts[parts.length - 1],
  };
}

/** Encodes a ref for use as a URL path. */
function encodeRefPath(ref: string): string {
  return ref
    .split('/')
    .filter((part) => part.length > 0)
    .map(encodeURIComponent)
    .join('/');
}

/** Builds a raw.githubusercontent.com URL for a repo-relative path. */
function rawUrl(ownerRepo: string, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `${RAW_GITHUB}/${ownerRepo}/HEAD/${encodedPath}`;
}

/** Builds the URL of a skill's raw SKILL.md at one of the known layouts. */
function rawSkillUrl(ownerRepo: string, layout: string, skillId: string): string {
  return `${RAW_GITHUB}/${ownerRepo}/HEAD/${layout}${encodeURIComponent(skillId)}/SKILL.md`;
}

/** Headers for the GitHub REST API, optionally authenticated. */
function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'oteam-skill-market',
  };
  const token = process.env.GITHUB_TOKEN;
  if (typeof token === 'string' && token.trim().length > 0) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

/** Parses a compact popularity string such as `4.3M` or `12K`. */
function parseCompactNumber(text: string | undefined): number | null {
  if (text === undefined) return null;
  const match = /^([\d.]+)\s*([KMB]?)$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const multiplier =
    match[2] === 'K'
      ? 1_000
      : match[2] === 'M'
        ? 1_000_000
        : match[2] === 'B'
          ? 1_000_000_000
          : 1;
  return Math.round(value * multiplier);
}

/** Decodes the few HTML entities that can appear in scraped attribute text. */
function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/');
}

/** Rough token estimate: CJK characters ≈ 1 token, everything else ≈ 4 chars. */
function estimateTokens(text: string): number | null {
  if (text.trim() === '') return null;
  const cjk = (text.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const rest = Math.max(0, text.length - cjk);
  return Math.max(1, Math.round(cjk + rest / 4));
}

/** Filters a cached skill list and slices one page for infinite scroll. */
function pageSkills(
  skills: MarketSkillSummary[],
  query: string,
  limit: number,
  page: number,
): MarketListResult {
  const needle = query.toLowerCase();
  const matched =
    needle.length < 2
      ? skills
      : skills.filter((item) =>
          [item.name, item.description, item.author ?? '', item.ref]
            .join('\n')
            .toLowerCase()
            .includes(needle),
        );
  const start = (page - 1) * limit;
  return { items: matched.slice(start, start + limit), total: matched.length };
}

/** `owner/repo` from a skills.sh ref, used as the author line. */
function ownerAndRepo(ref: string): string {
  return ref.split('/').filter((part) => part.length > 0).slice(0, 2).join('/');
}

/** Last path segment of a ref, used as a display-name fallback. */
function lastSegment(ref: string): string {
  const parts = ref.split('/').filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : ref;
}

@Injectable()
export class SkillsShProvider {
  /** Official API origin: the configured relay, or skills.sh itself. */
  private apiBase(): string {
    return resolveSkillsShApiBase(process.env.SKILLS_SH_API_BASE);
  }

  /** Reads the API token per request (docs: never cache the string). */
  private apiToken(): string | null {
    const token = (
      process.env.SKILLS_SH_API_TOKEN ??
      process.env.VERCEL_OIDC_TOKEN ??
      ''
    ).trim();
    return token === '' ? null : token;
  }

  /** Search results from the official API, or the leaderboard for short queries. */
  private async apiList(
    query: string,
    limit: number,
    page: number,
    token: string,
  ): Promise<MarketListResult> {
    if (query.length >= 2) {
      const url = `${this.apiBase()}/api/v1/skills/search?q=${encodeURIComponent(query)}&limit=${Math.min(limit, 200)}`;
      const payload = await cached(
        `skills-sh:api:search:${query}:${limit}`,
        LIST_CACHE_TTL_MS,
        () => this.apiFetch(url, token),
      );
      const record = asRecord(payload);
      const items = asArray(record?.data).flatMap((rawItem) => {
        const item = asRecord(rawItem);
        const mapped = item === null ? null : mapSkillsShApiSkill(item);
        return mapped === null ? [] : [mapped];
      });
      const count = asNumber(record?.count) ?? items.length;
      return { items: items.slice(0, limit), total: Math.max(count, items.length) };
    }

    const apiPage = toSkillsShApiPage(page);
    const url = `${this.apiBase()}/api/v1/skills?view=all-time&page=${apiPage}&per_page=${Math.min(limit, 500)}`;
    const payload = await cached(
      `skills-sh:api:list:${apiPage}:${limit}`,
      LIST_CACHE_TTL_MS,
      () => this.apiFetch(url, token),
    );
    const record = asRecord(payload);
    const items = asArray(record?.data).flatMap((rawItem) => {
      const item = asRecord(rawItem);
      const mapped = item === null ? null : mapSkillsShApiSkill(item);
      return mapped === null ? [] : [mapped];
    });
    const pagination = asRecord(record?.pagination);
    const total = asNumber(pagination?.total) ?? items.length;
    return { items, total: Math.max(total, items.length) };
  }

  /** Authenticated GET against the official API. */
  private async apiFetch(url: string, token: string): Promise<unknown> {
    try {
      return await fetchJson<unknown>(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      if (err instanceof MarketFetchError && err.status === 401) {
        throw new MarketUnavailableError(
          'skills.sh API rejected the configured Vercel OIDC token',
        );
      }
      throw marketError(err, 'skills.sh api');
    }
  }

  /** Detail + SKILL.md from the official API files snapshot. */
  private async apiDetail(ref: string, token: string): Promise<MarketSkillDetail> {
    const encodedRef = ref
      .split('/')
      .filter((part) => part.length > 0)
      .map((part) => encodeURIComponent(part))
      .join('/');
    const payload = await cached(
      `skills-sh:api:detail:${ref}`,
      DETAIL_CACHE_TTL_MS,
      () => this.apiFetch(`${this.apiBase()}/api/v1/skills/${encodedRef}`, token),
    );
    const record = asRecord(payload);
    const content = extractSkillsShSkillMarkdown(record?.files);
    if (content === null) {
      throw new MarketNotFoundError(
        `skills.sh API returned no SKILL.md for ${ref}`,
      );
    }
    const parsed = parseSkillMarkdown(content);
    return {
      source: 'skills-sh',
      ref,
      name: parsed.name.trim() || lastSegment(ref),
      description: parsed.description.trim(),
      author: asString(record?.source) || ownerAndRepo(ref),
      installs: asNumber(record?.installs),
      downloads: null,
      stars: null,
      score: null,
      tokenEstimate: estimateTokens(content),
      authorVerified: false,
      category: null,
      iconUrl: null,
      localSkillId: null,
      content,
      instructions: parsed.instructions,
      tags: [],
      version: null,
      homepage: `https://skills.sh/${ref}`,
      files: null,
      versions: null,
    };
  }

  /** Search results, or the homepage ranking when the query is too short. */
  async list(
    q: string,
    limit: number,
    _locale: Locale,
    options: MarketListOptions = {},
  ): Promise<MarketListResult> {
    const query = q.trim();
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    const topic = (options.category ?? '').trim().toLowerCase();
    if (topic === SKILLS_SH_OFFICIAL_KEY) {
      return this.listOfficial(query, limit, page);
    }
    // Other topics are curated pages, not an official API filter.
    if (topic !== '') {
      return this.listTopic(topic, query, limit, page);
    }

    const token = this.apiToken();
    if (token !== null) {
      try {
        return await this.apiList(query, limit, page, token);
      } catch (err) {
        console.warn(
          `[skills] skills.sh API list unavailable, using public fallback: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    let items: MarketSkillSummary[] = [];
    if (query.length >= 2) {
      items = await this.search(query);
    }
    if (items.length === 0) items = await this.listDefault(limit);
    // The public fallback has no pagination; return a single page.
    return { items: items.slice(0, limit), total: items.length };
  }

  /** Full detail with the skill's SKILL.md resolved from GitHub raw content. */
  async detail(ref: string, _locale: Locale): Promise<MarketSkillDetail> {
    const parsedRef = parseRef(ref);
    if (parsedRef === null) {
      throw new MarketNotFoundError(`skills.sh ref is invalid: ${ref}`);
    }

    const token = this.apiToken();
    if (token !== null) {
      try {
        return await this.apiDetail(ref, token);
      } catch (err) {
        console.warn(
          `[skills] skills.sh API detail unavailable, using GitHub fallback: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    const cacheKey = `skills-sh:detail:${ref}`;
    return cached(cacheKey, DETAIL_CACHE_TTL_MS, async () => {
      const fetchDescription = this.fetchDescription(ref).catch(
        (err: unknown) => {
          if (err instanceof MarketNotFoundError) return '';
          // Description metadata is optional: never fail the whole detail call
          // when only the marketing page is unavailable.
          console.warn(
            `[skills] skills.sh description unavailable for ${ref}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return '';
        },
      );
      const [pageDescription, content] = await Promise.all([
        fetchDescription,
        this.resolveContent(ref, parsedRef),
      ]);
      const parsed = parseSkillMarkdown(content);
      return {
        source: 'skills-sh',
        ref,
        name: parsed.name.trim() || lastSegment(ref),
        description: parsed.description.trim() || pageDescription,
        author: ownerAndRepo(ref),
        installs: null,
        downloads: null,
        stars: null,
        score: null,
        tokenEstimate: estimateTokens(content),
        authorVerified: false,
        category: null,
        iconUrl: null,
        localSkillId: null,
        content,
        instructions: parsed.instructions,
        tags: [],
        version: null,
        homepage: `https://github.com/${parsedRef.ownerRepo}`,
        files: null,
        versions: null,
      };
    });
  }

  /**
   * Topic catalog from the public /topic index.
   * skills.sh's documented API has no topic or category parameter.
   */
  async categories(_locale: Locale): Promise<MarketCategory[]> {
    const topics = await cached('skills-sh:topics', CATEGORY_CACHE_TTL_MS, async () => {
      let html: string;
      try {
        html = await fetchText(`${SKILLS_SH_WEB}/topic`);
      } catch (err) {
        throw marketError(err, 'skills.sh topics');
      }
      return parseSkillsShTopics(html);
    });
    if (topics.some((item) => item.key === SKILLS_SH_OFFICIAL_KEY)) return topics;
    return [{ key: SKILLS_SH_OFFICIAL_KEY, name: 'Official' }, ...topics];
  }

  /** Skills curated on one topic page, optionally narrowed by the search box. */
  private async listTopic(
    slug: string,
    query: string,
    limit: number,
    page: number,
  ): Promise<MarketListResult> {
    if (!/^[a-z0-9-]+$/.test(slug)) return { items: [], total: 0 };
    const skills = await cached(`skills-sh:topic:${slug}`, LIST_CACHE_TTL_MS, async () => {
      let html: string;
      try {
        html = await fetchText(`${SKILLS_SH_WEB}/topic/${slug}`);
      } catch (err) {
        if (err instanceof MarketFetchError && err.status === 404) return [];
        throw marketError(err, `skills.sh topic ${slug}`);
      }
      return parseSkillsShTopicSkills(html);
    });
    return pageSkills(skills, query, limit, page);
  }

  /**
   * Official makers directory (`GET /api/v1/skills/curated`).
   * One cached payload is sliced into pages for the same infinite scroll as the leaderboard.
   */
  private async listOfficial(
    query: string,
    limit: number,
    page: number,
  ): Promise<MarketListResult> {
    const token = this.apiToken();
    if (token === null) {
      throw new MarketUnavailableError(
        'skills.sh official list requires an API token',
      );
    }
    const skills = await cached(
      'skills-sh:api:curated',
      LIST_CACHE_TTL_MS,
      async () => {
        const payload = await this.apiFetch(
          `${this.apiBase()}/api/v1/skills/curated`,
          token,
        );
        return flattenSkillsShCurated(payload);
      },
    );
    return pageSkills(skills, query, limit, page);
  }

  /** Search endpoint; a 400 response means the query was rejected upstream. */
  private async search(query: string): Promise<MarketSkillSummary[]> {
    return cached(`skills-sh:search:${query}`, LIST_CACHE_TTL_MS, async () => {
      let payload: unknown;
      try {
        payload = await fetchJson<unknown>(
          `${SKILLS_SH_PUBLIC}/api/search?q=${encodeURIComponent(query)}&limit=${HOMEPAGE_LIMIT}`,
        );
      } catch (err) {
        // The API rejects queries shorter than two characters; the caller
        // falls back to the default ranking when no items come back.
        if (err instanceof MarketFetchError && err.status === 400) return [];
        throw marketError(err, `skills.sh search ${query}`);
      }
      const record = asRecord(payload);
      const items: MarketSkillSummary[] = [];
      const seen = new Set<string>();
      for (const rawItem of asArray(record?.skills)) {
        const item = asRecord(rawItem);
        if (item === null) continue;
        const source = asString(item.source);
        const skillId = asString(item.skillId);
        const ref = asString(item.id) || (source && skillId ? `${source}/${skillId}` : '');
        if (ref.length === 0 || seen.has(ref)) continue;
        seen.add(ref);
        items.push({
          source: 'skills-sh',
          ref,
          name: asString(item.name) || lastSegment(ref),
          description: asString(item.description),
          author: source || ref.split('/').slice(0, 2).join('/'),
          installs: asNumber(item.installs),
          downloads: null,
          category: null,
          iconUrl: null,
          localSkillId: null,
        });
      }
      return items;
    });
  }

  /** Parses the homepage ranking rows into market summaries. */
  private async listDefault(limit: number): Promise<MarketSkillSummary[]> {
    const items = await cached('skills-sh:homepage', LIST_CACHE_TTL_MS, async () => {
      let html: string;
      try {
        html = await fetchText(`${SKILLS_SH_WEB}/`);
      } catch (err) {
        throw marketError(err, 'skills.sh homepage');
      }

      const parsed: MarketSkillSummary[] = [];
      const seen = new Set<string>();
      for (const rawBlock of html.split('<a class="group grid').slice(1)) {
        if (parsed.length >= HOMEPAGE_LIMIT) break;
        const block = rawBlock.split('</a>')[0] ?? rawBlock;
        const href = /href="\/([^"]+)"/.exec(block)?.[1];
        if (href === undefined || href.length === 0) continue;
        const ref = decodeHtml(href);
        if (seen.has(ref)) continue;
        const name = decodeHtml(
          /<h3[^>]*>([^<]+)<\/h3>/.exec(block)?.[1] ?? '',
        );
        const source = decodeHtml(/<p[^>]*>([^<]+)<\/p>/.exec(block)?.[1] ?? '');
        const installsText =
          /<span class="font-mono text-sm text-foreground">([\d.]+[KMB]?)<\/span>/.exec(
            block,
          )?.[1];
        seen.add(ref);
        parsed.push({
          source: 'skills-sh',
          ref,
          name: name || lastSegment(ref),
          description: source,
          author: source || ref.split('/')[0] || null,
          installs: parseCompactNumber(installsText),
          downloads: null,
          category: null,
          iconUrl: null,
          localSkillId: null,
        });
      }
      return parsed;
    });
    return items.slice(0, limit);
  }

  /** Reads the localized description embedded in a skill page. */
  private async fetchDescription(ref: string): Promise<string> {
    let html: string;
    try {
      html = await fetchText(`${SKILLS_SH_WEB}/${encodeRefPath(ref)}`);
    } catch (err) {
      throw marketError(err, `skills.sh page ${ref}`);
    }
    const match = /"description":"((?:[^"\\]|\\.)*)"/.exec(html);
    if (match === null) return '';
    try {
      const decoded: unknown = JSON.parse(`"${match[1]}"`);
      return typeof decoded === 'string' ? decoded : '';
    } catch {
      return '';
    }
  }

  /**
   * Resolves the raw SKILL.md.
   *
   * The four well-known repository layouts are tried in order; the GitHub tree
   * lookup is started in parallel and only awaited when every raw guess misses.
   * That keeps the common case fast while still supporting arbitrary layouts.
   * Transient transport errors on a guess (timeout, 5xx) do not abort the
   * search: the next layout / the tree is still tried, and the last error is
   * reported when nothing can be resolved.
   */
  private async resolveContent(
    ref: string,
    parsedRef: { ownerRepo: string; skillId: string },
  ): Promise<string> {
    return cached(`skills-sh:content:${ref}`, DETAIL_CACHE_TTL_MS, async () => {
      const { ownerRepo, skillId } = parsedRef;
      const treePromise = this.findTreeSkillPaths(ownerRepo, skillId);
      // Avoid an unhandled rejection when a raw layout succeeds first.
      treePromise.catch(() => undefined);

      let lastError: unknown = null;
      const layouts = ['skills/', '', '.claude/skills/', '.agents/skills/'];
      // Probe the known layouts concurrently; the array order still encodes
      // preference, so a repository that has several copies resolves to the
      // same file as a sequential walk.
      const attempts = layouts.map((layout) =>
        fetchText(rawSkillUrl(ownerRepo, layout, skillId)).then(
          (text) => ({ ok: true as const, text }),
          (err: unknown) => ({ ok: false as const, err }),
        ),
      );
      const results = await Promise.all(attempts);
      for (const result of results) {
        if (result.ok) return result.text;
        if (result.err instanceof MarketFetchError && result.err.status === 404) {
          continue;
        }
        lastError = result.err;
      }

      let candidates: string[];
      try {
        candidates = await treePromise;
      } catch (err) {
        if (err instanceof MarketFetchError && err.status === 404) {
          throw new MarketNotFoundError(`skills.sh tree ${ref}: not found`);
        }
        throw marketError(err, `skills.sh tree ${ownerRepo}`);
      }
      if (candidates.length === 0) {
        if (lastError !== null) {
          throw marketError(lastError, `skills.sh content ${ref}`);
        }
        throw new MarketNotFoundError(
          `skills.sh content ${ref}: SKILL.md not found`,
        );
      }
      try {
        return await fetchText(rawUrl(ownerRepo, candidates[0]));
      } catch (err) {
        throw marketError(err, `skills.sh content ${ref}`);
      }
    });
  }

  /**
   * Lists repository paths whose parent directory name equals the skill id and
   * whose file name is `SKILL.md`, shortest first. The tree response is cached
   * per repository for 10 minutes.
   */
  private async findTreeSkillPaths(
    ownerRepo: string,
    skillId: string,
  ): Promise<string[]> {
    const treeUrl = `${GITHUB_API}/repos/${ownerRepo}/git/trees/HEAD?recursive=1`;
    const treePayload = await cached(
      `skills-sh:tree:${ownerRepo}`,
      DETAIL_CACHE_TTL_MS,
      async () => {
        try {
          return await fetchJson<unknown>(treeUrl, { headers: githubHeaders() });
        } catch (err) {
          if (err instanceof MarketFetchError && err.status === 404) throw err;
          // GitHub API latency varies a lot; one retry keeps detail lookups
          // reliable without masking a truly unavailable upstream.
          console.warn(
            `[skills] github tree request failed for ${ownerRepo}, retrying: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return fetchJson<unknown>(treeUrl, { headers: githubHeaders() });
        }
      },
    );

    const candidates: string[] = [];
    for (const rawEntry of asArray(asRecord(treePayload)?.tree)) {
      const entry = asRecord(rawEntry);
      if (entry === null || asString(entry.type) !== 'blob') continue;
      const path = asString(entry.path);
      if (!path.endsWith('/SKILL.md')) continue;
      const directory = path.slice(0, -'/SKILL.md'.length);
      const segments = directory.split('/');
      if (segments[segments.length - 1] !== skillId) continue;
      candidates.push(path);
    }
    candidates.sort((left, right) => left.length - right.length);
    return candidates;
  }
}
