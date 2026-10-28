import { Injectable } from '@nestjs/common';
import type { ChatRequest, ChatStreamEvent } from '@oteam/shared';
import type { AgentRunContext } from '../agents/adapters/agent-adapter';
import { AgentGateway } from '../agents/gateway/agent-gateway';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChatGateway } from './chat.gateway';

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

    let config: Record<string, unknown> = {};
    try {
      config = JSON.parse(agent.config) as Record<string, unknown>;
    } catch {
      config = {};
    }

    const context: AgentRunContext = {
      agentId: agent.id,
      agentSlug: agent.slug,
      conversationId: conversation.id,
      message: dto.message,
      history: dto.history ?? [],
      config,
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

    try {
      for await (const event of stream) {
        if (event.type === 'text-delta') {
          buffer += event.delta;
          yield event;
          this.gateway.emit(conversation.id, event);
        } else if (event.type === 'tool-call') {
          yield event;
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
        // `done` falls through so the assistant message is persisted below.
      }

      const message = await this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: 'assistant',
          content: buffer,
        },
      });
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { updatedAt: new Date() },
      });
      yield { type: 'done', messageId: message.id };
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
    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId },
      });
      if (existing) return existing;
    }
    return this.prisma.conversation.create({
      data: {
        userId,
        agentId: dto.agentId,
        title: dto.message.slice(0, 60) || this.i18n.t('common.newChat'),
      },
    });
  }
}
