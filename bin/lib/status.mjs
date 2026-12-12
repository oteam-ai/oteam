import { existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { API_PORT, DEFAULT_WEB_PORT, pkgVersion } from './constants.mjs';
import { loadRuntimeEnv, resolveHome } from './config.mjs';
import { isPortFree } from './net.mjs';
import { isPidAlive, pidMatches, readState } from './state.mjs';

const VIRTUAL_IFACE = /^(docker|br-|veth|virbr|vmnet|lo$|zt|tailscale)/i;
const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

function lanUrls(port) {
  const urls = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (VIRTUAL_IFACE.test(name)) continue;
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal && PRIVATE_V4.test(net.address)) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function dbSize(file) {
  try {
    return `${Math.max(1, Math.round(statSync(file).size / 1024 / 1024))} MB`;
  } catch {
    return null;
  }
}

export async function statusCommand() {
  const home = resolveHome();
  const state = readState(home);
  const { env, envFile } = loadRuntimeEnv(home);
  const dbFile = join(home, 'oteam.db');
  const running = Boolean(
    state && isPidAlive(state.pid) && pidMatches(state.pid, ['oteam']),
  );

  process.stdout.write(`oteam ${pkgVersion()}  数据目录：${home}\n`);

  if (running) {
    const webPort = state.webPort ?? DEFAULT_WEB_PORT;
    const apiPort = state.apiPort ?? API_PORT;
    const webListening = !(await isPortFree(webPort));
    const apiListening = !(await isPortFree(apiPort));
    process.stdout.write(`状态：运行中（${state.mode === 'daemon' ? '后台' : '前台'}）\n`);
    process.stdout.write(
      `版本：${state.version ?? '未知'}（进程）；${pkgVersion()}（当前命令）\n`,
    );
    process.stdout.write(
      `PID：${state.pid}（launcher）  API ${state.apiPid ?? '-'}  Web ${state.webPid ?? '-'}\n`,
    );
    process.stdout.write(`启动时间：${state.startedAt ?? '未知'}\n`);
    process.stdout.write(
      `Web：${state.webUrl ?? `http://localhost:${webPort}`}${webListening ? '' : '（端口未监听）'}\n`,
    );
    process.stdout.write(
      `API：http://127.0.0.1:${apiPort}/api${apiListening ? '' : '（端口未监听）'}\n`,
    );
    process.stdout.write(`WebSocket：ws://127.0.0.1:${apiPort}/ws\n`);
    const lan = lanUrls(webPort);
    if (lan.length) process.stdout.write(`局域网：${lan.join('，')}\n`);
    if (state.logFile) process.stdout.write(`日志：${state.logFile}\n`);
  } else {
    process.stdout.write(`状态：未运行${state ? '（状态文件已过期）' : ''}\n`);
    const webFree = await isPortFree(DEFAULT_WEB_PORT);
    const apiFree = await isPortFree(API_PORT);
    process.stdout.write(
      `端口：Web ${DEFAULT_WEB_PORT} ${webFree ? '可用' : '被占用'}；API ${API_PORT} ${apiFree ? '可用' : '被占用'}\n`,
    );
    if (!webFree || !apiFree) {
      process.stdout.write('[oteam] 提示：端口被占用但无运行状态，可能不是本工具启动。\n');
    }
  }

  process.stdout.write(`配置：${envFile}\n`);
  process.stdout.write(
    `数据库：${dbFile}${existsSync(dbFile) ? `（${dbSize(dbFile)}）` : '（未创建）'}\n`,
  );
  process.stdout.write(
    `命令：${join(home, 'bin', process.platform === 'win32' ? 'oteam.cmd' : 'oteam')}\n`,
  );
  process.stdout.write(
    `沙箱：backend=${env.OTEAM_SANDBOX_BACKEND || 'bwrap'}，OTEAM_SANDBOX=${env.OTEAM_SANDBOX || 'auto'}\n`,
  );
}
