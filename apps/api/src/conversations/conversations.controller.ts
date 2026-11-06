import {
  Body,
  Controller,
  Get,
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
  CreateConversationDto,
  ListConversationsQueryDto,
  ReorderConversationsDto,
  UpdateConversationDto,
} from './dto';
import { ConversationsService } from './conversations.service';

@Controller('conversations')
@UseGuards(AuthGuard)
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query() query: ListConversationsQueryDto,
  ) {
    return this.conversationsService.list(user.id, {
      archived: query.archived,
      sort: query.sort,
      q: query.q,
    });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.conversationsService.get(user.id, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateConversationDto) {
    return this.conversationsService.create(
      user.id,
      dto.agentId,
      dto.title,
      dto.workspaceId,
    );
  }

  @Post('reorder')
  reorder(
    @CurrentUser() user: RequestUser,
    @Body() dto: ReorderConversationsDto,
  ) {
    return this.conversationsService.reorder(user.id, dto.ids);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.conversationsService.update(user.id, id, {
      title: dto.title,
      pinned: dto.pinned,
      archived: dto.archived,
      workspaceId: dto.workspaceId,
    });
  }

  @Post(':id/fork')
  fork(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.conversationsService.fork(user.id, id);
  }
}
