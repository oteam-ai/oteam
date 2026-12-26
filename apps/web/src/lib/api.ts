import type {
  AcpAuthScope,
  AcpLoginSession,
  AcpModelsResponse,
  AcpPresetId,
  AcpPresetStatus,
  Agent,
  AuthResponse,
  Conversation,
  KnowledgeBaseSummary,
  KnowledgeCitation,
  KnowledgeDocumentSummary,
  KnowledgeSearchResult,
  MarketCategoryListResponse,
  MarketListResponse,
  MarketSkillDetail,
  MarketSource,
  McpMarketCategoryListResponse,
  McpMarketListResponse,
  McpServerView,
  McpTeamServerView,
  McpTestStatus,
  Message,
  ModelDefinition,
  ModelProviderConfig,
  Skill,
  SkillCatalogEntry,
  SkillColleague,
  SkillSummary,
  SkillVisibility,
  TeamSkillDetail,
  TeamSkillSummary,
  TerminalShellsResponse,
  UsageOptionsResponse,
  UsageQuotaEntry,
  UsageQuery,
  UsageResponse,
  User,
  Workspace,
  WorkspaceDirListing,
  WorkspaceFile,
} from '@oteam/shared';
import { getToken } from './auth';
import { browserApiBase } from './api-base';

const BASE = process.env.NEXT_PUBLIC_API_URL || browserApiBase();

function acceptLanguage(): string {
  if (typeof window === 'undefined') return 'en';
  return window.localStorage.getItem('oteam_locale') === 'en' ? 'en' : 'zh-CN';
}

/** Form preview parsed server-side from an uploaded .zip skill package. */
export interface SkillPackagePreview {
  name: string;
  slug: string;
  description: string;
  instructions: string;
  files: { relPath: string; bytes: number }[];
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  networkRetries = 0,
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    'Accept-Language': acceptLanguage(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };

  let res: Response | undefined;
  for (let attempt = 0; ; attempt += 1) {
    try {
      res = await fetch(`${BASE}/api${path}`, {
        ...init,
        headers,
        credentials: 'include',
      });
      break;
    } catch (err) {
      // Browsers surface dropped/reset connections as a TypeError
      // ("NetworkError when attempting to fetch resource" in Firefox).
      // Long MCP stdio tests are the most likely to be cut mid-flight.
      if (attempt < networkRetries && err instanceof TypeError) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      throw err;
    }
  }

  if (!res) throw new Error('request failed (no response)');

  if (res.status === 204) {
    return undefined as T;
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `request failed (${res.status})`);
  }

  const body = await res.text();
  return (body ? JSON.parse(body) : undefined) as T;
}

/**
 * Polls a background MCP connection test until it finishes. Each poll is a
 * short request, so transient network drops are tolerated instead of failing
 * the whole test like one long request would.
 */
export async function pollMcpTest(id: string): Promise<void> {
  const deadline = Date.now() + 180_000;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (Date.now() > deadline) throw new Error('MCP test timed out');
    let status: McpTestStatus;
    try {
      status = await api.mcpTestStatus(id);
    } catch {
      continue;
    }
    if (status.state === 'ok') return;
    if (status.state === 'error') throw new Error(status.message ?? 'MCP test failed');
  }
}

