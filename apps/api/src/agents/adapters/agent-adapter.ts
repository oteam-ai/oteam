import type { ChatStreamEvent } from '@oteam/shared';

export interface AgentRunContext {
  agentId: string;
  agentSlug: string;
  conversationId: string;
  message: string;
  history: { role: string; content: string }[];
  config: Record<string, unknown>;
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
