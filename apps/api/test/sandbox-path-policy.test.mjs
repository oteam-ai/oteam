import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPathPolicy } from '../src/agents/sandbox/path-policy.ts';

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'oteam-pp-'));
  const home = join(base, 'u1');
  const tmp = join(base, 'tmp');
  const outside = join(base, 'u10');
  mkdirSync(home);
  mkdirSync(tmp);
  mkdirSync(outside);
  writeFileSync(join(home, 'a.txt'), 'hello');
  writeFileSync(join(outside, 'secret.txt'), 'other user');
  return { base, home, tmp, outside };
}

async function denied(promise) {
  await assert.rejects(promise, (err) => err.code === 'E_PATH_DENIED');
}

test('reads inside roots resolve; relative paths use the base', async () => {
  const { home, tmp } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  assert.equal(await policy.resolveRead(join(home, 'a.txt')), join(home, 'a.txt'));
  assert.equal(await policy.resolveRead('a.txt', home), join(home, 'a.txt'));
  assert.equal(await policy.resolveDir(tmp), tmp);
});

test('parent traversal and absolute escapes are denied', async () => {
  const { home, tmp, outside } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  await denied(policy.resolveRead('../u10/secret.txt', home));
  await denied(policy.resolveRead(join(home, 'a/../../u10/secret.txt')));
  await denied(policy.resolveRead('/etc/passwd'));
  await denied(policy.resolveRead(`${tmp}/../etc`));
  await denied(policy.resolveRead(join(outside, 'secret.txt')));
});

test('NUL and empty paths are denied', async () => {
  const { home, tmp } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  await denied(policy.resolveRead('a\0b', home));
  await denied(policy.resolveRead(''));
});

test('final symlink is rejected even when it points outside', async () => {
  const { home, tmp } = fixture();
  symlinkSync('/etc/passwd', join(home, 'link'));
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  await denied(policy.resolveRead(join(home, 'link')));
});

test('intermediate symlink escape is denied', async () => {
  const { home, tmp, outside } = fixture();
  symlinkSync(outside, join(home, 'dirlink'));
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  await denied(policy.resolveRead(join(home, 'dirlink/secret.txt')));
  await denied(policy.resolveWrite(join(home, 'dirlink/new.txt')));
});

test('prefix trap: u1 root does not admit u10', async () => {
  const { home, tmp, outside } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  await denied(policy.resolveRead(join(outside, 'secret.txt')));
});

test('read-only policy denies every write resolution', async () => {
  const { home, tmp } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: false });
  await denied(policy.resolveWrite(join(home, 'new.txt')));
  await denied(policy.resolveWriteDir(join(home, 'newdir')));
  assert.equal(await policy.resolveRead(join(home, 'a.txt')), join(home, 'a.txt'));
});

test('write resolution allows missing parents and existing files/dirs', async () => {
  const { home, tmp } = fixture();
  const policy = await createPathPolicy({ roots: [home, tmp], writable: true });
  assert.equal(
    await policy.resolveWrite(join(home, 'new/leaf.txt')),
    join(home, 'new/leaf.txt'),
  );
  assert.equal(await policy.resolveWrite(join(home, 'a.txt')), join(home, 'a.txt'));
  assert.equal(await policy.resolveWriteDir(home), home);
  await denied(policy.resolveWrite(home)); // existing dir is not a file target
});

test('symlinked root is rejected at creation', async () => {
  const { base, home } = fixture();
  const linkRoot = join(base, 'rootlink');
  symlinkSync(home, linkRoot);
  await assert.rejects(
    createPathPolicy({ roots: [linkRoot], writable: true }),
    (err) => err.code === 'E_PATH_DENIED',
  );
});