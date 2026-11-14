import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CreateSkillDto,
  InstallMarketDto,
  InstallTeamDto,
  ListSkillsQueryDto,
  MarketCategoriesQueryDto,
  MarketDetailQueryDto,
  MarketDownloadQueryDto,
  MarketQueryDto,
  ReplaceAgentsDto,
  ReplaceSharesDto,
  TeamDetailQueryDto,
  TeamQueryDto,
  UpdateSkillDto,
} from './dto';
import { MarketService } from './market/market.service';
import { SkillsService } from './skills.service';

@Controller('skills')
@UseGuards(AuthGuard)
export class SkillsController {
  constructor(
    private readonly skillsService: SkillsService,
    private readonly marketService: MarketService,
  ) {}

  /** Built-in catalog entries (static route, declared before `:id`). */
  @Get('catalog')
  listCatalog(@CurrentUser() user: RequestUser) {
    return this.skillsService.listCatalog(user.id);
  }

  /** One catalog entry with its SKILL.md preview. */
  @Get('catalog/:catalogId')
  catalogDetail(
    @CurrentUser() user: RequestUser,
    @Param('catalogId') catalogId: string,
  ) {
    return this.skillsService.catalogDetail(user.id, catalogId);
  }

  /** Installs a catalog entry as a private skill for the current user. */
  @Post('catalog/:catalogId/install')
  installCatalog(
    @CurrentUser() user: RequestUser,
    @Param('catalogId') catalogId: string,
  ) {
    return this.skillsService.installCatalog(user.id, catalogId);
  }

  /** Colleagues available for sharing (static route, declared before `:id`). */
  @Get('colleagues')
  colleagues(@CurrentUser() user: RequestUser) {
    return this.skillsService.colleagues(user.id);
  }

  /** Remote skill market entries (SkillHub.cn or skills.sh). */
  @Get('market')
  market(
    @CurrentUser() user: RequestUser,
    @Query() query: MarketQueryDto,
  ) {
    return this.marketService.list(user.id, {
      q: query.q,
      limit: query.limit,
      source: query.source,
      category: query.category,
      sortBy: query.sortBy,
      page: query.page,
    });
  }

  /** First-level market categories (SkillHub categories, or skills.sh topics). */
  @Get('market/categories')
  marketCategories(@Query() query: MarketCategoriesQueryDto) {
    return this.marketService.categories(query.source);
  }

  /** One remote market entry with its SKILL.md. */
  @Get('market/detail')
  marketDetail(
    @CurrentUser() user: RequestUser,
    @Query() query: MarketDetailQueryDto,
  ) {
    return this.marketService.detail(user.id, query.source, query.ref);
  }

  /** Installs one remote market entry as a private skill. */
  @Post('market/install')
  installMarket(
    @CurrentUser() user: RequestUser,
    @Body() dto: InstallMarketDto,
  ) {
    return this.marketService.install(user.id, dto.source, dto.ref);
  }

  /** Downloads one version's archive (SkillHub only). */
  @Get('market/download')
  @Header('Content-Type', 'application/zip')
  async downloadMarket(
    @Query() query: MarketDownloadQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { data, filename, contentType } = await this.marketService.download(
      query.source,
      query.ref,
      query.version,
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(filename)}"`,
    );
    return new StreamableFile(data, { type: contentType });
  }

  /** Skills installed by at least one colleague, grouped by origin. */
  @Get('team')
  team(@CurrentUser() user: RequestUser, @Query() query: TeamQueryDto) {
    return this.skillsService.listTeam(user.id, query.q);
  }

  /** One team skill group with its instruction body. */
  @Get('team/detail')
  teamDetail(
    @CurrentUser() user: RequestUser,
    @Query() query: TeamDetailQueryDto,
  ) {
    return this.skillsService.teamDetail(user.id, query.key);
  }

  /** Installs a colleague's skill into the current user's library. */
  @Post('team/install')
  installTeam(
    @CurrentUser() user: RequestUser,
    @Body() dto: InstallTeamDto,
  ) {
    return this.skillsService.installTeamSkill(user.id, dto.key);
  }

  /** Installed skills visible to the current user (`?scope=all|mine|shared`). */
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListSkillsQueryDto) {
    return this.skillsService.list(user.id, query.scope ?? 'all');
  }

  /** Full skill detail. */
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.skillsService.get(user.id, id);
  }

  /** Creates a user-authored skill. */
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateSkillDto) {
    return this.skillsService.create(user.id, dto);
  }

  /** Updates the editable fields of an owned skill. */
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateSkillDto,
  ) {
    return this.skillsService.update(user.id, id, dto);
  }

  /** Deletes an owned skill. */
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.skillsService.remove(user.id, id);
  }

  /** Replaces the explicit share list of an owned skill. */
  @Put(':id/shares')
  replaceShares(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ReplaceSharesDto,
  ) {
    return this.skillsService.replaceShares(user.id, id, dto.userIds);
  }

  /** Replaces the current user's personal agent presets for a skill. */
  @Put(':id/agents')
  replacePersonalAgents(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ReplaceAgentsDto,
  ) {
    return this.skillsService.replacePersonalAgents(user.id, id, dto.agentIds);
  }

  /** Replaces the global agent publications (owner or admin only). */
  @Put(':id/publish')
  replacePublishedAgents(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ReplaceAgentsDto,
  ) {
    return this.skillsService.replacePublishedAgents(
      { id: user.id, isAdmin: user.isAdmin },
      id,
      dto.agentIds,
    );
  }
}
