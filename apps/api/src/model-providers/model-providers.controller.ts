import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { FetchProviderModelsDto, UpdateModelProviderDto } from './dto';
import { ModelProvidersService } from './model-providers.service';

@Controller('model-providers')
@UseGuards(AuthGuard)
export class ModelProvidersController {
  constructor(
    private readonly modelProviders: ModelProvidersService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.modelProviders.list(user.isAdmin);
  }

  @Post('models')
  fetchModels(@CurrentUser() user: RequestUser, @Body() dto: FetchProviderModelsDto) {
    this.requireAdmin(user);
    return this.modelProviders.fetchModels(dto).then((models) => ({ models }));
  }

  @Patch(':key')
  update(
    @CurrentUser() user: RequestUser,
    @Param('key') key: string,
    @Body() dto: UpdateModelProviderDto,
  ) {
    this.requireAdmin(user);
    return this.modelProviders.update(key, dto);
  }

  @Delete(':key')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('key') key: string,
  ): Promise<void> {
    this.requireAdmin(user);
    await this.modelProviders.remove(key);
  }

  private requireAdmin(user: RequestUser): void {
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
  }
}
