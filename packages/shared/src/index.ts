// Shared API contract & types between the NestJS backend and Next.js frontend.

export const API_PREFIX = '/api';

export type AgentAdapterKind = 'cli' | 'http' | 'mcp' | 'pi';

export interface Agent {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  adapter: AgentAdapterKind;
  /** JSON-encoded adapter options (e.g. command + args for `cli`). */
  config: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  /** Square avatar as a data URL, or null when the user has none. */
  avatar: string | null;
  /** System administrator; manages users and the shared model configuration. */
  isAdmin: boolean;
  createdAt: string;
}

export interface Workspace {
  id: string;
  userId: string;
  name: string;
  /** Absolute directory the workspace maps to: `$OTEAM_HOME/<userId>/<name>`. */
  path: string;
  /** Number of conversations in the workspace (list responses only). */
  conversationCount?: number;
  createdAt: string;
  updatedAt: string;
}

/** A file uploaded into a workspace directory. */
export interface WorkspaceFile {
  name: string;
  /** Absolute path on the API host. */
  path: string;
  size: number;
  mediaType: string;
}

export interface Conversation {
  id: string;
  userId: string;
  agentId: string | null;
  /** Owning workspace, or null when the conversation is ungrouped. */
  workspaceId: string | null;
  /** Manual sidebar position (lower first); used when ordering by `manual`. */
  manualOrder: number;
  title: string;
  /** Pinned conversations sort before the rest of the sidebar list. */
  pinned: boolean;
  /** Archived conversations are hidden from the sidebar list by default. */
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  /** Workspace summary embedded in list responses. */
  workspace?: Pick<Workspace, 'id' | 'name' | 'path'> | null;
}

export interface ModelDefinition {
  id: string;
  name: string;
  contextWindow: string;
  maxOutputTokens: string;
  inputText: boolean;
  inputImage: boolean;
  reasoning: boolean;
}

export interface ModelProviderConfig {
  key: string;
  name: string;
  custom: boolean;
  protocol: string;
  verified: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  models: ModelDefinition[];
  enabled: boolean;
  updatedAt: string;
}

export type MessageRole = 'user' | 'assistant' | 'system';

/**
 * How much the agent may change on this turn.
 * - `read-only`: inspect only (no file writes, no shell commands)
 * - `workspace-write`: modify files inside the working directory
 * - `danger-full-access`: unrestricted tool access
 */
export type PermissionMode = 'read-only' | 'workspace-write' | 'danger-full-access';

/** Runtime values of {@link PermissionMode}, for validation on the wire. */
export const PERMISSION_MODES: readonly PermissionMode[] = [
  'read-only',
  'workspace-write',
  'danger-full-access',
];

export interface Message {
  id: string;
  conversationId: string;
  role: MessageRole;
  content: string;
  /** JSON-encoded {@link AgentTurnTrace} for assistant turns (thinking, tools, timings). */
  trace?: string | null;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

export interface ChatRequest {
  agentId: string;
  conversationId?: string;
  /** Workspace the conversation belongs to; applied when the conversation is created. */
  workspaceId?: string;
  /** Selected model as `providerKey/modelId`, referencing configured providers. */
  model?: string;
  /** Permission mode for this turn; absent means the agent's configured default. */
  permission?: PermissionMode;
  message: string;
  /** Optional prior turns sent by the client for context. */
  history?: { role: MessageRole; content: string }[];
}

/** One tool invocation inside an assistant turn, with its measured duration. */
export interface AgentToolTrace {
  /** Stable id shared by the call and its result (pi tool call id). */
  id: string;
  name: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  /** Epoch milliseconds when the tool started. */
  startedAt: number;
  durationMs?: number;
}

/** Provider-reported token usage for one assistant turn. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  totalTokens: number;
}

/** A workspace file added or modified during one assistant turn. */
export interface ChangedFile {
  /** Workspace-relative path with forward slashes. */
  path: string;
  /** File name without directories. */
  name: string;
  changeType: 'added' | 'modified';
  size: number;
  mtimeMs: number;
}

/** Everything a chat turn exposed besides the assistant's final text. */
export interface AgentTurnTrace {
  /** Epoch milliseconds when the turn started. */
  startedAt: number;
  finishedAt?: number;
  /** Total wall-clock duration of the turn. */
  durationMs?: number;
  /** Time spent emitting thinking/reasoning text. */
  thinkingMs?: number;
  /** Time from turn start until the first assistant text delta. */
  firstTextMs?: number;
  /** Concatenated reasoning text of the turn. */
  reasoning?: string;
  /** Token usage reported by the provider for this turn. */
  usage?: TokenUsage;
  /** Workspace files created or modified while the turn ran. */
  files?: ChangedFile[];
  tools: AgentToolTrace[];
}

export type ChatStreamEvent =
  | { type: 'meta'; conversationId: string; agentId: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'text-delta'; delta: string }
  | { type: 'tool-call'; toolCallId: string; name: string; args: unknown }
  | {
    type: 'tool-result';
    toolCallId: string;
    name: string;
    result?: unknown;
    isError: boolean;
    durationMs?: number;
  }
  | {
    type: 'approval-request';
    approvalId: string;
    toolName: string;
    args: unknown;
  }
  | { type: 'approval-resolved'; approvalId: string; approved: boolean }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'done'; messageId: string; trace?: AgentTurnTrace }
  | { type: 'error'; message: string };

export type ChatWsEvent =
  | { type: 'status'; status: 'started' | 'completed' | 'failed'; conversationId: string; agentId: string }
  | { type: 'text-delta'; delta: string };
