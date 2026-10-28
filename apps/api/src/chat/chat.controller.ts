import { Body, Controller, Post, Res, UseGuards } from '@nestjs/common';
import type { ChatRequest, MessageRole } from '@oteam/shared';
import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { ChatService } from './chat.service';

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

  @IsString()
  message!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MessagePartDto)
  history?: MessagePartDto[];
}

@Controller()
@UseGuards(AuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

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

    const request: ChatRequest = {
      agentId: dto.agentId,
      conversationId: dto.conversationId,
      message: dto.message,
      history: (dto.history ?? []).map((h) => ({
        role: h.role as MessageRole,
        content: h.content,
      })),
    };

    try {
      for await (const event of this.chatService.stream(request, user.id)) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
    }
    res.end();
  }
}
