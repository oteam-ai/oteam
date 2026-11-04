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
