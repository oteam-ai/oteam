// Unit tests for host-side safe-path resolution (symlink hardening).
// Runs on Node's native TypeScript type-stripping: node --test test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm, rename, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PathDeniedError,
  assertInside,
  assertSafeRelative,
  lstatChild,
  openExistingDirectory,
  openExistingFile,
  readDirectoryHandle,
  resolveExistingFile,
  resolveForWrite,
} from '../src/common/safe-path.ts';

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'oteam-safe-path-'));
  const root = join(base, 'u1');
  const outside = join(base, 'outside');
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(root, 'a.txt'), 'hello');
  await writeFile(join(outside, 'secret.txt'), 'secret');
  return { base, root, outside };
}

async function denies(fn) {
  await assert.rejects(fn, (err) => err instanceof PathDeniedError);
}

test('resolveExistingFile returns the canonical path for a real file', async () => {
  const { base, root } = await fixture();
  try {
    const resolved = await resolveExistingFile(root, 'a.txt');
    assert.equal(resolved, join(root, 'a.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('parent traversal is rejected', async () => {
  const { base, root } = await fixture();
  try {
    await denies(() => resolveExistingFile(root, '../outside/secret.txt'));
    await denies(() => resolveExistingFile(root, 'a/../../outside/secret.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('absolute paths are rejected', async () => {
  const { base, root } = await fixture();
  try {
    await denies(() => resolveExistingFile(root, '/etc/passwd'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('NUL bytes are rejected', async () => {
  const { base, root } = await fixture();
  try {
    await denies(() => resolveExistingFile(root, 'a\0b'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('a symlinked final component pointing outside is rejected', async () => {
  const { base, root } = await fixture();
  try {
    await symlink('/etc/passwd', join(root, 'link'));
    await denies(() => resolveExistingFile(root, 'link'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('an intermediate symlink escaping root is rejected', async () => {
  const { base, root, outside } = await fixture();
  try {
    await symlink(outside, join(root, 'dirlink'));
    await denies(() => resolveExistingFile(root, 'dirlink/secret.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('a symlinked root itself is rejected', async () => {
  const { base, root } = await fixture();
  try {
    const realRoot = join(base, 'real-root');
    await mkdir(realRoot);
    await writeFile(join(realRoot, 'a.txt'), 'x');
    const linkRoot = join(base, 'link-root');
    await symlink(realRoot, linkRoot);
    await denies(() => resolveExistingFile(linkRoot, 'a.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('a final symlink pointing inside root is still rejected (v1 policy)', async () => {
  const { base, root } = await fixture();
  try {
    await symlink(join(root, 'a.txt'), join(root, 'inner'));
    await denies(() => resolveExistingFile(root, 'inner'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('empty and dot-only relative paths are rejected', async () => {
  const { base, root } = await fixture();
  try {
    await denies(() => resolveExistingFile(root, ''));
    await denies(() => resolveExistingFile(root, '.'));
    assert.throws(() => assertSafeRelative(''), PathDeniedError);
    assert.throws(() => assertSafeRelative('.'), PathDeniedError);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('backslash traversal is normalized then rejected', async () => {
  const { base, root } = await fixture();
  try {
    await denies(() => resolveExistingFile(root, '..\\..\\etc\\passwd'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('assertInside avoids the u1/u10 prefix trap', async () => {
  const { base } = await fixture();
  try {
    assert.equal(assertInside(join(base, 'u1'), join(base, 'u10', 'x')), false);
    assert.equal(assertInside(join(base, 'u1'), join(base, 'u1', 'x')), true);
    assert.equal(assertInside(join(base, 'u1'), join(base, 'u1')), true);
    assert.equal(assertInside(join(base, 'u1'), join(base, 'u1', '..', 'u10')), false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('resolveForWrite allows missing parents but rejects symlinked ancestors', async () => {
  const { base, root, outside } = await fixture();
  try {
    const target = await resolveForWrite(root, 'new/leaf.txt');
    assert.equal(target, join(root, 'new', 'leaf.txt'));
    await symlink(outside, join(root, 'linkdir'));
    await denies(() => resolveForWrite(root, 'linkdir/x.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('resolveForWrite allows an existing regular file, rejects symlinked targets', async () => {
  const { base, root } = await fixture();
  try {
    const target = await resolveForWrite(root, 'a.txt');
    assert.equal(target, join(root, 'a.txt'));
    await symlink(join(root, 'a.txt'), join(root, 'wlink'));
    await denies(() => resolveForWrite(root, 'wlink'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

async function readOpened(root, relPath) {
  const opened = await openExistingFile(root, relPath);
  try {
    return await opened.handle.readFile('utf8');
  } finally {
    await opened.handle.close();
  }
}

test('openExistingFile reads a regular file through the returned handle', async () => {
  const { base, root } = await fixture();
  try {
    assert.equal(await readOpened(root, 'a.txt'), 'hello');
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('openExistingFile rejects a final symlink and an escaping directory symlink', async () => {
  const { base, root, outside } = await fixture();
  try {
    await symlink('/etc/passwd', join(root, 'link'));
    await denies(() => openExistingFile(root, 'link'));
    await symlink(outside, join(root, 'dirlink'));
    await denies(() => openExistingFile(root, 'dirlink/secret.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('an opened handle keeps reading the original inode after the path is swapped', async () => {
  const { base, root, outside } = await fixture();
  try {
    const opened = await openExistingFile(root, 'a.txt');
    try {
      await rename(join(root, 'a.txt'), join(root, 'a.moved'));
      await symlink(join(outside, 'secret.txt'), join(root, 'a.txt'));
      assert.equal(await opened.handle.readFile('utf8'), 'hello');
    } finally {
      await opened.handle.close();
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('atomic symlink replacement cannot redirect openExistingFile outside root', async () => {
  const { base, root, outside } = await fixture();
  const racePath = join(root, 'race');
  const secret = await readFile(join(outside, 'secret.txt'), 'utf8');
  await writeFile(racePath, 'REG');

  let stop = false;
  const swapper = (async () => {
    while (!stop) {
      const linkTmp = join(root, '.race.link');
      await symlink(join(outside, 'secret.txt'), linkTmp).catch(() => undefined);
      await rename(linkTmp, racePath).catch(() => undefined);
      const regTmp = join(root, '.race.reg');
      await writeFile(regTmp, 'REG').catch(() => undefined);
      await rename(regTmp, racePath).catch(() => undefined);
    }
  })();

  const leaks = [];
  try {
    await Promise.all(Array.from({ length: 250 }, async () => {
      try {
        const body = await readOpened(root, 'race');
        if (body !== 'REG') leaks.push(body);
      } catch {
        // Missing or rejected during the swap is expected.
      }
    }));
  } finally {
    stop = true;
    await swapper;
    await rm(base, { recursive: true, force: true });
  }

  assert.deepEqual(leaks, []);
  assert.equal(secret, 'secret');
});

test('openExistingDirectory lists through the directory fd and skips symlink children', async () => {
  const { base, root, outside } = await fixture();
  try {
    await mkdir(join(root, 'sub'));
    await writeFile(join(root, 'sub', 'b.txt'), 'nested');
    await symlink(join(outside, 'secret.txt'), join(root, 'sub', 'leak'));
    const opened = await openExistingDirectory(root, 'sub');
    try {
      const names = (await readDirectoryHandle(opened.handle)).map((entry) => entry.name).sort();
      assert.deepEqual(names, ['b.txt', 'leak']);
      const leak = await lstatChild(opened.handle, 'leak');
      assert.equal(leak.isSymbolicLink(), true);
      const nested = await lstatChild(opened.handle, 'b.txt');
      assert.equal(nested.isFile(), true);
    } finally {
      await opened.handle.close();
    }
    await denies(() => openExistingDirectory(root, 'sub/leak'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});