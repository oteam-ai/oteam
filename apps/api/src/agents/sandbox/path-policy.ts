/**
 * Sandbox path policy, shared by the bwrap child and the host backend.
 * Self-contained: only node builtins plus the sandbox error types, so the
 * compiled child can run inside the namespace without host modules.
 *
 * Every tool path is canonicalized with realpath and must stay inside one of
 * the roots (user home + private /tmp). Symlinks are rejected outright in v1;
 * write resolution additionally refuses symlinked ancestors.
 */
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { SandboxError } from './sandbox';

export interface PathPolicyOptions {
  /** Allowed roots, e.g. [userHome, '/tmp']. Must exist. */
  roots: string[];
  /** read-only permission denies all write resolution. */
  writable: boolean;
}

export interface PathPolicy {
  resolveRead(path: string, base?: string): Promise<string>;
  resolveWrite(path: string, base?: string): Promise<string>;
  /** Like resolveWrite but the target may be an existing directory (mkdir). */
  resolveWriteDir(path: string, base?: string): Promise<string>;
  resolveDir(path: string, base?: string): Promise<string>;
}

function denied(message: string): SandboxError {
  return new SandboxError('E_PATH_DENIED', message);
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isEnoent(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === 'ENOENT';
}

export async function createPathPolicy(opts: PathPolicyOptions): Promise<PathPolicy> {
  if (opts.roots.length === 0) throw denied('no allowed roots');
  const roots: string[] = [];
  for (const root of opts.roots) {
    const info = await lstat(root);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw denied('root is not a real directory');
    }
    roots.push(await realpath(root));
  }

  function lexical(path: string, base?: string): string {
    if (typeof path !== 'string' || path === '' || path.includes('\0')) {
      throw denied('invalid path');
    }
    if (path.split('/').includes('..')) {
      throw denied('parent traversal not allowed');
    }
    const target = isAbsolute(path) ? resolve(path) : resolve(base ?? roots[0], path);
    if (!roots.some((root) => inside(root, target))) {
      throw denied('path outside the allowed roots');
    }
    return target;
  }

  function assertContained(targetReal: string): void {
    if (!roots.some((root) => inside(root, targetReal))) {
      throw denied('path outside the allowed roots');
    }
  }

  async function resolveExisting(path: string, base?: string): Promise<string> {
    const target = lexical(path, base);
    let info;
    try {
      info = await lstat(target);
    } catch (err) {
      if (isEnoent(err)) throw new SandboxError('E_NOT_FOUND', 'path not found');
      throw new SandboxError('E_IO', 'stat failed');
    }
    if (info.isSymbolicLink()) throw denied('symlinked path not allowed');
    const targetReal = await realpath(target);
    assertContained(targetReal);
    return targetReal;
  }

  async function resolveForWrite(
    path: string,
    base: string | undefined,
    finalKind: 'file' | 'dir',
  ): Promise<string> {
    if (!opts.writable) throw denied('read-only sandbox');
    const target = lexical(path, base);

    // The root itself is a valid mkdir target; its parent lies outside roots,
    // so the ancestor walk below cannot handle it.
    let targetInfo = null;
    try {
      targetInfo = await lstat(target);
    } catch (err) {
      if (!isEnoent(err)) throw new SandboxError('E_IO', 'stat failed');
    }
    if (targetInfo?.isSymbolicLink()) throw denied('symlinked path not allowed');
    if (targetInfo) {
      const targetReal = await realpath(target);
      if (roots.includes(targetReal)) {
        if (finalKind === 'dir' && targetInfo.isDirectory()) return targetReal;
        throw denied(`write target is not a regular ${finalKind}`);
      }
    }

    const missing: string[] = [];
    let dir = dirname(target);
    for (;;) {
      let info;
      try {
        info = await lstat(dir);
      } catch (err) {
        if (!isEnoent(err)) throw new SandboxError('E_IO', 'stat failed');
        missing.push(basename(dir));
        const parent = dirname(dir);
        if (parent === dir) throw denied('no existing ancestor');
        dir = parent;
        continue;
      }
      if (info.isSymbolicLink()) throw denied('symlinked directory not allowed');
      if (!info.isDirectory()) throw denied('ancestor is not a directory');
      break;
    }
    const dirReal = await realpath(dir);
    assertContained(dirReal);
    const canonical = resolve(dirReal, ...missing.reverse(), basename(target));

    try {
      const existing = await lstat(canonical);
      const ok =
        finalKind === 'file' ? existing.isFile() : existing.isDirectory();
      if (existing.isSymbolicLink() || !ok) {
        throw denied(`write target is not a regular ${finalKind}`);
      }
    } catch (err) {
      if (err instanceof SandboxError) throw err;
      if (!isEnoent(err)) throw new SandboxError('E_IO', 'stat failed');
    }
    return canonical;
  }

  return {
    resolveRead: resolveExisting,

    async resolveDir(path: string, base?: string): Promise<string> {
      const targetReal = await resolveExisting(path, base);
      const info = await lstat(targetReal);
      if (!info.isDirectory()) throw denied('not a directory');
      return targetReal;
    },

    resolveWrite(path: string, base?: string): Promise<string> {
      return resolveForWrite(path, base, 'file');
    },

    resolveWriteDir(path: string, base?: string): Promise<string> {
      return resolveForWrite(path, base, 'dir');
    },
  };
}