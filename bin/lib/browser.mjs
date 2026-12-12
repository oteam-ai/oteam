import { spawn } from 'node:child_process';

function tryOpen(command, args) {
  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.once('error', () => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve(true);
      }
    });
  });
}

export async function openBrowser(url) {
  if (process.platform === 'darwin') {
    if (await tryOpen('open', [url])) return true;
  } else if (process.platform === 'win32') {
    if (await tryOpen('cmd', ['/c', 'start', '', url])) return true;
  } else {
    if (await tryOpen('xdg-open', [url])) return true;
    if (await tryOpen('gio', ['open', url])) return true;
    if (await tryOpen('sensible-browser', [url])) return true;
  }
  return false;
}
