import { spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { API_PORT, PKG_ROOT } from './constants.mjs';
import { loadRuntimeEnv, resolveHome } from './config.mjs';
import { isPortFree, waitForHttp } from './net.mjs';
import { clearState, isPidAlive, readState } from './state.mjs';

const ROTATE_BYTES = 5 * 1024 * 1024;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function daemonCommand({ port }) {
  const home = resolveHome();
  const existing = readState(home);
  if (existing && isPidAlive(existing.pid)) {
    throw new Error(
      `oteam 已在运行（PID ${existing.pid}，${existing.webUrl ?? ''}）。请先执行 oteam stop。`,
    );
  }
  clearState(home);

  const [apiFree, webFree] = await Promise.all([isPortFree(API_PORT), isPortFree(port)]);
  if (!apiFree) {
    throw new Error(`端口 ${API_PORT} 已被占用（API 端口固定）。`);
  }
  if (!webFree) {
    throw new Error(`端口 ${port} 已被占用，可用 --port 指定其他 Web 端口。`);
  }

  const { env } = loadRuntimeEnv(home);
  const logDir = join(home, 'logs');
  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  const logFile = join(logDir, 'oteam.log');
  if (existsSync(logFile) && statSync(logFile).size > ROTATE_BYTES) {
    try {
      renameSync(logFile, `${logFile}.1`);
    } catch {
      // keep appending if rotation fails
    }
  }

  const fd = openSync(logFile, 'a');
  writeSync(fd, `\n=== oteam daemon start ${new Date().toISOString()} ===\n`);
  const child = spawn(
    process.execPath,
    [join(PKG_ROOT, 'bin', 'oteam.mjs'), 'start', '--port', String(port), '--no-open'],
    {
      cwd: PKG_ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
      env: { ...env, OTEAM_DAEMON: '1', OTEAM_DAEMON_LOG: logFile },
    },
  );
  closeSync(fd);
  child.unref();

  const webUrl = `http://localhost:${port}`;
  const apiUrl = `http://127.0.0.1:${API_PORT}/api/agents`;
  const deadline = Date.now() + 120000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    const web = await waitForHttp(webUrl, { timeoutMs: 1500 });
    const api = web ? await waitForHttp(apiUrl, { timeoutMs: 1500 }) : false;
    if (web && api) {
      ready = true;
      break;
    }
    await sleep(500);
  }

  if (ready) {
    const state = readState(home);
    process.stdout.write(
      `[oteam] 已在后台启动（PID ${state?.pid ?? child.pid}）\n` +
        `[oteam] Web：${webUrl}\n` +
        `[oteam] API：http://127.0.0.1:${API_PORT}\n` +
        `[oteam] 日志：${logFile}\n` +
        `[oteam] 停止：oteam stop\n`,
    );
    return;
  }

  process.stderr.write(`[oteam] 后台启动未就绪，请查看日志：${logFile}\n`);
  try {
    const lines = readFileSync(logFile, 'utf8').trimEnd().split(/\r?\n/);
    process.stderr.write(`${lines.slice(-20).join('\n')}\n`);
  } catch {
    // no log content
  }
  if (child.exitCode === null) {
    process.stderr.write('[oteam] 进程仍在运行，可执行 oteam status 查看状态。\n');
  }
}
