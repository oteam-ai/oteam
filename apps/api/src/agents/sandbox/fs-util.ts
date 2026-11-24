/**
 * Filesystem helpers shared by the bwrap child and the host backend.
 * Self-contained (node builtins only) so it runs inside the sandbox.
 */
import * as fsp from 'node:fs/promises';

export function globToRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i += 1;
        if (pattern[i + 1] === '/') {
          re += '(?:.*/)?';
          i += 1;
        } else {
          re += '.*';
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

/** Recursive JS glob (no fd/glob dependency); returns paths relative to cwd. */
export async function walkGlob(
  cwdReal: string,
  pattern: string,
  ignore: string[],
  limit: number,
): Promise<string[]> {
  const match = globToRegExp(pattern);
  const ignores = ignore.map(globToRegExp);
  const results: string[] = [];
  let visited = 0;

  async function visit(relDir: string): Promise<void> {
    if (results.length >= limit || visited > 200_000) return;
    const absDir = relDir === '' ? cwdReal : `${cwdReal}/${relDir}`;
    let entries;
    try {
      entries = await fsp.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit || visited > 200_000) return;
      visited += 1;
      if (entry.isSymbolicLink()) continue;
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!ignores.some((re) => re.test(`${rel}/`))) await visit(rel);
      } else if (entry.isFile()) {
        if (match.test(rel) && !ignores.some((re) => re.test(rel))) results.push(rel);
      }
    }
  }

  await visit('');
  results.sort();
  return results;
}

const IMAGE_SIGNATURES: Array<{ bytes: number[]; mime: string }> = [
  { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], mime: 'image/png' },
  { bytes: [0xff, 0xd8, 0xff], mime: 'image/jpeg' },
  { bytes: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], mime: 'image/gif' },
  { bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], mime: 'image/gif' },
  { bytes: [0x42, 0x4d], mime: 'image/bmp' },
];

export function detectMime(header: Buffer): string | null {
  for (const sig of IMAGE_SIGNATURES) {
    if (header.length >= sig.bytes.length && sig.bytes.every((b, i) => header[i] === b)) {
      return sig.mime;
    }
  }
  if (
    header.length >= 12 &&
    header.toString('ascii', 0, 4) === 'RIFF' &&
    header.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}