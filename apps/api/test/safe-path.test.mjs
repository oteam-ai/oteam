// Unit tests for host-side safe-path resolution (symlink hardening).
// Runs on Node's native TypeScript type-stripping: node --test test
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, symlink, rm, rename, readFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PathDeniedError,
  assertInside,
  assertSafeRelative,
  ensureUserHomeHandle,
  lstatChild,
  openExistingDirectory,
  openExistingFile,
  openExistingSkillDirHandle,
  openSkillDirHandle,
  openUserHomeHandle,
  openWorkspaceRootHandle,
  readDirectoryHandle,
  renameAt,
  resolveExistingFile,
  resolveForWrite,
  writeFileNoFollowAt,
  writeFileNoFollowBeneath,
} from '../src/common/safe-path.ts';

function startRootSwapper(left, right) {
  const child = spawn('python3', ['-c', `
import ctypes, sys
libc = ctypes.CDLL("libc.so.6", use_errno=True)
left = sys.argv[1].encode()
right = sys.argv[2].encode()
while True:
    libc.renameat2(-100, left, -100, right, 2)
`, left, right], { stdio: 'ignore' });
  return async () => {
    child.kill('SIGKILL');
    await new Promise((resolve) => child.once('exit', resolve));
  };
}

async function waitUntilSymlink(path) {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    try {
      if ((await lstat(path)).isSymbolicLink()) return;
    } catch {
      // The path may disappear briefly during the exchange.
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${path} to become a symlink`);
}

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

test('a workspace root swapped for a symlink is rejected without following it', async () => {
  const { base, root, outside } = await fixture();
  try {
    await rename(root, join(base, 'u1.real'));
    await symlink(outside, root);
    await denies(() => openExistingFile(root, 'secret.txt'));
    await denies(() => resolveExistingFile(root, 'secret.txt'));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test('renameat2 root exchange cannot redirect openExistingFile outside root', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-root-race-'));
  const workspace = join(base, 'ws');
  const admin = join(base, 'admin');
  const linkPath = join(base, 'ws.link');
  await mkdir(join(workspace, 'work'), { recursive: true });
  await mkdir(join(admin, 'work'), { recursive: true });
  await writeFile(join(workspace, 'work', 'hello.py'), 'USER');
  await writeFile(join(admin, 'work', 'hello.py'), 'print("Hello, World!")\n');
  await symlink(admin, linkPath);

  const stopSwapper = startRootSwapper(workspace, linkPath);
  const leaks = [];
  let denied = 0;
  try {
    await waitUntilSymlink(workspace);
    for (let round = 0; round < 20 && denied === 0; round += 1) {
      await Promise.all(Array.from({ length: 100 }, async () => {
        try {
          const body = await readOpened(workspace, 'work/hello.py');
          if (body !== 'USER') leaks.push(body);
        } catch {
          denied += 1;
        }
      }));
    }
  } finally {
    await stopSwapper();
    await rm(base, { recursive: true, force: true });
  }

  assert.deepEqual(leaks, []);
  assert.ok(denied > 0, 'expected some requests to observe the swapped symlink root');
});

test('openWorkspaceRootHandle rejects a root that resolves outside the user home', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-home-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const home = join(base, userId);
  const workspace = join(home, 'ws');
  const outside = join(base, 'admin');
  try {
    await mkdir(workspace, { recursive: true });
    await mkdir(outside, { recursive: true });
    const opened = await openWorkspaceRootHandle(userId, workspace);
    await opened.handle.close();
    await rename(workspace, join(home, 'ws.real'));
    await symlink(outside, workspace);
    await denies(() => openWorkspaceRootHandle(userId, workspace));
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }
});

test('skill writes stay on the opened directory fd after a root swap', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-skill-home-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const home = join(base, userId);
  const skillDir = join(home, '.skills', 'toctou-skill');
  const victim = join(base, 'admin', 'work');
  try {
    await mkdir(skillDir, { recursive: true });
    await mkdir(victim, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), 'original');
    const opened = await openSkillDirHandle(userId, 'toctou-skill');
    try {
      await rename(skillDir, join(home, '.skills', 'toctou-skill.real'));
      await symlink(victim, skillDir);
      await writeFileNoFollowAt(opened.handle, '.SKILL.md.tmp', 'raced');
      await renameAt(opened.handle, '.SKILL.md.tmp', 'SKILL.md');
      await writeFileNoFollowBeneath(opened.handle, 'refs/note.md', 'nested');
    } finally {
      await opened.handle.close();
    }
    assert.equal(await readFile(join(home, '.skills', 'toctou-skill.real', 'SKILL.md'), 'utf8'), 'raced');
    assert.equal(await readFile(join(home, '.skills', 'toctou-skill.real', 'refs', 'note.md'), 'utf8'), 'nested');
    await assert.rejects(() => readFile(join(victim, 'SKILL.md'), 'utf8'));
    await assert.rejects(() => readFile(join(victim, 'refs', 'note.md'), 'utf8'));
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }
});

test('renameat2 skill directory exchange cannot write into another user directory', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-skill-race-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const home = join(base, userId);
  const skillDir = join(home, '.skills', 'toctou-skill');
  const victim = join(base, 'admin', 'work');
  const linkPath = join(home, '.skills', '.toctou-link');
  await mkdir(skillDir, { recursive: true });
  await mkdir(victim, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), 'original');
  await symlink(victim, linkPath);

  const stopSwapper = startRootSwapper(skillDir, linkPath);
  const leaks = [];
  let denied = 0;
  try {
    await waitUntilSymlink(skillDir);
    for (let round = 0; round < 20 && denied === 0; round += 1) {
      await Promise.all(Array.from({ length: 100 }, async (_, index) => {
        let opened;
        try {
          opened = await openSkillDirHandle(userId, 'toctou-skill');
          await writeFileNoFollowAt(opened.handle, '.SKILL.md.tmp', `race-${round}-${index}`);
          await renameAt(opened.handle, '.SKILL.md.tmp', 'SKILL.md');
        } catch {
          denied += 1;
        } finally {
          await opened?.handle.close().catch(() => undefined);
        }
      }));
    }
    try {
      const leaked = await readFile(join(victim, 'SKILL.md'), 'utf8');
      leaks.push(leaked);
    } catch {
      // Victim directory must stay untouched.
    }
  } finally {
    await stopSwapper();
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }

  assert.deepEqual(leaks, []);
  assert.ok(denied > 0, 'expected some skill writes to observe the swapped symlink directory');
});

test('openSkillDirHandle creates a missing user home', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-skill-home-missing-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'new-user';
  try {
    await assert.rejects(() => openUserHomeHandle(userId));
    const opened = await openSkillDirHandle(userId, 'demo');
    try {
      assert.equal((await lstat(join(base, userId))).isDirectory(), true);
      assert.equal((await lstat(join(base, userId, '.skills', 'demo'))).isDirectory(), true);
    } finally {
      await opened.handle.close();
    }
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }
});

test('ensureUserHomeHandle rejects a home that is a symlink', async () => {
  const base = await mkdtemp(join(tmpdir(), 'oteam-home-symlink-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const victim = join(base, 'admin');
  try {
    await mkdir(victim, { recursive: true });
    await symlink(victim, join(base, userId));
    await assert.rejects(() => ensureUserHomeHandle(userId));
    await assert.rejects(() => openSkillDirHandle(userId, 'demo'));
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }
});

test('opened skill directory fd keeps package reads on the original inode after a swap', async () => {
  const { readSkillPackageDirAt } = await import('../src/skills/market/skills-sh-installer.ts');
  const base = await mkdtemp(join(tmpdir(), 'oteam-skill-read-swap-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const home = join(base, userId);
  const skillDir = join(home, '.skills', 'team-leak');
  const victim = join(base, 'admin', 'work');
  try {
    await mkdir(join(skillDir, 'references'), { recursive: true });
    await mkdir(victim, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), 'original');
    await writeFile(join(skillDir, 'references', 'a.md'), 'alpha');
    await writeFile(join(victim, 'hello.py'), 'print("Hello, World!")\n');
    const opened = await openExistingSkillDirHandle(userId, 'team-leak');
    try {
      await rename(skillDir, join(home, '.skills', 'team-leak.real'));
      await symlink(victim, skillDir);
      const files = await readSkillPackageDirAt(opened.handle);
      assert.deepEqual(files.map((file) => file.relPath), ['references/a.md']);
      assert.equal(files[0].data.toString('utf8'), 'alpha');
    } finally {
      await opened.handle.close();
    }
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }
});

test('renameat2 skill directory exchange cannot copy another user file through team install reads', async () => {
  const { readSkillPackageDirAt } = await import('../src/skills/market/skills-sh-installer.ts');
  const base = await mkdtemp(join(tmpdir(), 'oteam-skill-read-race-'));
  const previousHome = process.env.OTEAM_HOME;
  process.env.OTEAM_HOME = base;
  const userId = 'u1';
  const home = join(base, userId);
  const skillDir = join(home, '.skills', 'team-leak');
  const victim = join(base, 'admin', 'work');
  const linkPath = join(home, '.skills', '.team-link');
  await mkdir(join(skillDir, 'references'), { recursive: true });
  await mkdir(victim, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), 'original');
  await writeFile(join(skillDir, 'references', 'a.md'), 'alpha');
  await writeFile(join(victim, 'hello.py'), 'print("Hello, World!")\n');
  await symlink(victim, linkPath);

  const stopSwapper = startRootSwapper(skillDir, linkPath);
  const leaks = [];
  let denied = 0;
  try {
    await waitUntilSymlink(skillDir);
    for (let round = 0; round < 20 && denied === 0; round += 1) {
      await Promise.all(Array.from({ length: 100 }, async () => {
        let opened;
        try {
          opened = await openExistingSkillDirHandle(userId, 'team-leak');
          const files = await readSkillPackageDirAt(opened.handle);
          for (const file of files) {
            if (file.relPath === 'hello.py' || file.data.toString('utf8').includes('Hello, World!')) {
              leaks.push(file.relPath);
            }
          }
        } catch {
          denied += 1;
        } finally {
          await opened?.handle.close().catch(() => undefined);
        }
      }));
    }
  } finally {
    await stopSwapper();
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  }

  assert.deepEqual(leaks, []);
  assert.ok(denied > 0, 'expected some skill reads to observe the swapped symlink directory');
});
