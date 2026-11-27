import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { CreateWorkspaceDto, RenameWorkspaceDto } from './dto';
import {
  WORKSPACE_FILE_MAX_BYTES,
  WorkspacesService,
  type UploadedWorkspaceFile,
} from './workspaces.service';

@Controller('workspaces')
@UseGuards(AuthGuard)
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.workspacesService.list(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.workspacesService.get(user.id, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateWorkspaceDto) {
    return this.workspacesService.create(user.id, dto.name);
  }

  @Get(':id/files/:name')
  async getFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('name') name: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.workspacesService.getFile(user.id, id, name);
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(createReadStream(file.path));
  }

  @Get(':id/file')
  async serveFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('path') path: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.workspacesService.resolveFilePath(user.id, id, path ?? '');
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(createReadStream(file.path));
  }

  @Get(':id/list')
  listDirectory(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('path') path: string | undefined,
  ) {
    return this.workspacesService.listDirectory(user.id, id, path ?? '');
  }

  @Get(':id/preview')
  async previewFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('path') path: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.workspacesService.previewOffice(user.id, id, path ?? '');
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(file.buffer);
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: RenameWorkspaceDto,
  ) {
    return this.workspacesService.rename(user.id, id, dto.name);
  }

  @Post(':id/files')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: WORKSPACE_FILE_MAX_BYTES } }),
  )
  uploadFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @UploadedFile() file: UploadedWorkspaceFile | undefined,
  ) {
    return this.workspacesService.saveFile(user.id, id, file);
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.workspacesService.remove(user.id, id);
  }
}
