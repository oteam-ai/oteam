import type { ChatStreamEvent, KnowledgeCitation, ModelDefinition, PermissionMode } from '@oteam/shared';

/** A provider-configured model selected by the user for one chat turn. */
export interface AgentModelSelection {
  providerKey: string;
  modelId: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  protocol: string;
  models: ModelDefinition[];
}

/** One skill activated for a chat turn. */
export interface AgentSkillRef {
  id: string;
  name: string;
  description: string;
  /** Absolute skill directory containing SKILL.md. */
  dir: string;
  /** Generated SKILL.md content (frontmatter + instructions). */
  content: string;
}

/** Server-authorized PageIndex evidence available for one turn. */
export interface AgentKnowledgeContext {
  retrievalAttempted: boolean;
  evidence: KnowledgeCitation[];
}

export interface AgentRunContext {
  agentId: string;
  agentSlug: string;
  conversationId: string;
  message: string;
  history: { role: string; content: string }[];
  config: Record<string, unknown>;
  model?: AgentModelSelection;
  /** Permission chosen in the composer for this turn (already clamped). */
  permission?: PermissionMode;
  /** Skills enabled for this turn (composer picks, presets, global publishes). */
  skills?: AgentSkillRef[];
  /** Authorized knowledge evidence; empty after retrieval means no supported answer. */
  knowledge?: AgentKnowledgeContext;
  /** Owning user; adapters must never trust config for identity or paths. */
  userId: string;
  isAdmin: boolean;
  /** Canonical (realpath) user home directory, the sandbox mount root. */
  userHome: string;
  /** Working directory for the turn: workspacePath when set, else userHome. */
  cwd: string;
  /** Verified workspace directory inside userHome, when one is attached. */
  workspacePath?: string;
  /** Aborted when the client disconnects (stop button); adapters must tear down. */
  signal?: AbortSignal;
}

/**
 * Transport-agnostic agent contract. Each integration (CLI, HTTP, MCP, ...)
 * implements this interface and yields stream events. A well-behaved adapter
 * emits `text-delta`/`tool-call` events and finishes with a single `done`.
 */
export interface AgentAdapter {
  readonly kind: string;
  run(context: AgentRunContext): AsyncGenerator<ChatStreamEvent>;
}
