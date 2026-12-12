import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../prisma/client';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ArchivedFilter, ConversationSort } from './dto';

export interface ListConversationsQuery {
  archived?: ArchivedFilter;
  sort?: ConversationSort;
  q?: string;
}

export interface UpdateConversationData {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
  workspaceId?: string | null;
}

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  /**
   * Sidebar list. Supports archived filtering (`hidden` by default), title
   * search, and `updated` / `manual` ordering. Pinned conversations always
   * sort first.
   */
  async list(userId: string, query: ListConversationsQuery = {}) {
    const archived = query.archived ?? 'hidden';
    const sort = query.sort ?? 'updated';
    const q = query.q?.trim();

    const where: Prisma.ConversationWhereInput = { userId };
    if (archived === 'hidden') {
      where.archived = false;
    } else if (archived === 'only') {
      where.archived = true;
    }

    if (q) {
      // Prisma's `contains` maps to SQLite LIKE, which is case-insensitive for
      // ASCII without an explicit mode (SQLite has no `mode: 'insensitive'`).
      where.title = { contains: q };
    }

    const orderBy: Prisma.ConversationOrderByWithRelationInput[] = [
      { pinned: 'desc' },
    ];
    if (sort === 'manual') {
      orderBy.push({ manualOrder: 'asc' });
    }
    orderBy.push({ updatedAt: 'desc' });

    return this.prisma.conversation.findMany({
      where,
      orderBy,
      include: {
        agent: { select: { id: true, slug: true, name: true } },
        workspace: { select: { id: true, name: true, path: true } },
      },
    });
  }

  async get(userId: string, id: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, userId },
      include: {
        agent: true,
        workspace: { select: { id: true, name: true, path: true } },
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!conversation) {
      throw new NotFoundException(this.i18n.t('conversation.notFound'));
    }
    return conversation;
  }

  async create(
    userId: string,
    agentId?: string,
    title?: string,
    workspaceId?: string,
  ) {
    // Only a workspace owned by the caller may be attached.
    let ownedWorkspaceId: string | null = null;
    if (workspaceId !== undefined) {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: workspaceId, userId },
        select: { id: true },
      });
      if (!workspace) {
        throw new BadRequestException(this.i18n.t('workspace.notFound'));
      }
      ownedWorkspaceId = workspace.id;
    }
    return this.prisma.conversation.create({
      data: {
        userId,
        agentId: agentId ?? null,
        workspaceId: ownedWorkspaceId,
        title: title ?? this.i18n.t('common.newChat'),
      },
      include: { workspace: { select: { id: true, name: true, path: true } } },
    });
  }

  async update(userId: string, id: string, data: UpdateConversationData) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, userId },
    });
    if (!conversation) {
      throw new NotFoundException(this.i18n.t('conversation.notFound'));
    }

    const fields: UpdateConversationData = {};
    if (data.title !== undefined) fields.title = data.title;
    if (data.pinned !== undefined) fields.pinned = data.pinned;
    if (data.archived !== undefined) fields.archived = data.archived;
    if (data.workspaceId !== undefined) {
      if (data.workspaceId === null) {
        fields.workspaceId = null;
      } else {
        const workspace = await this.prisma.workspace.findFirst({
          where: { id: data.workspaceId, userId },
        });
        if (!workspace) {
          throw new BadRequestException(this.i18n.t('workspace.notFound'));
        }
        fields.workspaceId = workspace.id;
      }
    }
    if (Object.keys(fields).length === 0) {
      throw new BadRequestException('no fields to update');
    }

    return this.prisma.conversation.update({
      where: { id: conversation.id },
      data: fields,
    });
  }

  /**
   * Persists the sidebar's manual order: verifies every id belongs to the user,
   * then assigns `manualOrder = index` inside one transaction.
   */
  async reorder(userId: string, ids: string[]): Promise<{ ok: true }> {
    const uniqueIds = [...new Set(ids)];
    const owned = await this.prisma.conversation.findMany({
      where: { userId, id: { in: uniqueIds } },
      select: { id: true },
    });
    if (owned.length !== uniqueIds.length) {
      throw new BadRequestException(this.i18n.t('workspace.reorderInvalidIds'));
    }

    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.conversation.update({
          where: { id },
          data: { manualOrder: index },
        }),
      ),
    );
    return { ok: true };
  }

  async fork(userId: string, id: string) {
    const original = await this.prisma.conversation.findFirst({
      where: { id, userId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!original) {
      throw new NotFoundException(this.i18n.t('conversation.notFound'));
    }

    const forked = await this.prisma.conversation.create({
      data: {
        userId,
        agentId: original.agentId,
        workspaceId: original.workspaceId,
        title: this.i18n.t('conversation.forkedTitle', {
          title: original.title,
        }),
        messages: original.messages.length
          ? {
              create: original.messages.map((message) => ({
                role: message.role,
                content: message.content,
                trace: message.trace,
                createdAt: message.createdAt,
              })),
            }
          : undefined,
      },
    });

    return this.get(userId, forked.id);
  }
}
