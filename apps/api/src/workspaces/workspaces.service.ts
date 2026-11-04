import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Workspace as WorkspaceRow } from '@prisma/client';
import type { Workspace } from '@oteam/shared';
import { mkdir, rename, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { getUserHome } from '../config/paths';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';

/** Maximum workspace directory name length, in characters. */
export const WORKSPACE_NAME_MAX_LENGTH = 64;

/**
 * Workspace CRUD. A workspace is a named directory under the user's home:
 * `$OTEAM_HOME/<userId>/<name>`. The row is the source of truth; the directory
 * is created eagerly so agents can immediately run with `cwd = path`.
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  /** All workspaces of a user, oldest first, with non-archived conversation counts. */
  async list(userId: string): Promise<Workspace[]> {
    const workspaces = await this.prisma.workspace.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        _count: { select: { conversations: { where: { archived: false } } } },
      },
    });
    return workspaces.map((workspace) => ({
      ...this.toShared(workspace),
      conversationCount: workspace._count.conversations,
    }));
  }

  async get(userId: string, id: string): Promise<Workspace> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }
    return this.toShared(workspace);
  }

  /**
   * Validates the requested name, creates `$OTEAM_HOME/<userId>/<name>`, and
   * persists the row. Duplicate names are a 400; filesystem/database failures
   * are a 500 with an i18n message.
   */
  async create(userId: string, rawName: string): Promise<Workspace> {
    const name = this.normalizeName(rawName);

    // Reject duplicates before touching the filesystem so a failed request has
    // no side effects. The unique constraint below still guards the race.
    const existing = await this.prisma.workspace.findUnique({
      where: { userId_name: { userId, name } },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    const path = join(getUserHome(userId), name);
    try {
      await mkdir(path, { recursive: true });
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.createFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    try {
      const workspace = await this.prisma.workspace.create({
        data: { userId, name, path },
      });
      return this.toShared(workspace);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
      }
      throw new InternalServerErrorException(
        this.i18n.t('workspace.createFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  /**
   * Renames a workspace (row + directory). The row is only updated after the
   * directory move succeeds; if the DB write then fails the move is reverted so
   * disk and database stay consistent. Renaming to the current name is a no-op.
   */
  async rename(
    userId: string,
    id: string,
    rawName: string,
  ): Promise<Workspace> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }

    const name = this.normalizeName(rawName);
    if (name === workspace.name) {
      return this.toShared(workspace);
    }

    // A duplicate name is rejected before touching the filesystem.
    const existing = await this.prisma.workspace.findUnique({
      where: { userId_name: { userId, name } },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    const oldPath = workspace.path;
    const newPath = join(getUserHome(userId), name);
    const fail: (err: unknown) => never = (err) => {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.renameFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    };

    // Never clobber an existing directory (registered or orphaned).
    if (await this.pathExists(newPath, fail)) {
      throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
    }

    let moved = false;
    if (newPath !== oldPath && (await this.pathExists(oldPath, fail))) {
      try {
        await rename(oldPath, newPath);
        moved = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST' || code === 'ENOTEMPTY' || code === 'EPERM') {
          throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
        }
        fail(err);
      }
    }

    try {
      const updated = await this.prisma.workspace.update({
        where: { id: workspace.id },
        data: { name, path: newPath },
        include: {
          _count: { select: { conversations: { where: { archived: false } } } },
        },
      });
      return {
        ...this.toShared(updated),
        conversationCount: updated._count.conversations,
      };
    } catch (err) {
      if (moved) {
        // Best effort: put the directory back so disk matches the unchanged row.
        try {
          await rename(newPath, oldPath);
        } catch {
          // The 500 below covers the failure; the row still points at its path.
        }
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new BadRequestException(this.i18n.t('workspace.duplicateName'));
      }
      fail(err);
    }
  }

  /**
   * Deletes the workspace row only. The directory on disk is intentionally
   * kept (conversations stay alive as ungrouped via `onDelete: SetNull`).
   */
  async remove(userId: string, id: string): Promise<{ ok: true }> {
    const workspace = await this.prisma.workspace.findFirst({
      where: { id, userId },
    });
    if (!workspace) {
      throw new NotFoundException(this.i18n.t('workspace.notFound'));
    }

    try {
      await this.prisma.workspace.delete({ where: { id: workspace.id } });
    } catch (err) {
      throw new InternalServerErrorException(
        this.i18n.t('workspace.deleteFailed', {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return { ok: true };
  }

  /** True when the path exists; non-ENOENT stat errors become a 500. */
  private async pathExists(
    path: string,
    fail: (err: unknown) => never,
  ): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      return fail(err);
    }
  }

  /** Maps a Prisma row to the shared wire shape (ISO timestamps). */
  private toShared(workspace: WorkspaceRow): Workspace {
    return {
      id: workspace.id,
      userId: workspace.userId,
      name: workspace.name,
      path: workspace.path,
      createdAt: workspace.createdAt.toISOString(),
      updatedAt: workspace.updatedAt.toISOString(),
    };
  }

  /**
   * Trims and validates a workspace name: 1..64 chars, no path separators,
   * no parent traversal, no NUL bytes, not absolute, no leading dot (hidden
   * or special entries). Throws a 400 with the `workspace.invalidName` key.
   */
  private normalizeName(rawName: string): string {
    const name = rawName.trim();
    const invalid = (): never => {
      throw new BadRequestException(this.i18n.t('workspace.invalidName'));
    };

    if (
      name.length === 0 ||
      name.length > WORKSPACE_NAME_MAX_LENGTH ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes('\0') ||
      name.includes('..') ||
      name.startsWith('.') ||
      isAbsolute(name)
    ) {
      invalid();
    }
    return name;
  }
}
