import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { TokenUsage } from '@oteam/shared';
import { PrismaService } from '../prisma/prisma.service';
import {
  historicalUsageRecordKey,
  parseHistoricalTimestamp,
  sanitizeUsage,
  type UsageSelectionSnapshot,
} from './usage-utils';

@Injectable()
export class UsageService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.backfillLast90Days();
    } catch (error) {
      console.warn(
        '[usage] historical backfill failed:',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async recordUsage(input: {
    recordKey: string;
    userId: string;
    conversationId?: string;
    assistantMessageId?: string;
    kind: 'turn' | 'title' | 'backfill';
    source: 'live' | 'backfill';
    billable: boolean;
    status: 'running' | 'completed' | 'failed' | 'aborted';
    occurredAt?: Date;
    selection?: UsageSelectionSnapshot | null;
    usage?: Partial<TokenUsage> | null;
  }): Promise<void> {
    const usage = sanitizeUsage(input.usage);
    if (usage.totalTokens === 0) return;
    const data = {
      userId: input.userId,
      conversationId: input.conversationId ?? null,
      assistantMessageId: input.assistantMessageId ?? null,
      kind: input.kind,
      source: input.source,
      billable: input.billable,
      status: input.status,
      occurredAt: input.occurredAt ?? new Date(),
      providerKey: input.selection?.providerKey ?? null,
      providerName: input.selection?.providerName ?? null,
      modelId: input.selection?.modelId ?? null,
      modelName: input.selection?.modelName ?? null,
      ...usage,
    };
    await this.prisma.usageRecord.upsert({
      where: { recordKey: input.recordKey },
      create: { recordKey: input.recordKey, ...data },
      update: data,
    });
  }

  async recordTurnUsage(input: {
    turnKey: string;
    userId: string;
    conversationId: string;
    assistantMessageId?: string;
    status: 'running' | 'completed' | 'failed' | 'aborted';
    selection?: UsageSelectionSnapshot | null;
    usage?: Partial<TokenUsage> | null;
  }): Promise<void> {
    await this.recordUsage({
      recordKey: `turn:${input.turnKey}`,
      userId: input.userId,
      conversationId: input.conversationId,
      assistantMessageId: input.assistantMessageId,
      kind: 'turn',
      source: 'live',
      billable: true,
      status: input.status,
      selection: input.selection,
      usage: input.usage,
    });
  }

  async recordTitleUsage(input: {
    conversationId: string;
    userId: string;
    selection: UsageSelectionSnapshot;
    usage?: Partial<TokenUsage> | null;
  }): Promise<void> {
    await this.recordUsage({
      recordKey: `title:${input.conversationId}`,
      userId: input.userId,
      conversationId: input.conversationId,
      kind: 'title',
      source: 'live',
      billable: true,
      status: 'completed',
      selection: input.selection,
      usage: input.usage,
    });
  }

  async backfillLast90Days(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 89 * 24 * 60 * 60 * 1000);
    cutoff.setUTCHours(0, 0, 0, 0);
    const messages = await this.prisma.message.findMany({
      where: {
        role: 'assistant',
        trace: { not: null },
      },
      select: {
        id: true,
        conversationId: true,
        trace: true,
        createdAt: true,
        conversation: { select: { userId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    let count = 0;
    for (const message of messages) {
      if (message.trace === null) continue;
      const occurredAt = parseHistoricalTimestamp(message.createdAt);
      if (occurredAt === null || occurredAt < cutoff || occurredAt > now) continue;
      try {
        const trace = JSON.parse(message.trace) as { usage?: Partial<TokenUsage> };
        const usage = sanitizeUsage(trace.usage);
        if (usage.totalTokens === 0) continue;
        await this.recordUsage({
          recordKey: historicalUsageRecordKey(message.conversation.userId, message.trace),
          userId: message.conversation.userId,
          conversationId: message.conversationId,
          assistantMessageId: message.id,
          kind: 'backfill',
          source: 'backfill',
          billable: false,
          status: 'completed',
          occurredAt,
          usage,
        });
        count += 1;
      } catch {
        // A malformed historical trace is skipped without blocking other records.
      }
    }
    return count;
  }
}
