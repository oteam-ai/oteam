'use client';

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useRouter } from 'next/navigation';
import type {
  McpMarketCategory,
  McpMarketEntry,
  McpMarketListResponse,
  McpServerView,
  McpTeamServerView,
  User,
} from '@oteam/shared';
import { Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';
import { MCP_UPDATED_EVENT } from '@/lib/mcp-events';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';
import { SkillsPageHeader } from '@/components/skills/skills-page-header';
import { formatTotalCount } from '@/components/skills/skills-format';
import { McpMarketCard } from './mcp-market-card';
import { McpMineCard } from './mcp-mine-card';
import { McpTeamCard } from './mcp-team-card';
import { McpSetupDialog, type McpSetupMode } from './mcp-setup-dialog';
import { mcpListRoute, type McpListRoute } from './mcp-route';

export type McpTab = 'market' | 'team' | 'mine';

export interface McpPageProps {
  me: User;
  initialList?: McpListRoute;
  initialTab?: McpTab;
  active?: boolean;
  onListChange?: (next: McpListRoute, history: 'push' | 'replace') => void;
  listEpoch?: number;
}

interface SetupTarget {
  mode: McpSetupMode;
  market?: McpMarketEntry | null;
  server?: McpServerView | null;
}

function matches(query: string, fields: string[]): boolean {
  if (query === '') return true;
  return fields.some((field) => field.toLowerCase().includes(query));
}

function CardSkeletons(): ReactElement {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_value, index) => (
        <div key={index} className="h-[150px] animate-pulse rounded-2xl border bg-muted/30" />
      ))}
    </div>
  );
}

function StateBlock({ message, onRetry }: { message: string; onRetry?: () => void }): ReactElement {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-16 text-center">
      <p className="text-sm text-muted-foreground">{message}</p>
      {onRetry !== undefined ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t('mcp.retry')}
        </Button>
      ) : null}
    </div>
  );
}

