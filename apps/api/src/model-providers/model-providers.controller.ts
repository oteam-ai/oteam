import {
  Body,
  Controller,
  Delete,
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
import { FetchProviderModelsDto, UpdateModelProviderDto } from './dto';
import { ModelProvidersService } from './model-providers.service';

@Controller('model-providers')
@UseGuards(AuthGuard)
export class ModelProvidersController {
  constructor(private readonly modelProviders: ModelProvidersService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.modelProviders.list(user.id);
  }

  @Post('models')
  fetchModels(@Body() dto: FetchProviderModelsDto) {
    return this.modelProviders.fetchModels(dto).then((models) => ({ models }));
  }

  @Patch(':key')
  update(
    @CurrentUser() user: RequestUser,
    @Param('key') key: string,
    @Body() dto: UpdateModelProviderDto,
  ) {
    return this.modelProviders.update(user.id, key, dto);
  }

  @Delete(':key')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('key') key: string,
  ): Promise<void> {
    await this.modelProviders.remove(user.id, key);
  }
}
