/**
 * Host-side probe helper: run a short command and capture its exit code and
 * stderr tail. Shared by the bwrap and docker runtime detections.
 */
import { spawn } from 'node:child_process';

export interface ProbeResult {
  code: number | null;
  stderr: string;
}

export function runProbe(cmd: string, args: string[], timeoutMs = 5000): Promise<ProbeResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let done = false;
    const finish = (code: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolvePromise({ code, stderr });
    };
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
      finish(null);
    }, timeoutMs);
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    child.stdout?.resume();
    child.on('error', () => finish(null));
    child.on('exit', (code) => finish(code));
  });
}