/**
 * One-time migration of the legacy skill store (`$OTEAM_HOME/skills`) into the
 * per-user roots (`$OTEAM_USER_HOME/.skills`). Runs at module init before
 * the API serves requests; idempotent and never fatal — a directory that cannot
 * be moved is logged and left in place.
 */
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { getLegacySkillsHome, getSkillsHome } from './paths';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function listDirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

export async function migrateSkillsHome(): Promise<void> {
  const legacy = getLegacySkillsHome();
  if (!existsSync(legacy)) return;

  let moved = 0;
  let skipped = 0;
  let owners: string[];
  try {
    owners = await listDirs(legacy);
  } catch (err) {
    console.warn(`[skills] cannot read legacy skills home ${legacy}: ${message(err)}`);
    return;
  }

  for (const owner of owners) {
    let slugs: string[];
    try {
      slugs = await listDirs(join(legacy, owner));
    } catch (err) {
      console.warn(`[skills] cannot read legacy owner dir ${owner}: ${message(err)}`);
      continue;
    }
    for (const slug of slugs) {
      const from = join(legacy, owner, slug);
      const to = join(getSkillsHome(owner), slug);
      try {
        if (existsSync(to)) {
          skipped += 1;
          continue;
        }
        await mkdir(getSkillsHome(owner), { recursive: true });
        try {
          await rename(from, to);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
          // Cross-device move: copy first, remove the source only afterwards.
          await cp(from, to, { recursive: true });
          await rm(from, { recursive: true, force: true });
        }
        moved += 1;
      } catch (err) {
        console.warn(`[skills] migration left ${from} in place: ${message(err)}`);
      }
    }
  }

  if (moved > 0 || skipped > 0) {
    console.log(
      `[skills] migrated ${moved} skill dir(s) into per-user homes (${skipped} already present)`,
    );
  }
}