import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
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
