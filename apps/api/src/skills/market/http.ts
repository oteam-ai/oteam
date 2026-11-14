/**
 * Small fetch client for the remote skill markets.
 *
 * Product requirements:
 * - every request has a hard 10s timeout;
 * - only a fixed set of first-party hosts may be contacted (redirects are
 *   followed by the platform fetch implementation, e.g. the SkillHub download
 *   endpoint redirects to a Tencent COS bucket);
 * - text responses are capped at 2 MiB, binary responses at 8 MiB;
 * - list responses are cached for 5 minutes, detail/content for 10 minutes,
 *   with at most 300 entries and de-duplicated in-flight requests.
 *
 * The module is intentionally framework-free so providers can be tested with
 * plain Node.
 */

/** Hard timeout for one remote request. */
export const FETCH_TIMEOUT_MS = 10_000;

/** Maximum size of a text/JSON response. */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Maximum size of a binary response (SkillHub skill archive). */
export const MAX_BUFFER_BYTES = 8 * 1024 * 1024;

/** Cache TTL for market list responses. */
export const LIST_CACHE_TTL_MS = 5 * 60_000;

/** Cache TTL for the remote category catalog (rarely changes). */
export const CATEGORY_CACHE_TTL_MS = 30 * 60_000;

/** Cache TTL for market detail responses and resolved SKILL.md content. */
export const DETAIL_CACHE_TTL_MS = 10 * 60_000;

/** Upper bound of cache entries kept in memory. */
const CACHE_MAX_ENTRIES = 300;

/** Hosts the market client is allowed to contact directly. */
const ALLOWED_HOSTS = new Set([
  'api.skillhub.cn',
  'skills.sh',
  'www.skills.sh',
  'oteam.ai',
  'raw.githubusercontent.com',
  'api.github.com',
]);

/** Hostname of `SKILLS_SH_API_BASE` when it is a valid absolute URL. */
function configuredSkillsShHost(): string | null {
  const configured = (process.env.SKILLS_SH_API_BASE ?? '').trim();
  if (configured === '') return null;
  try {
    const host = new URL(configured).hostname;
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/** Error raised by the transport layer; `status` is set for HTTP responses. */
export class MarketFetchError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'MarketFetchError';
    this.status = status;
  }
}

/** The remote source answered that the requested skill does not exist. */
export class MarketNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketNotFoundError';
  }
}

/** The remote source is unreachable, rate limited or returned malformed data. */
export class MarketUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketUnavailableError';
  }
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<unknown>>();

/**
 * Caches the result of `loader` for `ttlMs` and de-duplicates concurrent calls
 * with the same key. Rejected loads are not cached.
 */
export function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit !== undefined) {
    if (hit.expiresAt > now) return Promise.resolve(hit.value as T);
    cache.delete(key);
  }

  const inFlight = pending.get(key);
  if (inFlight !== undefined) return inFlight as Promise<T>;

  const task = loader()
    .then((value) => {
      cache.set(key, { value, expiresAt: Date.now() + ttlMs });
      while (cache.size > CACHE_MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest === undefined) break;
        cache.delete(oldest);
      }
      return value;
    })
    .finally(() => {
      pending.delete(key);
    });

  pending.set(key, task);
  return task;
}

/** Clears all market caches (used by tests and manual refresh endpoints). */
export function clearMarketCache(): void {
  cache.clear();
  pending.clear();
}

/** Performs one bounded request against an allow-listed host. */
async function request(url: string, init?: RequestInit): Promise<Response> {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    throw new MarketFetchError(`invalid market url: ${url}`);
  }
  if (!ALLOWED_HOSTS.has(host) && host !== configuredSkillsShHost()) {
    throw new MarketFetchError(`market host not allowed: ${host}`);
  }

  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal, redirect: 'follow' });
  } catch (err) {
    throw new MarketFetchError(
      `market request failed: ${url}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!response.ok) {
    throw new MarketFetchError(`market responded HTTP ${response.status} for ${url}`, response.status);
  }
  return response;
}

/** Reads a text/JSON response, enforcing the 2 MiB cap. */
export async function fetchText(url: string, init?: RequestInit): Promise<string> {
  const response = await request(url, init);
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_TEXT_BYTES) {
    throw new MarketFetchError(`market response too large: ${url}`);
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
    throw new MarketFetchError(`market response too large: ${url}`);
  }
  return text;
}

/** Reads a binary response (skill archive), enforcing the 8 MiB cap. */
export async function fetchBuffer(url: string): Promise<Buffer> {
  const response = await request(url);
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BUFFER_BYTES) {
    throw new MarketFetchError(`market response too large: ${url}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_BUFFER_BYTES) {
    throw new MarketFetchError(`market response too large: ${url}`);
  }
  return buffer;
}

/** Reads and parses a JSON response. */
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const text = await fetchText(url, init);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MarketFetchError(`market returned invalid JSON for ${url}`);
  }
}

/** Narrows an unknown JSON value to a plain record. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Narrows an unknown JSON value to an array. */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Reads a string field, ignoring non-string values. */
export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Reads a finite number field, ignoring non-number values. */
export function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
