import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PKG_ROOT, pkgVersion } from './constants.mjs';
import { loadRuntimeEnv, resolveHome } from './config.mjs';
import { ensurePrismaClient, pushSchema } from './prisma.mjs';
import { announceCommandSetup, ensureUserCommand } from './command-setup.mjs';

export async function initCommand() {
  const home = resolveHome();
  const { env, envFile } = loadRuntimeEnv(home);

  announceCommandSetup(
    ensureUserCommand({
      pkgRoot: PKG_ROOT,
      version: pkgVersion(),
      home,
    }),
  );

  ensurePrismaClient({ env });
  pushSchema({ env });

  const dbFile = join(home, 'oteam.db');
  process.stdout.write(`[oteam] 初始化完成（版本 ${pkgVersion()}）\n`);
  process.stdout.write(`[oteam] 数据目录：${home}\n`);
  process.stdout.write(`[oteam] 配置文件：${envFile}\n`);
  process.stdout.write(
    `[oteam] 数据库：${dbFile}${existsSync(dbFile) ? '' : '（未创建）'}\n`,
  );
  process.stdout.write('[oteam] 下一步：oteam（前台）或 oteam daemon（后台）\n');
}
