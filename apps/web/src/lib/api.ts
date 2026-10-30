import type {
  Agent,
  AuthResponse,
  Conversation,
  Message,
  ModelDefinition,
  ModelProviderConfig,
  User,
} from '@oteam/shared';
import { getToken } from './auth';

const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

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
  fetchProviderModels: (baseUrl: string, apiKey: string) =>
    request<{ models: string[] }>('/model-providers/models', {
      method: 'POST',
      body: JSON.stringify({ baseUrl, apiKey }),
    }),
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
  conversations: () => request<Conversation[]>('/conversations'),
  conversation: (id: string) =>
    request<Conversation & { messages: Message[] }>(`/conversations/${id}`),
};
