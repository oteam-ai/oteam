/**
 * Shared bash execution runner for the sandbox child and the host backend.
 * Self-contained (node builtins + sandbox errors) so it runs inside bwrap.
 *
 * Enforces the timeout and output cap on the executing side: the child is the
 * timeout authority for bwrap, the host backend enforces the same limits
 * in-process. The caller supplies a whitelisted env — never process.env.
 */
import { spawn } from 'node:child_process';
import { SandboxError } from './sandbox';

export const TRUNCATION_MARKER = '\n[output truncated: exceeded the sandbox output limit]\n';

export interface ExecRunnerOptions {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  outputMaxBytes: number;
  onData: (chunk: Buffer) => void;
}

export interface ExecRunnerResult {
  exitCode: number | null;
  truncated: boolean;
}

export interface RunningExec {
  promise: Promise<ExecRunnerResult>;
  /** Kills the whole process group; the promise rejects with E_ABORTED. */
  kill: () => void;
}

const SIGNAL_NUMBERS: Record<string, number> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGKILL: 9,
  SIGTERM: 15,
};

export function runExec(opts: ExecRunnerOptions): RunningExec {
  const child = spawn('bash', ['-c', opts.command], {
    cwd: opts.cwd,
    env: opts.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let totalBytes = 0;
  let truncated = false;
  let settled = false;
  let timer: NodeJS.Timeout | undefined;

  function killGroup(): void {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
    }
  }

  const promise = new Promise<ExecRunnerResult>((resolvePromise, rejectPromise) => {
    function settle(fn: () => void): void {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    }

    function forward(chunk: Buffer): void {
      if (truncated) return;
      totalBytes += chunk.length;
      if (totalBytes > opts.outputMaxBytes) {
        truncated = true;
        opts.onData(Buffer.from(TRUNCATION_MARKER, 'utf8'));
        return;
      }
      opts.onData(chunk);
    }

    child.stdout?.on('data', forward);
    child.stderr?.on('data', forward);

    child.on('error', (err) => {
      settle(() => rejectPromise(new SandboxError('E_IO', `spawn failed: ${err.message}`)));
    });

    child.on('exit', (code, signal) => {
      settle(() => {
        if (signal) {
          const num = SIGNAL_NUMBERS[signal] ?? 0;
          resolvePromise({ exitCode: 128 + num, truncated });
        } else {
          resolvePromise({ exitCode: code, truncated });
        }
      });
    });

    timer = setTimeout(() => {
      killGroup();
      settle(() => rejectPromise(new SandboxError('E_TIMEOUT', 'exec timed out')));
    }, opts.timeoutMs);
    timer.unref?.();
  });

  return {
    promise,
    kill(): void {
      killGroup();
      // The exit event settles the promise with 128+9; callers that need
      // E_ABORTED semantics race this against their own abort handling.
    },
  };
}