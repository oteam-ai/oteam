/**
 * Skill market facade.
 *
 * Chooses the remote source (Chinese users default to SkillHub.cn, everyone
 * else to skills.sh), normalizes upstream failures into HTTP 404/502, decorates
 * entries with the current user's local install state and performs installs by
 * delegating persistence to {@link SkillsService}.
 */
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import type {
  MarketCategory,
  MarketCategoryListResponse,
  MarketListResponse,
  MarketSkillDetail,
  MarketSkillSummary,
  MarketSource,
  Skill as SkillDto,
} from '@oteam/shared';
import { I18nService } from '../../i18n/i18n.service';
import type { Locale } from '../../i18n/messages';
import { PrismaService } from '../../prisma/prisma.service';
import { parseSkillMarkdown, SKILL_NAME_MAX_CHARS } from '../skill-content';
import { RemoteSkillPayload, SkillsService } from '../skills.service';
import { MarketNotFoundError, MarketUnavailableError } from './http';
import type { MarketProvider } from './provider-contract';
import { SkillhubProvider } from './skillhub.provider';
import { stageSkillsShPackage } from './skills-sh-installer';
import { SkillsShProvider } from './skills-sh.provider';
import { extractSkillPackage } from './zip';

/** Default number of market entries returned when the client does not ask. */
const DEFAULT_MARKET_LIMIT = 20;

/** Hard cap mirroring the DTO validation range. */
const MAX_MARKET_LIMIT = 50;

/** Hard cap for the 1-based page number. */
const MAX_MARKET_PAGE = 1000;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

