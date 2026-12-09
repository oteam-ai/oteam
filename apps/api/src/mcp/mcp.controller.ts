import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CreateMcpServerDto,
  InstallMcpTeamDto,
  McpMarketQueryDto,
  McpTeamQueryDto,
  UpdateMcpServerDto,
} from './dto';
import { McpTestService } from './mcp-test.service';
import { McpService } from './mcp.service';

@Controller('mcp')
@UseGuards(AuthGuard)
export class McpController {
  constructor(
    private readonly mcp: McpService,
    private readonly mcpTest: McpTestService,
  ) {}

  /** Curated popular MCP servers (static routes declared before `servers/:id`). */
  @Get('market')
  market(@CurrentUser() user: RequestUser, @Query() query: McpMarketQueryDto) {
    return this.mcp.market(user, {
      q: query.q,
      category: query.category,
      page: query.page,
    });
  }

  @Get('market/categories')
  marketCategories() {
    return this.mcp.marketCategories();
  }

  /** Admin-shared global servers, annotated with the viewer's own copy. */
  @Get('team')
  team(@CurrentUser() user: RequestUser, @Query() query: McpTeamQueryDto) {
    return this.mcp.listTeam(user, query.q);
  }

  @Post('team/install')
  installTeam(@CurrentUser() user: RequestUser, @Body() dto: InstallMcpTeamDto) {
    return this.mcp.installTeam(user, dto.id);
  }

  /** The viewer's private servers. */
  @Get('mine')
  mine(@CurrentUser() user: RequestUser) {
    return this.mcp.listMine(user);
  }

  @Get('servers')
  list(@CurrentUser() user: RequestUser) {
    return this.mcp.list(user);
  }

  @Post('servers')
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateMcpServerDto) {
    return this.mcp.create(user, dto);
  }

  @Get('servers/:id')
  getOne(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.mcp.getOne(user, id);
  }

  @Patch('servers/:id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateMcpServerDto,
  ) {
    return this.mcp.update(user, id, dto);
  }

  @Delete('servers/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: RequestUser, @Param('id') id: string): Promise<void> {
    await this.mcp.remove(user, id);
  }

  @Post('servers/:id/test')
  startTest(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.mcpTest.startTest(user, id);
  }

  @Get('servers/:id/test')
  testStatus(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.mcpTest.testStatus(user, id);
  }
}