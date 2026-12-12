import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { API_DIR, PKG_ROOT } from './constants.mjs';

const SCHEMA_ARGS = ['--schema', join('prisma', 'schema.prisma')];

function databaseUrl(env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const home = env.OTEAM_HOME;
  if (!home) return undefined;
  return `file:${join(home, 'oteam.db').replace(/\\/g, '/')}`;
}

export function resolvePrismaCli() {
  const requireFromRoot = createRequire(join(PKG_ROOT, 'package.json'));
  for (const base of [API_DIR, PKG_ROOT]) {
    try {
      return requireFromRoot.resolve('prisma/build/index.js', { paths: [base] });
    } catch {
      // try next resolution base
    }
  }
  return null;
}

function generatedDir() {
  return join(API_DIR, 'generated', 'prisma');
}

export function prismaClientReady() {
  const dir = generatedDir();
  if (!existsSync(join(dir, 'index.js'))) return false;
  try {
    return readdirSync(dir).some((name) => name.endsWith('.node'));
  } catch {
    return false;
  }
}

function runPrisma(cli, args, { env, stdio }) {
  const childEnv = { ...env, PRISMA_HIDE_UPDATE_MESSAGE: '1' };
  const url = databaseUrl(env);
  if (url) childEnv.DATABASE_URL = url;
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: API_DIR,
    env: childEnv,
    stdio,
    encoding: 'utf8',
  });
}

function describeFailure(result, action) {
  const output = [result.stderr, result.stdout].filter(Boolean).join('\n').trim();
  const tail = output ? `\n${output.split('\n').slice(-12).join('\n')}` : '';
  const permissionHint = /EACCES|EPERM/.test(output)
    ? '\n提示：当前目录无写入权限。npx 安装目录通常可写；若是 npm -g 安装，请用安装时的用户权限重新安装，或改用 npx 运行。'
    : '';
  return `Prisma ${action} 失败（exit ${result.status ?? result.signal}）。${permissionHint}${tail}`;
}

export function ensurePrismaClient({ env, quiet = false }) {
  if (prismaClientReady()) return { generated: false };
  const cli = resolvePrismaCli();
  if (!cli) {
    throw new Error(
      '未找到 Prisma CLI（prisma 包缺失）。请重新安装 oteam，或在仓库中运行 pnpm install。',
    );
  }
  if (!quiet) {
    console.log('[oteam] 首次运行：正在生成 Prisma client（可能需要下载数据库引擎）...');
  }
  const result = runPrisma(cli, ['generate', ...SCHEMA_ARGS], {
    env,
    stdio: quiet ? 'pipe' : 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(describeFailure(result, 'client 生成'));
  }
  if (!prismaClientReady()) {
    throw new Error('Prisma client 生成完成但未找到查询引擎，请检查 Prisma 安装。');
  }
  return { generated: true };
}

export function pushSchema({ env }) {
  const cli = resolvePrismaCli();
  if (!cli) {
    throw new Error('未找到 Prisma CLI（prisma 包缺失），无法初始化数据库。');
  }
  console.log('[oteam] 正在初始化/升级数据库...');
  const result = runPrisma(cli, ['db', 'push', '--skip-generate', ...SCHEMA_ARGS], {
    env,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(describeFailure(result, '数据库初始化'));
  }
  return { pushed: true };
}
