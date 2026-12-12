import { spawnSync } from 'node:child_process';
import { API_PORT, DEFAULT_WEB_PORT } from './constants.mjs';
import { resolveHome } from './config.mjs';
import { isPortFree } from './net.mjs';
import { clearState, isPidAlive, pidMatches, readState } from './state.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killPid(pid, signal) {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

function killTree(pid, signal) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    killPid(pid, signal);
  }
}

export async function stopCommand() {
  const home = resolveHome();
  const state = readState(home);

  if (!state) {
    const occupied = [];
    if (!(await isPortFree(API_PORT))) occupied.push(API_PORT);
    if (!(await isPortFree(DEFAULT_WEB_PORT))) occupied.push(DEFAULT_WEB_PORT);
    if (occupied.length) {
      process.stdout.write(
        `[oteam] 未找到运行状态文件，但端口 ${occupied.join('、')} 被占用；可能不是 oteam 启动（或为旧版本），请手动停止。\n`,
      );
    } else {
      process.stdout.write('[oteam] oteam 未在运行。\n');
    }
    return;
  }

  const launcherAlive = isPidAlive(state.pid) && pidMatches(state.pid, ['oteam']);
  const apiAlive = isPidAlive(state.apiPid) && pidMatches(state.apiPid, ['apps/api/dist/main.js']);
  const webAlive = isPidAlive(state.webPid) && pidMatches(state.webPid, ['next']);

  if (!launcherAlive && !apiAlive && !webAlive) {
    clearState(home);
    process.stdout.write('[oteam] oteam 未在运行（已清理过期状态文件）。\n');
    return;
  }

  process.stdout.write(
    `[oteam] 正在停止 oteam（${state.mode === 'daemon' ? '后台' : '前台'}，Web ${state.webPort ?? DEFAULT_WEB_PORT} / API ${state.apiPort ?? API_PORT}）...\n`,
  );

  if (launcherAlive) {
    if (state.mode === 'daemon' && process.platform !== 'win32') {
      killTree(state.pid, 'SIGTERM');
    } else {
      killPid(state.pid, 'SIGTERM');
    }
  }

  for (let i = 0; i < 25; i += 1) {
    if (!isPidAlive(state.pid) && !isPidAlive(state.apiPid) && !isPidAlive(state.webPid)) break;
    await sleep(200);
  }

  for (const pid of [state.apiPid, state.webPid]) {
    if (isPidAlive(pid)) killTree(pid, 'SIGTERM');
  }
  await sleep(1500);
  for (const pid of [state.apiPid, state.webPid]) {
    if (isPidAlive(pid)) killTree(pid, 'SIGKILL');
  }
  if (isPidAlive(state.pid)) killPid(state.pid, 'SIGKILL');
  await sleep(500);

  clearState(home);
  const remaining = [state.pid, state.apiPid, state.webPid].filter(
    (pid) =>
      pid &&
      isPidAlive(pid) &&
      pidMatches(pid, ['oteam', 'apps/api/dist/main.js', 'next']),
  );
  if (remaining.length) {
    process.stderr.write(`[oteam] 部分进程未能停止：${remaining.join(', ')}\n`);
  } else {
    process.stdout.write('[oteam] oteam 已停止。\n');
  }
}
