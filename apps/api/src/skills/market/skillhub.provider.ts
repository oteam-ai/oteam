/**
 * SkillHub.cn market provider (Chinese source, no authentication required).
 *
 * Endpoints used:
 * - `GET https://api.skillhub.cn/api/skills` — unified list/search with
 *   `keyword` + `category` filters (official OpenAPI reference);
 * - `GET https://api.skillhub.cn/api/v1/showcase/recommended` / `.../search`
 *   — legacy fallback when the unified endpoint is unavailable;
 * - `GET https://api.skillhub.cn/api/v1/categories` — first-level categories;
 * - `GET https://api.skillhub.cn/api/v1/skills/{slug}?namespace={handle}` — detail;
 * - `GET https://api.skillhub.cn/api/v1/download?slug=&namespace=&version=` —
 *   302 to a ZIP archive whose root contains `SKILL.md`.
 *
 * A market ref is `<namespaceHandle>/<slug>`.
 */
import { Injectable } from '@nestjs/common';
import type {
  MarketCategory,
  MarketSkillDetail,
  MarketSkillFile,
  MarketSkillSummary,
  MarketSkillVersion,
} from '@oteam/shared';
import type { Locale } from '../../i18n/messages';
import {
  asArray,
  asNumber,
  asRecord,
  asString,
  cached,
  CATEGORY_CACHE_TTL_MS,
  DETAIL_CACHE_TTL_MS,
  fetchBuffer,
  fetchJson,
  LIST_CACHE_TTL_MS,
  MarketFetchError,
  MarketNotFoundError,
  MarketUnavailableError,
} from './http';
import { parseSkillMarkdown } from '../skill-content';
import type { MarketListOptions, MarketListResult } from './provider-contract';
import { extractSkillMarkdown, readZipEntries, type ZipEntry } from './zip';

const SKILLHUB_BASE = 'https://api.skillhub.cn';

/** Files larger than this are not previewable in the detail payload. */
const FILE_CONTENT_MAX_BYTES = 512 * 1024;

/**
 * One archive entry as a market file. Binary content (NUL byte near the head)
 * and oversized entries get `content: null` so the UI shows no preview instead
 * of mojibake.
 */
function toMarketFile(entry: ZipEntry): MarketSkillFile {
  const looksBinary = entry.data.subarray(0, 8000).includes(0);
  const previewable =
    !looksBinary && entry.data.length <= FILE_CONTENT_MAX_BYTES;
  return {
    path: entry.name,
    size: entry.data.length,
    content: previewable ? entry.data.toString('utf8') : null,
  };
}

/** Splits a `<handle>/<slug>` ref, accepting slugs that contain slashes. */
function parseRef(ref: string): { handle: string; slug: string } | null {
  const parts = ref.split('/').filter((part) => part.length > 0);
  if (parts.length < 2) return null;
  return { handle: parts[0], slug: parts.slice(1).join('/') };
}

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

/** Locale-aware pick of the two description fields SkillHub returns. */
function localizedDescription(
  english: unknown,
  chinese: unknown,
  locale: Locale,
): string {
  const en = asString(english);
  const zh = asString(chinese);
  return locale === 'zh' ? zh || en : en || zh;
}

interface SkillhubSummaryFields {
  name: unknown;
  displayName: unknown;
  description: unknown;
  description_zh: unknown;
  ownerName: unknown;
  owner_name: unknown;
  installs: unknown;
  downloads: unknown;
  category: unknown;
  iconUrl: unknown;
  icon_url: unknown;
  namespace: unknown;
  slug: unknown;
}

/** Converts one SkillHub list/search entry into the shared summary shape. */
function toSummary(
  item: Record<string, unknown>,
  locale: Locale,
): MarketSkillSummary | null {
  const fields: SkillhubSummaryFields = {
    name: item.name,
    displayName: item.displayName,
    description: item.description,
    description_zh: item.description_zh,
    ownerName: item.ownerName,
    owner_name: item.owner_name,
    installs: item.installs,
    downloads: item.downloads,
    category: item.category,
    iconUrl: item.iconUrl,
    icon_url: item.icon_url,
    namespace: item.namespace,
    slug: item.slug,
  };
  const namespace = asRecord(fields.namespace);
  const handle =
    asString(namespace?.handle) ||
    asString(fields.ownerName) ||
    asString(fields.owner_name);
  const slug = asString(fields.slug) || asString(namespace?.publicSlug);
  if (handle.length === 0 || slug.length === 0) return null;

  return {
    source: 'skillhub',
    ref: `${handle}/${slug}`,
    name: asString(fields.displayName) || asString(fields.name) || slug,
    description: localizedDescription(
      fields.description,
      fields.description_zh,
      locale,
    ),
    author: asString(fields.ownerName) || asString(fields.owner_name) || handle,
    installs: asNumber(fields.installs) ?? asNumber(fields.downloads),
    downloads: asNumber(fields.downloads) ?? null,
    category: asString(fields.category) || null,
    iconUrl: asString(fields.iconUrl) || asString(fields.icon_url) || null,
    localSkillId: null,
  };
}

