import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMcpServerDto {
  @IsOptional()
  @IsIn(['global', 'user'])
  scope?: 'global' | 'user';

  @IsString()
  @MaxLength(64)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  avatarUrl?: string;

  @IsIn(['stdio', 'http'])
  transport!: 'stdio' | 'http';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  command?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  args?: string[];

  @IsOptional()
  @IsObject()
  env?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  url?: string;

  @IsOptional()
  @IsObject()
  headers?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  privateEnable?: boolean;
}

export class UpdateMcpServerDto {
  @IsOptional()
  @IsIn(['global', 'user'])
  scope?: 'global' | 'user';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  avatarUrl?: string;

  @IsOptional()
  @IsIn(['stdio', 'http'])
  transport?: 'stdio' | 'http';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  command?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  args?: string[];

  @IsOptional()
  @IsObject()
  env?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  url?: string;

  @IsOptional()
  @IsObject()
  headers?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  privateEnable?: boolean;

  @IsOptional()
  @IsObject()
  toolPolicy?: Record<string, unknown>;
}

/** Query for the curated MCP market list. */
export class McpMarketQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

/** Query for the team (global) MCP list. */
export class McpTeamQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

/** Copy one global MCP server into the viewer's private library. */
export class InstallMcpTeamDto {
  @IsString()
  @MaxLength(64)
  id!: string;
}