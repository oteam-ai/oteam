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
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentEnv } from '../../agents/sandbox/env';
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

/**
 * Reads every regular file of an installed skill directory into memory,
 * skipping the canonical SKILL.md (always regenerated from the database) and
 * symlinks. Enforces the same file/byte caps as archive extraction.
 */
export async function readSkillPackageDir(dir: string): Promise<SkillPackageFile[]> {
  const files: SkillPackageFile[] = [];
  let totalBytes = 0;
  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relPath = relative(dir, full).split(sep).join('/');
      if (relPath === 'SKILL.md' || relPath === '.SKILL.md.tmp') continue;
      const data = await readFile(full);
      totalBytes += data.length;
      if (totalBytes > PACKAGE_MAX_BYTES) {
        throw new Error('skill package exceeds the 25 MiB limit');
      }
      if (files.length >= PACKAGE_MAX_FILES) {
        throw new Error('skill package exceeds the 1000-file limit');
      }
      files.push({ relPath, data });
    }
  };
  await walk(dir);
  return files;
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