/** Rough token estimate: CJK characters ≈ 1 token, everything else ≈ 4 chars. */
function estimateTokens(text: string): number | null {
  if (text.trim() === '') return null;
  const cjk = (text.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const rest = Math.max(0, text.length - cjk);
  return Math.max(1, Math.round(cjk + rest / 4));
}

/** Reads a tag list from SkillHub's detail shape (`tags.latest` is a version). */
function readTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((tag): tag is string => typeof tag === 'string');
  }
  const record = asRecord(value);
  if (record === null) return [];
  if (Array.isArray(record.latest)) {
    return record.latest.filter((tag): tag is string => typeof tag === 'string');
  }
  return [];
}

@Injectable()
export class SkillhubProvider {
  /**
   * Unified list/search: `GET /api/skills?keyword=&category=&sortBy=&pageSize=`.
   * `keyword` is a word-segmented search; with a keyword the source ranks by
   * `score`, otherwise the hottest entries (`downloads`) are returned.
   */
  async list(
    q: string,
    limit: number,
    locale: Locale,
    options: MarketListOptions = {},
  ): Promise<MarketListResult> {
    const query = q.trim();
    const selectedCategory = (options.category ?? '').trim();
    const page = Math.max(1, Math.trunc(options.page ?? 1));
    // Default ranking keeps the previous behaviour: relevance for a keyword
    // search, downloads for plain browsing.
    const sortBy =
      (options.sortBy ?? '').trim() || (query !== '' ? 'score' : 'downloads');
    const cacheKey =
      `skillhub:list:${locale}:${query}:${selectedCategory}:${sortBy}:${page}:${limit}`;
    return cached(cacheKey, LIST_CACHE_TTL_MS, async () => {
      const url = new URL(`${SKILLHUB_BASE}/api/skills`);
      if (query !== '') url.searchParams.set('keyword', query);
      if (selectedCategory !== '') url.searchParams.set('category', selectedCategory);
      url.searchParams.set('sortBy', sortBy);
      url.searchParams.set('order', 'desc');
      url.searchParams.set('page', String(page));
      url.searchParams.set('pageSize', String(Math.min(limit, 100)));

      let payload: unknown;
      let total = 0;
      try {
        payload = await fetchJson<unknown>(url.toString());
        const root = asRecord(payload);
        const data = asRecord(root?.data);
        total = asNumber(data?.total) ?? 0;
      } catch (err) {
        // The legacy endpoints cannot filter, sort or paginate faithfully.
        if (selectedCategory !== '' || page > 1) {
          throw marketError(err, 'skillhub list');
        }
        const fallbackUrl = query
          ? `${SKILLHUB_BASE}/api/v1/search?q=${encodeURIComponent(query)}`
          : `${SKILLHUB_BASE}/api/v1/showcase/recommended`;
        try {
          payload = await fetchJson<unknown>(fallbackUrl);
        } catch (fallbackErr) {
          throw marketError(fallbackErr, 'skillhub list');
        }
      }

      const record = asRecord(payload);
      const data = asRecord(record?.data);
      const rawItems = asArray(
        data?.skills ?? record?.skills ?? record?.results,
      );
      const items: MarketSkillSummary[] = [];
      const seen = new Set<string>();
      for (const rawItem of rawItems) {
        const item = asRecord(rawItem);
        if (item === null) continue;
        const summary = toSummary(item, locale);
        if (summary === null || seen.has(summary.ref)) continue;
        seen.add(summary.ref);
        items.push(summary);
        if (items.length >= limit) break;
      }
      return { items, total: total > 0 ? total : items.length };
    });
  }

