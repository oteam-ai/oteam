import type { MarketSource } from '@oteam/shared';
import type { SkillsTab } from './skills-page';

/**
 * One in-page skills view. The library is embedded inside the chat content
 * block; these routes mirror the `/skills` URLs shown in the address bar.
 *
 * List URLs:
 * - `/skills/skillhub` and `/skills/skills-sh`
 * - `/skills/skillhub/$category/categorie` and `/skills/skills-sh/$category/categorie`
 * - `/skills/team`
 * - `/skills/team/$source/$id` (group key `source:id`)
 * - `/skills/me` and `/skills/me/$id`
 * Search and sort: `?q=` and `?order_by=`.
 */
export type EmbeddedSkillsRoute =
  | SkillsListRoute
  | { kind: 'market'; source: MarketSource | null; skillRef: string | null }
  | { kind: 'team'; teamKey: string | null }
  | { kind: 'mine'; skillId: string };

export const SKILL_MARKET_ORDERS = [
  'updated_at',
  'downloads',
  'stars',
  'installs',
  'score',
] as const;

export type SkillMarketOrder = (typeof SKILL_MARKET_ORDERS)[number];

/** Literal path segment that marks a market category, as in `/categorie`. */
const CATEGORY_SEGMENT = 'categorie';

export interface SkillsListRoute {
  kind: 'list';
  tab: SkillsTab;
  /** Null on `/skills` before the UI language picks SkillHub or skills.sh. */
  source: MarketSource | null;
  category: string;
  q: string;
  orderBy: SkillMarketOrder;
}

const DEFAULT_ORDER: SkillMarketOrder = 'downloads';

/** Origin prefix of a team group key (`catalog:id`, `skillhub:ref`, …). */
const TEAM_DETAIL_SOURCES = ['catalog', 'custom', 'skillhub', 'skills-sh'] as const;

function isTeamDetailSource(value: string): boolean {
  return (TEAM_DETAIL_SOURCES as readonly string[]).includes(value);
}

/** Address-bar path for an installed skill, `/skills/me/$id`. */
export function mineSkillPath(skillId: string): string {
  return `/skills/me/${encodeURIComponent(skillId)}`;
}

