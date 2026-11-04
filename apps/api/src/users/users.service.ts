import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import type { PublicUser } from '../auth/auth.service';
import type { UpdateUserDto } from './dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async list(): Promise<PublicUser[]> {
    const users = await this.prisma.user.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return users.map((user) => this.toPublic(user));
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateUserDto,
  ): Promise<PublicUser> {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) {
      throw new NotFoundException(this.i18n.t('auth.userNotFound'));
    }
    if (id === actorId && dto.isAdmin !== undefined) {
      throw new ForbiddenException(this.i18n.t('users.selfAdminChange'));
    }
    const user = await this.prisma.user.update({
      where: { id },
      data: { ...(dto.isAdmin !== undefined ? { isAdmin: dto.isAdmin } : {}) },
    });
    return this.toPublic(user);
  }

  private toPublic(user: {
    id: string;
    email: string;
    name: string;
    avatar: string | null;
    isAdmin: boolean;
    createdAt: Date;
  }): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar: user.avatar,
      isAdmin: user.isAdmin,
      createdAt: user.createdAt.toISOString(),
    };
  }
}