export const api = {
  login: (email: string, password: string) =>
    request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (name: string, email: string, password: string) =>
    request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    }),
  me: () => request<{ user: User }>('/auth/me'),
  updateProfile: (data: {
    name?: string;
    email?: string;
    password?: string;
    avatar?: string;
  }) =>
    request<{ user: User }>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  users: () => request<User[]>('/users'),
  usage: (query: UsageQuery = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (query.range !== undefined) params.set('range', query.range);
    if (query.from !== undefined) params.set('from', query.from);
    if (query.to !== undefined) params.set('to', query.to);
    if (query.userId !== undefined) params.set('userId', query.userId);
    if (query.providerKey !== undefined) params.set('providerKey', query.providerKey);
    if (query.modelId !== undefined) params.set('modelId', query.modelId);
    if (query.groupBy !== undefined) params.set('groupBy', query.groupBy);
    const search = params.toString();
    return request<UsageResponse>(`/usage${search === '' ? '' : `?${search}`}`, { signal });
  },
  usageOptions: (signal?: AbortSignal) =>
    request<UsageOptionsResponse>('/usage/options', { signal }),
  usageQuotas: () => request<UsageQuotaEntry[]>('/usage/quotas'),
  updateUsageQuota: (userId: string, maxTokens: number | null) =>
    request<UsageQuotaEntry>(`/usage/quotas/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ maxTokens }),
    }),
  updateUserAdmin: (id: string, isAdmin: boolean) =>
    request<User>(`/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isAdmin }),
    }),
  fetchProviderModels: (baseUrl: string, apiKey: string) =>
    request<{ models: string[] }>('/model-providers/models', {
      method: 'POST',
      body: JSON.stringify({ baseUrl, apiKey }),
    }),
  resolveApproval: (approvalId: string, approved: boolean) =>
    request<{ ok: boolean }>(
      `/chat/approvals/${encodeURIComponent(approvalId)}`,
      { method: 'POST', body: JSON.stringify({ approved }) },
    ),
  modelProviders: () => request<ModelProviderConfig[]>('/model-providers'),
  sandboxSettings: () => request<{ backend: 'host' | 'bwrap' | 'docker' }>('/sandbox-settings'),
  updateSandboxSettings: (backend: 'host' | 'bwrap' | 'docker') =>
    request<{ backend: 'host' | 'bwrap' | 'docker' }>('/sandbox-settings', {
      method: 'PUT',
      body: JSON.stringify({ backend }),
    }),
  updateModelProvider: (
    key: string,
    data: {
      name?: string;
      custom?: boolean;
      protocol?: string;
      verified?: boolean;
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      models?: ModelDefinition[];
      enabled?: boolean;
    },
  ) =>
    request<ModelProviderConfig>(
      `/model-providers/${encodeURIComponent(key)}`,
      { method: 'PATCH', body: JSON.stringify(data) },
    ),
  deleteModelProvider: (key: string) =>
    request<void>(`/model-providers/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    }),
  mcpServers: () => request<McpServerView[]>('/mcp/servers'),
  createMcpServer: (data: {
    scope?: 'global' | 'user';
    name: string;
    description?: string;
    avatarUrl?: string;
    transport: 'stdio' | 'http';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    headers?: Record<string, string>;
    enabled?: boolean;
    privateEnable?: boolean;
  }) =>
    request<McpServerView>('/mcp/servers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateMcpServer: (
    id: string,
    data: {
      scope?: 'global' | 'user';
      description?: string;
      avatarUrl?: string;
      transport?: 'stdio' | 'http';
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      url?: string;
      headers?: Record<string, string>;
      enabled?: boolean;
      privateEnable?: boolean;
      toolPolicy?: Record<string, { enabled: boolean }>;
    },
  ) =>
    request<McpServerView>(`/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteMcpServer: (id: string) =>
    request<void>(`/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  testMcpServer: (id: string) =>
    request<McpTestStatus>(
      `/mcp/servers/${encodeURIComponent(id)}/test`,
      { method: 'POST' },
      1,
    ),
  mcpTestStatus: (id: string) =>
    request<McpTestStatus>(`/mcp/servers/${encodeURIComponent(id)}/test`),
  mcpServer: (id: string) =>
    request<McpServerView>(`/mcp/servers/${encodeURIComponent(id)}`),
  mcpMine: () => request<McpServerView[]>('/mcp/mine'),
  mcpTeam: (q?: string) => {
    const query = q !== undefined && q !== '' ? `?q=${encodeURIComponent(q)}` : '';
    return request<McpTeamServerView[]>(`/mcp/team${query}`);
  },
  installMcpTeam: (id: string) =>
    request<McpServerView>('/mcp/team/install', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  mcpMarket: (options?: { q?: string; category?: string; page?: number }) => {
    const params = new URLSearchParams();
    if (options?.q !== undefined && options.q !== '') params.set('q', options.q);
    if (options?.category !== undefined && options.category !== '') {
      params.set('category', options.category);
    }
    if (options?.page !== undefined) params.set('page', String(options.page));
    const query = params.toString();
    return request<McpMarketListResponse>(`/mcp/market${query === '' ? '' : `?${query}`}`);
  },
  mcpMarketCategories: () =>
    request<McpMarketCategoryListResponse>('/mcp/market/categories'),
  agents: () => request<Agent[]>('/agents'),
  createAgent: (data: {
    slug: string;
    name: string;
    description?: string;
    adapter: 'acp' | 'pi' | 'cli';
    config?: Record<string, unknown>;
    enabled?: boolean;
  }) =>
    request<Agent>('/agents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateAgent: (
    id: string,
    data: { name?: string; description?: string; enabled?: boolean; config?: Record<string, unknown> },
  ) =>
    request<Agent>(`/agents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteAgent: (id: string) =>
    request<{ deleted: boolean }>(`/agents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  acpStatus: () => request<AcpPresetStatus[]>('/agents/acp/status'),
  acpModels: (agentId: string, includeAll = false) =>
    request<AcpModelsResponse>(
      `/agents/${encodeURIComponent(agentId)}/acp/models${includeAll ? '?all=1' : ''}`,
    ),
  startAcpLogin: (presetId: AcpPresetId, authScope: AcpAuthScope) =>
    request<AcpLoginSession>(`/agents/acp/${encodeURIComponent(presetId)}/login`, {
      method: 'POST',
      body: JSON.stringify({ authScope }),
    }),
  getAcpLogin: (sessionId: string) =>
    request<AcpLoginSession>(`/agents/acp/login/${encodeURIComponent(sessionId)}`),
  cancelAcpLogin: (sessionId: string) =>
    request<{ cancelled: boolean }>(`/agents/acp/login/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  createConversation: (data: {
    agentId?: string;
    title?: string;
    workspaceId?: string;
  }) =>
    request<Conversation>('/conversations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  conversations: (options?: {
    archived?: 'hidden' | 'all' | 'only';
    sort?: 'updated' | 'manual';
    q?: string;
  }) => {
    const params = new URLSearchParams();
    if (options?.archived !== undefined) params.set('archived', options.archived);
    if (options?.sort !== undefined) params.set('sort', options.sort);
    if (options?.q !== undefined && options.q !== '') params.set('q', options.q);
    const query = params.toString();
    return request<Conversation[]>(`/conversations${query === '' ? '' : `?${query}`}`);
  },
  workspaces: () => request<Workspace[]>('/workspaces'),
  terminalShells: () => request<TerminalShellsResponse>('/terminal/shells'),
  homeDir: (path: string) =>
    request<WorkspaceDirListing>(`/home/list?path=${encodeURIComponent(path)}`),
  workspaceDir: (workspaceId: string, path: string) =>
    request<WorkspaceDirListing>(
      `/workspaces/${encodeURIComponent(workspaceId)}/list?path=${encodeURIComponent(path)}`,
    ),
  createWorkspace: (name: string) =>
    request<Workspace>('/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renameWorkspace: (id: string, name: string) =>
    request<Workspace>(`/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  deleteWorkspace: (id: string) =>
    request<{ ok: boolean }>(`/workspaces/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  uploadWorkspaceFile: (workspaceId: string, file: File): Promise<WorkspaceFile> => {
    const token = getToken();
    const form = new FormData();
    form.append('file', file, file.name);
    return fetch(
      `${BASE}/api/workspaces/${encodeURIComponent(workspaceId)}/files`,
      {
        method: 'POST',
        body: form,
        credentials: 'include',
        headers: {
          'Accept-Language': acceptLanguage(),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
    ).then(async (res) => {
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `upload failed (${res.status})`);
      }
      return (await res.json()) as WorkspaceFile;
    });
  },
  reorderConversations: (ids: string[]) =>
    request<{ ok: boolean }>('/conversations/reorder', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  conversation: (id: string) =>
    request<Conversation & { messages: Message[] }>(`/conversations/${id}`),
  updateConversation: (
    id: string,
    data: { title?: string; pinned?: boolean; archived?: boolean; workspaceId?: string | null },
  ) =>
    request<Conversation>(`/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  forkConversation: (id: string) =>
    request<Conversation & { messages: Message[] }>(
      `/conversations/${encodeURIComponent(id)}/fork`,
      { method: 'POST' },
    ),
  skillCatalog: () => request<SkillCatalogEntry[]>('/skills/catalog'),
  skillCatalogDetail: (catalogId: string) =>
    request<SkillCatalogEntry & { content: string }>(
      `/skills/catalog/${encodeURIComponent(catalogId)}`,
    ),
  installSkill: (catalogId: string) =>
    request<Skill>(`/skills/catalog/${encodeURIComponent(catalogId)}/install`, {
      method: 'POST',
    }),
  skills: (scope: 'all' | 'mine' | 'shared' = 'all') =>
    request<SkillSummary[]>(`/skills?scope=${scope}`),
  skill: (id: string) => request<Skill>(`/skills/${encodeURIComponent(id)}`),
  createSkill: (data: {
    name: string;
    slug: string;
    description: string;
    instructions: string;
    tags: string[];
    visibility: SkillVisibility;
  }) =>
    request<Skill>('/skills', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  createSkillWithPackage: (
    data: {
      name: string;
      slug: string;
      description: string;
      instructions: string;
      tags: string[];
      visibility: SkillVisibility;
    },
    file: File,
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('name', data.name);
    form.append('slug', data.slug);
    form.append('description', data.description);
    form.append('instructions', data.instructions);
    form.append('tags', JSON.stringify(data.tags));
    form.append('visibility', data.visibility);
    return request<Skill>('/skills/package', { method: 'POST', body: form });
  },
  parseSkillPackage: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<SkillPackagePreview>('/skills/package/parse', {
      method: 'POST',
      body: form,
    });
  },
  updateSkill: (
    id: string,
    data: {
      name?: string;
      description?: string;
      instructions?: string;
      tags?: string[];
      visibility?: SkillVisibility;
    },
  ) =>
    request<Skill>(`/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteSkill: (id: string) =>
    request<{ ok: boolean }>(`/skills/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  setSkillShares: (id: string, userIds: string[]) =>
    request<Skill>(`/skills/${encodeURIComponent(id)}/shares`, {
      method: 'PUT',
      body: JSON.stringify({ userIds }),
    }),
  setSkillAgents: (id: string, agentIds: string[]) =>
    request<Skill>(`/skills/${encodeURIComponent(id)}/agents`, {
      method: 'PUT',
      body: JSON.stringify({ agentIds }),
    }),
  setSkillPublish: (id: string, agentIds: string[]) =>
    request<Skill>(`/skills/${encodeURIComponent(id)}/publish`, {
      method: 'PUT',
      body: JSON.stringify({ agentIds }),
    }),
  skillColleagues: () => request<SkillColleague[]>('/skills/colleagues'),
  skillMarket: (opts?: {
    q?: string;
    limit?: number;
    source?: MarketSource;
    category?: string;
    sortBy?: string;
    page?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.q !== undefined && opts.q !== '') params.set('q', opts.q);
    if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
    if (opts?.source !== undefined) params.set('source', opts.source);
    if (opts?.category !== undefined && opts.category !== '') {
      params.set('category', opts.category);
    }
    if (opts?.sortBy !== undefined && opts.sortBy !== '') {
      params.set('sortBy', opts.sortBy);
    }
    if (opts?.page !== undefined && opts.page > 1) {
      params.set('page', String(opts.page));
    }
    const query = params.toString();
    return request<MarketListResponse>(`/skills/market${query === '' ? '' : `?${query}`}`);
  },
  skillMarketCategories: (source?: MarketSource) => {
    const query = source === undefined ? '' : `?source=${encodeURIComponent(source)}`;
    return request<MarketCategoryListResponse>(`/skills/market/categories${query}`);
  },
  skillMarketDetail: (source: MarketSource, ref: string) =>
    request<MarketSkillDetail>(
      `/skills/market/detail?source=${encodeURIComponent(source)}&ref=${encodeURIComponent(ref)}`,
    ),
  installMarketSkill: (source: MarketSource, ref: string) =>
    request<Skill>('/skills/market/install', {
      method: 'POST',
      body: JSON.stringify({ source, ref }),
    }),
  /** Downloads one version's archive as a blob (auth header included). */
  downloadMarketSkill: async (
    source: MarketSource,
    ref: string,
    version?: string,
  ): Promise<void> => {
    const token = getToken();
    const res = await fetch(
      `${BASE}/api/skills/market/download` +
        `?source=${encodeURIComponent(source)}&ref=${encodeURIComponent(ref)}` +
        (version !== undefined ? `&version=${encodeURIComponent(version)}` : ''),
      {
        headers: {
          'Accept-Language': acceptLanguage(),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
      },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? `download failed (${res.status})`);
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const match = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposition);
    const filename =
      match !== null
        ? decodeURIComponent(match[1])
        : `${ref.replace(/\//g, '-')}-${version ?? 'latest'}.zip`;
    const url = URL.createObjectURL(await res.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  teamSkills: (q?: string) => {
    const query = q !== undefined && q !== '' ? `?q=${encodeURIComponent(q)}` : '';
    return request<TeamSkillSummary[]>(`/skills/team${query}`);
  },
  teamSkill: (key: string) =>
    request<TeamSkillDetail>(`/skills/team/detail?key=${encodeURIComponent(key)}`),
  installTeamSkill: (key: string) =>
    request<Skill>('/skills/team/install', {
      method: 'POST',
      body: JSON.stringify({ key }),
    }),
  knowledgeBases: () => request<KnowledgeBaseSummary[]>('/knowledge/bases'),
  knowledgeBase: (id: string) =>
    request<KnowledgeBaseSummary>(`/knowledge/bases/${encodeURIComponent(id)}`),
  createKnowledgeBase: (data: { name: string; description?: string; visibility?: 'private' | 'team' }) =>
    request<KnowledgeBaseSummary>('/knowledge/bases', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateKnowledgeBase: (
    id: string,
    data: { name?: string; description?: string; visibility?: 'private' | 'team'; enabled?: boolean },
  ) =>
    request<KnowledgeBaseSummary>(`/knowledge/bases/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteKnowledgeBase: (id: string) =>
    request<{ ok: boolean }>(`/knowledge/bases/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  knowledgeColleagues: () => request<SkillColleague[]>('/knowledge/colleagues'),
  setKnowledgeShares: (id: string, userIds: string[]) =>
    request<KnowledgeBaseSummary>(`/knowledge/bases/${encodeURIComponent(id)}/shares`, {
      method: 'PUT',
      body: JSON.stringify({ userIds }),
    }),
  knowledgeAgents: (id: string) =>
    request<string[]>(`/knowledge/bases/${encodeURIComponent(id)}/agents`),
  setKnowledgeAgents: (id: string, agentIds: string[]) =>
    request<void>(`/knowledge/bases/${encodeURIComponent(id)}/agents`, {
      method: 'PUT',
      body: JSON.stringify({ agentIds }),
    }),
  knowledgeDocuments: (id: string) =>
    request<KnowledgeDocumentSummary[]>(`/knowledge/bases/${encodeURIComponent(id)}/documents`),
  uploadKnowledgeDocument: (id: string, file: File) => {
    const form = new FormData();
    form.append('originalName', file.name);
    form.append('file', file);
    return request<KnowledgeDocumentSummary>(`/knowledge/bases/${encodeURIComponent(id)}/documents`, {
      method: 'POST',
      body: form,
    });
  },
  reindexKnowledgeDocument: (id: string) =>
    request<KnowledgeDocumentSummary>(`/knowledge/documents/${encodeURIComponent(id)}/reindex`, {
      method: 'POST',
    }),
  deleteKnowledgeDocument: (id: string) =>
    request<{ ok: boolean }>(`/knowledge/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  searchKnowledge: (knowledgeBaseIds: string[], question: string) =>
    request<KnowledgeSearchResult>('/knowledge/search', {
      method: 'POST',
      body: JSON.stringify({ knowledgeBaseIds, question }),
    }),
  knowledgeCitation: (documentId: string, citationId: string) =>
    request<KnowledgeCitation>(
      `/knowledge/documents/${encodeURIComponent(documentId)}/citations/${encodeURIComponent(citationId)}/content`,
    ),
  async openKnowledgePdf(documentId: string, pageIndex?: number): Promise<void> {
    const token = getToken();
    const preview = window.open('about:blank', '_blank');
    if (preview) preview.opener = null;
    try {
      const res = await fetch(
        `${BASE}/api/knowledge/documents/${encodeURIComponent(documentId)}/content`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        },
      );
      if (!res.ok) throw new Error(`PDF download failed (${res.status})`);
      const fragment = pageIndex === undefined ? '' : `#page=${pageIndex}`;
      const url = `${URL.createObjectURL(await res.blob())}${fragment}`;
      if (preview) {
        preview.location.replace(url);
      } else {
        window.location.assign(url);
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      preview?.close();
      throw error;
    }
  },
};