@Injectable()
export class MarketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
    private readonly skillhub: SkillhubProvider,
    private readonly skillsSh: SkillsShProvider,
    private readonly skills: SkillsService,
  ) {}

  /**
   * Lists market entries for one source (query can override the locale
   * default), then fills `localSkillId` for entries the user already installed.
   */
  async list(
    userId: string,
    query: {
      q?: string;
      limit?: number;
      source?: MarketSource;
      category?: string;
      sortBy?: string;
      page?: number;
    },
  ): Promise<MarketListResponse> {
    const source = query.source ?? this.defaultSource();
    const pageSize = this.clampLimit(query.limit);
    const page = this.clampPage(query.page);
    const provider = this.providerFor(source);

    let result: { items: MarketSkillSummary[]; total: number };
    try {
      result = await provider.list(query.q ?? '', pageSize, this.i18n.locale(), {
        category: query.category,
        sortBy: query.sortBy,
        page,
      });
    } catch (err) {
      throw this.marketError(err, 'list');
    }

    const installed = await this.loadInstalled(
      userId,
      source,
      result.items.map((item) => item.ref),
    );
    return {
      source,
      items: result.items.map((item) => ({
        ...item,
        localSkillId: installed.get(item.ref) ?? null,
      })),
      total: result.total,
      page,
      pageSize,
    };
  }

  /**
   * First-level categories for one source. SkillHub exposes a category catalog;
   * skills.sh exposes the public topic index.
   */
  async categories(source?: MarketSource): Promise<MarketCategoryListResponse> {
    const resolved = source ?? this.defaultSource();
    const provider = this.providerFor(resolved);
    if (provider.categories === undefined) {
      return { source: resolved, items: [] };
    }
    try {
      return {
        source: resolved,
        items: await provider.categories(this.i18n.locale()),
      };
    } catch (err) {
      throw this.marketError(err, 'categories');
    }
  }

  /** Full market detail (SKILL.md included) for one remote entry. */
  async detail(
    userId: string,
    source: MarketSource,
    ref: string,
  ): Promise<MarketSkillDetail> {
    const provider = this.providerFor(source);
    let detail: MarketSkillDetail;
    try {
      detail = await provider.detail(ref, this.i18n.locale());
    } catch (err) {
      throw this.marketError(err, 'detail');
    }
    const local = await this.prisma.skill.findFirst({
      where: { ownerId: userId, source, catalogId: ref },
      select: { id: true },
    });
    return { ...detail, localSkillId: local?.id ?? null };
  }

  /**
   * Installs one remote entry: fetches the detail, parses the SKILL.md
   * frontmatter/instructions, materializes the full skill package (SkillHub
   * latest-version zip extracted safely; skills.sh staged by the official
   * `npx skills add` CLI) and lets {@link SkillsService} persist the row and
   * files (which also applies the shared field validators).
   */
  async install(
    userId: string,
    source: MarketSource,
    ref: string,
  ): Promise<SkillDto> {
    const provider = this.providerFor(source);

    const existing = await this.prisma.skill.findFirst({
      where: { ownerId: userId, source, catalogId: ref },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('skill.alreadyInstalled'));
    }

    let detail: MarketSkillDetail;
    try {
      detail = await provider.detail(ref, this.i18n.locale());
    } catch (err) {
      throw this.marketError(err, 'install');
    }

    const parsed = parseSkillMarkdown(detail.content);
    const markdownName = parsed.name.trim();
    const marketTitle = detail.name.trim();
    // SkillHub's SKILL.md `name` is the slug. Keep the market display title.
    const name = displayTitle(
      source === 'skillhub' ? marketTitle || markdownName : markdownName || marketTitle,
    );
    const payload: RemoteSkillPayload = {
      source,
      ref,
      name,
      iconUrl: source === 'skillhub' ? httpIconUrl(detail.iconUrl) : null,
      description: parsed.description.trim() || detail.description,
      instructions: parsed.instructions,
      tags: detail.tags,
      version: detail.version,
    };

    try {
      if (source === 'skillhub') {
        // Pin the exact latest version the detail reported, then extract the
        // complete package (wrapper folder stripped, zip-slip guarded).
        const archive = await this.skillhub.download(ref, detail.version);
        payload.packageFiles = extractSkillPackage(archive.data);
      } else {
        const staged = await stageSkillsShPackage(ref);
        try {
          payload.packageFiles = staged.files;
        } finally {
          await staged.cleanup();
        }
      }
    } catch (err) {
      if (source === 'skills-sh') {
        console.warn(
          `[skills] skills-sh CLI install failed for ${ref}: ${errorMessage(err)}`,
        );
        throw new BadGatewayException(
          this.i18n.t('skill.skillsShInstallFailed', { message: errorMessage(err) }),
        );
      }
      throw this.marketError(err, 'install');
    }

    try {
      return await this.skills.installRemoteSkill(userId, payload);
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) {
        throw err;
      }
      console.warn(`[skills] market install failed for ${ref}: ${errorMessage(err)}`);
      throw new InternalServerErrorException(
        this.i18n.t('skill.marketInstallFailed', { message: errorMessage(err) }),
      );
    }
  }

  /**
   * Streams one version's archive. SkillHub only — skills.sh publishes no
   * versioned packages, so the request is rejected with 400 rather than
   * pretending a "latest" zip exists.
   */
  async download(
    source: MarketSource,
    ref: string,
    version: string | undefined,
  ): Promise<{ data: Buffer; filename: string; contentType: string }> {
    if (source !== 'skillhub') {
      throw new BadRequestException(
        this.i18n.t('validation.isIn', { property: 'source' }),
      );
    }
    let result: { data: Buffer; filename: string };
    try {
      result = await this.skillhub.download(ref, version ?? null);
    } catch (err) {
      throw this.marketError(err, 'download');
    }
    return {
      data: result.data,
      filename: result.filename,
      contentType: 'application/zip',
    };
  }

  /** Locale default: Chinese UI talks to SkillHub, everything else skills.sh. */
  private defaultSource(): MarketSource {
    return this.i18n.locale() === 'zh' ? 'skillhub' : 'skills-sh';
  }

  /** Clamps the requested page size into the documented range. */
  private clampLimit(limit: number | undefined): number {
    if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_MARKET_LIMIT;
    return Math.max(1, Math.min(MAX_MARKET_LIMIT, Math.trunc(limit)));
  }

  /** Clamps the requested 1-based page number. */
  private clampPage(page: number | undefined): number {
    if (page === undefined || !Number.isFinite(page)) return 1;
    return Math.max(1, Math.min(MAX_MARKET_PAGE, Math.trunc(page)));
  }

  /** Resolves the provider for a validated source value. */
  private providerFor(source: MarketSource): MarketProvider {
    if (source === 'skillhub') return this.skillhub;
    if (source === 'skills-sh') return this.skillsSh;
    throw new BadRequestException(
      this.i18n.t('validation.isIn', { property: 'source' }),
    );
  }

  /** Maps installed skills of the current user onto their remote refs. */
  private async loadInstalled(
    userId: string,
    source: MarketSource,
    refs: string[],
  ): Promise<Map<string, string>> {
    const installed = new Map<string, string>();
    if (refs.length === 0) return installed;
    const rows = await this.prisma.skill.findMany({
      where: {
        ownerId: userId,
        source,
        catalogId: { in: refs },
      },
      select: { id: true, catalogId: true },
    });
    for (const row of rows) {
      if (row.catalogId !== null) installed.set(row.catalogId, row.id);
    }
    return installed;
  }

  /** Converts provider failures into the market's 404/502 contract. */
  private marketError(err: unknown, action: string): never {
    if (err instanceof MarketNotFoundError) {
      throw new NotFoundException(this.i18n.t('skill.marketNotFound'));
    }
    if (err instanceof MarketUnavailableError) {
      console.warn(`[skills] market ${action} unavailable: ${err.message}`);
      throw new BadGatewayException(this.i18n.t('skill.marketUnavailable'));
    }
    console.warn(`[skills] market ${action} failed: ${errorMessage(err)}`);
    throw new BadGatewayException(this.i18n.t('skill.marketUnavailable'));
  }
}

/** Keeps a market display title inside the stored name limit. */
function displayTitle(value: string): string {
  return [...value.trim()].slice(0, SKILL_NAME_MAX_CHARS).join('');
}

/** Accepts only an http(s) icon URL short enough to store. */
function httpIconUrl(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}
