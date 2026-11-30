import {
  Body,
  Controller,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { PERMISSION_MODES } from '@oteam/shared';
import type {
  ChatRequest,
  MessageRole,
  PermissionMode,
} from '@oteam/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { approvalRegistry } from './approval-registry';
import { ChatService } from './chat.service';

const HEARTBEAT_INTERVAL_MS = 15_000;

class MessagePartDto {
  @IsString()
  role!: string;

  @IsString()
  content!: string;
}

class ChatStreamDto {
  @IsString()
  agentId!: string;

  @IsOptional()
  @IsString()
  conversationId?: string;

  /** Workspace to attach when this turn creates a new conversation. */
  @IsOptional()
  @IsString()
  workspaceId?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsIn([...PERMISSION_MODES])
  permission?: PermissionMode;

  /** Skills picked in the composer for this turn. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  skillIds?: string[];

  /** Preset / published skills the user unchecked in the composer for this turn. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  excludedSkillIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  knowledgeBaseIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  excludedKnowledgeBaseIds?: string[];

  @IsString()
  message!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MessagePartDto)
  history?: MessagePartDto[];
}

class ApprovalDecisionDto {
  @IsBoolean()
  approved!: boolean;
}

@Controller()
@UseGuards(AuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('chat/approvals/:id')
  decideApproval(
    @Param('id') id: string,
    @Body() dto: ApprovalDecisionDto,
  ): { ok: true } {
    const resolved = approvalRegistry.resolve(id, dto.approved);
    if (!resolved) {
      throw new NotFoundException('approval request not found');
    }
    return { ok: true };
  }

  @Post('chat/stream')
  async stream(
    @Body() dto: ChatStreamDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Comment heartbeats keep the streaming fetch alive during long silent tool calls.
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n');
    }, HEARTBEAT_INTERVAL_MS);
    // A premature client disconnect (stop button) aborts the agent turn so the
    // sandbox kills any in-flight command instead of running to completion.
    const abort = new AbortController();
    res.on('close', () => {
      clearInterval(heartbeat);
      if (!res.writableEnded) abort.abort();
    });

    const request: ChatRequest = {
      agentId: dto.agentId,
      conversationId: dto.conversationId,
      workspaceId: dto.workspaceId,
      model: dto.model,
      permission: dto.permission,
      skillIds: dto.skillIds,
      excludedSkillIds: dto.excludedSkillIds,
      knowledgeBaseIds: dto.knowledgeBaseIds,
      excludedKnowledgeBaseIds: dto.excludedKnowledgeBaseIds,
      message: dto.message,
      history: (dto.history ?? []).map((h) => ({
        role: h.role as MessageRole,
        content: h.content,
      })),
    };

    try {
      for await (const event of this.chatService.stream(request, user.id, abort.signal)) {
        if (abort.signal.aborted) break;
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  }
}