  /** First-level categories (`GET /api/v1/categories`), localized by name. */
  async categories(locale: Locale): Promise<MarketCategory[]> {
    const cacheKey = `skillhub:categories:${locale}`;
    return cached(cacheKey, CATEGORY_CACHE_TTL_MS, async () => {
      let payload: unknown;
      try {
        payload = await fetchJson<unknown>(`${SKILLHUB_BASE}/api/v1/categories`);
      } catch (err) {
        throw marketError(err, 'skillhub categories');
      }
      const record = asRecord(payload);
      const items: MarketCategory[] = [];
      for (const rawItem of asArray(record?.items)) {
        const item = asRecord(rawItem);
        if (item === null) continue;
        if (item.active === false) continue;
        const key = asString(item.key);
        if (key === '') continue;
        const name =
          locale === 'zh'
            ? asString(item.name)
            : asString(item.nameEn) || asString(item.name);
        items.push({ key, name: name === '' ? key : name });
      }
      return items;
    });
  }

  /**
   * Detail tags shown under the description: the category's localized display
   * name, the sub-category names, plus any explicit tag list the source has.
   */
  private async detailTags(
    skill: Record<string, unknown>,
    locale: Locale,
  ): Promise<string[]> {
    const explicit = readTags(skill.tags);
    const categoryKey = asString(skill.category);
    const names: string[] = [];
    if (categoryKey !== '') {
      try {
        const categories = await this.categories(locale);
        const match = categories.find((item) => item.key === categoryKey);
        if (match !== undefined) names.push(match.name);
      } catch {
        // Cosmetic metadata; skip when the category lookup fails.
      }
    }
    for (const rawItem of asArray(skill.subCategories)) {
      const name = asString(asRecord(rawItem)?.name);
      if (name !== '') names.push(name);
    }
    return [...new Set([...explicit, ...names])];
  }

  /** Version history; a failing lookup degrades to `null`, never the detail. */
  private async fetchVersions(
    handle: string,
    slug: string,
    latestVersion: string | null,
  ): Promise<MarketSkillVersion[] | null> {
    const url =
      `${SKILLHUB_BASE}/api/v1/skills/${encodeURIComponent(slug)}` +
      `/versions?namespace=${encodeURIComponent(handle)}`;
    try {
      const payload = await fetchJson<unknown>(url);
      const record = asRecord(payload);
      const versions: MarketSkillVersion[] = [];
      for (const rawItem of asArray(record?.versions)) {
        const item = asRecord(rawItem);
        const version = asString(item?.version);
        if (version === '') continue;
        const createdAtMs = asNumber(item?.createdAt);
        versions.push({
          version,
          changelog: asString(item?.changelog) || null,
          createdAt:
            createdAtMs !== null && Number.isFinite(createdAtMs)
              ? new Date(createdAtMs).toISOString()
              : null,
          latest: version === latestVersion,
        });
      }
      return versions;
    } catch {
      return null;
    }
  }

  /** Raw archive for one version (latest when `version` is null). */
  async download(
    ref: string,
    version: string | null,
  ): Promise<{ data: Buffer; filename: string }> {
    const parsed = parseRef(ref);
    if (parsed === null) {
      throw new MarketNotFoundError(`skillhub ref is invalid: ${ref}`);
    }
    const url =
      `${SKILLHUB_BASE}/api/v1/download?slug=${encodeURIComponent(parsed.slug)}` +
      `&namespace=${encodeURIComponent(parsed.handle)}` +
      (version !== null ? `&version=${encodeURIComponent(version)}` : '');
    try {
      const data = await fetchBuffer(url);
      return {
        data,
        filename: `${parsed.slug}${version !== null ? `-${version}` : ''}.zip`,
      };
    } catch (err) {
      throw marketError(err, `skillhub download ${ref}`);
    }
  }

