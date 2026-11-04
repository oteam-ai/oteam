import { IsString } from 'class-validator';

export class CreateWorkspaceDto {
  /** User-supplied directory name (relative to the user's home). */
  @IsString()
  name!: string;
}

export class RenameWorkspaceDto {
  /** New directory name (relative to the user's home). */
  @IsString()
  name!: string;
}
