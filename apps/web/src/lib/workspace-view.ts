/** Sidebar workspace list view preferences (persisted per browser). */

export type WorkspaceGroupBy = 'workspace' | 'workspace-tree' | 'flat';
export type WorkspaceOrderBy = 'manual' | 'updated';
export type WorkspaceArchivedFilter = 'default' | 'show' | 'only';

export interface WorkspaceViewOptions {
  groupBy: WorkspaceGroupBy;
  orderBy: WorkspaceOrderBy;
  archivedFilter: WorkspaceArchivedFilter;
}

export const WORKSPACE_VIEW_STORAGE_KEY = 'oteam_workspace_view';
export const ACTIVE_WORKSPACE_STORAGE_KEY = 'oteam_active_workspace';
export const WORKSPACE_EXPANSION_STORAGE_KEY = 'oteam_workspace_expanded';

export const DEFAULT_WORKSPACE_VIEW: WorkspaceViewOptions = {
  groupBy: 'workspace',
  orderBy: 'updated',
  archivedFilter: 'default',
};

const GROUP_BY: readonly WorkspaceGroupBy[] = ['workspace', 'workspace-tree', 'flat'];
const ORDER_BY: readonly WorkspaceOrderBy[] = ['manual', 'updated'];
const ARCHIVED: readonly WorkspaceArchivedFilter[] = ['default', 'show', 'only'];

/** Reads the stored view, falling back to the defaults for missing/invalid fields. */
export function readStoredWorkspaceView(): WorkspaceViewOptions {
  if (typeof window === 'undefined') return DEFAULT_WORKSPACE_VIEW;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_VIEW_STORAGE_KEY);
    if (raw === null) return DEFAULT_WORKSPACE_VIEW;
    const parsed = JSON.parse(raw) as Partial<WorkspaceViewOptions>;
    return {
      groupBy: GROUP_BY.includes(parsed.groupBy as WorkspaceGroupBy)
        ? (parsed.groupBy as WorkspaceGroupBy)
        : DEFAULT_WORKSPACE_VIEW.groupBy,
      orderBy: ORDER_BY.includes(parsed.orderBy as WorkspaceOrderBy)
        ? (parsed.orderBy as WorkspaceOrderBy)
        : DEFAULT_WORKSPACE_VIEW.orderBy,
      archivedFilter: ARCHIVED.includes(parsed.archivedFilter as WorkspaceArchivedFilter)
        ? (parsed.archivedFilter as WorkspaceArchivedFilter)
        : DEFAULT_WORKSPACE_VIEW.archivedFilter,
    };
  } catch {
    return DEFAULT_WORKSPACE_VIEW;
  }
}

export function writeStoredWorkspaceView(view: WorkspaceViewOptions): void {
  try {
    window.localStorage.setItem(WORKSPACE_VIEW_STORAGE_KEY, JSON.stringify(view));
  } catch {
    // Private-mode storage can throw; the in-memory view still applies.
  }
}

/** Maps the menu filter onto the conversations API query value. */
export function archivedQuery(
  filter: WorkspaceArchivedFilter,
): 'hidden' | 'all' | 'only' {
  if (filter === 'show') return 'all';
  if (filter === 'only') return 'only';
  return 'hidden';
}

export function readStoredExpansion(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(WORKSPACE_EXPANSION_STORAGE_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
    );
  } catch {
    return {};
  }
}

export function writeStoredExpansion(expansion: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(WORKSPACE_EXPANSION_STORAGE_KEY, JSON.stringify(expansion));
  } catch {
    // Ignore storage failures.
  }
}
