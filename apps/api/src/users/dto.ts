import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateUserDto {
  /** Grants or revokes the system administrator role. */
  @IsBoolean()
  @IsOptional()
  isAdmin?: boolean;
}
