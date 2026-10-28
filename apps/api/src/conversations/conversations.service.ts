import { Injectable, NotFoundException } from '@nestjs/common';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async list(userId: string) {
    return this.prisma.conversation.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      include: {
        agent: { select: { id: true, slug: true, name: true } },
      },
    });
  }

  async get(userId: string, id: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, userId },
      include: {
        agent: true,
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!conversation) {
      throw new NotFoundException(this.i18n.t('conversation.notFound'));
    }
    return conversation;
  }

  async create(userId: string, agentId?: string, title?: string) {
    return this.prisma.conversation.create({
      data: {
        userId,
        agentId: agentId ?? null,
        title: title ?? this.i18n.t('common.newChat'),
      },
    });
  }
}