/** Address-bar path for a team skill, `/skills/team/$source/$id`. */
export function teamSkillPath(teamKey: string): string {
  const colon = teamKey.indexOf(':');
  const source = colon === -1 ? '' : teamKey.slice(0, colon);
  const id = colon === -1 ? '' : teamKey.slice(colon + 1);
  if (!isTeamDetailSource(source) || id === '') {
    return `/skills/team/detail?key=${encodeURIComponent(teamKey)}`;
  }
  const ref = id
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/skills/team/${source}/${ref}`;
}

function teamKeyFromPath(segments: string[]): string | null {
  const source = segments[0] ?? '';
  if (!isTeamDetailSource(source)) return null;
  const id = segments.slice(1).join('/');
  if (id === '') return null;
  return `${source}:${id}`;
}

const DEFAULT_ROUTE: EmbeddedSkillsRoute = {
  kind: 'list',
  tab: 'market',
  source: null,
  category: '',
  q: '',
  orderBy: DEFAULT_ORDER,
};

/** Chinese UI defaults to SkillHub; every other language to skills.sh. */
export function defaultSkillsMarketSource(locale: string): MarketSource {
  return locale === 'zh' ? 'skillhub' : 'skills-sh';
}

export function skillsListRoute(
  partial: Partial<Omit<SkillsListRoute, 'kind'>> = {},
): SkillsListRoute {
  return {
    kind: 'list',
    tab: 'market',
    source: null,
    category: '',
    q: '',
    orderBy: DEFAULT_ORDER,
    ...partial,
  };
}

function parseTab(value: string | null): SkillsTab {
  return value === 'team' || value === 'mine' || value === 'market' ? value : 'market';
}

function parseSource(value: string | null): MarketSource | null {
  return value === 'skillhub' || value === 'skills-sh' ? value : null;
}

function parseOrder(value: string | null): SkillMarketOrder {
  return value !== null && (SKILL_MARKET_ORDERS as readonly string[]).includes(value)
    ? (value as SkillMarketOrder)
    : DEFAULT_ORDER;
}

function listFromSearch(
  tab: SkillsTab,
  source: MarketSource | null,
  category: string,
  searchParams: URLSearchParams,
): SkillsListRoute {
  return {
    kind: 'list',
    tab,
    source,
    category,
    q: searchParams.get('q') ?? '',
    orderBy: parseOrder(searchParams.get('order_by')),
  };
}

/**
 * Map a `/skills` (or `/chat`) URL to an embedded view. `null` means the path
 * is not a skills route and should be left to the browser/router.
 */
export function parseSkillsRoute(
  pathname: string,
  searchParams: URLSearchParams,
): EmbeddedSkillsRoute | 'exit' | null {
  if (pathname === '/chat') return 'exit';
  if (pathname === '/skills' || pathname === '/skills/') {
    const legacyTab = parseTab(searchParams.get('tab'));
    return listFromSearch(legacyTab, null, '', searchParams);
  }
  if (pathname === '/skills/market/detail') {
    return {
      kind: 'market',
      source: parseSource(searchParams.get('source')),
      skillRef: searchParams.get('ref'),
    };
  }
  if (pathname === '/skills/team/detail') {
    return { kind: 'team', teamKey: searchParams.get('key') };
  }

  const segments = pathname
    .slice('/skills/'.length)
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeURIComponent(segment));

  if (segments[0] === 'me' && segments.length === 1) {
    return listFromSearch('mine', null, '', searchParams);
  }
  if (segments[0] === 'me') {
    const skillId = segments.slice(1).join('/');
    return skillId === '' ? null : { kind: 'mine', skillId };
  }
  if (segments[0] === 'team' && segments.length === 1) {
    return listFromSearch('team', null, '', searchParams);
  }
  if (segments[0] === 'team') {
    const teamKey = teamKeyFromPath(segments.slice(1));
    return teamKey === null ? null : { kind: 'team', teamKey };
  }
  if (segments[0] === 'mine') {
    const skillId = segments.slice(1).join('/');
    return skillId === '' ? null : { kind: 'mine', skillId };
  }

  const source = parseSource(segments[0] ?? '');
  if (source === null) return null;
  if (segments.length === 1) {
    return listFromSearch('market', source, '', searchParams);
  }
  if (
    segments.length === 3 &&
    segments[2] === CATEGORY_SEGMENT &&
    segments[1] !== ''
  ) {
    return listFromSearch('market', source, segments[1] ?? '', searchParams);
  }
  const skillRef = segments.slice(1).join('/');
  return { kind: 'market', source, skillRef: skillRef === '' ? null : skillRef };
}

/** Canonical URL for an embedded skills route, as shown in the address bar. */
export function skillsRouteHref(route: EmbeddedSkillsRoute): string {
  switch (route.kind) {
    case 'list':
      return skillsListPath(route);
    case 'market': {
      if (route.source === null || route.skillRef === null) {
        return skillsListPath({ tab: 'market', source: route.source });
      }
      const ref = route.skillRef
        .split('/')
        .map((part) => encodeURIComponent(part))
        .join('/');
      return `/skills/${route.source}/${ref}`;
    }
    case 'team':
      if (route.teamKey === null) return skillsListPath({ tab: 'team' });
      return teamSkillPath(route.teamKey);
    case 'mine':
      return mineSkillPath(route.skillId);
  }
}

/** Address-bar path for a skills list, including `q` and `order_by`. */
export function skillsListPath(
  route: Partial<Omit<SkillsListRoute, 'kind'>>,
): string {
  const tab = route.tab ?? 'market';
  const q = route.q?.trim() ?? '';
  const orderBy = route.orderBy ?? DEFAULT_ORDER;
  let path = '/skills';
  if (tab === 'team') path = '/skills/team';
  else if (tab === 'mine') path = '/skills/me';
  else if (route.source !== null && route.source !== undefined) {
    const category = route.category?.trim() ?? '';
    path =
      category === ''
        ? `/skills/${route.source}`
        : `/skills/${route.source}/${encodeURIComponent(category)}/${CATEGORY_SEGMENT}`;
  }
  const params = new URLSearchParams();
  if (q !== '') params.set('q', q);
  if (tab === 'market' && route.source === 'skillhub' && orderBy !== DEFAULT_ORDER) {
    params.set('order_by', orderBy);
  }
  const query = params.toString();
  return query === '' ? path : `${path}?${query}`;
}

/** Parse a URL path (with optional `?search`) into an embedded route. */
export function parseSkillsPath(path: string): EmbeddedSkillsRoute {
  const queryIndex = path.indexOf('?');
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const searchParams = new URLSearchParams(
    queryIndex === -1 ? '' : path.slice(queryIndex + 1),
  );
  const parsed = parseSkillsRoute(pathname, searchParams);
  if (parsed === null || parsed === 'exit') return DEFAULT_ROUTE;
  return parsed;
}
