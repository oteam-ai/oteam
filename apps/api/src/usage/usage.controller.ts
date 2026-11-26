import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  UsageGroupBy,
  UsageOptionsResponse,
  UsageQuotaEntry,
  UsageQuery,
  UsageRangePreset,
  UsageResponse,
} from '@oteam/shared';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { SetUsageQuotaDto, validateQuotaInput } from './dto';
import { UsageQueryService } from './usage-query.service';
import { isUsageRangePreset } from './usage-range';

@Controller('usage')
@UseGuards(AuthGuard)
export class UsageController {
  constructor(
    private readonly usage: UsageQueryService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  query(
    @CurrentUser() user: RequestUser,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
    @Query('providerKey') providerKey?: string,
    @Query('modelId') modelId?: string,
    @Query('groupBy') groupBy?: string,
  ): Promise<UsageResponse> {
    if (!user.isAdmin && userId !== undefined && userId !== user.id) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    if (groupBy !== undefined && !['none', 'day', 'user', 'provider', 'model'].includes(groupBy)) {
      throw new BadRequestException(this.i18n.t('usage.invalidRange'));
    }
    const input: UsageQuery = {
      range: isUsageRangePreset(range) ? range as UsageRangePreset : undefined,
      from,
      to,
      userId,
      providerKey,
      modelId,
      groupBy: groupBy as UsageGroupBy | undefined,
    };
    return this.usage.query(user, input);
  }

  @Get('options')
  options(@CurrentUser() user: RequestUser): Promise<UsageOptionsResponse> {
    return this.usage.options(user);
  }

  @Get('quotas')
  quotas(@CurrentUser() user: RequestUser): Promise<UsageQuotaEntry[]> {
    return this.usage.quotas(user);
  }

  @Patch('quotas/:userId')
  setQuota(
    @CurrentUser() user: RequestUser,
    @Param('userId') userId: string,
    @Body() dto: SetUsageQuotaDto,
  ): Promise<UsageQuotaEntry> {
    validateQuotaInput(dto.maxTokens);
    return this.usage.setQuota(user, userId, dto.maxTokens);
  }
}
