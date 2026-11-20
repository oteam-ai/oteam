'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useRouter } from 'next/navigation';
import type {
  MarketCategory,
  MarketListResponse,
  MarketSource,
  Skill,
  SkillSummary,
  TeamSkillSummary,
} from '@oteam/shared';
import { ChevronDown, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { SKILLS_UPDATED_EVENT } from '@/lib/skill-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { MarketSkillCard } from './market-skill-card';
import { MySkillCard } from './my-skill-card';
import { SkillForm } from './skill-form';
import { SkillsPageHeader } from './skills-page-header';
import { formatTotalCount } from './skills-format';
import { TeamSkillCard } from './team-skill-card';
import {
  defaultSkillsMarketSource,
  SKILL_MARKET_ORDERS,
  type SkillMarketOrder,
  type SkillsListRoute,
} from './skills-route';

export type SkillsTab = 'market' | 'team' | 'mine';

/** Market page size (cards per page). */
const MARKET_PAGE_SIZE = 30;

/** Sort keys supported by the SkillHub market. */
const MARKET_SORTS = SKILL_MARKET_ORDERS;
type MarketSort = SkillMarketOrder;

export interface SkillsPageProps {
  /** List view decoded from the address bar. */
  initialList?: SkillsListRoute;
  /** Tab selected from the address bar. Kept for callers that only know the tab. */
  initialTab?: SkillsTab;
  /** False while the list is hidden behind a detail page (pauses paging). */
  active?: boolean;
  /**
   * Mirror a list change into the address bar.
   * `replace` is used while typing a search; other changes push a history entry.
   */
  onListChange?: (next: SkillsListRoute, history: 'push' | 'replace') => void;
  /** Bumped by browser back/forward so the list adopts `initialList`. */
  listEpoch?: number;
}

function matches(query: string, fields: string[]): boolean {
  if (query === '') return true;
  return fields.some((field) => field.toLowerCase().includes(query));
}

function CardSkeletons(): ReactElement {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_value, index) => (
        <div
          key={index}
          className="h-[170px] animate-pulse rounded-2xl border bg-muted/30"
        />
      ))}
    </div>
  );
}

function StateBlock({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}): ReactElement {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
      <p className="text-sm text-muted-foreground">{message}</p>
      {onRetry !== undefined ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('skills.retry')}
        </Button>
      ) : null}
    </div>
  );
}

/** Default remote market for the current UI language. */
function defaultMarketSource(locale: string): MarketSource {
  return defaultSkillsMarketSource(locale);
}

/** Header dropdown that switches the remote market (SkillHub.cn / skills.sh). */
function MarketSourceSelect({
  value,
  onChange,
  label,
}: {
  value: MarketSource;
  onChange: (next: MarketSource) => void;
  label: string;
}): ReactElement {
  const { t } = useI18n();
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as MarketSource)}
        aria-label={label}
        className="h-9 cursor-pointer appearance-none rounded-xl border-0 bg-[var(--oteam-nav-hover)] py-0 pl-3 pr-8 text-sm text-foreground outline-none transition-colors hover:opacity-90 focus-visible:ring-1 focus-visible:ring-ring"
      >
        <option value="skillhub">{t('skills.source.skillhub')}</option>
        <option value="skills-sh">{t('skills.source.skillsSh')}</option>
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-2.5 size-4 text-muted-foreground"
        aria-hidden="true"
      />
    </label>
  );
}

