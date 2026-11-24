import { Body, Controller, ForbiddenException, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { AgentsService } from './agents.service';
import { CreateAgentDto } from './dto';

@Controller('agents')
@UseGuards(AuthGuard)
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  list() {
    return this.agentsService.list();
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAgentDto) {
    // Creating agents can introduce CLI commands; only admins may do it.
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    return this.agentsService.create(dto);
  }
}
