'use client';

import { useRef, useState, type MouseEvent, type ReactElement } from 'react';
import type { MarketSource } from '@oteam/shared';
import { MarketSkillDetailPage } from './market-skill-detail-page';
import { MySkillDetailPage } from './my-skill-detail-page';
import { SkillsPage, type SkillsTab } from './skills-page';
import { TeamSkillDetailPage } from './team-skill-detail-page';

/** In-page skills view rendered inside the chat content block. */
type EmbeddedRoute =
  | { kind: 'list'; tab: SkillsTab }
  | { kind: 'market'; source: MarketSource | null; skillRef: string | null }
  | { kind: 'team'; teamKey: string | null }
  | { kind: 'mine'; skillId: string };

const TABS: readonly SkillsTab[] = ['market', 'team', 'mine'];

function parseTab(value: string | null): SkillsTab {
  return value !== null && (TABS as readonly string[]).includes(value)
    ? (value as SkillsTab)
    : 'market';
}

function parseSource(value: string | null): MarketSource | null {
  return value === 'skillhub' || value === 'skills-sh' ? value : null;
}

/**
 * Map an internal route href produced by the skills components (their `<Link>`
 * elements) to an embedded view. External links and unknown routes return null
 * so the browser handles them normally.
 */
function parseHref(href: string): EmbeddedRoute | 'exit' | null {
  let url: URL;
  try {
    url = new URL(href, 'http://oteam.local/');
  } catch {
    return null;
  }
  if (url.origin !== 'http://oteam.local') return null;
  const path = url.pathname;

  if (path === '/chat') return 'exit';
  if (path === '/skills' || path === '/skills/') {
    return { kind: 'list', tab: parseTab(url.searchParams.get('tab')) };
  }
  if (path === '/skills/market/detail') {
    return {
      kind: 'market',
      source: parseSource(url.searchParams.get('source')),
      skillRef: url.searchParams.get('ref'),
    };
  }
  if (path === '/skills/team/detail') {
    return { kind: 'team', teamKey: url.searchParams.get('key') };
  }
  const mine = /^\/skills\/mine\/([^/]+)\/?$/.exec(path);
  if (mine) {
    return { kind: 'mine', skillId: decodeURIComponent(mine[1]) };
  }
  return null;
}

export interface SkillsEmbeddedProps {
  /** Leave the skills view and return to the chat content block. */
  onExit: () => void;
}

/**
 * Renders the skills library (list + market/team/mine detail) inside the chat
 * page so the left navigation stays visible. Internal navigations normally done
 * through `/skills` routes are captured here and stay in-page.
 */
export function SkillsEmbedded({ onExit }: SkillsEmbeddedProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const [route, setRoute] = useState<EmbeddedRoute>({ kind: 'list', tab: 'market' });

  function navigate(next: EmbeddedRoute | 'exit'): void {
    if (next === 'exit') {
      onExit();
      return;
    }
    setRoute(next);
    containerRef.current?.scrollTo({ top: 0 });
  }

  function handleClickCapture(event: MouseEvent<HTMLDivElement>): void {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
    if (anchor === null) return;
    const href = anchor.getAttribute('href');
    if (href === null || !href.startsWith('/')) return;
    const next = parseHref(href);
    if (next === null) return;
    event.preventDefault();
    navigate(next);
  }

  return (
    <div ref={containerRef} className="min-h-dvh bg-background" onClickCapture={handleClickCapture}>
      {route.kind === 'list' ? (
        <SkillsPage initialTab={route.tab} />
      ) : route.kind === 'market' ? (
        <MarketSkillDetailPage source={route.source} skillRef={route.skillRef} />
      ) : route.kind === 'team' ? (
        <TeamSkillDetailPage teamKey={route.teamKey} />
      ) : (
        <MySkillDetailPage
          skillId={route.skillId}
          onDeleted={() => navigate({ kind: 'list', tab: 'mine' })}
        />
      )}
    </div>
  );
}
