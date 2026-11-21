import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  SKILL_DESCRIPTION_MAX_CHARS,
  SKILL_INSTRUCTIONS_MAX_CHARS,
  SKILL_NAME_MAX_CHARS,
  SKILL_SLUG_PATTERN,
  SKILL_TAGS_MAX,
} from './skill-content';

/** Runtime values of the skill visibility setting. */
export const SKILL_VISIBILITIES = ['private', 'team'] as const;

/** Runtime values of the skill list scope query. */
export const SKILL_SCOPES = ['all', 'mine', 'shared'] as const;

/** Query parameters for `GET /skills`. */
export class ListSkillsQueryDto {
  /** `all` (default), `mine` or `shared`. */
  @IsOptional()
  @IsIn([...SKILL_SCOPES])
  scope?: 'all' | 'mine' | 'shared';
}

/** Server-side sort keys accepted by the SkillHub market. */
export const MARKET_SORTS = [
  'updated_at',
  'downloads',
  'stars',
  'installs',
  'score',
] as const;
export type MarketSort = (typeof MARKET_SORTS)[number];

/** Payload for authoring a new skill. */
export class CreateSkillDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_NAME_MAX_CHARS)
  name!: string;

  /** ASCII kebab-case identifier, unique per owner and immutable afterwards. */
  @IsString()
  @Matches(SKILL_SLUG_PATTERN)
  @MaxLength(64)
  slug!: string;

  @IsString()
  @MaxLength(SKILL_DESCRIPTION_MAX_CHARS)
  description!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_INSTRUCTIONS_MAX_CHARS)
  instructions!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SKILL_TAGS_MAX)
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsIn([...SKILL_VISIBILITIES])
  visibility?: 'private' | 'team';
}

/**
 * Multipart companion of {@link CreateSkillDto}: form fields arrive as text,
 * so tags travel as a JSON-encoded array string next to the uploaded zip.
 */
export class CreateSkillPackageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_NAME_MAX_CHARS)
  name!: string;

  @IsString()
  @Matches(SKILL_SLUG_PATTERN)
  @MaxLength(64)
  slug!: string;

  @IsString()
  @MaxLength(SKILL_DESCRIPTION_MAX_CHARS)
  description!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_INSTRUCTIONS_MAX_CHARS)
  instructions!: string;

  @IsOptional()
  @IsString()
  tags?: string;

  @IsOptional()
  @IsIn([...SKILL_VISIBILITIES])
  visibility?: 'private' | 'team';
}

/** Payload for editing a skill; the slug cannot be changed. */
export class UpdateSkillDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_NAME_MAX_CHARS)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SKILL_DESCRIPTION_MAX_CHARS)
  description?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(SKILL_INSTRUCTIONS_MAX_CHARS)
  instructions?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SKILL_TAGS_MAX)
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsIn([...SKILL_VISIBILITIES])
  visibility?: 'private' | 'team';
}

/** Replaces the explicit share list of a skill. */
export class ReplaceSharesDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  userIds!: string[];
}

/** Replaces the agent list of a personal preset or a global publication. */
export class ReplaceAgentsDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  agentIds!: string[];
}

/** Remote skill markets the API can proxy. */
export const MARKET_SOURCES = ['skillhub', 'skills-sh'] as const;

/** Query parameters for `GET /skills/market`. */
export class MarketQueryDto {
  /** Optional search query; empty means the source's default ranking. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  /** Page size (1..50, defaults to 20 in the service). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  /** SkillHub category key, or a skills.sh topic slug. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  /** Upstream sort key (SkillHub only; skills.sh ignores it). */
  @IsOptional()
  @IsIn([...MARKET_SORTS])
  sortBy?: MarketSort;

  /** 1-based page number. Both SkillHub and skills.sh append the next page. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  /** Market source; defaults to SkillHub for the Chinese UI, skills.sh otherwise. */
  @IsOptional()
  @IsIn([...MARKET_SOURCES])
  source?: 'skillhub' | 'skills-sh';
}

/** Query for the market category catalog. */
export class MarketCategoriesQueryDto {
  @IsOptional()
  @IsIn([...MARKET_SOURCES])
  source?: 'skillhub' | 'skills-sh';
}

/** Query parameters for `GET /skills/market/detail`. */
export class MarketDetailQueryDto {
  @IsIn([...MARKET_SOURCES])
  source!: 'skillhub' | 'skills-sh';

  /** Stable remote identity (`handle/slug` or `owner/repo/skillId`). */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  ref!: string;
}

/** Query parameters for `GET /skills/market/download` (SkillHub only). */
export class MarketDownloadQueryDto extends MarketDetailQueryDto {
  /** Exact version string; the latest is served when omitted. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  version?: string;
}

/** Payload for `POST /skills/market/install`. */
export class InstallMarketDto {
  @IsIn([...MARKET_SOURCES])
  source!: 'skillhub' | 'skills-sh';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  ref!: string;
}

/** Query parameters for `GET /skills/team`. */
export class TeamQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** Query parameters for `GET /skills/team/detail`. */
export class TeamDetailQueryDto {
  /** Group key (`skillhub:<ref>`, `catalog:<id>` or `custom:<skillId>`). */
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  key!: string;
}

/** Payload for `POST /skills/team/install`. */
export class InstallTeamDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  key!: string;
}
