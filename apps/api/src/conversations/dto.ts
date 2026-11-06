import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** Archived filter for the conversation list. */
export const ARCHIVED_FILTERS = ['hidden', 'all', 'only'] as const;
export type ArchivedFilter = (typeof ARCHIVED_FILTERS)[number];

/** Sidebar ordering mode. */
export const CONVERSATION_SORTS = ['updated', 'manual'] as const;
export type ConversationSort = (typeof CONVERSATION_SORTS)[number];

/** Longest accepted search query. */
export const SEARCH_QUERY_MAX_LENGTH = 100;

export class ListConversationsQueryDto {
  /** `hidden` (default), `all`, or `only`. */
  @IsOptional()
  @IsIn([...ARCHIVED_FILTERS])
  archived?: ArchivedFilter;

  /** `updated` (default) or `manual` (manualOrder ascending). */
  @IsOptional()
  @IsIn([...CONVERSATION_SORTS])
  sort?: ConversationSort;

  /** Title search, trimmed; blank means no filter. */
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_QUERY_MAX_LENGTH)
  q?: string;
}

export class CreateConversationDto {
  @IsOptional()
  @IsString()
  agentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  /** Workspace the new conversation belongs to. */
  @IsOptional()
  @IsString()
  workspaceId?: string;
}

export class UpdateConversationDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  /** Move to a workspace; `null` ungroups the conversation. */
  @IsOptional()
  @IsString()
  workspaceId?: string | null;
}

export class ReorderConversationsDto {
  /** Conversation ids in the desired manual order (pinned still sort first). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @IsString({ each: true })
  ids!: string[];
}
