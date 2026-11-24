/**
 * Host-side path hardening for user-controlled paths (workspace file serving,
 * uploads, skill writes). String containment checks alone follow symlinks, so
 * every resolution here canonicalizes with realpath and rejects symlinks.
 * Defense in depth: the agent sandbox is the primary boundary.
 */
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getUserHome } from '../config/paths';

export class PathDeniedError extends Error {
  readonly code = 'E_PATH_DENIED';
  constructor(message = 'path outside the allowed root') {
    super(message);
    this.name = 'PathDeniedError';
  }
}

/** Rejects NUL bytes, absolute paths, parent traversal, and empty input. */
export function assertSafeRelative(relPath: string): string {
  if (typeof relPath !== 'string' || relPath === '' || relPath.includes('\0')) {
    throw new PathDeniedError('invalid relative path');
  }
  const normalized = relPath.replace(/\\/g, '/');
  if (isAbsolute(normalized) || normalized.startsWith('/')) {
    throw new PathDeniedError('absolute path not allowed');
  }
  const segments = normalized.split('/').filter((part) => part !== '' && part !== '.');
  if (segments.length === 0 || segments.includes('..')) {
    throw new PathDeniedError('parent traversal not allowed');
  }
  return segments.join('/');
}

/** Containment via path.relative — never string prefix (u1 vs u10). */
export function assertInside(rootReal: string, targetReal: string): boolean {
  const rel = relative(rootReal, targetReal);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** realpath of the user home; throws when missing or swapped for a symlink. */
export async function canonicalUserHome(userId: string): Promise<string> {
  const home = getUserHome(userId);
  const info = await lstat(home);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new PathDeniedError('user home is not a real directory');
  }
  return realpath(home);
}

/**
 * Verifies a stored root (e.g. DB workspace.path) really lives inside the
 * user's home and returns its canonical form. Rejects symlinked roots.
 */
export async function verifyRootInside(userId: string, root: string): Promise<string> {
  const homeReal = await canonicalUserHome(userId);
  const info = await lstat(root);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new PathDeniedError('root is not a real directory');
  }
  const rootReal = await realpath(root);
  if (!assertInside(homeReal, rootReal)) {
    throw new PathDeniedError('root outside user home');
  }
  return rootReal;
}

async function assertRealRoot(root: string): Promise<string> {
  const info = await lstat(root);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new PathDeniedError('root is not a real directory');
  }
  return realpath(root);
}

/**
 * Resolves an existing file under root. Rejects a symlinked final component
 * (even when its target is inside root), intermediate symlink escapes, and
 * anything outside root after canonicalization.
 */
export async function resolveExistingFile(root: string, relPath: string): Promise<string> {
  const safe = assertSafeRelative(relPath);
  const rootReal = await assertRealRoot(root);
  const target = resolve(rootReal, safe);
  const info = await lstat(target);
  if (info.isSymbolicLink()) {
    throw new PathDeniedError('symlinked file not allowed');
  }
  const targetReal = await realpath(target);
  if (!assertInside(rootReal, targetReal) || targetReal === rootReal) {
    throw new PathDeniedError('path outside the allowed root');
  }
  return targetReal;
}

/**
 * Resolves a write target under root. The nearest existing ancestor directory
 * is canonicalized and must stay inside root; no intermediate component may
 * be a symlink. An existing final component must be a regular file.
 */
export async function resolveForWrite(root: string, relPath: string): Promise<string> {
  const safe = assertSafeRelative(relPath);
  const rootReal = await assertRealRoot(root);
  const target = resolve(rootReal, safe);

  const missing: string[] = [];
  let dir = dirname(target);
  for (;;) {
    let info;
    try {
      info = await lstat(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      missing.push(basename(dir));
      const parent = dirname(dir);
      if (parent === dir) throw new PathDeniedError('no existing ancestor');
      dir = parent;
      continue;
    }
    if (info.isSymbolicLink()) {
      throw new PathDeniedError('symlinked directory not allowed');
    }
    if (!info.isDirectory()) {
      throw new PathDeniedError('ancestor is not a directory');
    }
    break;
  }
  const dirReal = await realpath(dir);
  if (!assertInside(rootReal, dirReal)) {
    throw new PathDeniedError('path outside the allowed root');
  }
  const canonical = resolve(dirReal, ...missing.reverse(), basename(target));

  try {
    const existing = await lstat(canonical);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new PathDeniedError('write target is not a regular file');
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return canonical;
}

/** Convenience: join then resolveForWrite, for callers building paths. */
export async function resolveWriteTarget(root: string, ...parts: string[]): Promise<string> {
  return resolveForWrite(root, join(...parts));
}

/** Writes without following a symlinked final component (O_NOFOLLOW). */
export async function writeFileNoFollow(path: string, data: string | Buffer): Promise<void> {
  const handle = await open(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}