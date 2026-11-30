import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateKnowledgeBaseDto {
  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(['private', 'team'])
  visibility?: 'private' | 'team';

  @IsOptional()
  @IsString()
  indexProviderKey?: string;

  @IsOptional()
  @IsString()
  indexModel?: string;

  @IsOptional()
  @IsString()
  retrievalProviderKey?: string;

  @IsOptional()
  @IsString()
  retrievalModel?: string;
}

export class UpdateKnowledgeBaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsIn(['private', 'team'])
  visibility?: 'private' | 'team';

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  indexProviderKey?: string | null;

  @IsOptional()
  @IsString()
  indexModel?: string | null;

  @IsOptional()
  @IsString()
  retrievalProviderKey?: string | null;

  @IsOptional()
  @IsString()
  retrievalModel?: string | null;
}

export class SetKnowledgeSharesDto {
  @IsArray()
  @IsString({ each: true })
  userIds: string[];
}

export class SetKnowledgeAgentsDto {
  @IsArray()
  @IsString({ each: true })
  agentIds: string[];
}

export class KnowledgeSearchDto {
  @IsArray()
  @IsString({ each: true })
  knowledgeBaseIds: string[];

  @IsString()
  @MaxLength(12000)
  question: string;
}
