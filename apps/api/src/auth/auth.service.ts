import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from './current-user.decorator';
import type { LoginDto, RegisterDto, UpdateProfileDto } from './dto';

export interface PublicUser extends RequestUser {
  avatar: string | null;
  createdAt: string;
}export interface AuthResult {
  user: PublicUser;
  token: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly i18n: I18nService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException(this.i18n.t('auth.emailRegistered'));
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const isFirstUser =
      (await this.prisma.user.count()) === 0;
    const user = await this.prisma.user.create({
      data: { email: dto.email, name: dto.name, passwordHash, isAdmin: isFirstUser },
    });
    const token = await this.createSession(user.id);
    return { user: this.toPublic(user), token };
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    const valid = user && (await bcrypt.compare(dto.password, user.passwordHash));
    if (!user || !valid) {
      throw new UnauthorizedException(this.i18n.t('auth.invalidCredentials'));
    }
    const token = await this.createSession(user.id);
    return { user: this.toPublic(user), token };
  }

  async resolveToken(token: string): Promise<RequestUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.hashToken(token) },
      include: { user: true },
    });
    if (!session || session.expiresAt.getTime() < Date.now()) {
      return null;
    }
    return this.toPublic(session.user);
  }

  async logout(token: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { tokenHash: this.hashToken(token) },
    });
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException(this.i18n.t('auth.userNotFound'));
    }
    return this.toPublic(user);
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<PublicUser> {
    if (dto.email) {
      const existing = await this.prisma.user.findUnique({
        where: { email: dto.email },
      });
      if (existing && existing.id !== userId) {
        throw new ConflictException(this.i18n.t('auth.emailRegistered'));
      }
    }
    const data: {
      name?: string;
      email?: string;
      passwordHash?: string;
      avatar?: string | null;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.password !== undefined) {
      data.passwordHash = await bcrypt.hash(dto.password, 10);
    }
    if (dto.avatar !== undefined) {
      data.avatar = dto.avatar === '' ? null : dto.avatar;
    }
    const user = await this.prisma.user.update({ where: { id: userId }, data });
    return this.toPublic(user);
  }

  private async createSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + this.sessionTtlMs);
    await this.prisma.session.create({
      data: { tokenHash: this.hashToken(token), userId, expiresAt },
    });
    return token;
  }

  /** Session lifetime; the browser cookie must match it to survive restarts. */
  get sessionTtlMs(): number {
    const ttlDays = Number(this.config.get<string>('SESSION_TTL_DAYS') ?? 30);
    return ttlDays * 24 * 60 * 60 * 1000;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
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
