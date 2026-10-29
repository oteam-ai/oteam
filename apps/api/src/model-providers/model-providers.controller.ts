import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { UpdateModelProviderDto } from './dto';
import { ModelProvidersService } from './model-providers.service';

@Controller('model-providers')
@UseGuards(AuthGuard)
export class ModelProvidersController {
  constructor(private readonly modelProviders: ModelProvidersService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.modelProviders.list(user.id);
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
