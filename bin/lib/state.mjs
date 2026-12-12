import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function stateFile(home) {
  return join(home, 'run', 'oteam.json');
}

export function readState(home) {
  try {
    return JSON.parse(readFileSync(stateFile(home), 'utf8'));
  } catch {
    return null;
  }
}

export function writeState(home, state) {
  const file = stateFile(home);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return file;
}

export function clearState(home, ownerPid) {
  const file = stateFile(home);
  if (!existsSync(file)) return;
  if (ownerPid) {
    const state = readState(home);
    if (state && state.pid !== ownerPid) return;
  }
  rmSync(file, { force: true });
}

export function isPidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readCmdline(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ');
  } catch {
    return '';
  }
}

/** Guards against PID reuse when stopping processes from a stale state file. */
export function pidMatches(pid, needles) {
  if (process.platform !== 'linux') return true;
  const cmdline = readCmdline(pid);
  if (!cmdline) return false;
  return needles.some((needle) => cmdline.includes(needle));
}
