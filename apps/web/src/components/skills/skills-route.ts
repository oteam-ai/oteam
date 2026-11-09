import type { MarketSource } from '@oteam/shared';
import type { SkillsTab } from './skills-page';

/**
 * One in-page skills view. The library is embedded inside the chat content
 * block; these routes mirror the `/skills` URLs shown in the address bar.
 */
export type EmbeddedSkillsRoute =
  | { kind: 'list'; tab: SkillsTab }
  | { kind: 'market'; source: MarketSource | null; skillRef: string | null }
  | { kind: 'team'; teamKey: string | null }
  | { kind: 'mine'; skillId: string };

const TABS: readonly SkillsTab[] = ['market', 'team', 'mine'];

const DEFAULT_ROUTE: EmbeddedSkillsRoute = { kind: 'list', tab: 'market' };

function parseTab(value: string | null): SkillsTab {
  return value !== null && (TABS as readonly string[]).includes(value)
    ? (value as SkillsTab)
    : 'market';
}

function parseSource(value: string | null): MarketSource | null {
  return value === 'skillhub' || value === 'skills-sh' ? value : null;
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
    return { kind: 'list', tab: parseTab(searchParams.get('tab')) };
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
    .map((segment) => decodeURIComponent(segment));

  if (segments[0] === 'mine') {
    const skillId = segments.slice(1).join('/');
    return skillId === '' ? null : { kind: 'mine', skillId };
  }
  const source = parseSource(segments[0] ?? '');
  if (source !== null) {
    const skillRef = segments.slice(1).join('/');
    return { kind: 'market', source, skillRef: skillRef === '' ? null : skillRef };
  }
  return null;
}

/** Canonical URL for an embedded skills route, as shown in the address bar. */
export function skillsRouteHref(route: EmbeddedSkillsRoute): string {
  switch (route.kind) {
    case 'list':
      return `/skills?tab=${route.tab}`;
    case 'market': {
      if (route.source === null || route.skillRef === null) return '/skills?tab=market';
      const ref = route.skillRef
        .split('/')
        .map((part) => encodeURIComponent(part))
        .join('/');
      return `/skills/${route.source}/${ref}`;
    }
    case 'team':
      if (route.teamKey === null) return '/skills?tab=team';
      return `/skills/team/detail?key=${encodeURIComponent(route.teamKey)}`;
    case 'mine':
      return `/skills/mine/${encodeURIComponent(route.skillId)}`;
  }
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
