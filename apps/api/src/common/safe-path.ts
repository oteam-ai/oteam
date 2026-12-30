/**
 * Host-side path hardening for user-controlled paths (workspace file serving,
 * uploads, skill writes). String containment checks alone follow symlinks, so
 * every resolution here walks from a directory fd with O_NOFOLLOW and never
 * re-opens a validated path. Defense in depth: the agent sandbox is the
 * primary boundary.
 */
import { constants, type Dirent } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, mkdir, open, readdir, realpath, rename, rmdir, unlink } from 'node:fs/promises';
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

/** Canonical path of an already-opened inode. */
export async function canonicalPathForHandle(handle: FileHandle): Promise<string> {
  return realpath(pathForHandle(handle));
}

/**
 * Opens a directory without following a symlink at the final component.
 * Never realpath() first: that would follow a raced-in symlink and then open
 * the target, which is outside the caller's control.
 */
async function openDirectoryNoFollow(path: string): Promise<FileHandle> {
  assertFdWalkSupported();
  let handle: FileHandle | undefined;
  try {
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    const info = await handle.stat();
    if (!info.isDirectory()) {
      throw new PathDeniedError('root is not a real directory');
    }
    return handle;
  } catch (err) {
    await closeQuietly(handle);
    denyOpenFailure(err);
  }
}

/** Opens `$OTEAM_HOME/<userId>` with O_NOFOLLOW. Caller must close `handle`. */
export async function openUserHomeHandle(
  userId: string,
): Promise<{ handle: FileHandle; path: string }> {
  const handle = await openDirectoryNoFollow(getUserHome(userId));
  try {
    return { handle, path: await canonicalPathForHandle(handle) };
  } catch (err) {
    await closeQuietly(handle);
    throw err;
  }
}

/**
 * Creates `$OTEAM_HOME/<userId>` when missing, then opens it with O_NOFOLLOW.
 * A raced-in symlink is rejected by the open. Caller must close `handle`.
 */
export async function ensureUserHomeHandle(
  userId: string,
): Promise<{ handle: FileHandle; path: string }> {
  const home = getUserHome(userId);
  try {
    const info = await lstat(home);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new PathDeniedError('user home is not a real directory');
    }
  } catch (err) {
    if (err instanceof PathDeniedError) throw err;
    if (!isFsError(err, 'ENOENT')) throw err;
    await mkdir(home, { recursive: true, mode: 0o700 });
  }
  return openUserHomeHandle(userId);
}

/**
 * Opens a directory that must live inside the user's home. The open itself
 * uses O_NOFOLLOW, so a renameat2 exchange with a symlink cannot redirect
 * the handle. Caller must close `handle`.
 */
export async function openOwnedRootHandle(
  userId: string,
  rootPath: string,
): Promise<{ handle: FileHandle; path: string }> {
  const home = await openUserHomeHandle(userId);
  let handle: FileHandle | undefined;
  try {
    handle = await openDirectoryNoFollow(rootPath);
    const path = await canonicalPathForHandle(handle);
    if (!assertInside(home.path, path) || path === home.path) {
      throw new PathDeniedError('root outside user home');
    }
    return { handle, path };
  } catch (err) {
    await closeQuietly(handle);
    throw err;
  } finally {
    await closeQuietly(home.handle);
  }
}

/**
 * Opens a workspace root as a real directory inside the user's home.
 * The open itself uses O_NOFOLLOW, so a renameat2 exchange with a symlink
 * cannot redirect the handle. Caller must close `handle`.
 */
export async function openWorkspaceRootHandle(
  userId: string,
  workspacePath: string,
): Promise<{ handle: FileHandle; path: string }> {
  return openOwnedRootHandle(userId, workspacePath);
}

/** realpath of the user home; throws when missing or swapped for a symlink. */
export async function canonicalUserHome(userId: string): Promise<string> {
  const home = await openUserHomeHandle(userId);
  try {
    return home.path;
  } finally {
    await closeQuietly(home.handle);
  }
}

