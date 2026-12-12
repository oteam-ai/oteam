import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PKG_ROOT, pkgVersion } from './constants.mjs';
import { resolveHome } from './config.mjs';
import { announceCommandSetup, ensureUserCommand } from './command-setup.mjs';
import { findOnPath } from './sandbox.mjs';
import { readState } from './state.mjs';

const isWindows = process.platform === 'win32';

function findBinary(name) {
  return findOnPath(isWindows ? `${name}.cmd` : name) ?? findOnPath(name);
}

function spawnText(command, args) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 30000,
    shell: isWindows,
  });
}

function compareVersions(a, b) {
  const core = (value) => value.split('-')[0].split('.').map((part) => Number(part) || 0);
  const left = core(a);
  const right = core(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  if (a === b) return 0;
  return a.includes('-') ? -1 : 1;
}

function npmCacheDir(npm) {
  const result = spawnText(npm, ['config', 'get', 'cache']);
  const configured = result.status === 0 ? result.stdout.trim() : '';
  return configured || process.env.npm_config_cache || join(homedir(), '.npm');
}

function findNpxInstall(cacheRoot, version) {
  const base = join(cacheRoot, '_npx');
  if (!existsSync(base)) return null;
  let best = null;
  for (const entry of readdirSync(base)) {
    const pkgRoot = join(base, entry, 'node_modules', '@oteam-ai', 'oteam');
    const manifest = join(pkgRoot, 'package.json');
    if (!existsSync(manifest)) continue;
    try {
      const data = JSON.parse(readFileSync(manifest, 'utf8'));
      if (data.version !== version) continue;
      const mtime = statSync(manifest).mtimeMs;
      if (!best || mtime > best.mtime) best = { pkgRoot, mtime };
    } catch {
      // ignore broken cache entries
    }
  }
  return best?.pkgRoot ?? null;
}

export async function updateCommand() {
  const npm = isWindows ? 'npm.cmd' : findBinary('npm');
  if (!npm) throw new Error('未找到 npm，无法检查更新。');
  const npx = isWindows ? 'npx.cmd' : findBinary('npx');

  const latestResult = spawnText(npm, ['view', '@oteam-ai/oteam', 'version', '--json']);
  if (latestResult.status !== 0) {
    const detail = (latestResult.stderr || latestResult.stdout || '').trim().split('\n').pop();
    throw new Error(`无法查询最新版本${detail ? `：${detail}` : '（请检查网络）'}`);
  }
  let latest;
  try {
    latest = JSON.parse(latestResult.stdout.trim());
  } catch {
    latest = latestResult.stdout.trim().replace(/^"|"$/g, '');
  }

  const current = pkgVersion();
  const home = resolveHome();

  if (latest === current) {
    announceCommandSetup(
      ensureUserCommand({ pkgRoot: PKG_ROOT, version: current, home }),
    );
    process.stdout.write(`[oteam] 已是最新版本 ${current}\n`);
    return;
  }
  if (compareVersions(current, latest) > 0) {
    process.stdout.write(`[oteam] 当前版本 ${current} 高于 npm 最新版 ${latest}，跳过下载。\n`);
    return;
  }
  if (!npx) throw new Error('未找到 npx，无法下载新版本。');

  process.stdout.write(`[oteam] 正在下载最新版本 ${latest}（当前 ${current}）...\n`);
  const install = spawnSync(npx, ['-y', `@oteam-ai/oteam@${latest}`, '--version'], {
    stdio: 'inherit',
    shell: isWindows,
  });
  if (install.status !== 0) {
    throw new Error('下载最新版本失败，请检查网络后重试。');
  }

  const pkgRoot = findNpxInstall(npmCacheDir(npm), latest);
  if (!pkgRoot) {
    process.stdout.write(
      `[oteam] 最新版已下载，但未定位到安装目录；请执行一次 npx -y @oteam-ai/oteam@${latest} 以刷新命令。\n`,
    );
    return;
  }

  const setup = ensureUserCommand({ pkgRoot, version: latest, home });
  announceCommandSetup(setup);
  process.stdout.write(`[oteam] 已更新到 ${latest}（${setup.wrapper ?? pkgRoot}）\n`);
  if (readState(home)) {
    process.stdout.write(
      '[oteam] 当前有运行中的实例；执行 oteam stop 后重新启动即可使用新版本。\n',
    );
  }
}
