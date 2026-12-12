import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  API_DIR,
  API_PORT,
  PKG_ROOT,
  layoutReady,
  pkgVersion,
} from './constants.mjs';
import { loadRuntimeEnv, resolveHome } from './config.mjs';
import { prismaClientReady, resolvePrismaCli } from './prisma.mjs';
import { isPortFree } from './net.mjs';
import { findOnPath } from './sandbox.mjs';

const MARKERS = { ok: '[ OK ]', warn: '[WARN]', fail: '[FAIL]' };

// The Pi SDK is ESM-only ("exports" has no "require" condition), so resolve it
// by scanning node_modules upward instead of require.resolve().
function findPiSdkDir() {
  const rel = join('node_modules', '@earendil-works', 'pi-coding-agent', 'package.json');
  const bases = [API_DIR, PKG_ROOT];
  let dir = PKG_ROOT;
  for (let i = 0; i < 6; i += 1) {
    dir = dirname(dir);
    bases.push(dir);
  }
  for (const base of bases) {
    const candidate = join(base, rel);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function line(level, label, detail = '') {
  process.stdout.write(`${MARKERS[level]} ${label}${detail ? `：${detail}` : ''}\n`);
}

export async function doctorCommand() {
  process.stdout.write(`oteam ${pkgVersion()}  (${PKG_ROOT})\n\n`);

  const major = Number(process.versions.node.split('.')[0]);
  line(
    major >= 20 ? 'ok' : 'fail',
    'Node.js',
    `${process.version}${major >= 20 ? '' : '（需要 >= 20）'}`,
  );

  const ready = layoutReady();
  line(
    ready ? 'ok' : 'fail',
    '构建产物',
    ready ? 'apps/api/dist + apps/web/.next' : '缺失（仓库内运行需先 pnpm build；安装损坏请重新安装）',
  );
  if (!ready) return;

  const home = resolveHome();
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    accessSync(home, constants.W_OK);
    line('ok', '数据目录', home);
  } catch (err) {
    line('fail', '数据目录', `${home}（不可写：${err instanceof Error ? err.message : err}）`);
  }

  const dbFile = join(home, 'oteam.db');
  line(
    existsSync(dbFile) ? 'ok' : 'warn',
    'SQLite 数据库',
    existsSync(dbFile)
      ? `${dbFile}（${Math.max(1, Math.round(statSync(dbFile).size / 1024))} KB）`
      : `${dbFile} 尚未创建（首次启动自动创建）`,
  );

  const { env, envFile } = loadRuntimeEnv(home);
  line('ok', '配置文件', envFile);

  const userCommand = join(home, 'bin', process.platform === 'win32' ? 'oteam.cmd' : 'oteam');
  line(
    existsSync(userCommand) ? 'ok' : 'warn',
    '用户命令',
    existsSync(userCommand) ? userCommand : '未创建（首次启动自动创建）',
  );
  const binDir = join(home, 'bin');
  const inPath = (process.env.PATH ?? '')
    .split(process.platform === 'win32' ? ';' : ':')
    .includes(binDir);
  line(
    inPath ? 'ok' : 'warn',
    'PATH',
    inPath ? `已包含 ${binDir}` : `${binDir} 尚未在当前 PATH（新终端或 source 配置后生效）`,
  );

  const prismaCli = resolvePrismaCli();
  line(prismaCli ? 'ok' : 'fail', 'Prisma CLI', prismaCli ?? '未找到');
  line(
    prismaClientReady() ? 'ok' : 'warn',
    'Prisma client',
    prismaClientReady() ? '已生成' : '未生成（首次启动自动生成）',
  );

  const piSdk = findPiSdkDir();
  line(
    piSdk || env.PI_SDK_PATH ? 'ok' : 'warn',
    'Pi SDK',
    env.PI_SDK_PATH
      ? `PI_SDK_PATH=${env.PI_SDK_PATH}`
      : piSdk ?? '未安装（默认 pi agent 需要；npm 发布包自带）',
  );

  const backend = env.OTEAM_SANDBOX_BACKEND || 'bwrap';
  const mode = env.OTEAM_SANDBOX || 'auto';
  if (process.platform === 'linux') {
    const bwrap = findOnPath('bwrap');
    const docker = findOnPath('docker');
    line(
      bwrap ? 'ok' : mode === 'required' && backend === 'bwrap' ? 'fail' : 'warn',
      'bubblewrap',
      bwrap ?? '未找到',
    );
    line(docker ? 'ok' : 'warn', 'docker', docker ?? '未找到');
    line('ok', '沙箱配置', `backend=${backend}，OTEAM_SANDBOX=${mode}`);
  } else {
    line('warn', '沙箱', '非 Linux 平台：agent 工具直接在宿主机运行');
  }

  const py =
    env.OTEAM_PAGEINDEX_PYTHON ||
    join(
      API_DIR,
      'resources',
      'pageindex',
      'runtime',
      process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
    );
  line(
    existsSync(py) ? 'ok' : 'warn',
    'PageIndex 运行时',
    existsSync(py) ? py : '未安装（知识库文档索引不可用；可用 OTEAM_PAGEINDEX_PYTHON 指定）',
  );

  for (const [label, value] of [
    ['API 端口', API_PORT],
    ['Web 端口', 5080],
  ]) {
    const free = await isPortFree(value);
    line(free ? 'ok' : 'warn', label, free ? `${value} 可用` : `${value} 已被占用`);
  }

  const npmBin = findOnPath('npm');
  if (npmBin) {
    const res = spawnSync(npmBin, ['view', 'oteam', 'version'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (res.status === 0) {
      const latest = res.stdout.trim();
      const current = pkgVersion();
      line(
        latest === current ? 'ok' : 'warn',
        '版本',
        latest === current
          ? current
          : `当前 ${current}，最新 ${latest}（升级：npx -y oteam@latest）`,
      );
    } else {
      line('warn', '版本', '无法查询最新版本（尚未发布或离线）');
    }
  }

  if (!prismaClientReady()) {
    process.stdout.write('\n提示：首次启动会自动生成 Prisma client 并初始化数据库。\n');
  }
}
