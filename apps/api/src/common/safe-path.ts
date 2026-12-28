/**
 * Host-side path hardening for user-controlled paths (workspace file serving,
 * uploads, skill writes). String containment checks alone follow symlinks, so
 * every resolution here walks from a directory fd with O_NOFOLLOW and never
 * re-opens a validated path. Defense in depth: the agent sandbox is the
 * primary boundary.
 */
import { constants, type Dirent } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getUserHome } from '../config/paths';

export class PathDeniedError extends Error {
  readonly code = 'E_PATH_DENIED';
  constructor(message = 'path outside the allowed root') {
    super(message);
    this.name = 'PathDeniedError';
  }
}

/** File opened beneath a trusted root; callers must close `handle`. */
export interface OpenedExistingFile {
  handle: FileHandle;
  name: string;
  relativePath: string;
  size: number;
}

/** Directory opened beneath a trusted root; callers must close `handle`. */
export interface OpenedExistingDirectory {
  handle: FileHandle;
  relativePath: string;
}

const PROC_SELF_FD = '/proc/self/fd';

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

function assertFdWalkSupported(): void {
  if (
    process.platform !== 'linux' ||
    typeof constants.O_NOFOLLOW !== 'number' ||
    typeof constants.O_DIRECTORY !== 'number'
  ) {
    throw new PathDeniedError('secure path open requires Linux O_NOFOLLOW');
  }
}

function isFsError(err: unknown, code: string): boolean {
  return (err as NodeJS.ErrnoException).code === code;
}

function denyOpenFailure(err: unknown): never {
  if (err instanceof PathDeniedError) throw err;
  if (isFsError(err, 'ENOENT')) throw err;
  throw new PathDeniedError('path could not be opened safely');
}

function assertPathComponent(name: string): string {
  if (
    name === '' ||
    name === '.' ||
    name === '..' ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new PathDeniedError('invalid path component');
  }
  return name;
}

/** Path of an already-opened inode; immune to later rename/symlink swaps. */
export function pathForHandle(handle: FileHandle): string {
  return `${PROC_SELF_FD}/${handle.fd}`;
}

function childProcPath(dir: FileHandle, name: string): string {
  return `${pathForHandle(dir)}/${assertPathComponent(name)}`;
}

async function closeQuietly(handle: FileHandle | undefined): Promise<void> {
  if (handle === undefined) return;
  await handle.close().catch(() => undefined);
}

async function openVerifiedRoot(root: string): Promise<{ handle: FileHandle; rootReal: string }> {
  assertFdWalkSupported();
  const rootReal = await assertRealRoot(root);
  let handle: FileHandle | undefined;
  try {
    handle = await open(
      rootReal,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    const info = await handle.stat();
    if (!info.isDirectory()) {
      throw new PathDeniedError('root is not a real directory');
    }
    return { handle, rootReal };
  } catch (err) {
    await closeQuietly(handle);
    denyOpenFailure(err);
  }
}

async function openChild(
  dir: FileHandle,
  name: string,
  flags: number,
): Promise<FileHandle> {
  try {
    return await open(childProcPath(dir, name), flags);
  } catch (err) {
    denyOpenFailure(err);
  }
}

/**
 * Walks `segments` from an opened root without following any symlink.
 * Intermediate components must be directories; the final flags are caller-chosen.
 */
async function walkFromRoot(
  rootHandle: FileHandle,
  segments: string[],
  finalFlags: number,
): Promise<FileHandle> {
  let current = rootHandle;
  let owned = false;
  try {
    for (let index = 0; index < segments.length; index += 1) {
      const last = index === segments.length - 1;
      const flags = last
        ? finalFlags
        : constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
      const next = await openChild(current, segments[index], flags);
      if (owned) await closeQuietly(current);
      current = next;
      owned = true;
    }
    if (!owned) {
      throw new PathDeniedError('invalid relative path');
    }
    return current;
  } catch (err) {
    if (owned) await closeQuietly(current);
    throw err;
  }
}

/**
 * Opens an existing regular file under root. Every component is opened with
 * O_NOFOLLOW from a directory fd, so a later path swap cannot redirect I/O.
 */
export async function openExistingFile(root: string, relPath: string): Promise<OpenedExistingFile> {
  const safe = assertSafeRelative(relPath);
  const segments = safe.split('/');
  const { handle: rootHandle } = await openVerifiedRoot(root);
  let fileHandle: FileHandle | undefined;
  try {
    fileHandle = await walkFromRoot(
      rootHandle,
      segments,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = await fileHandle.stat();
    if (!info.isFile()) {
      throw new PathDeniedError('not a regular file');
    }
    return {
      handle: fileHandle,
      name: segments[segments.length - 1],
      relativePath: safe,
      size: info.size,
    };
  } catch (err) {
    await closeQuietly(fileHandle);
    throw err;
  } finally {
    await closeQuietly(rootHandle);
  }
}

/**
 * Opens an existing directory under root. An empty relative path opens the
 * root itself. Intermediate and final components refuse symlinks.
 */
export async function openExistingDirectory(
  root: string,
  relPath: string,
): Promise<OpenedExistingDirectory> {
  const trimmed = typeof relPath === 'string' ? relPath.trim() : '';
  if (trimmed === '' || trimmed === '.') {
    const { handle } = await openVerifiedRoot(root);
    return { handle, relativePath: '' };
  }
  const safe = assertSafeRelative(trimmed.replace(/\\/g, '/').replace(/^\/+/, ''));
  const { handle: rootHandle } = await openVerifiedRoot(root);
  let dirHandle: FileHandle | undefined;
  try {
    dirHandle = await walkFromRoot(
      rootHandle,
      safe.split('/'),
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    const info = await dirHandle.stat();
    if (!info.isDirectory()) {
      throw new PathDeniedError('not a directory');
    }
    return { handle: dirHandle, relativePath: safe };
  } catch (err) {
    await closeQuietly(dirHandle);
    throw err;
  } finally {
    await closeQuietly(rootHandle);
  }
}

/** Directory listing against an opened directory fd, not a mutable path. */
export async function readDirectoryHandle(dir: FileHandle): Promise<Dirent[]> {
  return readdir(pathForHandle(dir), { withFileTypes: true });
}

/** lstat of one child of an opened directory; does not follow a final symlink. */
export async function lstatChild(dir: FileHandle, name: string) {
  return lstat(childProcPath(dir, name));
}

/**
 * Resolves an existing file under root. Rejects a symlinked final component
 * (even when its target is inside root), intermediate symlink escapes, and
 * anything outside root after canonicalization.
 *
 * Serving file bytes must use {@link openExistingFile} and read from the
 * returned handle; re-opening this path is racy.
 */
export async function resolveExistingFile(root: string, relPath: string): Promise<string> {
  const opened = await openExistingFile(root, relPath);
  try {
    const rootReal = await realpath(root);
    const targetReal = await realpath(pathForHandle(opened.handle));
    if (!assertInside(rootReal, targetReal) || targetReal === rootReal) {
      throw new PathDeniedError('path outside the allowed root');
    }
    return targetReal;
  } finally {
    await closeQuietly(opened.handle);
  }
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
