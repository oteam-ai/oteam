'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import type { User } from '@oteam/shared';
import { useI18n } from '@/i18n';
import { McpPage } from './mcp-page';
import { McpServerDetailPage } from './mcp-server-detail-page';
import {
  mcpListPath,
  mcpListRoute,
  mcpRouteHref,
  parseMcpRoute,
  type EmbeddedMcpRoute,
  type McpListRoute,
} from './mcp-route';

export interface McpEmbeddedProps {
  me: User;
  /** Leave the MCP view and return to the chat content block. */
  onExit: () => void;
  /** Route to open on first render (deep link into a detail page). */
  initialRoute?: EmbeddedMcpRoute;
  /** Bumped by the sidebar MCP button; returns the view to the list. */
  listNonce?: number;
}

/**
 * Renders the MCP library (list + server detail) inside the chat page so the
 * left navigation stays visible. Internal `/mcp` navigations are captured and
 * stay in-page, while the address bar mirrors the view via history.pushState.
 */
export function McpEmbedded({ me, onExit, initialRoute, listNonce }: McpEmbeddedProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  const [route, setRoute] = useState<EmbeddedMcpRoute>(initialRoute ?? mcpListRoute());
  const [listEpoch, setListEpoch] = useState(0);
  const listSnapshot = useRef<McpListRoute>(
    initialRoute?.kind === 'list'
      ? initialRoute
      : initialRoute?.kind === 'detail'
        ? mcpListRoute({ tab: initialRoute.listTab })
        : mcpListRoute(),
  );
  if (route.kind === 'list') listSnapshot.current = route;
  const [listKey, setListKey] = useState(0);
  const savedListScrollRef = useRef<number | null>(null);

  const getScrollParent = useCallback((): HTMLElement | null => {
    let parent: HTMLElement | null = containerRef.current?.parentElement ?? null;
    while (parent !== null) {
      const style = window.getComputedStyle(parent);
      if (/(auto|scroll)/.test(style.overflowY)) return parent;
      parent = parent.parentElement;
    }
    return null;
  }, []);

  // The sidebar MCP button always targets the list view (and starts fresh).
  useEffect(() => {
    if (listNonce === undefined || listNonce === 0) return;
    const next = mcpListRoute({ tab: 'market' });
    savedListScrollRef.current = null;
    setListEpoch(0);
    setListKey((value) => value + 1);
    setRoute(next);
    window.history.pushState({ mcpView: true }, '', mcpRouteHref(next));
    requestAnimationFrame(() => {
      getScrollParent()?.scrollTo({ top: 0 });
    });
  }, [getScrollParent, listNonce]);

  useEffect(() => {
    const scrollEl = getScrollParent();
    if (scrollEl === null) return;
    if (route.kind === 'list' && savedListScrollRef.current !== null) {
      const top = savedListScrollRef.current;
      savedListScrollRef.current = null;
      requestAnimationFrame(() => {
        scrollEl.scrollTop = top;
      });
    } else if (route.kind !== 'list') {
      scrollEl.scrollTop = 0;
    }
  }, [getScrollParent, route]);

  useEffect(() => {
    document.title = `${t('mcp.title')} - oteam`;
  }, [route, t]);

  useEffect(() => {
    const onPopState = (): void => {
      const next = parseMcpRoute(
        window.location.pathname,
        new URLSearchParams(window.location.search),
      );
      if (next === null) return;
      if (next === 'exit') {
        onExit();
        return;
      }
      if (route.kind === 'list' && next.kind !== 'list') {
        savedListScrollRef.current = getScrollParent()?.scrollTop ?? 0;
      }
      if (next.kind === 'list') setListEpoch((value) => value + 1);
      setRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [getScrollParent, onExit, route.kind]);

  function writeListUrl(next: McpListRoute, history: 'push' | 'replace'): void {
    setRoute(next);
    const href = mcpRouteHref(next);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current === href) return;
    const state = { mcpView: true };
    const onMcp = window.location.pathname.startsWith('/mcp');
    if (history === 'replace' && onMcp) window.history.replaceState(state, '', href);
    else window.history.pushState(state, '', href);
  }

  function navigate(next: EmbeddedMcpRoute): void {
    if (route.kind === 'list' && next.kind !== 'list') {
      savedListScrollRef.current = getScrollParent()?.scrollTop ?? 0;
    }
    setRoute(next);
    const href = mcpRouteHref(next);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== href) window.history.pushState({ mcpView: true }, '', href);
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (anchor === null) return;
    const href = anchor.getAttribute('href');
    if (href === null || !href.startsWith('/')) return;
    let url: URL;
    try {
      url = new URL(href, 'http://oteam.local/');
    } catch {
      return;
    }
    const next = parseMcpRoute(url.pathname, url.searchParams);
    if (next === null) return;
    event.preventDefault();
    if (next === 'exit') {
      onExit();
      return;
    }
    navigate(next);
  }

  const listHref =
    route.kind === 'detail'
      ? mcpListPath({ tab: route.listTab })
      : mcpListPath(listSnapshot.current);

  return (
    <div ref={containerRef} className="min-h-dvh bg-background" onClickCapture={handleClickCapture}>
      <div className={route.kind === 'list' ? undefined : 'hidden'}>
        <McpPage
          key={listKey}
          me={me}
          initialList={route.kind === 'list' ? route : listSnapshot.current}
          listEpoch={listEpoch}
          onListChange={(next) => {
            // The hidden list also mounts while a detail page is shown; it
            // must not overwrite the detail URL with a list URL.
            if (route.kind === 'list') writeListUrl(next, 'push');
          }}
          active={route.kind === 'list'}
        />
      </div>
      {route.kind === 'detail' ? (
        <McpServerDetailPage
          serverId={route.serverId}
          me={me}
          listHref={listHref}
          onDeleted={() => navigate(mcpListRoute({ tab: route.listTab }))}
        />
      ) : null}
    </div>
  );
}