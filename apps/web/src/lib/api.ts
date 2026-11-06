import type {
  Agent,
  AuthResponse,
  Conversation,
  Message,
  ModelDefinition,
  ModelProviderConfig,
  User,
  Workspace,
  WorkspaceFile,
} from '@oteam/shared';
import { getToken } from './auth';
import { browserApiBase } from './api-base';

const BASE = process.env.NEXT_PUBLIC_API_URL || browserApiBase();

function acceptLanguage(): string {
  if (typeof window === 'undefined') return 'en';
  return window.localStorage.getItem('oteam_locale') === 'en' ? 'en' : 'zh-CN';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${BASE}/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'Accept-Language': acceptLanguage(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
    credentials: 'include',
  });

  if (res.status === 204) {
    return undefined as T;
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `request failed (${res.status})`);
  }

  return (await res.json()) as T;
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
  agents: () => request<Agent[]>('/agents'),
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
};