  /** Full detail with the SKILL.md downloaded from the source archive. */
  async detail(ref: string, locale: Locale): Promise<MarketSkillDetail> {
    const cacheKey = `skillhub:detail:${locale}:${ref}`;
    return cached(cacheKey, DETAIL_CACHE_TTL_MS, async () => {
      const parsed = parseRef(ref);
      if (parsed === null) {
        throw new MarketNotFoundError(`skillhub ref is invalid: ${ref}`);
      }
      const detailUrl =
        `${SKILLHUB_BASE}/api/v1/skills/${encodeURIComponent(parsed.slug)}` +
        `?namespace=${encodeURIComponent(parsed.handle)}`;

      let payload: unknown;
      try {
        payload = await fetchJson<unknown>(detailUrl);
      } catch (err) {
        throw marketError(err, `skillhub detail ${ref}`);
      }
      const root = asRecord(payload);
      const skill = asRecord(root?.skill);
      if (root === null || skill === null) {
        throw new MarketUnavailableError(`skillhub detail ${ref}: malformed payload`);
      }

      const latestVersion = asRecord(root.latestVersion);
      const version = asString(latestVersion?.version) || null;
      const namespace = asRecord(root.namespace);
      const owner = asRecord(root.owner);
      const publisher = asRecord(root.publisher);
      const stats = asRecord(skill.stats);
      const handle = asString(namespace?.handle) || parsed.handle;
      const slug = asString(skill.slug) || parsed.slug;

      let content: string;
      let files: MarketSkillFile[] = [];
      try {
        const downloadUrl =
          `${SKILLHUB_BASE}/api/v1/download?slug=${encodeURIComponent(slug)}` +
          `&namespace=${encodeURIComponent(handle)}` +
          (version !== null ? `&version=${encodeURIComponent(version)}` : '');
        const archive = await fetchBuffer(downloadUrl);
        const markdown = extractSkillMarkdown(archive);
        if (markdown === null) {
          throw new MarketUnavailableError(
            `skillhub archive for ${ref} does not contain SKILL.md`,
          );
        }
        content = markdown;
        files = readZipEntries(archive)
          .filter((entry) => !entry.name.endsWith('/'))
          .map(toMarketFile);
      } catch (err) {
        throw marketError(err, `skillhub archive ${ref}`);
      }

      const [tags, versions, score] = await Promise.all([
        this.detailTags(skill, locale),
        this.fetchVersions(handle, slug, version),
        this.fetchEvaluationScore(handle, slug),
      ]);
      const author =
        asString(publisher?.name) ||
        asString(owner?.displayName) ||
        handle;

      return {
        source: 'skillhub',
        ref,
        name: asString(skill.displayName) || asString(skill.name) || slug,
        description: localizedDescription(
          skill.summary,
          skill.summary_zh,
          locale,
        ),
        author,
        authorVerified:
          publisher?.verified === true || skill.isAuthorVerified === true,
        installs: asNumber(stats?.installs) ?? asNumber(stats?.downloads),
        downloads: asNumber(stats?.downloads) ?? null,
        stars: asNumber(stats?.stars) ?? null,
        score,
        // Runtime cost is driven by the SKILL.md instructions; references are
        // loaded on demand, so they are not counted here.
        tokenEstimate: estimateTokens(content),
        category: asString(skill.category) || null,
        iconUrl: asString(skill.iconUrl) || asString(skill.icon_url) || null,
        localSkillId: null,
        content,
        instructions: parseSkillMarkdown(content).instructions,
        tags,
        files: files.length > 0 ? files : null,
        versions,
        version,
        homepage:
          asString(skill.sourceUrl) || `${SKILLHUB_BASE}/${handle}/${slug}`,
      };
    });
  }

  /**
   * AI evaluation score (0-5) from SkillHub's TRACE evaluation report.
   * Mirrors the web client: average each dimension's item scores, then
   * average the five dimensions and round to one decimal.
   */
  private async fetchEvaluationScore(
    handle: string,
    slug: string,
  ): Promise<number | null> {
    try {
      const payload = await fetchJson<unknown>(
        `${SKILLHUB_BASE}/api/v1/skills/${encodeURIComponent(slug)}/evaluation` +
          `?namespace=${encodeURIComponent(handle)}`,
      );
      const dimensions = asRecord(asRecord(payload)?.dimensions);
      if (dimensions === null) return null;
      const keys = [
        'trust',
        'reliability',
        'adaptability',
        'convention',
        'effectiveness',
      ];
      const averages: number[] = [];
      for (const key of keys) {
        const items = asRecord(asRecord(dimensions[key])?.items);
        if (items === null) continue;
        const scores = Object.values(items)
          .map((item) => asNumber(asRecord(item)?.score))
          .filter((value): value is number => value !== null);
        if (scores.length === 0) continue;
        averages.push(
          scores.reduce((sum, value) => sum + value, 0) / scores.length,
        );
      }
      if (averages.length === 0) return null;
      const total =
        averages.reduce((sum, value) => sum + value, 0) / averages.length;
      return Math.round(total * 10) / 10;
    } catch {
      // Evaluation reports are optional metadata; never fail the detail.
      return null;
    }
  }
}
