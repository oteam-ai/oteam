import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../prisma/client';
import type { Skill as SkillRow } from '../prisma/client';
import type {
  Skill as SkillDto,
  SkillCatalogEntry,
  SkillColleague,
  SkillSource,
  SkillSummary,
  TeamInstaller,
  TeamSkillDetail,
  TeamSkillSummary,
} from '@oteam/shared';
import { existsSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { getSkillsHome } from '../config/paths';
import {
  lstatChild,
  openExistingSkillDirHandle,
  openSkillDirHandle,
  renameAt,
  rmRecursiveAt,
  unlinkAt,
  verifyRootInside,
  writeFileNoFollowAt,
  writeFileNoFollowBeneath,
} from '../common/safe-path';
import { migrateSkillsHome } from '../config/skills-migration';
import { I18nService } from '../i18n/i18n.service';
import type { MessageKey } from '../i18n/messages';
import { PrismaService } from '../prisma/prisma.service';
import { CATALOG, findCatalogSkill } from './catalog';
import { CreateSkillDto, CreateSkillPackageDto, UpdateSkillDto } from './dto';
import { readSkillPackageDirAt } from './market/skills-sh-installer';
import {
  extractSkillPackage,
  readZipEntries,
  PACKAGE_MAX_ARCHIVE_BYTES,
  type SkillPackageFile,
} from './market/zip';
import {
  buildSkillMarkdown,
  deriveSkillSlug,
  isPathInside,
  isValidSkillSlug,
  normalizeSkillDescription,
  normalizeSkillSlug,
  parseSkillMarkdown,
  validateSkillFields,
  validateSkillPackageSpec,
  SKILL_INSTRUCTIONS_MAX_BYTES,
  SKILL_INSTRUCTIONS_MAX_CHARS,
  type ParsedSkillMarkdown,
  type SkillFieldError,
} from './skill-content';

/** Name of the generated skill file inside each skill directory. */
const SKILL_FILE_NAME = 'SKILL.md';

/** Temporary sibling file used for atomic writes before the DB row commits. */
const SKILL_TMP_FILENAME = '.SKILL.md.tmp';

/** Version assigned to user-authored skills. */
const DEFAULT_SKILL_VERSION = '1.0.0';

/** Upper bound of skill ids a client may request for one chat turn. */
const MAX_REQUESTED_SKILLS = 32;

/** Upper bound of skills resolved for one chat turn. */
const MAX_TURN_SKILLS = 20;

/** A skill resolved into runtime material for one chat turn. */
export interface ResolvedSkill {
  id: string;
  name: string;
  description: string;
  /** Absolute skill directory (`$OTEAM_USER_HOME/.skills/<slug>`). */
  dir: string;
  /** Complete SKILL.md content (frontmatter + instructions). */
  content: string;
}

/** Form preview parsed from an uploaded .zip skill package. */
export interface SkillPackagePreview {
  name: string;
  slug: string;
  description: string;
  instructions: string;
  files: { relPath: string; bytes: number }[];
}

/** Payload for installing a skill fetched from a remote market entry. */
export interface RemoteSkillPayload {
  source: 'skillhub' | 'skills-sh';
  /** Stable remote identity used as `catalogId` for the installed row. */
  ref: string;
  name: string;
  /** Remote icon URL, or null when the source has none. */
  iconUrl: string | null;
  description: string;
  instructions: string;
  tags: string[];
  version: string | null;
  /** Auxiliary package files (references, scripts, ...) written next to SKILL.md. */
  packageFiles?: SkillPackageFile[];
}

/** Installed skill row with the owner fields needed by the team library. */
type TeamSkillRow = SkillRow & {
  owner: { id: string; name: string; avatar: string | null };
};

/** One origin group in the team library (all installs of the same skill). */
interface TeamGroup {
  key: string;
  representative: TeamSkillRow;
  members: TeamSkillRow[];
}

/** Map of skill field errors to the i18n keys surfaced to the client. */
const SKILL_FIELD_ERROR_KEYS: Record<SkillFieldError, MessageKey> = {
  invalidSlug: 'skill.invalidSlug',
  invalidDescription: 'skill.invalidDescription',
  instructionsEmpty: 'skill.instructionsEmpty',
  instructionsTooLong: 'skill.instructionsTooLong',
  tagsTooLong: 'skill.tagsTooLong',
};

/** Relations needed to build a list/summary shape for the current user. */
interface SkillRelations {
  owner: { name: string };
  shares: { userId: string }[];
  personalBindings: { agentId: string }[];
  globalPublishes: { agentId: string }[];
}

type SummaryRow = SkillRow & SkillRelations;

type SkillWithShares = SkillRow & { shares: { userId: string }[] };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Skill domain service.
 *
 * Installed skills live in SQLite (`Skill`, `SkillShare`, `AgentSkillBinding`,
 * `AgentSkill`) and their renderable instruction body is mirrored to
 * `$OTEAM_USER_HOME/.skills/<slug>/SKILL.md` (`$OTEAM_HOME/<userId>/.skills`),
 * alongside any auxiliary package files installed from a remote market.
 *
 * Access rules: a skill is readable by its owner, by any authenticated user when
 * `visibility === 'team'`, and by explicitly shared users. Read access failures
 * are always reported as 404 (no existence leak); management actions performed
 * by a non-owner are 403.
 */
@Injectable()
export class SkillsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  /** Moves legacy `$OTEAM_HOME/skills` directories into the current root. */
  async onModuleInit(): Promise<void> {
    await migrateSkillsHome();
  }

  /** Built-in catalog, localized, flagged with the current user's installs. */
  async listCatalog(userId: string): Promise<SkillCatalogEntry[]> {
    const installed = await this.prisma.skill.findMany({
      where: { ownerId: userId, catalogId: { not: null } },
      select: { catalogId: true },
    });
    const installedIds = new Set(
      installed
        .map((row) => row.catalogId)
        .filter((catalogId): catalogId is string => catalogId !== null),
    );
    const locale = this.i18n.locale();
    return CATALOG.map((entry) => ({
      id: entry.id,
      name: entry.name[locale],
      description: entry.description[locale],
      category: entry.category,
      tags: [...entry.tags],
      version: entry.version,
      installed: installedIds.has(entry.id),
    }));
  }

  /** One catalog entry with its rendered SKILL.md preview. */
  async catalogDetail(
    userId: string,
    catalogId: string,
  ): Promise<SkillCatalogEntry & { content: string }> {
    const entry = findCatalogSkill(catalogId);
    if (!entry) {
      throw new NotFoundException(this.i18n.t('skill.catalogNotFound'));
    }
    const installed = await this.prisma.skill.findFirst({
      where: { ownerId: userId, catalogId: entry.id },
      select: { id: true },
    });
    const locale = this.i18n.locale();
    const description = normalizeSkillDescription(entry.description[locale]);
    return {
      id: entry.id,
      name: entry.name[locale],
      description,
      category: entry.category,
      tags: [...entry.tags],
      version: entry.version,
      installed: installed !== null,
      content: buildSkillMarkdown(entry.id, description, entry.instructions),
    };
  }

  /** Installs a catalog entry as a private skill owned by the current user. */
  async installCatalog(userId: string, catalogId: string): Promise<SkillDto> {
    const entry = findCatalogSkill(catalogId);
    if (!entry) {
      throw new NotFoundException(this.i18n.t('skill.catalogNotFound'));
    }

    const alreadyInstalled = await this.prisma.skill.findFirst({
      where: { ownerId: userId, catalogId: entry.id },
      select: { id: true },
    });
    if (alreadyInstalled) {
      throw new BadRequestException(this.i18n.t('skill.alreadyInstalled'));
    }

    const slug = normalizeSkillSlug(entry.id);
    if (!isValidSkillSlug(slug)) {
      throw new BadRequestException(this.i18n.t('skill.invalidSlug'));
    }
    const slugTaken = await this.prisma.skill.findUnique({
      where: { ownerId_slug: { ownerId: userId, slug } },
      select: { id: true },
    });
    if (slugTaken) {
      throw new BadRequestException(this.i18n.t('skill.slugTaken'));
    }

    const locale = this.i18n.locale();
    const name = entry.name[locale];
    const description = normalizeSkillDescription(entry.description[locale]);
    const instructions = entry.instructions.trim();
    const tags = [...entry.tags];
    this.assertSkillFields(slug, description, instructions, tags);

    const row = await this.createSkillRow(
      userId,
      {
        ownerId: userId,
        slug,
        name,
        description,
        instructions,
        source: 'catalog',
        catalogId: entry.id,
        version: entry.version,
        tags: JSON.stringify(tags),
        visibility: 'private',
      },
      buildSkillMarkdown(slug, description, instructions),
      'skill.slugTaken',
    );
    return this.get(userId, row.id);
  }

  /**
   * Installed skills visible to the user.
   *
   * - `mine`: owned by the user;
   * - `shared`: team-visible or explicitly shared by someone else;
   * - `all`: both.
   */
  async list(
    userId: string,
    scope: 'all' | 'mine' | 'shared',
  ): Promise<SkillSummary[]> {
    let where: Prisma.SkillWhereInput;
    if (scope === 'mine') {
      where = { ownerId: userId };
    } else if (scope === 'shared') {
      where = {
        ownerId: { not: userId },
        OR: [
          { visibility: 'team' },
          { shares: { some: { userId } } },
        ],
      };
    } else {
      where = {
        OR: [
          { ownerId: userId },
          { visibility: 'team' },
          { shares: { some: { userId } } },
        ],
      };
    }

    const rows = await this.prisma.skill.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { name: 'asc' }],
      include: {
        owner: { select: { name: true } },
        shares: { select: { userId: true } },
        personalBindings: { where: { userId }, select: { agentId: true } },
        globalPublishes: { select: { agentId: true } },
      },
    });
    return rows.map((row) => this.toSummary(row, userId));
  }

  /** Full skill detail, including instructions, preview and management flags. */
  async get(userId: string, id: string): Promise<SkillDto> {
    const row = await this.prisma.skill.findFirst({
      where: {
        id,
        OR: [
          { ownerId: userId },
          { visibility: 'team' },
          { shares: { some: { userId } } },
        ],
      },
      include: {
        owner: { select: { name: true } },
        shares: { select: { userId: true } },
        personalBindings: { where: { userId }, select: { agentId: true } },
        globalPublishes: { select: { agentId: true } },
      },
    });
    if (!row) {
      throw new NotFoundException(this.i18n.t('skill.notFound'));
    }
    let isAdmin = false;
    if (row.ownerId !== userId) {
      const viewer = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { isAdmin: true },
      });
      isAdmin = viewer?.isAdmin === true;
    }
    return this.toDetail(row, userId, isAdmin);
  }

  /** Creates a user-authored skill and writes its SKILL.md atomically. */
  /** Parses and strictly spec-checks an uploaded .zip into a form preview. */
  async parseUploadedPackage(
    zip: Buffer | undefined,
    filename?: string,
  ): Promise<SkillPackagePreview> {
    if (zip === undefined) {
      throw new BadRequestException(this.i18n.t('skill.packageMissing'));
    }
    const { parsed, files, slug } = this.readUploadedPackage(zip, filename);
    return {
      name: parsed.name,
      slug,
      description: normalizeSkillDescription(parsed.description),
      instructions: parsed.instructions,
      files: files.map((file) => ({
        relPath: file.relPath,
        bytes: file.data.length,
      })),
    };
  }

  /**
   * Extracts an uploaded package and enforces the Agent Skills spec plus the
   * product field limits; every failure is a 400 with a localized reason. The
   * display name may be non-English; `slug` is an ASCII suggestion derived from
   * the name or the archive filename and finalized by the create form.
   */
  private readUploadedPackage(
    zip: Buffer,
    filename?: string,
  ): {
    parsed: ParsedSkillMarkdown;
    files: SkillPackageFile[];
    slug: string;
  } {
    if (zip.length > PACKAGE_MAX_ARCHIVE_BYTES) {
      throw new BadRequestException(this.i18n.t('skill.packageTooLarge'));
    }
    if (readZipEntries(zip).length === 0) {
      throw new BadRequestException(this.i18n.t('skill.packageInvalidZip'));
    }
    let files: SkillPackageFile[];
    try {
      files = extractSkillPackage(zip);
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes('unsafe path')) {
        throw new BadRequestException(
          this.i18n.t('skill.packageUnsafePath', {
            path: message.slice(message.indexOf(': ') + 2),
          }),
        );
      }
      if (message.includes('1000-file')) {
        throw new BadRequestException(this.i18n.t('skill.packageTooManyFiles'));
      }
      if (message.includes('25 MiB')) {
        throw new BadRequestException(
          this.i18n.t('skill.packageUncompressedTooLarge'),
        );
      }
      throw new BadRequestException(this.i18n.t('skill.packageNoSkillMd'));
    }
    const markdown = files.find((file) => file.relPath === SKILL_FILE_NAME);
    const parsed = parseSkillMarkdown(markdown?.data.toString('utf8') ?? '');
    const specError = validateSkillPackageSpec(parsed);
    if (specError !== null) {
      throw new BadRequestException(
        this.i18n.t(
          specError === 'packageName'
            ? 'skill.packageName'
            : 'skill.packageDescription',
        ),
      );
    }
    const slug = deriveSkillSlug(parsed.name, filename);
    this.assertSkillFields(slug, parsed.description, parsed.instructions, []);
    return { parsed, files, slug };
  }

  /** Creates a skill from an uploaded package plus the reviewed form fields. */
  async createFromPackage(
    userId: string,
    dto: CreateSkillPackageDto,
    zip: Buffer | undefined,
  ): Promise<SkillDto> {
    if (zip === undefined) {
      throw new BadRequestException(this.i18n.t('skill.packageMissing'));
    }
    let tags: string[] = [];
    if (dto.tags !== undefined && dto.tags !== '') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(dto.tags);
      } catch {
        throw new BadRequestException(this.i18n.t('skill.invalidTags'));
      }
      if (
        !Array.isArray(parsed) ||
        parsed.some((tag) => typeof tag !== 'string')
      ) {
        throw new BadRequestException(this.i18n.t('skill.invalidTags'));
      }
      tags = parsed;
    }
    return this.create(userId, { ...dto, tags }, zip);
  }

  async create(
    userId: string,
    dto: CreateSkillDto,
    packageZip?: Buffer,
  ): Promise<SkillDto> {
    const packageFiles = packageZip
      ? this.readUploadedPackage(packageZip).files
      : undefined;
    const slug = normalizeSkillSlug(dto.slug);
    if (!isValidSkillSlug(slug)) {
      throw new BadRequestException(this.i18n.t('skill.invalidSlug'));
    }
    const name = dto.name.trim() || slug;
    const description = normalizeSkillDescription(dto.description);
    const instructions = dto.instructions.trim();
    const tags = this.normalizeTags(dto.tags ?? []);
    this.assertSkillFields(slug, description, instructions, tags);
    const visibility = this.assertVisibility(dto.visibility ?? 'private');

    const existing = await this.prisma.skill.findUnique({
      where: { ownerId_slug: { ownerId: userId, slug } },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('skill.slugTaken'));
    }

    const row = await this.createSkillRow(
      userId,
      {
        ownerId: userId,
        slug,
        name,
        description,
        instructions,
        source: 'custom',
        catalogId: null,
        version: DEFAULT_SKILL_VERSION,
        tags: JSON.stringify(tags),
        visibility,
      },
      buildSkillMarkdown(slug, description, instructions),
      'skill.slugTaken',
      packageFiles,
    );
    return this.get(userId, row.id);
  }

  /**
   * Updates the editable fields of an owned skill. The slug is immutable.
   * Content changes rewrite SKILL.md; switching to `private` also revokes
   * global publications and other users' personal presets in the same
   * transaction so they cannot silently come back.
   */
  async update(
    userId: string,
    id: string,
    dto: UpdateSkillDto,
  ): Promise<SkillDto> {
    const row = await this.findOwned(userId, id);

    const name = dto.name !== undefined ? dto.name.trim() || row.name : row.name;
    const description =
      dto.description !== undefined
        ? normalizeSkillDescription(dto.description)
        : row.description;
    const instructions =
      dto.instructions !== undefined ? dto.instructions.trim() : row.instructions;
    const tags =
      dto.tags !== undefined ? this.normalizeTags(dto.tags) : this.parseTags(row.tags);
    this.assertSkillFields(row.slug, description, instructions, tags);
    const visibility =
      dto.visibility !== undefined
        ? this.assertVisibility(dto.visibility)
        : this.asVisibility(row.visibility);

    const contentChanged =
      description !== row.description || instructions !== row.instructions;
    let skillDir: FileHandle | undefined;
    let nextContent = '';

    if (contentChanged) {
      nextContent = buildSkillMarkdown(row.slug, description, instructions);
      try {
        skillDir = (await openSkillDirHandle(userId, row.slug)).handle;
        await writeFileNoFollowAt(skillDir, SKILL_TMP_FILENAME, nextContent);
      } catch (err) {
        if (skillDir !== undefined) {
          await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
          await skillDir.close().catch(() => undefined);
          skillDir = undefined;
        }
        throw new InternalServerErrorException(
          this.i18n.t('skill.updateFailed', { message: errorMessage(err) }),
        );
      }
    }

    const data: Prisma.SkillUpdateInput = {
      name,
      description,
      instructions,
      tags: JSON.stringify(tags),
      visibility,
    };
    try {
      if (visibility === 'private' && row.visibility !== 'private') {
        await this.prisma.$transaction(async (tx) => {
          await tx.skill.update({ where: { id: row.id }, data });
          await tx.agentSkill.deleteMany({ where: { skillId: row.id } });
          await tx.agentSkillBinding.deleteMany({
            where: { skillId: row.id, userId: { not: row.ownerId } },
          });
        });
      } else {
        await this.prisma.skill.update({ where: { id: row.id }, data });
      }
    } catch (err) {
      if (skillDir !== undefined) {
        await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
        await skillDir.close().catch(() => undefined);
      }
      throw new InternalServerErrorException(
        this.i18n.t('skill.updateFailed', { message: errorMessage(err) }),
      );
    }

    if (contentChanged && skillDir !== undefined) {
      try {
        await renameAt(skillDir, SKILL_TMP_FILENAME, SKILL_FILE_NAME);
      } catch (err) {
        // The DB row is already committed; fall back to a direct write so the
        // on-disk SKILL.md catches up with the database.
        try {
          await writeFileNoFollowAt(skillDir, SKILL_FILE_NAME, nextContent);
          await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
        } catch {
          await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
          console.warn(`[skills] failed to write ${SKILL_FILE_NAME}: ${errorMessage(err)}`);
          throw new InternalServerErrorException(
            this.i18n.t('skill.updateFailed', { message: errorMessage(err) }),
          );
        }
      } finally {
        await skillDir.close().catch(() => undefined);
      }
    }

    return this.get(userId, row.id);
  }

  /** Deletes an owned skill (row + generated directory). */
  async remove(userId: string, id: string): Promise<{ ok: true }> {
    const row = await this.findOwned(userId, id);

    try {
      await this.prisma.$transaction(async (tx) => {
        // Explicit cleanup mirrors the schema cascades; keep both so a stale
        // foreign-key mode can never leave orphan rows behind.
        await tx.agentSkillBinding.deleteMany({ where: { skillId: row.id } });
        await tx.skillShare.deleteMany({ where: { skillId: row.id } });
        await tx.agentSkill.deleteMany({ where: { skillId: row.id } });
        await tx.skill.delete({ where: { id: row.id } });
      });
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('skill.deleteFailed', { message: errorMessage(err) }),
      );
    }

    const dir = this.skillDir(row.ownerId, row.slug);
    if (!isPathInside(getSkillsHome(row.ownerId), dir)) {
      console.warn(`[skills] refusing to remove path outside skills home: ${dir}`);
      return { ok: true };
    }
    try {
      await rm(dir, { recursive: true, force: true });
    } catch (err) {
      // The DB row is gone; a leftover directory is harmless and can be
      // cleaned up manually, so never turn this into a 500.
      console.warn(`[skills] failed to remove skill directory ${dir}: ${errorMessage(err)}`);
    }
    return { ok: true };
  }

  /** Replaces the explicit share list; removed users lose their presets too. */
  async replaceShares(
    userId: string,
    id: string,
    userIds: string[],
  ): Promise<SkillDto> {
    const row = await this.findOwned(userId, id);
    const unique = [...new Set(userIds)];
    if (unique.includes(row.ownerId)) {
      throw new BadRequestException(this.i18n.t('skill.shareSelf'));
    }
    if (unique.length > 0) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: unique } },
        select: { id: true },
      });
      if (users.length !== unique.length) {
        throw new BadRequestException(this.i18n.t('skill.userNotFound'));
      }
    }

    const existing = await this.prisma.skillShare.findMany({
      where: { skillId: row.id },
      select: { userId: true },
    });
    const next = new Set(unique);
    const removed = existing
      .map((share) => share.userId)
      .filter((sharedUserId) => !next.has(sharedUserId));

    await this.prisma.$transaction(async (tx) => {
      await tx.skillShare.deleteMany({ where: { skillId: row.id } });
      if (unique.length > 0) {
        await tx.skillShare.createMany({
          data: unique.map((sharedUserId) => ({
            skillId: row.id,
            userId: sharedUserId,
          })),
        });
      }
      if (removed.length > 0) {
        // Revoke the removed users' personal presets so regranting access
        // later does not silently reactivate stale agent bindings.
        await tx.agentSkillBinding.deleteMany({
          where: { skillId: row.id, userId: { in: removed } },
        });
      }
    });

    return this.get(userId, row.id);
  }

  /** Replaces the current user's personal agent presets for a skill. */
  async replacePersonalAgents(
    userId: string,
    id: string,
    agentIds: string[],
  ): Promise<SkillDto> {
    const row = await this.findAccessible(userId, id);
    const unique = [...new Set(agentIds)];
    await this.assertAgentsExist(unique);

    await this.prisma.$transaction(async (tx) => {
      await tx.agentSkillBinding.deleteMany({
        where: { userId, skillId: row.id },
      });
      if (unique.length > 0) {
        await tx.agentSkillBinding.createMany({
          data: unique.map((agentId) => ({
            userId,
            agentId,
            skillId: row.id,
          })),
        });
      }
    });

    return this.get(userId, row.id);
  }

  /**
   * Replaces the global agent publications of a skill. Requires the skill to be
   * team-visible and the actor to be its owner or an administrator.
   */
  async replacePublishedAgents(
    actor: { id: string; isAdmin: boolean },
    id: string,
    agentIds: string[],
  ): Promise<SkillDto> {
    const row = await this.prisma.skill.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException(this.i18n.t('skill.notFound'));
    }
    if (row.ownerId !== actor.id && !actor.isAdmin) {
      throw new ForbiddenException(this.i18n.t('skill.forbidden'));
    }
    if (row.visibility !== 'team') {
      throw new BadRequestException(this.i18n.t('skill.publishNeedsTeam'));
    }
    const unique = [...new Set(agentIds)];
    await this.assertAgentsExist(unique);

    await this.prisma.$transaction(async (tx) => {
      await tx.agentSkill.deleteMany({ where: { skillId: row.id } });
      if (unique.length > 0) {
        await tx.agentSkill.createMany({
          data: unique.map((agentId) => ({
            agentId,
            skillId: row.id,
            publishedById: actor.id,
          })),
        });
      }
    });

    return this.get(actor.id, row.id);
  }

  /** Colleagues selectable when sharing a skill. */
  async colleagues(userId: string): Promise<SkillColleague[]> {
    const users = await this.prisma.user.findMany({
      where: { id: { not: userId } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true, avatar: true },
    });
    return users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      avatar: user.avatar,
    }));
  }

  /**
   * Resolves the effective skill set of one chat turn: explicit composer
   * selections, the user's personal presets for the agent and globally
   * published skills. Skills that are no longer accessible or whose SKILL.md is
   * missing are skipped. Owner-authored skills sort first, then by name.
   */
  async resolveForTurn(
    userId: string,
    agentId: string,
    requestedSkillIds: string[],
    excludedSkillIds: string[] = [],
  ): Promise<ResolvedSkill[]> {
    const requestedIds = [...new Set(requestedSkillIds)].slice(
      0,
      MAX_REQUESTED_SKILLS,
    );

    const requestedPromise: Promise<SkillWithShares[]> =
      requestedIds.length > 0
        ? this.prisma.skill.findMany({
            where: { id: { in: requestedIds } },
            include: { shares: { where: { userId } } },
          })
        : Promise.resolve([]);

    const [globalRows, personalRows, requestedRows] = await Promise.all([
      this.prisma.agentSkill.findMany({
        where: { agentId },
        include: { skill: { include: { shares: { where: { userId } } } } },
      }),
      this.prisma.agentSkillBinding.findMany({
        where: { userId, agentId },
        include: { skill: { include: { shares: { where: { userId } } } } },
      }),
      requestedPromise,
    ]);

    const candidates = new Map<string, SkillWithShares>();
    for (const skill of requestedRows) {
      if (this.isAccessible(skill, userId)) candidates.set(skill.id, skill);
    }
    for (const binding of personalRows) {
      if (this.isAccessible(binding.skill, userId)) {
        candidates.set(binding.skill.id, binding.skill);
      }
    }
    for (const publication of globalRows) {
      if (this.isAccessible(publication.skill, userId)) {
        candidates.set(publication.skill.id, publication.skill);
      }
    }

    // The composer can uncheck preset / published skills for this turn.
    for (const excludedId of excludedSkillIds) {
      candidates.delete(excludedId);
    }

    const ordered = [...candidates.values()]
      .sort((left, right) => {
        const leftOwned = left.ownerId === userId ? 0 : 1;
        const rightOwned = right.ownerId === userId ? 0 : 1;
        if (leftOwned !== rightOwned) return leftOwned - rightOwned;
        return left.name.localeCompare(right.name);
      })
      .slice(0, MAX_TURN_SKILLS);

    const resolved: ResolvedSkill[] = [];
    for (const skill of ordered) {
      const dir = this.skillDir(skill.ownerId, skill.slug);
      try {
        // The directory is handed to the agent runtime; refuse symlinked or
        // out-of-home directories so it cannot point at host files.
        await verifyRootInside(skill.ownerId, dir);
        const info = await lstat(join(dir, SKILL_FILE_NAME));
        if (!info.isFile()) {
          console.warn(
            `[skills] missing ${SKILL_FILE_NAME} for skill ${skill.id}: ${dir}`,
          );
          continue;
        }
      } catch (err) {
        console.warn(
          `[skills] failed to inspect skill ${skill.id} (${dir}): ${errorMessage(err)}`,
        );
        continue;
      }
      resolved.push({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        dir,
        content: buildSkillMarkdown(skill.slug, skill.description, skill.instructions),
      });
    }
    return resolved;
  }

  /**
   * Installs a skill resolved from a remote market entry. The slug comes from
   * the last ref segment and gains a numeric suffix on owner-local conflicts.
   */
  async installRemoteSkill(
    userId: string,
    payload: RemoteSkillPayload,
  ): Promise<SkillDto> {
    const alreadyInstalled = await this.prisma.skill.findFirst({
      where: {
        ownerId: userId,
        source: payload.source,
        catalogId: payload.ref,
      },
      select: { id: true },
    });
    if (alreadyInstalled) {
      throw new BadRequestException(this.i18n.t('skill.alreadyInstalled'));
    }

    const refSlug =
      payload.ref.split('/').filter((part) => part.length > 0).pop() ?? '';
    const slug = await this.uniqueSlugFor(
      userId,
      normalizeSkillSlug(refSlug) || 'skill',
    );
    const name = payload.name.trim() || slug;
    const description = normalizeSkillDescription(payload.description);
    const instructions = payload.instructions.trim();
    const tags = this.normalizeTags(payload.tags);
    this.assertSkillFields(slug, description, instructions, tags);
    const version =
      payload.version !== null && payload.version.trim().length > 0
        ? payload.version.trim()
        : DEFAULT_SKILL_VERSION;

    const row = await this.createSkillRow(
      userId,
      {
        ownerId: userId,
        slug,
        name,
        iconUrl: payload.iconUrl,
        description,
        instructions,
        source: payload.source,
        catalogId: payload.ref,
        version,
        tags: JSON.stringify(tags),
        visibility: 'private',
      },
      buildSkillMarkdown(slug, description, instructions),
      'skill.slugTaken',
      payload.packageFiles,
    );
    return this.get(userId, row.id);
  }

  /** Team library: every skill installed by at least one colleague, grouped. */
  async listTeam(userId: string, q?: string): Promise<TeamSkillSummary[]> {
    const groups = await this.loadTeamGroups();
    const query = (q ?? '').trim().toLowerCase();
    const summaries: TeamSkillSummary[] = [];
    for (const group of groups) {
      const summary = this.toTeamSummary(group, userId);
      if (query.length > 0) {
        const haystack = `${summary.name} ${summary.description}`.toLowerCase();
        if (!haystack.includes(query)) continue;
      }
      summaries.push(summary);
    }
    summaries.sort((left, right) => {
      const byTime = right.updatedAt.localeCompare(left.updatedAt);
      if (byTime !== 0) return byTime;
      return left.name.localeCompare(right.name);
    });
    return summaries;
  }

  /** Team library detail for one origin group key. */
  async teamDetail(userId: string, key: string): Promise<TeamSkillDetail> {
    const groups = await this.loadTeamGroups();
    const group = groups.find((candidate) => candidate.key === key);
    if (group === undefined) {
      throw new NotFoundException(this.i18n.t('skill.teamNotFound'));
    }
    const representative = group.representative;
    return {
      ...this.toTeamSummary(group, userId),
      content: buildSkillMarkdown(
        representative.slug,
        representative.description,
        representative.instructions,
      ),
      instructions: representative.instructions,
      tags: this.parseTags(representative.tags),
    };
  }

  /** Copies a colleague's installed skill into the current user's library. */
  async installTeamSkill(userId: string, key: string): Promise<SkillDto> {
    const groups = await this.loadTeamGroups();
    const group = groups.find((candidate) => candidate.key === key);
    if (group === undefined) {
      throw new NotFoundException(this.i18n.t('skill.teamNotFound'));
    }
    if (group.members.some((member) => member.ownerId === userId)) {
      throw new BadRequestException(this.i18n.t('skill.alreadyInstalled'));
    }

    const representative = group.representative;
    const source = this.asSkillSource(representative.source);
    // Carry the representative's installed package files (references, scripts)
    // over to the new install; a missing source dir falls back to SKILL.md only.
    // Keep the opened source fd through the copy so a renameat2 swap of the
    // skill directory cannot redirect the read into another user's files.
    let packageFiles: SkillPackageFile[] | undefined;
    const sourceDir = this.skillDir(representative.ownerId, representative.slug);
    let sourceHandle: FileHandle | undefined;
    try {
      sourceHandle = (
        await openExistingSkillDirHandle(representative.ownerId, representative.slug)
      ).handle;
      const skillFile = await lstatChild(sourceHandle, SKILL_FILE_NAME);
      if (skillFile.isFile()) {
        packageFiles = await readSkillPackageDirAt(sourceHandle);
      }
    } catch (err) {
      console.warn(
        `[skills] team install could not read package files from ${sourceDir}: ${errorMessage(err)}`,
      );
    } finally {
      await sourceHandle?.close().catch(() => undefined);
    }
    try {
      const slug = await this.uniqueSlugFor(
        userId,
        normalizeSkillSlug(representative.slug) || 'skill',
      );
      const row = await this.createSkillRow(
        userId,
        {
          ownerId: userId,
          slug,
          name: representative.name,
          iconUrl: representative.iconUrl,
          description: representative.description,
          instructions: representative.instructions,
          source,
          catalogId: representative.catalogId,
          version: representative.version,
          tags: representative.tags,
          visibility: 'private',
        },
        buildSkillMarkdown(
          slug,
          representative.description,
          representative.instructions,
        ),
        'skill.slugTaken',
        packageFiles,
      );
      return this.get(userId, row.id);
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof NotFoundException) {
        throw err;
      }
      console.warn(
        `[skills] team install failed for ${key}: ${errorMessage(err)}`,
      );
      throw new InternalServerErrorException(
        this.i18n.t('skill.teamInstallFailed', {
          message: errorMessage(err),
        }),
      );
    }
  }

  /** Finds the first free slug for the user, appending `-2`, `-3`, ... */
  private async uniqueSlugFor(userId: string, base: string): Promise<string> {
    const stem = base.slice(0, 64).replace(/-+$/g, '') || 'skill';
    let candidate = stem;
    for (let attempt = 2; attempt <= 100; attempt += 1) {
      const existing = await this.prisma.skill.findUnique({
        where: { ownerId_slug: { ownerId: userId, slug: candidate } },
        select: { id: true },
      });
      if (existing === null) return candidate;
      const suffix = `-${attempt}`;
      const truncated =
        stem.length + suffix.length > 64
          ? stem.slice(0, 64 - suffix.length).replace(/-+$/g, '')
          : stem;
      candidate = `${truncated || 'skill'}${suffix}`;
    }
    throw new BadRequestException(this.i18n.t('skill.slugTaken'));
  }

  /** Loads every installed skill into its team-library origin group. */
  private async loadTeamGroups(): Promise<TeamGroup[]> {
    const rows = await this.prisma.skill.findMany({
      orderBy: { createdAt: 'asc' },
      include: { owner: { select: { id: true, name: true, avatar: true } } },
    });
    const groups = new Map<string, TeamGroup>();
    for (const row of rows) {
      if (row.source === 'custom' && row.visibility !== 'team') continue;
      const key = `${row.source}:${row.catalogId ?? row.id}`;
      const existing = groups.get(key);
      if (existing === undefined) {
        groups.set(key, { key, representative: row, members: [row] });
      } else {
        existing.members.push(row);
      }
    }
    return [...groups.values()];
  }

  /** Maps one team group to the shared summary shape. */
  private toTeamSummary(group: TeamGroup, userId: string): TeamSkillSummary {
    const installers: TeamInstaller[] = [];
    const seen = new Set<string>();
    let mySkillId: string | null = null;
    for (const member of group.members) {
      if (member.ownerId === userId) mySkillId = member.id;
      if (seen.has(member.ownerId)) continue;
      seen.add(member.ownerId);
      installers.push({
        id: member.owner.id,
        name: member.owner.name,
        avatar: member.owner.avatar,
      });
    }
    const representative = group.representative;
    // Newest install in the group; the list sorts by this time descending.
    const latest = group.members.reduce(
      (best, member) => (member.createdAt > best ? member.createdAt : best),
      representative.createdAt,
    );
    return {
      key: group.key,
      name: representative.name,
      iconUrl: representative.iconUrl,
      description: representative.description,
      source: this.asSkillSource(representative.source),
      ref: representative.catalogId,
      installers,
      installCount: installers.length,
      mySkillId,
      updatedAt: latest.toISOString(),
    };
  }

  /** Coerces a stored source column to the shared `SkillSource` union. */
  private asSkillSource(value: string): SkillSource {
    if (value === 'catalog' || value === 'skillhub' || value === 'skills-sh') {
      return value;
    }
    return 'custom';
  }

  /** Absolute directory of one installed skill. */
  private skillDir(ownerId: string, slug: string): string {
    return join(getSkillsHome(ownerId), slug);
  }

  /**
   * Creates the skill directory, writes any auxiliary package files and the
   * temp SKILL.md, inserts the row and atomically renames the temp file. Every
   * failure path cleans up both the temp file and any directory created by
   * this call. The canonical SKILL.md always comes from `content`; a packaged
   * SKILL.md is never copied verbatim.
   */
  private async createSkillRow(
    userId: string,
    data: Prisma.SkillUncheckedCreateInput,
    content: string,
    conflictKey: MessageKey,
    packageFiles?: SkillPackageFile[],
  ): Promise<SkillRow> {
    const dir = this.skillDir(userId, data.slug);
    const dirExisted = existsSync(dir);
    let skillDir: FileHandle | undefined;

    // Only wipe files this call created when no completed SKILL.md lives on
    // the opened inode yet; this keeps a racing successful create intact.
    const cleanupDir = async (): Promise<void> => {
      if (dirExisted || skillDir === undefined) return;
      try {
        const existing = await lstatChild(skillDir, SKILL_FILE_NAME);
        if (existing.isFile()) return;
      } catch {
        // Missing SKILL.md means this create never finished.
      }
      await rmRecursiveAt(skillDir).catch(() => undefined);
    };

    try {
      skillDir = (await openSkillDirHandle(userId, data.slug)).handle;
      for (const packageFile of packageFiles ?? []) {
        if (
          packageFile.relPath === SKILL_FILE_NAME ||
          packageFile.relPath === SKILL_TMP_FILENAME
        ) {
          continue;
        }
        await writeFileNoFollowBeneath(skillDir, packageFile.relPath, packageFile.data);
      }
      await writeFileNoFollowAt(skillDir, SKILL_TMP_FILENAME, content);
    } catch (err) {
      if (skillDir !== undefined) {
        await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
        await cleanupDir();
        await skillDir.close().catch(() => undefined);
      }
      throw new InternalServerErrorException(
        this.i18n.t('skill.createFailed', { message: errorMessage(err) }),
      );
    }

    if (skillDir === undefined) {
      throw new InternalServerErrorException(
        this.i18n.t('skill.createFailed', { message: 'skill directory was not opened' }),
      );
    }

    let row: SkillRow;
    try {
      row = await this.prisma.skill.create({ data });
    } catch (err) {
      await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
      await cleanupDir();
      await skillDir.close().catch(() => undefined);
      if (this.isUniqueViolation(err)) {
        throw new BadRequestException(this.i18n.t(conflictKey));
      }
      throw new InternalServerErrorException(
        this.i18n.t('skill.createFailed', { message: errorMessage(err) }),
      );
    }

    try {
      await renameAt(skillDir, SKILL_TMP_FILENAME, SKILL_FILE_NAME);
    } catch (err) {
      // Roll the row back so a half-created skill cannot linger in listings.
      await this.prisma.skill
        .delete({ where: { id: row.id } })
        .catch(() => undefined);
      await unlinkAt(skillDir, SKILL_TMP_FILENAME).catch(() => undefined);
      await cleanupDir();
      await skillDir.close().catch(() => undefined);
      throw new InternalServerErrorException(
        this.i18n.t('skill.createFailed', { message: errorMessage(err) }),
      );
    }
    await skillDir.close().catch(() => undefined);
    return row;
  }

  /** Loads a skill the caller may read, or throws 404 without leaking existence. */
  private async findAccessible(userId: string, id: string): Promise<SkillRow> {
    const row = await this.prisma.skill.findFirst({
      where: {
        id,
        OR: [
          { ownerId: userId },
          { visibility: 'team' },
          { shares: { some: { userId } } },
        ],
      },
    });
    if (!row) {
      throw new NotFoundException(this.i18n.t('skill.notFound'));
    }
    return row;
  }

  /** Loads a skill the caller owns, or throws 404/403. */
  private async findOwned(userId: string, id: string): Promise<SkillRow> {
    const row = await this.prisma.skill.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException(this.i18n.t('skill.notFound'));
    }
    if (row.ownerId !== userId) {
      throw new ForbiddenException(this.i18n.t('skill.forbidden'));
    }
    return row;
  }

  /** Validates agent ids referenced by a preset/publication update. */
  private async assertAgentsExist(agentIds: string[]): Promise<void> {
    if (agentIds.length === 0) return;
    const agents = await this.prisma.agent.findMany({
      where: { id: { in: agentIds } },
      select: { id: true },
    });
    if (agents.length !== agentIds.length) {
      throw new BadRequestException(this.i18n.t('skill.agentNotFound'));
    }
  }

  /** Applies the pure field validators and maps their error to an i18n 400. */
  private assertSkillFields(
    slug: string,
    description: string,
    instructions: string,
    tags: string[],
  ): void {
    const error = validateSkillFields({ slug, description, instructions, tags });
    if (error === null) return;
    if (error === 'instructionsTooLong') {
      const body = instructions.trim();
      throw new BadRequestException(
        this.i18n.t('skill.instructionsTooLong', {
          chars: body.length,
          kib: (Buffer.byteLength(body, 'utf8') / 1024).toFixed(1),
          maxChars: SKILL_INSTRUCTIONS_MAX_CHARS,
          maxKib: SKILL_INSTRUCTIONS_MAX_BYTES / 1024,
        }),
      );
    }
    throw new BadRequestException(this.i18n.t(SKILL_FIELD_ERROR_KEYS[error]));
  }

  /** Trims tags and drops empty entries before persistence. */
  private normalizeTags(tags: string[]): string[] {
    return tags
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
  }

  /** Parses the JSON-encoded tags column, tolerating legacy/corrupt values. */
  private parseTags(raw: string): string[] {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((tag): tag is string => typeof tag === 'string');
    } catch {
      return [];
    }
  }

  /** Validates a visibility value coming from the service layer. */
  private assertVisibility(value: string): 'private' | 'team' {
    if (value !== 'private' && value !== 'team') {
      throw new BadRequestException(this.i18n.t('skill.invalidVisibility'));
    }
    return value;
  }

  /** Coerces a stored visibility column to the wire representation. */
  private asVisibility(value: string): 'private' | 'team' {
    return value === 'team' ? 'team' : 'private';
  }

  /** True when the given skill row is readable by the user. */
  private isAccessible(
    skill: { ownerId: string; visibility: string; shares: { userId: string }[] },
    userId: string,
  ): boolean {
    return (
      skill.ownerId === userId ||
      skill.visibility === 'team' ||
      skill.shares.some((share) => share.userId === userId)
    );
  }

  /** Detects a Prisma unique-constraint violation. */
  private isUniqueViolation(err: unknown): boolean {
    return (
      err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    );
  }

  /** Maps a row with relations to the shared list/detail base shape. */
  private toSummary(row: SummaryRow, userId: string): SkillSummary {
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      iconUrl: row.iconUrl,
      description: row.description,
      source: this.asSkillSource(row.source),
      catalogId: row.catalogId,
      version: row.version,
      tags: this.parseTags(row.tags),
      visibility: this.asVisibility(row.visibility),
      ownerId: row.ownerId,
      ownerName: row.owner.name,
      scope: row.ownerId === userId ? 'mine' : 'shared',
      agentIds: row.personalBindings.map((binding) => binding.agentId),
      publishedAgentIds: row.globalPublishes.map((publish) => publish.agentId),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Extends the summary with detail-only data and management flags. */
  private toDetail(
    row: SummaryRow,
    userId: string,
    isAdmin: boolean,
  ): SkillDto {
    const summary = this.toSummary(row, userId);
    const isOwner = row.ownerId === userId;
    return {
      ...summary,
      instructions: row.instructions,
      content: buildSkillMarkdown(row.slug, row.description, row.instructions),
      sharedUserIds: isOwner
        ? row.shares.map((share) => share.userId)
        : [],
      canManage: isOwner,
      canPublish: isOwner || isAdmin,
    };
  }
}
