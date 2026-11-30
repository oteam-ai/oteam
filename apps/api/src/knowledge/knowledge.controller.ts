import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream } from 'node:fs';
import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/current-user.decorator';
import {
  CreateKnowledgeBaseDto,
  KnowledgeSearchDto,
  SetKnowledgeAgentsDto,
  SetKnowledgeSharesDto,
  UpdateKnowledgeBaseDto,
} from './dto';
import {
  KNOWLEDGE_PDF_MAX_BYTES,
  KnowledgeService,
  type UploadedKnowledgeFile,
} from './knowledge.service';

@Controller('knowledge')
@UseGuards(AuthGuard)
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get('runtime/health')
  health() {
    return this.knowledge.runtimeHealth();
  }

  @Get('colleagues')
  colleagues(@CurrentUser() user: RequestUser) {
    return this.knowledge.listColleagues(user.id);
  }

  @Get('bases')
  list(@CurrentUser() user: RequestUser) {
    return this.knowledge.list(user.id);
  }

  @Post('bases')
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateKnowledgeBaseDto) {
    return this.knowledge.create(user.id, dto);
  }

  @Get('bases/:id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.get(user.id, id);
  }

  @Patch('bases/:id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeBaseDto,
  ) {
    return this.knowledge.update(user.id, id, dto);
  }

  @Delete('bases/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.deleteKnowledgeBase(user.id, id);
  }

  @Put('bases/:id/shares')
  shares(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: SetKnowledgeSharesDto,
  ) {
    return this.knowledge.setShares(user.id, id, dto);
  }

  @Get('bases/:id/agents')
  getAgents(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.getAgents(user.id, id);
  }

  @Put('bases/:id/agents')
  agents(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: SetKnowledgeAgentsDto,
  ) {
    return this.knowledge.setAgents(user.id, id, dto);
  }

  @Get('bases/:id/documents')
  documents(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.listDocuments(user.id, id);
  }

  @Post('bases/:id/documents')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: KNOWLEDGE_PDF_MAX_BYTES } }),
  )
  upload(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedKnowledgeFile | undefined,
    @Body('originalName') originalName?: string,
  ) {
    return this.knowledge.upload(user.id, id, file && typeof originalName === 'string'
      ? { ...file, originalname: originalName }
      : file);
  }

  @Post('search')
  search(@CurrentUser() user: RequestUser, @Body() dto: KnowledgeSearchDto) {
    return this.knowledge.search(user.id, dto.knowledgeBaseIds, dto.question);
  }

  @Get('documents/:id/content')
  async content(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.knowledge.documentContent(user.id, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(createReadStream(file.path));
  }

  @Get('documents/:id/citations/:citationId/content')
  citation(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('citationId') citationId: string,
  ) {
    return this.knowledge.citationContent(user.id, id, citationId);
  }

  @Get('documents/:id')
  document(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.getDocument(user.id, id);
  }

  @Post('documents/:id/reindex')
  reindex(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.reindex(user.id, id);
  }

  @Delete('documents/:id')
  removeDocument(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.knowledge.deleteDocument(user.id, id);
  }
}
