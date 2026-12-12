import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { API_DIR, API_PORT, PKG_ROOT, WEB_DIR, layoutReady, pkgVersion } from './constants.mjs';
import { loadRuntimeEnv, resolveHome } from './config.mjs';
import { ensurePrismaClient, pushSchema } from './prisma.mjs';
import { isPortFree, waitForHttp } from './net.mjs';
import { openBrowser } from './browser.mjs';
import { sandboxNotice } from './sandbox.mjs';
import { createSupervisor } from './supervisor.mjs';
import { ensureUserCommand } from './command-setup.mjs';

function resolveNextBin() {
  const requireFromRoot = createRequire(join(PKG_ROOT, 'package.json'));
  for (const base of [WEB_DIR, PKG_ROOT]) {
    try {
      return requireFromRoot.resolve('next/dist/bin/next', { paths: [base] });
    } catch {
      // try next resolution base
    }
  }
  throw new Error('未找到 next 包，安装可能不完整，请重新安装 oteam。');
}

export async function startCommand({ port, open }) {
  if (!layoutReady()) {
    throw new Error(
      '未找到构建产物（apps/api/dist 或 apps/web/.next）。若在仓库中运行，请先执行 pnpm build。',
    );
  }
  if (port === API_PORT) {
    throw new Error(`Web 端口不能与 API 端口相同（${API_PORT}）。`);
  }

  const home = resolveHome();
  const { env, envFile } = loadRuntimeEnv(home);

  const commandSetup = ensureUserCommand({
    pkgRoot: PKG_ROOT,
    version: pkgVersion(),
    home,
  });
  if (!commandSetup.skipped && (commandSetup.wrapperChanged || commandSetup.rcChanged)) {
    process.stdout.write(`[oteam] 已创建命令：${commandSetup.wrapper}\n`);
    if (commandSetup.rcFile && commandSetup.rcChanged) {
      process.stdout.write(
        `[oteam] 已将 ${commandSetup.binDir} 加入 PATH（${commandSetup.rcFile}）：新终端或执行 source ${commandSetup.rcFile} 后可直接运行 oteam。\n`,
      );
    } else if (process.platform === 'win32') {
      process.stdout.write(
        `[oteam] 请将 ${commandSetup.binDir} 加入用户 PATH 后即可直接运行 oteam。\n`,
      );
    }
  }

  const [apiFree, webFree] = await Promise.all([isPortFree(API_PORT), isPortFree(port)]);
  if (!apiFree) {
    throw new Error(`端口 ${API_PORT} 已被占用（API 端口固定）。请先停止占用进程后重试。`);
  }
  if (!webFree) {
    throw new Error(`端口 ${port} 已被占用，可用 --port 指定其他 Web 端口。`);
  }

  ensurePrismaClient({ env });
  pushSchema({ env });

  process.stdout.write(`[oteam] 数据目录：${home}\n[oteam] 配置文件：${envFile}\n`);
  const notice = sandboxNotice(env);
  if (notice) process.stdout.write(`[oteam] ${notice}\n`);

  const apiEnv = { ...env, PORT: String(API_PORT), WEB_PORT: String(port) };
  const bundledWorker = join(API_DIR, 'dist', 'resources', 'pageindex', 'worker.py');
  if (!apiEnv.OTEAM_PAGEINDEX_WORKER && existsSync(bundledWorker)) {
    apiEnv.OTEAM_PAGEINDEX_WORKER = bundledWorker;
  }
  const webEnv = {
    ...env,
    API_URL: `http://127.0.0.1:${API_PORT}`,
    PORT: String(port),
  };

  const supervisor = createSupervisor();
  supervisor.installSignalHandlers();
  supervisor.spawnLogged(
    'api',
    process.execPath,
    [join(API_DIR, 'dist', 'main.js')],
    { cwd: API_DIR, env: apiEnv },
  );
  supervisor.spawnLogged(
    'web',
    process.execPath,
    [
      resolveNextBin(),
      'start',
      '--hostname',
      '0.0.0.0',
      '--port',
      String(port),
    ],
    { cwd: WEB_DIR, env: webEnv },
  );

  const url = `http://localhost:${port}`;
  process.stdout.write(
    `[oteam] 正在启动：API http://127.0.0.1:${API_PORT}，Web ${url}\n[oteam] 首次启动需要初始化数据库，可能需要数十秒...\n`,
  );

  const abort = () => supervisor.isShuttingDown();
  const [webReady, apiReady] = await Promise.all([
    waitForHttp(url, { timeoutMs: 120000, aborted: abort }),
    waitForHttp(`http://127.0.0.1:${API_PORT}/api/agents`, {
      timeoutMs: 120000,
      aborted: abort,
    }),
  ]);
  if (supervisor.isShuttingDown()) return;
  if (!webReady || !apiReady) {
    process.stdout.write(
      `[oteam] 等待就绪超时（web=${webReady ? 'ok' : 'timeout'}，api=${apiReady ? 'ok' : 'timeout'}），请查看上方日志或手动访问 ${url}\n`,
    );
    return;
  }

  process.stdout.write(`[oteam] 已就绪：${url}\n[oteam] 按 Ctrl+C 停止。\n`);
  if (open) {
    const opened = await openBrowser(url);
    if (!opened) {
      process.stdout.write('[oteam] 未能自动打开浏览器，请手动访问上面的地址。\n');
    }
  }
}
