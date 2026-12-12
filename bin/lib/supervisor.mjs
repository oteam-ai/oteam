import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export function createSupervisor() {
  const children = new Map();
  let shuttingDown = false;
  let exitCode = 0;
  let forceTimer = null;

  function killTree(child, signal) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        process.kill(-child.pid, signal);
      }
    } catch {
      try {
        child.kill(signal);
      } catch {
        // process already gone
      }
    }
  }

  function maybeExit() {
    const alive = [...children.values()].some(
      (child) => child.exitCode === null && child.signalCode === null,
    );
    if (!alive) {
      if (forceTimer) clearTimeout(forceTimer);
      process.exit(exitCode);
    }
  }

  function requestShutdown(code = 0) {
    if (typeof code === 'number') exitCode = code;
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children.values()) killTree(child, 'SIGTERM');
    forceTimer = setTimeout(() => {
      for (const child of children.values()) killTree(child, 'SIGKILL');
      process.exit(exitCode);
    }, 5000);
    forceTimer.unref();
    maybeExit();
  }

  function spawnLogged(name, command, args, options) {
    const child = spawn(command, args, {
      ...options,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.set(name, child);

    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', (line) => {
        process.stdout.write(`[${name}] ${line}\n`);
      });
    }

    child.on('error', (err) => {
      process.stderr.write(`[${name}] 启动失败：${err.message}\n`);
      requestShutdown(1);
    });

    child.on('exit', (code, signal) => {
      if (!shuttingDown) {
        process.stderr.write(
          `[${name}] 进程退出（code=${code ?? 'null'}，signal=${signal ?? 'none'}），正在停止 oteam...\n`,
        );
        requestShutdown(code ?? 1);
      } else {
        maybeExit();
      }
    });

    return child;
  }

  function installSignalHandlers() {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        process.stdout.write('\n[oteam] 正在停止...\n');
        requestShutdown(0);
      });
    }
    process.on('exit', () => {
      if (!shuttingDown) {
        for (const child of children.values()) killTree(child, 'SIGTERM');
      }
    });
  }

  return {
    spawnLogged,
    requestShutdown,
    installSignalHandlers,
    isShuttingDown: () => shuttingDown,
  };
}
