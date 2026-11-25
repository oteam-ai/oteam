import { Body, Controller, ForbiddenException, Get, Put, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { SandboxSettingsService } from './sandbox-settings.service';

@Controller('sandbox-settings')
@UseGuards(AuthGuard)
export class SandboxSettingsController {
  constructor(
    private readonly settings: SandboxSettingsService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  get(@CurrentUser() user: RequestUser) {
    this.requireAdmin(user);
    return this.settings.get();
  }

  @Put()
  update(@CurrentUser() user: RequestUser, @Body() body: { backend?: unknown }) {
    this.requireAdmin(user);
    return this.settings.update(body?.backend);
  }

  private requireAdmin(user: RequestUser): void {
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
  }
}