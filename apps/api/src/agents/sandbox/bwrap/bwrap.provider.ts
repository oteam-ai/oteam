/**
 * bwrap SandboxProvider: spawns the namespace and returns the RPC-backed
 * session. Requires the compiled dist child (nest build) — the sandbox node
 * executes dist/agents/sandbox/bwrap/tool-host.child.js.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SandboxError, sandboxViewPaths } from '../sandbox';
import type {
  SandboxPolicy,
  SandboxPreflightResult,
  SandboxProvider,
  SandboxSession,
  SandboxViewPaths,
} from '../sandbox';
import { buildBwrapArgs, detectSandboxRuntime } from './bwrap';
import type { DetectOptions } from './bwrap';
import { ToolHostClient } from './tool-host.client';

export interface BwrapProviderOptions extends DetectOptions {
  audit?: (message: string) => void;
}

export class BwrapSandboxProvider implements SandboxProvider {
  readonly name = 'bwrap';
  private readonly opts: BwrapProviderOptions;

  constructor(opts: BwrapProviderOptions = {}) {
    this.opts = opts;
  }

  async preflight(): Promise<SandboxPreflightResult> {
    const result = await detectSandboxRuntime(this.opts);
    return { ok: result.ok, detail: result.detail };
  }

  viewPaths(policy: SandboxPolicy): SandboxViewPaths {
    return sandboxViewPaths(policy);
  }

  async start(policy: SandboxPolicy): Promise<SandboxSession> {
    const detected = await detectSandboxRuntime(this.opts);
    if (!detected.ok) {
      throw new SandboxError('E_SANDBOX_START', detected.detail);
    }
    // Compiled dist only: under type-stripping ESM there is no __dirname and
    // no compiled child to mount anyway.
    if (typeof __dirname === 'undefined') {
      throw new SandboxError('E_SANDBOX_START', 'bwrap provider requires the compiled dist (pnpm build)');
    }
    const sandboxScriptDir = dirname(__dirname);
    const runtimeSandboxDir = join(policy.runtimeDir, 'sandbox');
    mkdirSync(runtimeSandboxDir, { recursive: true, mode: 0o700 });
    const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
    const gid = typeof process.getgid === 'function' ? process.getgid() : 0;
    const passwdFile = join(runtimeSandboxDir, 'passwd');
    const groupFile = join(runtimeSandboxDir, 'group');
    // Keep the real uid so bind-mounted files keep their owner and
    // os.userInfo() works; no --uid remapping. The agent home is the /workspace
    // view so os.userInfo().homedir matches HOME.
    writeFileSync(
      passwdFile,
      `root:x:0:0:root:/root:/bin/bash\nagent:x:${uid}:${gid}:agent:${sandboxViewPaths(policy).home}:/bin/bash\n`,
      { mode: 0o600 },
    );
    writeFileSync(groupFile, `root:x:0:\nagent:x:${gid}:\n`, { mode: 0o600 });

    const args = buildBwrapArgs(policy, {
      mergedUsr: detected.runtime.mergedUsr,
      sandboxScriptDir,
      nodeDir: detected.runtime.nodeDir,
      passwdFile,
      groupFile,
    });
    const child = spawn(detected.runtime.bwrapPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    const client = new ToolHostClient(child, {
      limits: policy.limits,
      audit: (message) => this.opts.audit?.(`[sandbox] bwrap ${message}`),
    });
    try {
      await client.hello;
    } catch (err) {
      await client.dispose();
      throw new SandboxError(
        'E_SANDBOX_START',
        err instanceof Error ? err.message : 'tool host failed to start',
      );
    }
    this.opts.audit?.('[sandbox] bwrap started');
    return client;
  }
}