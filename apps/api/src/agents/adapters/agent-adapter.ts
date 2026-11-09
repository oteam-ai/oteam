import type { ChatStreamEvent, ModelDefinition, PermissionMode } from '@oteam/shared';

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

export interface AgentRunContext {
  agentId: string;
  agentSlug: string;
  conversationId: string;
  message: string;
  history: { role: string; content: string }[];
  config: Record<string, unknown>;
  model?: AgentModelSelection;
  /** Permission chosen in the composer for this turn. */
  permission?: PermissionMode;
  /** Skills enabled for this turn (composer picks, presets, global publishes). */
  skills?: AgentSkillRef[];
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
