/**
 * Sandbox provider factory + mode semantics.
 * - required: the selected backend must pass preflight; host is rejected
 *   outright (it can never satisfy production). Fail closed, no fallback.
 * - auto: preferred backend, falling back to host with a loud audit warning
 *   when preflight fails (development convenience only).
 * - off: host backend with a loud warning.
 */
import { BwrapSandboxProvider } from './bwrap/bwrap.provider';
import { DockerSandboxProvider } from './docker/docker.provider';
import { HostSandboxProvider } from './host/host.provider';
import { SandboxError } from './sandbox';
import type {
  SandboxExecOptions,
  SandboxExecResult,
  SandboxGlobOptions,
  SandboxPolicy,
  SandboxProvider,
  SandboxSession,
  SandboxTerminalHandle,
  SandboxTerminalOptions,
} from './sandbox';

export interface CreateProviderOptions {
  audit?: (message: string) => void;
  /** Test seam: override backend instances by name. */
  providers?: Record<string, SandboxProvider>;
}

export async function createSandboxProvider(
  policy: SandboxPolicy,
  opts: CreateProviderOptions = {},
): Promise<SandboxProvider> {
  const audit = opts.audit ?? ((message: string) => console.warn(message));
  const make = (name: string): SandboxProvider => {
    const override = opts.providers?.[name];
    if (override) return override;
    if (name === 'bwrap') {
      return new BwrapSandboxProvider({
        bwrapPath: policy.bwrapPath,
        nodePath: policy.nodePath,
        audit,
      });
    }
    if (name === 'docker') {
      return new DockerSandboxProvider({
        dockerPath: policy.dockerPath,
        image: policy.dockerImage,
        audit,
      });
    }
    if (name === 'host') return new HostSandboxProvider();
    throw new SandboxError('E_BAD_REQUEST', `unknown sandbox backend: ${name}`);
  };

  if (policy.mode === 'off') {
    audit('[sandbox] mode=off — HOST BACKEND, NOT A SECURITY BOUNDARY');
    return make('host');
  }

  // bwrap is Linux-only; docker also runs on macOS/Windows. On other platforms
  // ignore any other configured backend and run directly on the host backend
  // (single-user development convenience).
  if (process.platform !== 'linux' && policy.backend !== 'docker') {
    audit(
      `[sandbox] non-Linux platform (${process.platform}) — sandbox mode ignored, ` +
        'HOST backend — NOT A SECURITY BOUNDARY',
    );
    return make('host');
  }

  if (policy.backend === 'host') {
    if (policy.mode === 'required') {
      throw new SandboxError(
        'E_SANDBOX_START',
        'host backend cannot satisfy OTEAM_SANDBOX=required',
      );
    }
    audit('[sandbox] WARNING: host backend selected — NOT A SECURITY BOUNDARY');
    return make('host');
  }

  const preferred = make(policy.backend);
  const preflight = await preferred.preflight();
  if (preflight.ok) return preferred;
  if (policy.mode === 'required') {
    throw new SandboxError('E_SANDBOX_START', `sandbox unavailable: ${preflight.detail}`);
  }
  audit(
    `[sandbox] WARNING: ${policy.backend} preflight failed (${preflight.detail}); ` +
      'falling back to HOST backend — NOT A SECURITY BOUNDARY',
  );
  return make('host');
}

/**
 * Defers provider.start() until the first tool operation, so pure chat turns
 * never spawn a sandbox. A failed start stays failed for the whole turn
 * (fail closed); dispose() tears down the real session if it ever started.
 */
export function lazySandboxSession(
  provider: SandboxProvider,
  policy: SandboxPolicy,
): SandboxSession {
  let started: Promise<SandboxSession> | null = null;
  let disposed = false;
  const ensure = (): Promise<SandboxSession> => {
    if (disposed) {
      return Promise.reject(new SandboxError('E_SANDBOX_DEAD', 'sandbox session disposed'));
    }
    if (!started) started = provider.start(policy);
    return started;
  };
  return {
    async readFile(path) {
      return (await ensure()).readFile(path);
    },
    async access(path, mode) {
      return (await ensure()).access(path, mode);
    },
    async writeFile(path, content) {
      return (await ensure()).writeFile(path, content);
    },
    async mkdir(path) {
      return (await ensure()).mkdir(path);
    },
    async exists(path) {
      return (await ensure()).exists(path);
    },
    async stat(path) {
      return (await ensure()).stat(path);
    },
    async readdir(path) {
      return (await ensure()).readdir(path);
    },
    async detectImageMimeType(path) {
      return (await ensure()).detectImageMimeType(path);
    },
    async glob(pattern, cwd, opts: SandboxGlobOptions) {
      return (await ensure()).glob(pattern, cwd, opts);
    },
    async exec(command, opts: SandboxExecOptions): Promise<SandboxExecResult> {
      return (await ensure()).exec(command, opts);
    },
    async openTerminal(opts: SandboxTerminalOptions): Promise<SandboxTerminalHandle> {
      return (await ensure()).openTerminal(opts);
    },
    async dispose() {
      disposed = true;
      if (!started) return;
      const session = await started.catch(() => null);
      await session?.dispose();
    },
  };
}