import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../prisma/client';
import { USAGE_UNKNOWN_MODEL, USAGE_UNKNOWN_PROVIDER } from '@oteam/shared';
import type {
  UsageGroupBy,
  UsageGroupPoint,
  UsageOptionsResponse,
  UsagePoint,
  UsageQuotaEntry,
  UsageQuery,
  UsageRangePreset,
  UsageResponse,
  UsageTotals,
} from '@oteam/shared';
import {
  isUsageRangePreset,
  resolveUsageRange,
  usageDateKey,
  usageHourKey,
  usageMonthBounds,
} from './usage-range';

interface UsageActor {
  id: string;
  isAdmin: boolean;
}

@Injectable()
export class UsageQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async query(actor: UsageActor, input: UsageQuery): Promise<UsageResponse> {
    const preset = isUsageRangePreset(input.range) ? input.range : 'last7';
    let range;
    try {
      range = resolveUsageRange(preset, input.from, input.to);
    } catch {
      throw new BadRequestException(this.i18n.t('usage.invalidRange'));
    }
    const userId = actor.isAdmin ? input.userId : actor.id;
    const where: Prisma.UsageRecordWhereInput = {
      occurredAt: { gte: range.from, lt: range.to },
      ...(userId ? { userId } : {}),
      ...(input.providerKey !== undefined
        ? input.providerKey === USAGE_UNKNOWN_PROVIDER
          ? { providerKey: null }
          : { providerKey: input.providerKey }
        : {}),
      ...(input.modelId !== undefined
        ? input.modelId === USAGE_UNKNOWN_MODEL
          ? { modelId: null }
          : { modelId: input.modelId }
        : {}),
    };
    const records = await this.prisma.usageRecord.findMany({
      where,
      select: {
        occurredAt: true,
        userId: true,
        providerKey: true,
        providerName: true,
        modelId: true,
        modelName: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        totalTokens: true,
        billable: true,
        source: true,
        user: { select: { name: true, email: true } },
      },
    });

