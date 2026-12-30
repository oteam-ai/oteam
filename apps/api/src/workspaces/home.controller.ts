import { createReadStream } from 'node:fs';
import {
  Controller,
  Get,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestUser } from '../auth/current-user.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import { WorkspacesService } from './workspaces.service';

/** Browse and preview files under the signed-in user's home (`$OTEAM_HOME/<userId>`). */
@Controller('home')
@UseGuards(AuthGuard)
export class HomeController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Get('list')
  listDirectory(
    @CurrentUser() user: RequestUser,
    @Query('path') path: string | undefined,
  ) {
    return this.workspacesService.listHomeDirectory(user.id, path ?? '');
  }

  @Get('file')
  async serveFile(
    @CurrentUser() user: RequestUser,
    @Query('path') path: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.workspacesService.resolveHomeFilePath(user.id, path ?? '');
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(createReadStream(file.path));
  }

  @Get('preview')
  async previewFile(
    @CurrentUser() user: RequestUser,
    @Query('path') path: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.workspacesService.previewHomeOffice(user.id, path ?? '');
    res.setHeader('Content-Type', file.mediaType);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    );
    res.setHeader('Cache-Control', 'private, max-age=60');
    return new StreamableFile(file.buffer);
  }
}
