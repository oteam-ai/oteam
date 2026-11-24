import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { ChangedFile } from '@oteam/shared';

/** Directories that are never relevant for per-turn change lists. */
const IGNORED_DIRECTORIES = new Set([
  'node_modules', '.git', '.next', '.turbo', '.cache', '.venv', 'venv',
  '__pycache__', 'dist', 'build', 'out', 'coverage', 'target', 'vendor',
]);

/** Bounded scan so a giant workspace cannot stall a chat turn. */
const MAX_FILES = 5000;
const MAX_CHANGES = 100;

interface FileMeta {
  size: number;
  mtimeMs: number;
}

export type WorkspaceSnapshot = Map<string, FileMeta>;

/** Snapshot workspace file sizes/mtimes, skipping heavy generated directories. */
export async function snapshotWorkspace(root: string): Promise<WorkspaceSnapshot> {
  const snapshot: WorkspaceSnapshot = new Map();
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch {
    return snapshot;
  }
  const pending: string[] = [canonicalRoot];
  while (pending.length > 0 && snapshot.size < MAX_FILES) {
    const directory = pending.pop();
    if (directory === undefined) break;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (snapshot.size >= MAX_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) pending.push(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const info = await stat(absolute);
        const path = relative(canonicalRoot, absolute).split(sep).join('/');
        snapshot.set(path, { size: info.size, mtimeMs: info.mtimeMs });
      } catch {
        // A file that vanished mid-scan is simply absent from this snapshot.
      }
    }
  }
  return snapshot;
}

/** Added or modified files between two snapshots (deletions are not listed). */
export function diffWorkspaceSnapshots(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
): ChangedFile[] {
  const changes: ChangedFile[] = [];
  for (const [path, meta] of after) {
    const previous = before.get(path);
    if (previous !== undefined && previous.size === meta.size && previous.mtimeMs === meta.mtimeMs) {
      continue;
    }
    changes.push({
      path,
      name: path.split('/').at(-1) ?? path,
      changeType: previous === undefined ? 'added' : 'modified',
      size: meta.size,
      mtimeMs: meta.mtimeMs,
    });
    if (changes.length >= MAX_CHANGES) break;
  }
  return changes.sort((left, right) => left.path.localeCompare(right.path));
}