    const totals: UsageTotals = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
      billableTokens: 0,
    };
    const daily = new Map<string, number>(
      range.dates.map((date) => [date, 0]),
    );
    const hourly = range.preset === 'today' || range.preset === 'yesterday'
      ? Array.from({ length: 24 }, (_, hour) =>
          `${range.dates[0]}T${String(hour).padStart(2, '0')}:00`)
      : [];
    const buckets = hourly.length > 0 ? hourly : range.dates;
    const series = new Map<string, number>(buckets.map((bucket) => [bucket, 0]));
    const groupBy = normalizeGroupBy(input.groupBy);
    const groups = new Map<string, UsageGroupPoint>();
    for (const record of records) {
      totals.inputTokens += record.inputTokens;
      totals.outputTokens += record.outputTokens;
      totals.cacheReadTokens += record.cacheReadTokens;
      totals.totalTokens += record.totalTokens;
      if (record.billable && record.source === 'live') {
        totals.billableTokens += record.totalTokens;
      }
      const date = usageDateKey(record.occurredAt, range.timezone);
      const bucket = hourly.length > 0 ? usageHourKey(record.occurredAt, range.timezone) : date;
      daily.set(date, (daily.get(date) ?? 0) + record.totalTokens);
      series.set(bucket, (series.get(bucket) ?? 0) + record.totalTokens);
      if (groupBy === 'none') continue;
      const { key, label } = this.groupIdentity(groupBy, record);
      let group = groups.get(key);
      if (group === undefined) {
        group = {
          key,
          label,
          totalTokens: 0,
          points: buckets.map((bucket) => ({ date: bucket, totalTokens: 0 })),
        };
        const pointIndex = new Map(group.points.map((point, index) => [point.date, index]));
        Object.defineProperty(group, '__pointIndex', { value: pointIndex, enumerable: false });
        groups.set(key, group);
      }
      const pointIndex = (group as UsageGroupPoint & { __pointIndex: Map<string, number> }).__pointIndex;
      const point = group.points[pointIndex.get(bucket) ?? 0];
      if (point !== undefined) point.totalTokens += record.totalTokens;
      group.totalTokens += record.totalTokens;
    }

    const quota = actor.isAdmin && userId === undefined
      ? null
      : await this.quotaSummary(userId ?? actor.id);
    return {
      range: {
        preset: range.preset,
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        timezone: range.timezone,
      },
      totals,
      daily: range.dates.map((date) => ({ date, totalTokens: daily.get(date) ?? 0 })),
      hourly: hourly.map((hour) => ({ date: hour, totalTokens: series.get(hour) ?? 0 })),
      groups: [...groups.values()].sort((a, b) => b.totalTokens - a.totalTokens),
      quota,
    };
  }

  async options(actor: UsageActor): Promise<UsageOptionsResponse> {
    const where: Prisma.UsageRecordWhereInput = actor.isAdmin ? {} : { userId: actor.id };
    const [users, records] = await Promise.all([
      actor.isAdmin
        ? this.prisma.user.findMany({
            select: { id: true, name: true, email: true },
            orderBy: { createdAt: 'asc' },
          })
        : Promise.resolve([]),
      this.prisma.usageRecord.findMany({
        where,
        select: { providerKey: true, providerName: true, modelId: true, modelName: true },
      }),
    ]);
    const providers = new Map<string, UsageOptionsResponse['providers'][number]>();
    for (const record of records) {
      const providerKey = record.providerKey;
      const providerMapKey = providerKey ?? '__unknown__';
      let provider = providers.get(providerMapKey);
      if (provider === undefined) {
        provider = {
          key: providerKey,
          name: record.providerName ?? this.i18n.t('usage.unknownProvider'),
          models: [],
        };
        providers.set(providerMapKey, provider);
      }
      if (record.modelId !== null && !provider.models.some((model) => model.id === record.modelId)) {
        provider.models.push({
          id: record.modelId,
          name: record.modelName ?? record.modelId,
          providerKey,
        });
      }
    }
    return {
      ...(actor.isAdmin ? { users } : {}),
      providers: [...providers.values()]
        .map((provider) => ({
          ...provider,
          models: provider.models.sort((a, b) => a.name.localeCompare(b.name)),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async quotas(actor: RequestUser): Promise<UsageQuotaEntry[]> {
    this.requireAdmin(actor);
    const { periodStart, periodEnd } = usageMonthBounds();
    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        tokenQuota: true,
        usageRecords: {
          where: {
            source: 'live',
            billable: true,
            kind: { in: ['turn', 'title'] },
            occurredAt: { gte: periodStart, lt: periodEnd },
          },
          select: { totalTokens: true },
        },
      },
    });
    return users.map((user) => {
      const maxTokens = user.tokenQuota?.maxTokens ?? null;
      const usedTokens = user.usageRecords.reduce((sum, record) => sum + record.totalTokens, 0);
      return {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          avatar: user.avatar,
          isAdmin: user.isAdmin,
        },
        maxTokens,
        usedTokens,
        remainingTokens: maxTokens === null ? null : Math.max(0, maxTokens - usedTokens),
        periodStart: periodStart.toISOString(),
      };
    });
  }

  async setQuota(actor: RequestUser, userId: string, maxTokens: number | null): Promise<UsageQuotaEntry> {
    this.requireAdmin(actor);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null) throw new NotFoundException(this.i18n.t('usage.userNotFound'));
    await this.prisma.userTokenQuota.upsert({
      where: { userId },
      create: { userId, maxTokens },
      update: { maxTokens },
    });
    const entries = await this.quotas(actor);
    const entry = entries.find((item) => item.user.id === userId);
    if (entry === undefined) throw new NotFoundException(this.i18n.t('usage.userNotFound'));
    return entry;
  }

  private async quotaSummary(userId: string) {
    const { periodStart, periodEnd } = usageMonthBounds();
    const [quota, aggregate] = await Promise.all([
      this.prisma.userTokenQuota.findUnique({ where: { userId } }),
      this.prisma.usageRecord.aggregate({
        where: {
          userId,
          source: 'live',
          billable: true,
          kind: { in: ['turn', 'title'] },
          occurredAt: { gte: periodStart, lt: periodEnd },
        },
        _sum: { totalTokens: true },
      }),
    ]);
    const maxTokens = quota?.maxTokens ?? null;
    const usedTokens = aggregate._sum.totalTokens ?? 0;
    return {
      maxTokens,
      usedTokens,
      remainingTokens: maxTokens === null ? null : Math.max(0, maxTokens - usedTokens),
      periodStart: periodStart.toISOString(),
    };
  }

  private groupIdentity(
    groupBy: Exclude<UsageGroupBy, 'none'>,
    record: {
      userId: string;
      user: { name: string; email: string };
      providerKey: string | null;
      providerName: string | null;
      modelId: string | null;
      modelName: string | null;
    },
  ): { key: string; label: string } {
    if (groupBy === 'user') {
      return { key: record.userId, label: record.user.name || record.user.email };
    }
    if (groupBy === 'provider') {
      return {
        key: record.providerKey ?? '__unknown__',
        label: record.providerName ?? this.i18n.t('usage.unknownProvider'),
      };
    }
    return {
      key: record.modelId === null
        ? '__unknown__'
        : `${record.providerKey ?? '__unknown__'}\u0000${record.modelId}`,
      label: record.modelName ?? this.i18n.t('usage.unknownModel'),
    };
  }

  private requireAdmin(actor: UsageActor): void {
    if (!actor.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
  }
}

function normalizeGroupBy(value: UsageGroupBy | undefined): UsageGroupBy {
  return value === 'user' || value === 'provider' || value === 'model' ? value : 'none';
}

export function usagePreset(value: string | undefined): UsageRangePreset {
  return isUsageRangePreset(value) ? value : 'last7';
}

export function emptyUsagePoint(date: string): UsagePoint {
  return { date, totalTokens: 0 };
}