/**
 * Verifies a stored root (e.g. DB workspace.path) really lives inside the
 * user's home and returns its canonical form. Rejects symlinked roots.
 */
export async function verifyRootInside(userId: string, root: string): Promise<string> {
  const opened = await openOwnedRootHandle(userId, root);
  try {
    return opened.path;
  } finally {
    await closeQuietly(opened.handle);
  }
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
  const handle = await openDirectoryNoFollow(root);
  try {
    return { handle, rootReal: await canonicalPathForHandle(handle) };
  } catch (err) {
    await closeQuietly(handle);
    throw err;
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
 * Opens an existing regular file under an already-opened root directory.
 * Does not close `rootHandle`.
 */
export async function openExistingFileAt(
  rootHandle: FileHandle,
  relPath: string,
): Promise<OpenedExistingFile> {
  const safe = assertSafeRelative(relPath);
  const segments = safe.split('/');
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
  }
}

/**
 * Opens an existing regular file under root. Every component is opened with
 * O_NOFOLLOW from a directory fd, so a later path swap cannot redirect I/O.
 */
export async function openExistingFile(root: string, relPath: string): Promise<OpenedExistingFile> {
  const { handle: rootHandle } = await openVerifiedRoot(root);
  try {
    return await openExistingFileAt(rootHandle, relPath);
  } finally {
    await closeQuietly(rootHandle);
  }
}

/**
 * Opens an existing directory under an already-opened root. An empty relative
 * path duplicates the root handle. Does not close `rootHandle`.
 */
export async function openExistingDirectoryAt(
  rootHandle: FileHandle,
  relPath: string,
): Promise<OpenedExistingDirectory> {
  const trimmed = typeof relPath === 'string' ? relPath.trim() : '';
  if (trimmed === '' || trimmed === '.') {
    const handle = await open(pathForHandle(rootHandle), constants.O_RDONLY | constants.O_DIRECTORY);
    return { handle, relativePath: '' };
  }
  const safe = assertSafeRelative(trimmed.replace(/\\/g, '/').replace(/^\/+/, ''));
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
  const { handle: rootHandle } = await openVerifiedRoot(root);
  try {
    return await openExistingDirectoryAt(rootHandle, relPath);
  } finally {
    await closeQuietly(rootHandle);
  }
}

/** Creates a new file under an opened directory without following symlinks. */
export async function writeFileExclusiveAt(
  dir: FileHandle,
  name: string,
  data: string | Buffer,
): Promise<void> {
  const handle = await open(
    childProcPath(dir, name),
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

async function mkdirChild(dir: FileHandle, name: string): Promise<void> {
  try {
    await mkdir(childProcPath(dir, name), 0o700);
  } catch (err) {
    if (!isFsError(err, 'EEXIST')) throw err;
  }
}

/** Opens or creates one child directory without following a final symlink. */
export async function openOrCreateDirectoryAt(
  parent: FileHandle,
  name: string,
): Promise<FileHandle> {
  await mkdirChild(parent, name);
  return openChild(parent, name, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
}

/**
 * Opens `$OTEAM_HOME/<userId>/.skills/<slug>` through home and `.skills` fds.
 * Creates a missing user home and missing directories. Caller must close `handle`.
 */
export async function openSkillDirHandle(
  userId: string,
  slug: string,
): Promise<{ handle: FileHandle; path: string }> {
  const home = await ensureUserHomeHandle(userId);
  let skills: FileHandle | undefined;
  let skill: FileHandle | undefined;
  try {
    skills = await openOrCreateDirectoryAt(home.handle, '.skills');
    skill = await openOrCreateDirectoryAt(skills, slug);
    const path = await canonicalPathForHandle(skill);
    if (!assertInside(home.path, path) || path === home.path) {
      throw new PathDeniedError('skill directory outside user home');
    }
    return { handle: skill, path };
  } catch (err) {
    await closeQuietly(skill);
    throw err;
  } finally {
    await closeQuietly(skills);
    await closeQuietly(home.handle);
  }
}

/**
 * Opens an existing `$OTEAM_HOME/<userId>/.skills/<slug>` without creating it.
 * Every component is opened with O_NOFOLLOW so a later path swap cannot
 * redirect I/O. Caller must close `handle`.
 */
export async function openExistingSkillDirHandle(
  userId: string,
  slug: string,
): Promise<{ handle: FileHandle; path: string }> {
  const home = await openUserHomeHandle(userId);
  let skills: FileHandle | undefined;
  let skill: FileHandle | undefined;
  try {
    skills = await openChild(
      home.handle,
      '.skills',
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    skill = await openChild(
      skills,
      slug,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    const path = await canonicalPathForHandle(skill);
    if (!assertInside(home.path, path) || path === home.path) {
      throw new PathDeniedError('skill directory outside user home');
    }
    return { handle: skill, path };
  } catch (err) {
    await closeQuietly(skill);
    throw err;
  } finally {
    await closeQuietly(skills);
    await closeQuietly(home.handle);
  }
}

/** Writes or truncates a file under an opened directory without following symlinks. */
export async function writeFileNoFollowAt(
  dir: FileHandle,
  name: string,
  data: string | Buffer,
): Promise<void> {
  const handle = await open(
    childProcPath(dir, name),
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

/**
 * Writes a relative path beneath an opened root. Missing parent directories
 * are created with O_NOFOLLOW; no component may be a symlink.
 */
export async function writeFileNoFollowBeneath(
  root: FileHandle,
  relPath: string,
  data: string | Buffer,
): Promise<void> {
  const safe = assertSafeRelative(relPath);
  const segments = safe.split('/');
  const fileName = segments.pop();
  if (fileName === undefined) {
    throw new PathDeniedError('invalid relative path');
  }
  let current = root;
  let owned = false;
  try {
    for (const segment of segments) {
      const next = await openOrCreateDirectoryAt(current, segment);
      if (owned) await closeQuietly(current);
      current = next;
      owned = true;
    }
    await writeFileNoFollowAt(current, fileName, data);
  } finally {
    if (owned) await closeQuietly(current);
  }
}

/** Renames one child of an opened directory; both names stay on that inode. */
export async function renameAt(dir: FileHandle, from: string, to: string): Promise<void> {
  await rename(childProcPath(dir, from), childProcPath(dir, to));
}

/** Unlinks one child of an opened directory; missing files are ignored. */
export async function unlinkAt(dir: FileHandle, name: string): Promise<void> {
  try {
    await unlink(childProcPath(dir, name));
  } catch (err) {
    if (!isFsError(err, 'ENOENT')) throw err;
  }
}

/** Recursively removes the contents of an opened directory without following symlinks. */
export async function rmRecursiveAt(dir: FileHandle): Promise<void> {
  const entries = await readdir(pathForHandle(dir), { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      const child = await openChild(
        dir,
        entry.name,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        await rmRecursiveAt(child);
      } finally {
        await closeQuietly(child);
      }
      await rmdir(childProcPath(dir, entry.name));
    } else {
      await unlinkAt(dir, entry.name);
    }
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
  const { handle: rootHandle, rootReal } = await openVerifiedRoot(root);
  let opened: OpenedExistingFile | undefined;
  try {
    opened = await openExistingFileAt(rootHandle, relPath);
    const targetReal = await canonicalPathForHandle(opened.handle);
    if (!assertInside(rootReal, targetReal) || targetReal === rootReal) {
      throw new PathDeniedError('path outside the allowed root');
    }
    return targetReal;
  } finally {
    await closeQuietly(opened?.handle);
    await closeQuietly(rootHandle);
  }
}

/**
 * Resolves a write target under root. The nearest existing ancestor directory
 * is canonicalized and must stay inside root; no intermediate component may
 * be a symlink. An existing final component must be a regular file.
 */
export async function resolveForWrite(root: string, relPath: string): Promise<string> {
  const safe = assertSafeRelative(relPath);
  const { handle: rootHandle, rootReal } = await openVerifiedRoot(root);
  await closeQuietly(rootHandle);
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
