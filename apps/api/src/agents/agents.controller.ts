import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { mkdir } from 'node:fs/promises';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { canonicalUserHome } from '../common/safe-path';
import { getUserHome } from '../config/paths';
import { I18nService } from '../i18n/i18n.service';
import { isAcpPresetId, normalizeAcpAuthScope } from './adapters/acp/acp.presets';
import { AcpAuthService } from './acp-auth.service';
import { AgentsService } from './agents.service';
import { CreateAgentDto, StartAcpLoginDto, UpdateAgentDto } from './dto';

@Controller('agents')
@UseGuards(AuthGuard)
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly acpAuth: AcpAuthService,
    private readonly i18n: I18nService,
  ) {}

  @Get()
  list() {
    return this.agentsService.list();
  }

  @Get('acp/status')
  async acpStatus(@CurrentUser() user: RequestUser) {
    await mkdir(getUserHome(user.id), { recursive: true });
    const [agents, userHome] = await Promise.all([
      this.agentsService.list(),
      canonicalUserHome(user.id),
    ]);
    return this.acpAuth.listStatuses(agents, userHome);
  }

  @Post('acp/:presetId/login')
  async startAcpLogin(
    @CurrentUser() user: RequestUser,
    @Param('presetId') presetId: string,
    @Body() dto: StartAcpLoginDto,
  ) {
    if (!isAcpPresetId(presetId)) {
      throw new BadRequestException(`Unknown ACP preset: ${presetId}`);
    }
    const authScope = normalizeAcpAuthScope(dto?.authScope);
    if (authScope === 'host' && !user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    await mkdir(getUserHome(user.id), { recursive: true });
    const userHome = await canonicalUserHome(user.id);
    return this.acpAuth.startLogin(presetId, user.id, userHome, authScope);
  }

  @Get('acp/login/:sessionId')
  getAcpLogin(
    @CurrentUser() user: RequestUser,
    @Param('sessionId') sessionId: string,
  ) {
    const session = this.acpAuth.getLoginSession(sessionId, user.id);
    if (!session) throw new NotFoundException('ACP login session not found');
    return session;
  }

  @Delete('acp/login/:sessionId')
  cancelAcpLogin(
    @CurrentUser() user: RequestUser,
    @Param('sessionId') sessionId: string,
  ) {
    const ok = this.acpAuth.cancelLogin(sessionId, user.id);
    if (!ok) throw new NotFoundException('ACP login session not found');
    return { cancelled: true };
  }

  @Get(':id/acp/models')
  async acpModels(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('all') all?: string,
  ) {
    await mkdir(getUserHome(user.id), { recursive: true });
    const [agent, userHome] = await Promise.all([
      this.agentsService.findById(id),
      canonicalUserHome(user.id),
    ]);
    const includeAll = all === '1' && user.isAdmin;
    return this.acpAuth.listModels(agent, userHome, { includeAll });
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAgentDto) {
    // Creating agents can introduce CLI commands; only admins may do it.
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    return this.agentsService.create(dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateAgentDto,
  ) {
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    return this.agentsService.update(id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    if (!user.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    return this.agentsService.remove(id);
  }
}
