// Shared API contract & types between the NestJS backend and Next.js frontend.

export const API_PREFIX = '/api';

export type AgentAdapterKind = 'cli' | 'http' | 'mcp' | 'pi' | 'acp';

export type AcpPresetId = 'agy' | 'claude' | 'codex';

export type AcpAuthScope = 'host' | 'user';

export type AcpReadiness = 'ready' | 'unauthenticated' | 'not_installed' | 'unknown';

export interface AcpPresetStatus {
  presetId: AcpPresetId | null;
  custom: boolean;
  agentSlug: string;
  agentId: string | null;
  name: string;
  description: string;
  command: string;
  args: string[];
  /** Admin-configured allowlist of ACP modelIds; omitted/empty means all discovered models are allowed. */
  allowedModels?: string[];
  enabled: boolean;
  authScope: AcpAuthScope;
  installed: boolean;
  authenticated: boolean;
  readiness: AcpReadiness;
  loginCommand: string;
  installHint: string;
  detail?: string;
}

export interface AcpThoughtOption {
  value: string;
  name: string;
}

export interface AcpModelOption {
  modelId: string;
  name: string;
  description?: string;
  /** ACP config option id for thinking/reasoning level (e.g. `reasoning_effort`, `thought_level`). */
  thoughtConfigId?: string;
  /** Available thinking/reasoning levels for this model, when exposed via ACP configOptions. */
  thoughtLevels?: AcpThoughtOption[];
  defaultThoughtLevel?: string;
}

export interface AcpModelsResponse {
  models: AcpModelOption[];
  currentModelId?: string;
}

