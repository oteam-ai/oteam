import type { McpTab } from './mcp-page';

/**
 * One in-page MCP view, embedded inside the chat content block. These routes
 * mirror the `/mcp` URLs shown in the address bar.
 *
 * List URLs: `/mcp` (market), `/mcp/team`, `/mcp/me`.
 * Detail URLs: `/mcp/me/$id` (private server), `/mcp/team/$id` (team server).
 * Filters: `?q=` (search) and `?category=` (market category).
 */
export type EmbeddedMcpRoute = McpListRoute | McpDetailRoute;

export interface McpDetailRoute {
  kind: 'detail';
  serverId: string;
  /** Which list the detail page belongs to (drives the back link). */
  listTab: 'team' | 'mine';
}

export interface McpListRoute {
  kind: 'list';
  tab: McpTab;
  category: string;
  q: string;
}

const DEFAULT_ROUTE: EmbeddedMcpRoute = {
  kind: 'list',
  tab: 'market',
  category: '',
  q: '',
};

/** Address-bar path for a private MCP server, `/mcp/me/$id`. */
export function mineMcpPath(serverId: string): string {
  return `/mcp/me/${encodeURIComponent(serverId)}`;
}

/** Address-bar path for a team (global) MCP server, `/mcp/team/$id`. */
export function teamMcpPath(serverId: string): string {
  return `/mcp/team/${encodeURIComponent(serverId)}`;
}

export function mcpListRoute(
  partial: Partial<Omit<McpListRoute, 'kind'>> = {},
): McpListRoute {
  return { kind: 'list', tab: 'market', category: '', q: '', ...partial };
}

function parseTab(value: string | null): McpTab {
  return value === 'team' || value === 'mine' || value === 'market' ? value : 'market';
}

function listFromSearch(
  tab: McpTab,
  searchParams: URLSearchParams,
): McpListRoute {
  return {
    kind: 'list',
    tab,
    category: tab === 'market' ? (searchParams.get('category') ?? '') : '',
    q: searchParams.get('q') ?? '',
  };
}

/**
 * Map a `/mcp` (or `/chat`) URL to an embedded view. `null` means the path is
 * not an MCP route and should be left to the browser/router.
 */
export function parseMcpRoute(
  pathname: string,
  searchParams: URLSearchParams,
): EmbeddedMcpRoute | 'exit' | null {
  if (pathname === '/chat') return 'exit';
  if (pathname === '/mcp' || pathname === '/mcp/') {
    return listFromSearch(parseTab(searchParams.get('tab')), searchParams);
  }
  const segments = pathname
    .slice('/mcp/'.length)
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeURIComponent(segment));

  if (segments[0] === 'team' && segments.length === 1) {
    return listFromSearch('team', searchParams);
  }
  if (segments[0] === 'me' && segments.length === 1) {
    return listFromSearch('mine', searchParams);
  }
  if (segments[0] === 'me') {
    const serverId = segments.slice(1).join('/');
    return serverId === '' ? null : { kind: 'detail', serverId, listTab: 'mine' };
  }
  if (segments[0] === 'team') {
    const serverId = segments.slice(1).join('/');
    return serverId === '' ? null : { kind: 'detail', serverId, listTab: 'team' };
  }
  if (segments[0] === 'market' && segments.length === 1) {
    return listFromSearch('market', searchParams);
  }
  return null;
}

/** Address-bar path for an MCP list, including `q` and `category`. */
export function mcpListPath(route: Partial<Omit<McpListRoute, 'kind'>>): string {
  const tab = route.tab ?? 'market';
  const q = route.q?.trim() ?? '';
  let path = '/mcp';
  if (tab === 'team') path = '/mcp/team';
  else if (tab === 'mine') path = '/mcp/me';
  const params = new URLSearchParams();
  if (q !== '') params.set('q', q);
  if (tab === 'market') {
    const category = route.category?.trim() ?? '';
    if (category !== '') params.set('category', category);
  }
  const query = params.toString();
  return query === '' ? path : `${path}?${query}`;
}

/** Canonical URL for an embedded MCP route, as shown in the address bar. */
export function mcpRouteHref(route: EmbeddedMcpRoute): string {
  if (route.kind === 'list') return mcpListPath(route);
  return route.listTab === 'team'
    ? teamMcpPath(route.serverId)
    : mineMcpPath(route.serverId);
}

/** Parse a URL path (with optional `?search`) into an embedded route. */
export function parseMcpPath(path: string): EmbeddedMcpRoute {
  const queryIndex = path.indexOf('?');
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const searchParams = new URLSearchParams(
    queryIndex === -1 ? '' : path.slice(queryIndex + 1),
  );
  const parsed = parseMcpRoute(pathname, searchParams);
  if (parsed === null || parsed === 'exit') return DEFAULT_ROUTE;
  return parsed;
}