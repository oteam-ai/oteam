import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '../prisma/client';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import { usageMonthBounds } from './usage-range';

const RESERVATION_TTL_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class QuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async reserveTurn(userId: string, turnKey: string): Promise<void> {
    const now = new Date();
    const { periodStart, periodEnd } = usageMonthBounds(now);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.usageReservation.deleteMany({
          where: { userId, expiresAt: { lte: now } },
        });
        const quota = await tx.userTokenQuota.findUnique({ where: { userId } });
        if (quota?.maxTokens === null || quota === null) return;
        const used = await tx.usageRecord.aggregate({
          where: {
            userId,
            source: 'live',
            billable: true,
            kind: { in: ['turn', 'title'] },
            occurredAt: { gte: periodStart, lt: periodEnd },
          },
          _sum: { totalTokens: true },
        });
        const usedTokens = used._sum.totalTokens ?? 0;
        if (usedTokens >= quota.maxTokens) {
          throw new ForbiddenException(this.i18n.t('usage.quotaExceeded'));
        }
        const active = await tx.usageReservation.findUnique({ where: { userId } });
        if (active !== null) {
          throw new ConflictException(this.i18n.t('usage.turnInProgress'));
        }
        await tx.usageReservation.create({
          data: {
            userId,
            turnKey,
            periodStart,
            expiresAt: new Date(now.getTime() + RESERVATION_TTL_MS),
          },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof ConflictException) {
        throw error;
      }
      throw new ConflictException(this.i18n.t('usage.reservationFailed'));
    }
  }

  async releaseTurn(userId: string, turnKey: string): Promise<void> {
    await this.prisma.usageReservation.deleteMany({ where: { userId, turnKey } });
  }
}
