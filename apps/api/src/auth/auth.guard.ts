import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { I18nService } from '../i18n/i18n.service';
import { AuthService } from './auth.service';
import type { RequestUser } from './current-user.decorator';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly authService: AuthService,
    private readonly i18n: I18nService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: RequestUser }>();
    const token = this.extractToken(request);
    if (!token) {
      throw new UnauthorizedException(this.i18n.t('auth.missingToken'));
    }
    const user = await this.authService.resolveToken(token);
    if (!user) {
      throw new UnauthorizedException(this.i18n.t('auth.invalidToken'));
    }
    request.user = user;
    return true;
  }

  private extractToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      return header.slice('Bearer '.length);
    }
    const cookies = request.cookies as Record<string, string> | undefined;
    return cookies?.['oteam_session'] ?? null;
  }
}