/** Standalone /mcp page: MCP market, team MCP and my MCP. */
export function McpPage({
  me,
  initialList,
  initialTab = 'market',
  onListChange,
  listEpoch = 0,
}: McpPageProps): ReactElement {
  const router = useRouter();
  const { t } = useI18n();
  const starting = initialList ?? mcpListRoute({ tab: initialTab });

  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<McpTab>(starting.tab);
  const [search, setSearch] = useState(starting.q);
  const [category, setCategory] = useState(starting.category);
  const [categories, setCategories] = useState<McpMarketCategory[]>([]);
  const [setup, setSetup] = useState<SetupTarget | null>(null);

  const listRef = useRef<McpListRoute>(mcpListRoute({
    tab: starting.tab,
    category: starting.category,
    q: starting.q.trim(),
  }));
  const appliedEpoch = useRef(0);
  const ignoreSearchUrl = useRef(true);

  const [market, setMarket] = useState<McpMarketListResponse | null>(null);
  const [marketLoading, setMarketLoading] = useState(true);
  const [marketLoadingMore, setMarketLoadingMore] = useState(false);
  const [marketError, setMarketError] = useState('');
  const [marketNonce, setMarketNonce] = useState(0);
  const marketRef = useRef<McpMarketListResponse | null>(null);
  const marketKeyRef = useRef('');
  const marketLoadingMoreRef = useRef(false);
  const marketGridRef = useRef<HTMLDivElement>(null);

  const [team, setTeam] = useState<McpTeamServerView[]>([]);
  const [teamLoading, setTeamLoading] = useState(true);
  const [teamError, setTeamError] = useState('');
  const [teamNonce, setTeamNonce] = useState(0);

  const [mine, setMine] = useState<McpServerView[]>([]);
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

  const commitList = useCallback(
    (patch: Partial<Omit<McpListRoute, 'kind'>>, history: 'push' | 'replace'): void => {
      const next: McpListRoute = { ...listRef.current, ...patch, kind: 'list' };
      listRef.current = next;
      onListChange?.(next, history);
    },
    [onListChange],
  );

  function applyList(next: McpListRoute): void {
    const q = next.q.trim();
    if (q !== listRef.current.q) ignoreSearchUrl.current = true;
    listRef.current = { ...next, q };
    setTab(next.tab);
    setSearch(next.q);
    setCategory(next.category);
  }

  useEffect(() => {
    if (listEpoch === 0 || listEpoch === appliedEpoch.current || initialList === undefined) return;
    appliedEpoch.current = listEpoch;
    applyList(initialList);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listEpoch]);

  useEffect(() => {
    if (ignoreSearchUrl.current) {
      ignoreSearchUrl.current = false;
      return;
    }
    const timer = window.setTimeout(() => commitList({ q: search.trim() }, 'replace'), 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    api
      .mcpMarketCategories()
      .then((response) => {
        if (!cancelled) setCategories(response.items);
      })
      .catch(() => {
        if (!cancelled) setCategories([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    marketRef.current = market;
  }, [market]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const query = search.trim();
    const key = `${query}|${category}|${marketNonce}`;
    marketKeyRef.current = key;
    marketLoadingMoreRef.current = false;
    setMarketLoadingMore(false);
    setMarketLoading(true);
    setMarketError('');
    const timer = window.setTimeout(() => {
      api
        .mcpMarket({
          q: query === '' ? undefined : query,
          category: category !== '' ? category : undefined,
          page: 1,
        })
        .then((response) => {
          if (!cancelled && marketKeyRef.current === key) setMarket(response);
        })
        .catch(() => {
          if (!cancelled && marketKeyRef.current === key) {
            setMarketError(t('mcp.market.loadFailed'));
          }
        })
        .finally(() => {
          if (!cancelled && marketKeyRef.current === key) setMarketLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready, search, category, marketNonce, t]);

  const loadMoreMarket = useCallback(async (): Promise<void> => {
    const current = marketRef.current;
    const key = marketKeyRef.current;
    if (current === null || !current.hasMore || marketLoadingMoreRef.current) return;
    marketLoadingMoreRef.current = true;
    setMarketLoadingMore(true);
    try {
      const query = search.trim();
      const response = await api.mcpMarket({
        q: query === '' ? undefined : query,
        category: category !== '' ? category : undefined,
        page: current.page + 1,
      });
      if (marketKeyRef.current !== key) return;
      setMarket((prev) => {
        if (prev === null || response.page !== prev.page + 1) return prev;
        const seen = new Set(prev.items.map((item) => item.id));
        return {
          ...response,
          items: [...prev.items, ...response.items.filter((item) => !seen.has(item.id))],
        };
      });
    } catch {
      // Keep the current page; the next scroll retries.
    } finally {
      marketLoadingMoreRef.current = false;
      setMarketLoadingMore(false);
    }
  }, [search, category]);

  // Load the next page once the market panel is scrolled to 80% of its range.
  const marketIsNull = market === null;
  useEffect(() => {
    if (!ready || tab !== 'market') return;
    const grid = marketGridRef.current;
    if (grid === null) return;
    let scroller: HTMLElement | null = null;
    let parent = grid.parentElement;
    while (parent !== null) {
      const style = window.getComputedStyle(parent);
      if (
        parent.scrollHeight > parent.clientHeight + 1 &&
        (style.overflowY === 'auto' || style.overflowY === 'scroll')
      ) {
        scroller = parent;
        break;
      }
      parent = parent.parentElement;
    }
    const scrollTarget: HTMLElement | Window = scroller ?? window;
    let frame = 0;
    const onScroll = (): void => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (marketLoading) return;
        const current = marketRef.current;
        if (current === null || !current.hasMore) return;
        const isWindow = scrollTarget === window;
        const scrollTop = isWindow
          ? window.scrollY || document.documentElement.scrollTop || 0
          : (scrollTarget as HTMLElement).scrollTop;
        const max = isWindow
          ? document.documentElement.scrollHeight - window.innerHeight
          : (scrollTarget as HTMLElement).scrollHeight -
            (scrollTarget as HTMLElement).clientHeight;
        if (max <= 0) return;
        if (scrollTop / max >= 0.8) void loadMoreMarket();
      });
    };
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [ready, tab, marketLoading, loadMoreMarket, marketIsNull]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setTeamLoading(true);
    setTeamError('');
    api
      .mcpTeam()
      .then((items) => {
        if (!cancelled) setTeam(items);
      })
      .catch(() => {
        if (!cancelled) setTeamError(t('mcp.team.loadFailed'));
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
      .mcpMine()
      .then((items) => {
        if (!cancelled) setMine(items);
      })
      .catch(() => {
        if (!cancelled) setMineError(t('mcp.mine.loadFailed'));
      })
      .finally(() => {
        if (!cancelled) setMineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, mineNonce, t]);

  // Installs/edits anywhere (cards, detail pages, dialogs) refresh all tabs so
  // counts and "added" markers stay correct.
  useEffect(() => {
    const handler = (): void => {
      setMineNonce((v) => v + 1);
      setTeamNonce((v) => v + 1);
      setMarketNonce((v) => v + 1);
    };
    window.addEventListener(MCP_UPDATED_EVENT, handler);
    return () => window.removeEventListener(MCP_UPDATED_EVENT, handler);
  }, []);

  const handleSaved = useCallback((row: McpServerView): void => {
    setSetup(null);
    setMine((prev) => [row, ...prev.filter((item) => item.id !== row.id)]);
  }, []);

  const query = search.trim().toLowerCase();
  const filteredTeam = team.filter((item) => matches(query, [item.name, item.description]));
  const filteredMine = mine.filter((item) => matches(query, [item.name, item.description]));

  const tabs: { key: McpTab; label: string; count: string }[] = [
    { key: 'market', label: t('mcp.tabs.market'), count: formatTotalCount(market?.total ?? 0) },
    { key: 'team', label: t('mcp.tabs.team'), count: String(team.length) },
    { key: 'mine', label: t('mcp.tabs.mine'), count: String(mine.length) },
  ];

  const searchPlaceholder =
    tab === 'market'
      ? t('mcp.page.searchMarket')
      : tab === 'team'
        ? t('mcp.page.searchTeam')
        : t('mcp.page.searchMine');

  function renderMarket(): ReactElement {
    if (marketLoading && market === null) return <CardSkeletons />;
    if (market === null) {
      return (
        <StateBlock
          message={marketError === '' ? t('mcp.market.loadFailed') : marketError}
          onRetry={() => setMarketNonce((v) => v + 1)}
        />
      );
    }
    if (market.items.length === 0) return <StateBlock message={t('mcp.market.empty')} />;
    return (
      <div ref={marketGridRef}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {market.items.map((item) => (
            <McpMarketCard
              key={item.id}
              item={item}
              onSetup={(entry) => setSetup({ mode: 'quick', market: entry })}
            />
          ))}
        </div>
        <div className="mt-4 flex min-h-6 items-center justify-center gap-2 text-xs text-muted-foreground">
          {marketLoadingMore ? (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t('mcp.market.loadingMore')}
            </>
          ) : market.hasMore ? (
            t('mcp.market.scrollMore')
          ) : (
            t('mcp.market.noMore')
          )}
        </div>
      </div>
    );
  }

  function renderTeam(): ReactElement {
    if (teamLoading && team.length === 0) return <CardSkeletons />;
    if (teamError !== '' && team.length === 0) {
      return <StateBlock message={teamError} onRetry={() => setTeamNonce((v) => v + 1)} />;
    }
    if (team.length === 0) return <StateBlock message={t('mcp.team.empty')} />;
    if (filteredTeam.length === 0) return <StateBlock message={t('mcp.team.empty')} />;
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filteredTeam.map((item) => (
          <McpTeamCard key={item.id} item={item} canManage={me.isAdmin || item.ownerId === me.id} />
        ))}
      </div>
    );
  }

  function renderMine(): ReactElement {
    if (mineLoading && mine.length === 0) return <CardSkeletons />;
    if (mineError !== '' && mine.length === 0) {
      return <StateBlock message={mineError} onRetry={() => setMineNonce((v) => v + 1)} />;
    }
    if (mine.length === 0) return <StateBlock message={t('mcp.mine.empty')} />;
    if (filteredMine.length === 0) return <StateBlock message={t('mcp.mine.empty')} />;
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filteredMine.map((item) => (
          <McpMineCard key={item.id} item={item} />
        ))}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <SkillsPageHeader title={t('mcp.title')} subtitle={t('mcp.manage')} right={null} />
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6">
        {!ready ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('skills.loading')}
          </div>
        ) : (
          <>
            <div className="mb-5 space-y-3">
              <div role="tablist" aria-label={t('mcp.title')} className="flex items-center gap-1 overflow-x-auto">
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
                <div role="group" aria-label={t('mcp.market.categoryFilter')} className="flex flex-wrap items-center gap-1.5">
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
                    {t('mcp.market.categoryAll')}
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
                      <span className="ml-1 text-[10px] tabular-nums opacity-60">{item.count}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="grid w-full grid-cols-1 items-center gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <div className="relative min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={searchPlaceholder}
                    aria-label={t('mcp.search')}
                    className="h-10 w-full rounded-xl border-[0.5px] border-[#D9DCE1] bg-transparent pl-9 pr-9 text-sm font-normal shadow-none placeholder:font-normal focus-visible:border-[#B9BEC4] focus-visible:ring-0 dark:border-[#43454A] dark:focus-visible:border-[#5A5D63]"
                    autoComplete="off"
                  />
                  {tab === 'market' && marketLoading && market !== null ? (
                    <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                  ) : null}
                </div>
                {tab === 'mine' ? (
                  <div className="flex justify-end sm:col-span-1 xl:col-span-2">
                    <Button type="button" className="shrink-0" onClick={() => setSetup({ mode: 'add' })}>
                      <Plus className="size-4" />
                      {t('mcp.mine.create')}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Panels stay mounted so per-card state survives tab switches. */}
            <div role="tabpanel" className={tab === 'market' ? undefined : 'hidden'}>
              {renderMarket()}
            </div>
            <div role="tabpanel" className={tab === 'team' ? undefined : 'hidden'}>
              {renderTeam()}
            </div>
            <div role="tabpanel" className={tab === 'mine' ? undefined : 'hidden'}>
              {renderMine()}
            </div>
          </>
        )}
      </main>

      {setup !== null ? (
        <McpSetupDialog
          mode={setup.mode}
          isAdmin={me.isAdmin}
          market={setup.market}
          server={setup.server}
          onClose={() => setSetup(null)}
          onSaved={handleSaved}
        />
      ) : null}
    </div>
  );
}