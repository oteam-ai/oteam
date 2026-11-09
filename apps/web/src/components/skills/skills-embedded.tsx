'use client';

import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';
import { MarketSkillDetailPage } from './market-skill-detail-page';
import { MySkillDetailPage } from './my-skill-detail-page';
import { SkillsPage, type SkillsTab } from './skills-page';
import {
  parseSkillsRoute,
  skillsRouteHref,
  type EmbeddedSkillsRoute,
} from './skills-route';
import { TeamSkillDetailPage } from './team-skill-detail-page';
import { useI18n } from '@/i18n';

export interface SkillsEmbeddedProps {
  /** Leave the skills view and return to the chat content block. */
  onExit: () => void;
  /** Route to open on first render (deep link into a detail page). */
  initialRoute?: EmbeddedSkillsRoute;
  /** Bumped by the sidebar 技能 button; returns the view to the list. */
  listNonce?: number;
}

/**
 * Renders the skills library (list + market/team/mine detail) inside the chat
 * page so the left navigation stays visible. Internal navigations normally done
 * through `/skills` routes are captured here and stay in-page, while the
 * address bar mirrors the current view via history.pushState.
 */
export function SkillsEmbedded({
  onExit,
  initialRoute,
  listNonce,
}: SkillsEmbeddedProps): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();
  const [route, setRoute] = useState<EmbeddedSkillsRoute>(
    initialRoute ?? { kind: 'list', tab: 'market' as SkillsTab },
  );

  // The sidebar 技能 button always targets the list view.
  useEffect(() => {
    if (listNonce === undefined || listNonce === 0) return;
    setRoute({ kind: 'list', tab: 'market' });
    containerRef.current?.scrollTo({ top: 0 });
  }, [listNonce]);

  // The embedded skills view owns the browser tab title while it is open.
  // Detail pages override this with the skill name once their data loads.
  useEffect(() => {
    document.title = `${t('skills.title')} - oteam`;
  }, [route, t]);

  // Browser back/forward between embedded /skills URLs.
  useEffect(() => {
    const onPopState = (): void => {
      const next = parseSkillsRoute(
        window.location.pathname,
        new URLSearchParams(window.location.search),
      );
      if (next === null) return;
      if (next === 'exit') {
        onExit();
        return;
      }
      setRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [onExit]);

  function navigate(next: EmbeddedSkillsRoute): void {
    setRoute(next);
    const href = skillsRouteHref(next);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== href) {
      window.history.pushState({ skillsView: true }, '', href);
    }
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
    let url: URL;
    try {
      url = new URL(href, 'http://oteam.local/');
    } catch {
      return;
    }
    const next = parseSkillsRoute(url.pathname, url.searchParams);
    if (next === null) return;
    event.preventDefault();
    if (next === 'exit') {
      onExit();
      return;
    }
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
