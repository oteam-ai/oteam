import { Injectable } from '@nestjs/common';
import type { ChatRequest, ChatStreamEvent, ModelDefinition } from '@oteam/shared';
import type {
  AgentModelSelection,
  AgentRunContext,
} from '../agents/adapters/agent-adapter';
import { AgentGateway } from '../agents/gateway/agent-gateway';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChatGateway } from './chat.gateway';
import { applyTraceEvent, createTurnTrace } from './trace';

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: AgentGateway,
    private readonly i18n: I18nService,
    private readonly gateway: ChatGateway,
  ) {}

  async *stream(
    dto: ChatRequest,
    userId: string,
  ): AsyncGenerator<ChatStreamEvent> {
    const agent = await this.prisma.agent.findUnique({
      where: { id: dto.agentId },
    });
    if (!agent || !agent.enabled) {
      yield {
        type: 'error',
        message: this.i18n.t('agent.notFoundOrDisabled'),
      };
      return;
    }

    const conversation = await this.ensureConversation(userId, dto);
    await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        role: 'user',
        content: dto.message,
      },
    });

    const model = await this.resolveModel(dto.model);

    let config: Record<string, unknown> = {};
    try {
      config = JSON.parse(agent.config) as Record<string, unknown>;
    } catch {
      config = {};
    }
    // A conversation that belongs to a workspace always runs inside the
    // workspace directory, overriding an agent-level `cwd` but keeping every
    // other agent config key.
    if (conversation.workspace?.path) {
      config = { ...config, cwd: conversation.workspace.path };
    }

    const context: AgentRunContext = {
      agentId: agent.id,
      agentSlug: agent.slug,
      conversationId: conversation.id,
      message: dto.message,
      history: dto.history ?? [],
      config,
      model,
      permission: dto.permission,
    };

    yield {
      type: 'meta',
      conversationId: conversation.id,
      agentId: agent.id,
    };
    this.gateway.emit(conversation.id, {
      type: 'status',
      status: 'started',
      conversationId: conversation.id,
      agentId: agent.id,
    });

    const stream = this.agents.run(
      { id: agent.id, slug: agent.slug, adapter: agent.adapter, config },
      context,
    );
    let buffer = '';
    const startedAt = Date.now();
    let trace = createTurnTrace(startedAt);

    try {
      for await (const event of stream) {
        // Fold every event into the turn trace. `done` only finishes the trace
        // here; the persisted message id is attached when the stream ends.
        trace = applyTraceEvent(trace, event, Date.now());

        if (event.type === 'done') continue;

        if (event.type === 'text-delta') {
          buffer += event.delta;
        } else if (event.type === 'error') {
          yield event;
          this.gateway.emit(conversation.id, {
            type: 'status',
            status: 'failed',
            conversationId: conversation.id,
            agentId: agent.id,
          });
          return;
        }

        // Forward everything else (reasoning-delta, tool-call, tool-result,
        // text-delta) to the SSE consumer as it happens.
        yield event;
        if (event.type === 'text-delta') {
          this.gateway.emit(conversation.id, event);
        }
      }

      // Defensive: adapters normally end with `done`, but never persist an
      // unfinished trace if one does not.
      if (trace.finishedAt === undefined) {
        trace = applyTraceEvent(
          trace,
          { type: 'done', messageId: '' },
          Date.now(),
        );
      }

      const message = await this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: 'assistant',
          content: buffer,
          trace: JSON.stringify(trace),
        },
      });
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { updatedAt: new Date() },
      });
      yield { type: 'done', messageId: message.id, trace };
      this.gateway.emit(conversation.id, {
        type: 'status',
        status: 'completed',
        conversationId: conversation.id,
        agentId: agent.id,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message };
      this.gateway.emit(conversation.id, {
        type: 'status',
        status: 'failed',
        conversationId: conversation.id,
        agentId: agent.id,
      });
    }
  }

  private async ensureConversation(userId: string, dto: ChatRequest) {
    const include = {
      workspace: { select: { id: true, name: true, path: true } },
    } as const;

    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId },
        include,
      });
      // An existing conversation keeps its workspace (if any).
      if (existing) return existing;
    }

    // Only a workspace that belongs to the user may be attached on creation.
    let workspaceId: string | null = null;
    if (dto.workspaceId) {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: dto.workspaceId, userId },
        select: { id: true },
      });
      workspaceId = workspace?.id ?? null;
    }

    return this.prisma.conversation.create({
      data: {
        userId,
        agentId: dto.agentId,
        workspaceId,
        title:
          dto.message
            .replace(/<file\b[^>]*\/>/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60) || this.i18n.t('common.newChat'),
      },
      include,
    });
  }

  /**
   * Resolves a `providerKey/modelId` selection against the system-wide
   * provider configuration. Returns undefined (agent default model) when
   * the selection is absent, malformed, or no longer configured.
   */
  private async resolveModel(
    selection?: string,
  ): Promise<AgentModelSelection | undefined> {
    if (!selection) return undefined;
    const slash = selection.indexOf('/');
    if (slash <= 0) return undefined;
    const providerKey = selection.slice(0, slash);
    const modelId = selection.slice(slash + 1);
    if (!modelId) return undefined;

    const provider = await this.prisma.modelProvider.findFirst({
      where: { key: providerKey },
    });
    if (!provider || !provider.enabled || !provider.baseUrl || !provider.apiKey) {
      return undefined;
    }

    let models: ModelDefinition[] = [];
    try {
      models = JSON.parse(provider.models) as ModelDefinition[];
    } catch {
      models = [];
    }
    if (
      models.length > 0 &&
      !models.some((model) => model.id === modelId || model.name === modelId)
    ) {
      return undefined;
    }

    return {
      providerKey,
      modelId,
      name: provider.name || providerKey,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      protocol: provider.protocol,
      models,
    };
  }
}