export interface AcpLoginSession {
  sessionId: string;
  presetId: AcpPresetId;
  status: 'pending' | 'completed' | 'failed' | 'cancelled';
  authUrl?: string;
  deviceCode?: string;
  output: string;
  command: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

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

/** One entry of a workspace directory listing (browse dialog). */
export interface WorkspaceDirEntry {
  name: string;
  /** Workspace-relative path with forward slashes. */
  path: string;
  kind: 'dir' | 'file';
  size: number;
  mtimeMs: number;
  /** Directory creation time when the filesystem provides it (for stable ordering). */
  createdAtMs?: number;
}

export interface WorkspaceDirListing {
  /** Listed directory, workspace-relative ('' = workspace root). */
  path: string;
  entries: WorkspaceDirEntry[];
  /** True when the directory held more entries than the server returns. */
  truncated: boolean;
}

/** One shell detected on the API host for the sidebar terminal picker. */
export interface TerminalShellOption {
  id: string;
  name: string;
  path: string;
}

export interface TerminalShellsResponse {
  /** True only when the sandbox backend is host (direct run); shells are selectable. */
  direct: boolean;
  shells: TerminalShellOption[];
}

export interface TerminalSessionInfo {
  id: string;
  shellId: string;
  shellName: string;
  backend: string;
  sandboxed: boolean;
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

/** MCP transport: sandboxed local subprocess, or remote Streamable HTTP endpoint. */
export type McpTransport = 'stdio' | 'http';

/** "global" entries are admin-managed and shared; "user" entries are private. */
export type McpScope = 'global' | 'user';

/** One tool discovered from an MCP server (tools/list snapshot entry). */
export interface McpToolInfo {
  name: string;
  description: string;
}

/** Per-tool override; tools absent from the policy map default to enabled. */
export interface McpToolPolicyEntry {
  enabled: boolean;
}

export interface McpServerConfig {
  id: string;
  scope: McpScope;
  ownerId: string | null;
  /** Normalized identifier ([a-z0-9_]); prefixes tool names as mcp__<name>__<tool>. */
  name: string;
  description: string;
  /** Project logo or owner/brand avatar URL. */
  avatarUrl: string;
  transport: McpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  enabled: boolean;
  /** null = enabled for the whole team; a userId = enabled only for that user. */
  enabledFor: string | null;
  toolPolicy: Record<string, McpToolPolicyEntry>;
  verified: boolean;
  toolsCache: McpToolInfo[];
  createdAt: string;
  updatedAt: string;
}

/**
 * API view of an MCP server. env/headers values are emptied for callers who
 * neither own the entry nor are admin; hasSecrets flags that redaction happened.
 */
export interface McpServerView extends McpServerConfig {
  hasSecrets: boolean;
}

/** Result of a connection test: the live tools/list snapshot. */
export interface McpTestResult {
  tools: McpToolInfo[];
}

/** Background connection-test state, polled by the UI (long stdio starts). */
export interface McpTestStatus {
  state: 'idle' | 'running' | 'ok' | 'error';
  /** Human-readable failure reason when state === 'error'. */
  message?: string;
}

/**
 * One credential/argument the user must supply when quick-installing a market
 * MCP server. Values are passed literally (no shell expansion).
 */
export interface McpMarketFieldSpec {
  /** env variable or HTTP header key, e.g. GITHUB_PERSONAL_ACCESS_TOKEN. */
  key: string;
  /** Localized human label. */
  label: string;
  /** Localized help text shown under the input. */
  hint: string;
  /** Example placeholder value. */
  placeholder: string;
  /** Whether the value goes into env (stdio) or a request header (http). */
  in: 'env' | 'header';
  /** Required fields block installation until filled. */
  required: boolean;
  /** Secret fields render a masked input. */
  secret: boolean;
}

/** One curated popular MCP server offered by the "MCP market" tab. */
export interface McpMarketEntry {
  /** Stable catalog id (kebab-case). */
  id: string;
  /** Localized display name. */
  name: string;
  /** Project logo or owner/brand avatar URL. */
  avatarUrl: string | null;
  /** Normalized server name created on install ([a-z0-9_]). */
  serverName: string;
  /** Localized one-line description. */
  description: string;
  /** Primary category key: official | browser | search | dev | data | productivity | cloud. */
  category: string;
  /** Every category key this entry belongs to (an entry may have several). */
  categories: string[];
  transport: McpTransport;
  command: string;
  args: string[];
  url: string;
  /** Credentials/arguments the user fills in the quick-setup dialog. */
  fields: McpMarketFieldSpec[];
  /** Popularity metric (GitHub stars) used for ranking and display. */
  stars: number;
  homepage: string | null;
  tags: string[];
  /** The current user's own server installed from this entry, if any. */
  myServerId: string | null;
}

export interface McpMarketListResponse {
  items: McpMarketEntry[];
  total: number;
  /** 1-based page number that produced `items`. */
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/** One first-level MCP market category (localized name). */
export interface McpMarketCategory {
  key: string;
  name: string;
  /** Number of catalog entries in this category. */
  count: number;
}

export interface McpMarketCategoryListResponse {
  items: McpMarketCategory[];
}

/**
 * A global ("team") MCP server shared by the admin, annotated with the
 * viewer's own user-scope copy that shadows it by name, if any.
 */
export interface McpTeamServerView extends McpServerView {
  myServerId: string | null;
  /** Members with an enabled private copy of this server. */
  installCount: number;
  installers: TeamInstaller[];
}

/** How widely an installed skill is visible. */
export type SkillVisibility = 'private' | 'team';

/** Where an installed skill came from. */
export type SkillSource = 'catalog' | 'custom' | 'skillhub' | 'skills-sh';

/** Remote skill market that supplies the "Skill market" tab. */
export type MarketSource = 'skillhub' | 'skills-sh';

/**
 * One skill offered by the remote market.
 *
 * `ref` is the stable remote identity: `<namespaceHandle>/<slug>` for SkillHub
 * and `<owner>/<repo>/<skillId>` for skills.sh.
 */
export interface MarketSkillSummary {
  source: MarketSource;
  ref: string;
  name: string;
  description: string;
  author: string | null;
  /** Remote popularity counters (not always comparable between sources). */
  installs: number | null;
  /** Download counter when the source reports it (SkillHub). */
  downloads: number | null;
  category: string | null;
  iconUrl: string | null;
  /** Local skill id when the current user already installed this entry. */
  localSkillId: string | null;
}

/** One file bundled with a market skill archive. */
export interface MarketSkillFile {
  path: string;
  /** Uncompressed size in bytes when the source reports it. */
  size: number | null;
  /** UTF-8 text content when the file is previewable, otherwise null. */
  content: string | null;
}

/** One published version of a market skill, newest first. */
export interface MarketSkillVersion {
  version: string;
  changelog: string | null;
  /** ISO publication timestamp when the source reports it. */
  createdAt: string | null;
  latest: boolean;
}

/** Market entry with the full SKILL.md fetched from the remote source. */
export interface MarketSkillDetail extends MarketSkillSummary {
  /** Complete SKILL.md (frontmatter + instructions). */
  content: string;
  /** Markdown instruction body, without the frontmatter. */
  instructions: string;
  tags: string[];
  version: string | null;
  homepage: string | null;
  /** Bundled files when the source exposes them, otherwise null. */
  files: MarketSkillFile[] | null;
  /** Version history when the source exposes it, otherwise null. */
  versions: MarketSkillVersion[] | null;
  /** Favourite (star) counter when the source reports it. */
  stars: number | null;
  /** AI evaluation score out of 5 (SkillHub evaluation report). */
  score: number | null;
  /** Estimated token consumption for the whole skill package. */
  tokenEstimate: number | null;
  /** Whether the author is a verified publisher/organisation. */
  authorVerified: boolean;
}

export interface MarketListResponse {
  /** Market selected for this request (auto: zh → skillhub, en → skills-sh). */
  source: MarketSource;
  items: MarketSkillSummary[];
  /** Total matching entries when the source reports it (otherwise items.length). */
  total: number;
  /** 1-based page number. */
  page: number;
  /** Page size requested for this page. */
  pageSize: number;
}

/** One first-level category exposed by a market source. */
export interface MarketCategory {
  key: string;
  /** Localized display name (Chinese source returns zh/en variants). */
  name: string;
}

export interface MarketCategoryListResponse {
  source: MarketSource;
  items: MarketCategory[];
}

/** One colleague who installed a skill in the team library. */
export interface TeamInstaller {
  id: string;
  name: string;
  avatar: string | null;
}

/** A skill installed by at least one team member, grouped by its origin. */
export interface TeamSkillSummary {
  /** Group key: `skillhub:<ref>`, `skills-sh:<ref>`, `catalog:<id>` or `custom:<skillId>`. */
  key: string;
  name: string;
  /** Remote icon captured at install time, when the source provided one. */
  iconUrl: string | null;
  description: string;
  source: SkillSource;
  /** Remote/catalog identity, or null for user-authored skills. */
  ref: string | null;
  installers: TeamInstaller[];
  installCount: number;
  /** The current user's own copy, if any. */
  mySkillId: string | null;
  updatedAt: string;
}

export interface TeamSkillDetail extends TeamSkillSummary {
  content: string;
  instructions: string;
  tags: string[];
}

/** Built-in marketplace entry. */
export interface SkillCatalogEntry {
  id: string;
  /** Localized display title. */
  name: string;
  /** Localized routing description shown to the model and the user. */
  description: string;
  /** Category id: engineering | docs | research | productivity | data. */
  category: string;
  tags: string[];
  version: string;
  /** Whether the current user already installed this entry. */
  installed: boolean;
}

/**
 * An installed skill as shown in lists.
 *
 * Agents can be enabled for one user only ("personal preset") or published
 * globally so every user of that agent receives the skill.
 */
export interface SkillSummary {
  id: string;
  slug: string;
  name: string;
  /** Remote icon captured at install time, when the source provided one. */
  iconUrl: string | null;
  description: string;
  source: SkillSource;
  catalogId: string | null;
  version: string;
  tags: string[];
  visibility: SkillVisibility;
  ownerId: string;
  ownerName: string;
  /** `mine` when the current user owns it, `shared` when access is granted. */
  scope: 'mine' | 'shared';
  /** Agents this skill is enabled for the current user only (personal preset). */
  agentIds: string[];
  /** Agents this skill is globally published to (affects every user of the agent). */
  publishedAgentIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** Installed skill with instruction body and management data (detail response). */
export interface Skill extends SkillSummary {
  /** Markdown instruction body, without the SKILL.md frontmatter. */
  instructions: string;
  /** Rendered complete SKILL.md (frontmatter + instructions) for preview. */
  content: string;
  /** Users explicitly shared with (owner view only; empty otherwise). */
  sharedUserIds: string[];
  /** Whether the current user may edit/delete/share this skill. */
  canManage: boolean;
  /** Whether the current user may publish this skill to agents globally. */
  canPublish: boolean;
}

/** A colleague selectable when sharing a skill. */
export interface SkillColleague {
  id: string;
  name: string;
  email: string;
  avatar: string | null;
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

export interface KnowledgeCitation {
  id: string;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
  documentId: string;
  documentName: string;
  versionId: string;
  pageIndex: number;
  snippet: string;
}

export interface KnowledgeRetrievalTrace {
  knowledgeBaseIds: string[];
  citations: KnowledgeCitation[];
  durationMs: number;
  model?: string;
  toolRounds?: number;
  usage?: TokenUsage;
}

export interface KnowledgeBaseSummary {
  id: string;
  name: string;
  description: string;
  visibility: 'private' | 'team';
  ownerId: string;
  ownerName?: string;
  enabled: boolean;
  documentCount: number;
  readyDocumentCount: number;
  indexProviderKey?: string | null;
  indexModel?: string | null;
  retrievalProviderKey?: string | null;
  retrievalModel?: string | null;
  sharedWith?: { id: string; name: string; email: string }[];
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeDocumentStatus =
  | 'uploaded'
  | 'queued'
  | 'indexing'
  | 'processing'
  | 'ready'
  | 'failed'
  | 'deleting'
  | 'interrupted';

export const KNOWLEDGE_DOCUMENT_EXTENSIONS = [
  'pdf', 'txt', 'log', 'text', 'md', 'markdown', 'doc', 'docx',
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'jsonl', 'yaml', 'yml', 'toml',
  'xml', 'html', 'htm', 'css', 'scss', 'sass', 'less', 'py', 'pyw', 'rb', 'php',
  'java', 'kt', 'kts', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'cs',
  'fs', 'fsx', 'vb', 'swift', 'm', 'mm', 'scala', 'sh', 'bash', 'zsh', 'fish',
  'ps1', 'bat', 'cmd', 'sql', 'lua', 'r', 'dart', 'ex', 'exs', 'erl', 'hrl',
  'clj', 'cljs', 'cljc', 'edn', 'hs', 'lhs', 'ml', 'mli', 'pl', 'pm', 'groovy',
  'gradle', 'vue', 'svelte', 'astro', 'ipynb',
] as const;

export const KNOWLEDGE_SOURCE_FILENAMES = [
  'Dockerfile', 'Makefile', 'Rakefile', 'Gemfile', 'Procfile', 'Jenkinsfile',
] as const;

export const KNOWLEDGE_DOCUMENT_ACCEPT = [
  ...KNOWLEDGE_DOCUMENT_EXTENSIONS.map((extension) => `.${extension}`),
  ...KNOWLEDGE_SOURCE_FILENAMES,
].join(',');

export interface KnowledgeDocumentSummary {
  id: string;
  knowledgeBaseId: string;
  originalName: string;
  mimeType: string;
  size: number;
  pageCount: number;
  status: KnowledgeDocumentStatus;
  currentVersionId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSearchResult {
  citations: KnowledgeCitation[];
  durationMs: number;
  model?: string;
  toolRounds?: number;
  usage?: TokenUsage;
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
  /**
   * Skills explicitly selected by the user for this turn (composer picker).
   * Agent presets and globally published skills are merged server-side.
   */
  skillIds?: string[];
  /**
   * Agent preset / globally published skills the user unchecked in the composer
   * for this turn. Subtracted from the server-side automatic merge.
   */
  excludedSkillIds?: string[];
  /** Knowledge bases explicitly selected for this turn. */
  knowledgeBaseIds?: string[];
  /** Default/preset knowledge bases disabled for this turn. */
  excludedKnowledgeBaseIds?: string[];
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
  /** Skills that were active for this turn. */
  skills?: { id: string; name: string }[];
  /** PageIndex evidence selected for this turn. */
  knowledge?: KnowledgeRetrievalTrace;
  tools: AgentToolTrace[];
}

export type ChatStreamEvent =
  | {
      type: 'meta';
      conversationId: string;
      agentId: string;
      /** Stable identifier for usage accounting and quota reservations. */
      turnId?: string;
      /** Effective permission for the turn after the deployment cap clamp. */
      permission?: PermissionMode;
    }
  | { type: 'reasoning-delta'; delta: string }
  | {
      type: 'knowledge-retrieval';
      status: 'started' | 'completed' | 'failed';
      knowledgeBaseIds?: string[];
      citationCount?: number;
      durationMs?: number;
      message?: string;
    }
  | { type: 'citations'; citations: KnowledgeCitation[] }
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
    /** Effective permission of the turn (after the deployment cap clamp). */
    permission?: PermissionMode;
  }
  | { type: 'approval-resolved'; approvalId: string; approved: boolean }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'done'; messageId: string; trace?: AgentTurnTrace }
  | { type: 'error'; message: string };

export type ChatWsEvent =
  | { type: 'status'; status: 'started' | 'completed' | 'failed'; conversationId: string; agentId: string }
  | { type: 'knowledge-retrieval'; status: 'started' | 'completed' | 'failed'; knowledgeBaseIds?: string[]; citationCount?: number; durationMs?: number; message?: string }
  | { type: 'citations'; citations: KnowledgeCitation[] }
  | { type: 'text-delta'; delta: string };

export type UsageRangePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export type UsageGroupBy = 'none' | 'day' | 'user' | 'provider' | 'model';

export const USAGE_UNKNOWN_PROVIDER = '__unknown_provider__';
export const USAGE_UNKNOWN_MODEL = '__unknown_model__';

export interface UsageQuery {
  range?: UsageRangePreset;
  from?: string;
  to?: string;
  userId?: string;
  providerKey?: string;
  modelId?: string;
  groupBy?: UsageGroupBy;
}

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  billableTokens: number;
}

export interface UsagePoint {
  date: string;
  totalTokens: number;
}

export interface UsageGroupPoint {
  key: string;
  label: string;
  totalTokens: number;
  points: UsagePoint[];
}

export interface UsageQuotaSummary {
  maxTokens: number | null;
  usedTokens: number;
  remainingTokens: number | null;
  periodStart: string;
}

export interface UsageResponse {
  range: {
    preset: UsageRangePreset;
    from: string;
    to: string;
    timezone: string;
  };
  totals: UsageTotals;
  daily: UsagePoint[];
  hourly: UsagePoint[];
  groups: UsageGroupPoint[];
  quota: UsageQuotaSummary | null;
}

export interface UsageModelOption {
  id: string;
  name: string;
  providerKey: string | null;
}

export interface UsageProviderOption {
  key: string | null;
  name: string;
  models: UsageModelOption[];
}

export interface UsageOptionsResponse {
  users?: Pick<User, 'id' | 'name' | 'email'>[];
  providers: UsageProviderOption[];
}

export interface UsageQuotaEntry {
  user: Pick<User, 'id' | 'name' | 'email' | 'avatar' | 'isAdmin'>;
  maxTokens: number | null;
  usedTokens: number;
  remainingTokens: number | null;
  periodStart: string;
}
