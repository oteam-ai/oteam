import { Injectable } from '@nestjs/common';
import type { ChatStreamEvent } from '@oteam/shared';
import { I18nService } from '../../i18n/i18n.service';
import type { AgentAdapter, AgentRunContext } from '../adapters/agent-adapter';
import { AgentAdapterRegistry } from '../adapters/registry';

export interface AgentDescriptor {
  id: string;
  slug: string;
  adapter: string;
  config: Record<string, unknown>;
}

/**
 * Connection layer between the Web UI and individual agent SDKs/CLIs.
 *
 * The gateway governs unified adaptation: it resolves an agent descriptor to a
 * concrete {@link AgentAdapter} and exposes a single, transport-agnostic event
 * stream to callers. Web-facing services depend on this gateway rather than on
 * the adapter registry directly.
 */
@Injectable()
export class AgentGateway {
  constructor(
    private readonly adapters: AgentAdapterRegistry,
    private readonly i18n: I18nService,
  ) {}

  /** Adapter kinds currently registered in the gateway. */
  listKinds(): string[] {
    return this.adapters.listKinds();
  }

  /**
   * Run one agent turn. Yields normalized `ChatStreamEvent`s until the adapter
   * emits `done` or `error`.
   */
  run(
    agent: AgentDescriptor,
    context: AgentRunContext,
  ): AsyncGenerator<ChatStreamEvent> {
    const adapter = this.adapters.get(agent.adapter);
    return this.guard(adapter, context);
  }

  private async *guard(
    adapter: AgentAdapter,
    context: AgentRunContext,
  ): AsyncGenerator<ChatStreamEvent> {
    try {
      yield* adapter.run(context);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      yield {
        type: 'error',
        message: this.i18n.t('gateway.failed', { message }),
      };
    }
  }
}
