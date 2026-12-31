/**
 * Installs skills.sh packages through the official `skills` CLI
 * (`npx skills add <owner>/<repo> --skill <id> -a universal --copy -y`).
 *
 * The CLI has no target-directory flag, so it runs inside a throwaway staging
 * directory where the universal agent layout places the package at
 * `.agents/skills/<name>/`. The staged files are read into memory and the
 * staging directory is removed by the caller's `cleanup()`, which keeps the
 * install atomic from the skill store's point of view and avoids cross-device
 * renames. Failures surface as plain errors; the market facade maps them to
 * 502 — there is deliberately no HTTP fallback.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentEnv } from '../../agents/sandbox/env';
import {
  PathDeniedError,
  lstatChild,
  openExistingDirectory,
  openExistingDirectoryAt,
  openExistingFileAt,
  readDirectoryHandle,
} from '../../common/safe-path';
import type { SkillPackageFile } from './zip';

const execFileAsync = promisify(execFile);

/** Mirrors the package limits enforced by zip.ts for downloaded archives. */
const PACKAGE_MAX_FILES = 1000;
const PACKAGE_MAX_BYTES = 25 * 1024 * 1024;

/** Hard timeout for one CLI run (cold npx cache + git clone can be slow). */
const CLI_TIMEOUT_MS = 120_000;

/** Conservative charset for ref segments passed as CLI arguments. */
const SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

export interface SkillsShInstallRef {
  owner: string;
  repo: string;
  skillId: string;
}

/**
 * Parses an `owner/repo/skillId` install ref. Returns null for anything that
 * is not three plain segments, so no argument can escape into CLI flags or
 * shell syntax (the spawn itself uses execFile without a shell).
 */
export function parseSkillsShInstallRef(ref: string): SkillsShInstallRef | null {
  const parts = ref.split('/');
  if (parts.length !== 3) return null;
  for (const part of parts) {
    if (
      !SEGMENT_PATTERN.test(part) ||
      part.startsWith('-') ||
      part.includes('..')
    ) {
      return null;
    }
  }
  return { owner: parts[0], repo: parts[1], skillId: parts[2] };
}

function isSkippableOpenError(err: unknown): boolean {
  if (err instanceof PathDeniedError) return true;
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR';
}

/**
 * Reads every regular file of an already-opened skill directory into memory,
 * skipping the canonical SKILL.md (always regenerated from the database) and
 * symlinks. Walks from the directory fd with O_NOFOLLOW so a later path swap
 * cannot redirect the copy. Enforces the same file/byte caps as archive
 * extraction.
 */
export async function readSkillPackageDirAt(dir: FileHandle): Promise<SkillPackageFile[]> {
  const files: SkillPackageFile[] = [];
  let totalBytes = 0;
  const walk = async (current: FileHandle, prefix: string): Promise<void> => {
    const entries = await readDirectoryHandle(current);
    for (const entry of entries) {
      let info;
      try {
        info = await lstatChild(current, entry.name);
      } catch (err) {
        if (isSkippableOpenError(err)) continue;
        throw err;
      }
      if (info.isSymbolicLink()) continue;
      const relPath = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (info.isDirectory()) {
        let child: FileHandle | undefined;
        try {
          child = (await openExistingDirectoryAt(current, entry.name)).handle;
        } catch (err) {
          if (isSkippableOpenError(err)) continue;
          throw err;
        }
        try {
          await walk(child, relPath);
        } finally {
          await child.close().catch(() => undefined);
        }
        continue;
      }
      if (!info.isFile()) continue;
      if (relPath === 'SKILL.md' || relPath === '.SKILL.md.tmp') continue;
      let opened;
      try {
        opened = await openExistingFileAt(current, entry.name);
      } catch (err) {
        if (isSkippableOpenError(err)) continue;
        throw err;
      }
      try {
        const data = await opened.handle.readFile();
        totalBytes += data.length;
        if (totalBytes > PACKAGE_MAX_BYTES) {
          throw new Error('skill package exceeds the 25 MiB limit');
        }
        if (files.length >= PACKAGE_MAX_FILES) {
          throw new Error('skill package exceeds the 1000-file limit');
        }
        files.push({ relPath, data });
      } finally {
        await opened.handle.close().catch(() => undefined);
      }
    }
  };
  await walk(dir, '');
  return files;
}

/**
 * Reads every regular file of an installed skill directory into memory.
 * The directory itself is opened with O_NOFOLLOW; a symlink at `dir` is
 * rejected rather than followed.
 */
export async function readSkillPackageDir(dir: string): Promise<SkillPackageFile[]> {
  const opened = await openExistingDirectory(dir, '');
  try {
    return await readSkillPackageDirAt(opened.handle);
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

/**
 * Runs the skills CLI in a staging directory and returns the staged package
 * files plus a cleanup callback. The caller must invoke `cleanup()` in a
 * `finally` block; every failure path here already cleaned up.
 */
export async function stageSkillsShPackage(
  ref: string,
): Promise<{ files: SkillPackageFile[]; cleanup: () => Promise<void> }> {
  const parsed = parseSkillsShInstallRef(ref);
  if (parsed === null) {
    throw new Error(`invalid skills.sh install ref: ${ref}`);
  }

  const stage = await mkdtemp(join(tmpdir(), 'oteam-skill-'));
  const cleanup = async (): Promise<void> => {
    await rm(stage, { recursive: true, force: true }).catch(() => undefined);
  };

  try {
    await execFileAsync(
      'npx',
      [
        '-y',
        'skills',
        'add',
        `${parsed.owner}/${parsed.repo}`,
        '--skill',
        parsed.skillId,
        '-a',
        'universal',
        '--copy',
        '-y',
      ],
      {
        cwd: stage,
        timeout: CLI_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
        env: buildAgentEnv({
          home: stage,
          tmpdir: stage,
          pathPrefix: dirname(process.execPath),
          extra: {
            DISABLE_TELEMETRY: '1',
            DO_NOT_TRACK: '1',
            npm_config_yes: 'true',
          },
        }),
      },
    );
  } catch (err) {
    await cleanup();
    const stderr = (err as { stderr?: string }).stderr ?? '';
    const detail =
      stderr.trim().slice(-500) ||
      (err instanceof Error ? err.message : String(err));
    throw new Error(`npx skills add failed for ${ref}: ${detail}`);
  }

  try {
    const skillsRoot = join(stage, '.agents', 'skills');
    let packageDir = join(skillsRoot, parsed.skillId);
    if (!existsSync(join(packageDir, 'SKILL.md'))) {
      // The CLI may normalize the folder name; accept a unique staged skill.
      const names = existsSync(skillsRoot)
        ? (await readdir(skillsRoot, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
        : [];
      const withMarkdown = names.filter((name) =>
        existsSync(join(skillsRoot, name, 'SKILL.md')),
      );
      if (withMarkdown.length !== 1) {
        throw new Error(`skills CLI did not stage exactly one skill for ${ref}`);
      }
      packageDir = join(skillsRoot, withMarkdown[0]);
    }
    const files = await readSkillPackageDir(packageDir);
    return { files, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}