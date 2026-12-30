// Unit tests for host-side safe-path resolution (symlink hardening).
// Runs on Node's native TypeScript type-stripping: node --test test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PathDeniedError,
  assertInside,
  assertSafeRelative,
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