/** Standalone /skills page: skill market, team skills and my skills. */
export function SkillsPage({
  initialList,
  initialTab = 'market',
  active = true,
  onListChange,
  listEpoch = 0,
}: SkillsPageProps): ReactElement {
  const router = useRouter();
  const { t, locale } = useI18n();
  const starting = initialList ?? {
    kind: 'list' as const,
    tab: initialTab,
    source: null,
    category: '',
    q: '',
    orderBy: 'downloads' as const,
  };

  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<SkillsTab>(starting.tab);
  const [search, setSearch] = useState(starting.q);
  const [createOpen, setCreateOpen] = useState(false);

  // Remote market used by the market tab; defaults from the UI language.
  const [marketSource, setMarketSource] = useState<MarketSource>(
    () => starting.source ?? defaultMarketSource(locale),
  );
  // First-level categories (SkillHub catalog, skills.sh topics) and the active filter.
  const [categories, setCategories] = useState<MarketCategory[]>([]);
  const [category, setCategory] = useState(starting.category);
  // Server-side sort (SkillHub only); pagination is driven by infinite scroll.
  const [sortBy, setSortBy] = useState<MarketSort>(starting.orderBy);
  const listRef = useRef<SkillsListRoute>({
    kind: 'list',
    tab: starting.tab,
    source: starting.source ?? defaultMarketSource(locale),
    category: starting.category,
    q: starting.q.trim(),
    orderBy: starting.orderBy,
  });
  const sourceLocked = useRef(starting.source !== null);
  const appliedEpoch = useRef(0);
  const ignoreSearchUrl = useRef(true);

  const [market, setMarket] = useState<MarketListResponse | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketError, setMarketError] = useState('');
  const [marketNonce, setMarketNonce] = useState(0);
  const [marketLoadingMore, setMarketLoadingMore] = useState(false);
  const marketLoadingMoreRef = useRef(false);
  const marketSentinelRef = useRef<HTMLDivElement>(null);

  const [team, setTeam] = useState<TeamSkillSummary[]>([]);
  const [teamLoading, setTeamLoading] = useState(true);
  const [teamError, setTeamError] = useState('');
  const [teamNonce, setTeamNonce] = useState(0);

  const [mine, setMine] = useState<SkillSummary[]>([]);
  const [mineLoading, setMineLoading] = useState(true);
  const [mineError, setMineError] = useState('');
  const [mineNonce, setMineNonce] = useState(0);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    setReady(true);
  }, [router]);

  function commitList(
    patch: Partial<Omit<SkillsListRoute, 'kind'>>,
    history: 'push' | 'replace',
  ): void {
    const next: SkillsListRoute = { ...listRef.current, ...patch, kind: 'list' };
    listRef.current = next;
    onListChange?.(next, history);
  }

  function applyList(next: SkillsListRoute): void {
    const source = next.source ?? defaultMarketSource(locale);
    const q = next.q.trim();
    if (q !== listRef.current.q) ignoreSearchUrl.current = true;
    sourceLocked.current = next.source !== null;
    listRef.current = { ...next, source, q };
    setTab(next.tab);
    setSearch(next.q);
    setMarketSource(source);
    setCategory(next.category);
    setSortBy(next.orderBy);
    if (next.source === null && next.tab === 'market') {
      commitList({ source }, 'replace');
    }
  }

  // Browser back/forward replaces the in-memory filters with the address bar.
  useEffect(() => {
    if (listEpoch === 0 || listEpoch === appliedEpoch.current || initialList === undefined) {
      return;
    }
    appliedEpoch.current = listEpoch;
    applyList(initialList);
    // applyList closes over the latest initialList for this epoch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listEpoch]);

  // A bare `/skills` picks the market from the UI language and writes that URL.
  // Skip while the address bar is still /chat; the sidebar open writes the URL.
  useEffect(() => {
    if (sourceLocked.current) return;
    const source = defaultMarketSource(locale);
    setMarketSource(source);
    if (window.location.pathname.startsWith('/skills')) {
      commitList({ source }, 'replace');
    } else {
      listRef.current = { ...listRef.current, source };
    }
    // commitList is recreated each render; locale is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  // Keep `?q=` in step with the search box without a history entry per keystroke.
  useEffect(() => {
    if (ignoreSearchUrl.current) {
      ignoreSearchUrl.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      commitList({ q: search.trim() }, 'replace');
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // Reload the category catalog when the source changes.
  // SkillHub uses its category API; skills.sh uses the public topic index.
  useEffect(() => {
    let cancelled = false;
    api
      .skillMarketCategories(marketSource)
      .then((response) => {
        if (!cancelled) setCategories(response.items);
      })
      .catch(() => {
        // Category filtering is an enhancement; keep the unfiltered market.
        if (!cancelled) setCategories([]);
      });
    return () => {
      cancelled = true;
    };
  }, [marketSource]);

  // The market query is server-side (debounced); q is always forwarded so the
  // server can decide how short queries behave for each source.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const query = search.trim();
    setMarket((prev) => (prev !== null && prev.source !== marketSource ? null : prev));
    setMarketLoading(true);
    setMarketError('');
    const timer = window.setTimeout(() => {
      api
        .skillMarket({
          q: query === '' ? undefined : query,
          limit: MARKET_PAGE_SIZE,
          source: marketSource,
          category: category !== '' ? category : undefined,
          sortBy: marketSource === 'skillhub' ? sortBy : undefined,
          page: 1,
        })
        .then((response) => {
          if (!cancelled) setMarket(response);
        })
        .catch(() => {
          if (!cancelled) setMarketError(t('skills.market.loadFailed'));
        })
        .finally(() => {
          if (!cancelled) setMarketLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready, search, locale, marketSource, category, sortBy, marketNonce, t]);

  /** Appends the next market page when the user scrolls near the bottom. */
  const loadMoreMarket = useCallback((): void => {
    if (!active || tab !== 'market' || marketLoadingMoreRef.current || marketLoading) return;
    const current = market;
    if (current === null) return;
    if (current.items.length >= current.total) return;

    const query = search.trim();
    marketLoadingMoreRef.current = true;
    setMarketLoadingMore(true);
    api
      .skillMarket({
        q: query === '' ? undefined : query,
        limit: MARKET_PAGE_SIZE,
        source: marketSource,
        category: category !== '' ? category : undefined,
        sortBy: marketSource === 'skillhub' ? sortBy : undefined,
        page: current.page + 1,
      })
      .then((response) => {
        setMarket((prev) => {
          if (prev === null) return response;
          const seen = new Set(
            prev.items.map((item) => `${item.source}:${item.ref}`),
          );
          const appended = response.items.filter(
            (item) => !seen.has(`${item.source}:${item.ref}`),
          );
          return { ...response, items: [...prev.items, ...appended] };
        });
      })
      .catch(() => {
        // Keep the current page; scrolling again retries the next page.
      })
      .finally(() => {
        marketLoadingMoreRef.current = false;
        setMarketLoadingMore(false);
      });
  }, [active, category, market, marketLoading, marketSource, search, sortBy, tab]);

  // Infinite scroll: load the next page at 75% of the nearest scroll container
  // (the skills view is rendered inside the chat page's scrollable overlay).
  useEffect(() => {
    const sentinel = marketSentinelRef.current;
    if (sentinel === null) return undefined;
    let scrollParent: HTMLElement | null = sentinel.parentElement;
    while (scrollParent !== null) {
      const style = window.getComputedStyle(scrollParent);
      if (/(auto|scroll)/.test(style.overflowY)) break;
      scrollParent = scrollParent.parentElement;
    }
    const onScroll = (): void => {
      const element = scrollParent;
      const ratio =
        element !== null
          ? (element.scrollTop + element.clientHeight) /
            Math.max(1, element.scrollHeight)
          : (window.scrollY + window.innerHeight) /
            Math.max(1, document.documentElement.scrollHeight);
      if (ratio >= 0.75) loadMoreMarket();
    };
    const target: HTMLElement | Window = scrollParent ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [loadMoreMarket]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setTeamLoading(true);
    setTeamError('');
    api
      .teamSkills()
      .then((items) => {
        if (!cancelled) setTeam(items);
      })
      .catch(() => {
        if (!cancelled) setTeamError(t('skills.team.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setTeamLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, teamNonce, t]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setMineLoading(true);
    setMineError('');
    api
      .skills('mine')
      .then((items) => {
        if (!cancelled) setMine(items);
      })
      .catch(() => {
        if (!cancelled) setMineError(t('skills.mine.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setMineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, mineNonce, t]);

  const handleInstalled = useCallback((skill: Skill): void => {
    setMine((prev) => [skill, ...prev.filter((item) => item.id !== skill.id)]);
  }, []);

  // Installs on detail pages don't go through handleInstalled; refetch both
  // library tabs so their counts and installed markers stay correct.
  useEffect(() => {
    const handler = (): void => {
      setMineNonce((value) => value + 1);
      setTeamNonce((value) => value + 1);
    };
    window.addEventListener(SKILLS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(SKILLS_UPDATED_EVENT, handler);
  }, []);

  const handleCreated = useCallback((skill: Skill): void => {
    setCreateOpen(false);
    setMine((prev) => [skill, ...prev.filter((item) => item.id !== skill.id)]);
  }, []);

  const query = search.trim().toLowerCase();
  const filteredTeam = team.filter((item) =>
    matches(query, [item.name, item.description, item.ref ?? '']),
  );
  const filteredMine = mine.filter((item) =>
    matches(query, [item.name, item.description, item.slug, ...item.tags]),
  );

  const tabs: { key: SkillsTab; label: string; count: string }[] = [
    {
      key: 'market',
      label: t('skills.tabs.market'),
      count: formatTotalCount(market?.total ?? 0),
    },
    { key: 'team', label: t('skills.tabs.team'), count: String(team.length) },
    { key: 'mine', label: t('skills.tabs.mine'), count: String(mine.length) },
  ];

  const searchPlaceholder =
    tab === 'market'
      ? t('skills.page.searchMarket')
      : tab === 'team'
        ? t('skills.page.searchTeam')
        : t('skills.page.searchMine');

  const marketSortOptions: { value: MarketSort; label: string }[] = [
    { value: 'updated_at', label: t('skills.market.sort.updated_at') },
    { value: 'downloads', label: t('skills.market.sort.downloads') },
    { value: 'stars', label: t('skills.market.sort.stars') },
    { value: 'installs', label: t('skills.market.sort.installs') },
    { value: 'score', label: t('skills.market.sort.score') },
  ];

  function renderMarket(): ReactElement {
    if (marketLoading && market === null) {
      return <CardSkeletons />;
    }
    if (market === null) {
      return (
        <StateBlock
          message={marketError === '' ? t('skills.market.loadFailed') : marketError}
          onRetry={() => setMarketNonce((value) => value + 1)}
        />
      );
    }
    const items = market.items;
    if (items.length === 0) {
      return <StateBlock message={t('skills.market.empty')} />;
    }
    return (
      <div className="space-y-3">
        {marketError !== '' ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <span className="min-w-0 truncate">{marketError}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => setMarketNonce((value) => value + 1)}
            >
              {t('skills.retry')}
            </Button>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <MarketSkillCard
              key={`${item.source}:${item.ref}`}
              item={item}
              onInstalled={handleInstalled}
            />
          ))}
        </div>
      </div>
    );
  }

  function renderTeam(): ReactElement {
    if (teamLoading && team.length === 0) {
      return <CardSkeletons />;
    }
    if (teamError !== '' && team.length === 0) {
      return (
        <StateBlock
          message={teamError}
          onRetry={() => setTeamNonce((value) => value + 1)}
        />
      );
    }
    if (team.length === 0) {
      return <StateBlock message={t('skills.team.empty')} />;
    }
    if (filteredTeam.length === 0) {
      return <StateBlock message={t('skills.team.empty')} />;
    }
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filteredTeam.map((item) => (
          <TeamSkillCard key={item.key} item={item} onInstalled={handleInstalled} />
        ))}
      </div>
    );
  }

  function renderMine(): ReactElement {
    if (mineLoading && mine.length === 0) {
      return <CardSkeletons />;
    }
    if (mineError !== '' && mine.length === 0) {
      return (
        <StateBlock
          message={mineError}
          onRetry={() => setMineNonce((value) => value + 1)}
        />
      );
    }
    if (mine.length === 0) {
      return <StateBlock message={t('skills.mine.empty')} />;
    }
    if (filteredMine.length === 0) {
      return <StateBlock message={t('skills.mine.empty')} />;
    }
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filteredMine.map((item) => (
          <MySkillCard key={item.id} item={item} />
        ))}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader
        title={t('skills.title')}
        subtitle={t('skills.manage')}
        right={
          <MarketSourceSelect
            value={marketSource}
            onChange={(next) => {
              sourceLocked.current = true;
              setMarketSource(next);
              setCategory('');
              setSortBy('downloads');
              commitList(
                { source: next, category: '', orderBy: 'downloads' },
                'push',
              );
            }}
            label={t('skills.market.currentSource')}
          />
        }
      />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : (
          <>
            <div className="mb-5 space-y-3">
              <div
                role="tablist"
                aria-label={t('skills.title')}
                className="flex items-center gap-1 overflow-x-auto"
              >
                {tabs.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.key}
                    onClick={() => {
                      setTab(item.key);
                      commitList({ tab: item.key }, 'push');
                    }}
                    className={cn(
                      'flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm transition-colors',
                      tab === item.key
                        ? 'bg-[var(--oteam-nav-hover)] text-foreground'
                        : 'text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-foreground',
                    )}
                  >
                    <span className="whitespace-nowrap">{item.label}</span>
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
                      {item.count}
                    </span>
                  </button>
                ))}
              </div>

            {tab === 'market' && categories.length > 0 ? (
              <div
                role="group"
                aria-label={t('skills.market.categoryFilter')}
                className="flex flex-wrap items-center gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={category === ''}
                  onClick={() => {
                    setCategory('');
                    commitList({ category: '' }, 'push');
                  }}
                  className={cn(
                    'rounded-full px-3 py-1 text-xs transition-colors',
                    category === ''
                      ? 'bg-foreground text-background'
                      : 'bg-[var(--oteam-nav-hover)] text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t('skills.market.categoryAll')}
                </button>
                {categories.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={category === item.key}
                    onClick={() => {
                      setCategory(item.key);
                      commitList({ category: item.key }, 'push');
                    }}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs transition-colors',
                      category === item.key
                        ? 'bg-foreground text-background'
                        : 'bg-[var(--oteam-nav-hover)] text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            ) : null}

              {tab === 'market' && marketSource === 'skillhub' ? (
                <div
                  role="group"
                  aria-label={t('skills.market.sort')}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {marketSortOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={sortBy === option.value}
                      onClick={() => {
                        setSortBy(option.value);
                        commitList({ orderBy: option.value }, 'push');
                      }}
                      className={cn(
                        'rounded-full px-3 py-1 text-xs transition-colors',
                        sortBy === option.value
                          ? 'bg-foreground text-background'
                          : 'bg-[var(--oteam-nav-hover)] text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="grid w-full grid-cols-1 items-center gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="relative min-w-0">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={searchPlaceholder}
                    aria-label={t('skills.search')}
                    className="h-10 w-full rounded-xl border-[0.5px] border-[#D9DCE1] bg-transparent pl-9 pr-9 text-sm font-normal shadow-none placeholder:font-normal focus-visible:border-[#B9BEC4] focus-visible:ring-0 dark:border-[#43454A] dark:focus-visible:border-[#5A5D63]"
                    autoComplete="off"
                  />
                  {tab === 'market' && marketLoading && market !== null ? (
                    <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                  ) : null}
                </div>
                {tab === 'mine' ? (
                  <div className="flex justify-end sm:col-span-1 xl:col-span-2">
                    <Button type="button" className="shrink-0" onClick={() => setCreateOpen(true)}>
                      <Plus className="size-4" />
                      {t('skills.create')}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Panels stay mounted so per-card install state survives tab switches. */}
            <div role="tabpanel" className={tab === 'market' ? undefined : 'hidden'}>
              {renderMarket()}
            </div>
            <div role="tabpanel" className={tab === 'team' ? undefined : 'hidden'}>
              {renderTeam()}
            </div>
            <div role="tabpanel" className={tab === 'mine' ? undefined : 'hidden'}>
              {renderMine()}
            </div>

            <div
              ref={marketSentinelRef}
              aria-hidden="true"
              className="flex h-10 items-center justify-center"
            >
              {marketLoadingMore ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              ) : null}
            </div>
          </>
        )}
      </main>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          hideClose
          className="flex h-[min(90dvh,760px)] w-[calc(100vw-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-3xl"
        >
          <SkillForm
            mode="create"
            onCancel={() => setCreateOpen(false)}
            onSaved={handleCreated}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
