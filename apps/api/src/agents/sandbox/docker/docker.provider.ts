/**
 * Docker SandboxProvider: runs the compiled tool-host child inside a locked-down
 * container and returns the same RPC-backed session as bwrap. Requires the
 * compiled dist child (nest build) and a locally present image.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { ToolHostClient } from '../bwrap/tool-host.client';
import { SandboxError, prepareSandboxIdentity, sandboxViewPaths } from '../sandbox';
import type {
  SandboxPolicy,
  SandboxPreflightResult,
  SandboxProvider,
  SandboxViewPaths,
} from '../sandbox';
import { buildDockerArgs, detectDockerRuntime } from './docker';
import type { DetectOptions } from './docker';

export interface DockerProviderOptions extends DetectOptions {
  audit?: (message: string) => void;
}

/** The RPC session plus the container name, for ops inspection and reaping checks. */
export type DockerSandboxSession = ToolHostClient & { containerName: string };

export class DockerSandboxProvider implements SandboxProvider {
  readonly name = 'docker';
  private readonly opts: DockerProviderOptions;

  constructor(opts: DockerProviderOptions = {}) {
    this.opts = opts;
  }

  async preflight(): Promise<SandboxPreflightResult> {
    const result = await detectDockerRuntime(this.opts);
    return { ok: result.ok, detail: result.detail };
  }

  viewPaths(policy: SandboxPolicy): SandboxViewPaths {
    return sandboxViewPaths(policy);
  }

  async start(policy: SandboxPolicy): Promise<DockerSandboxSession> {
    const detected = await detectDockerRuntime(this.opts);
    if (!detected.ok) {
      throw new SandboxError('E_SANDBOX_START', detected.detail);
    }
    // Compiled dist only: under type-stripping ESM there is no __dirname and
    // no compiled child to mount anyway.
    if (typeof __dirname === 'undefined') {
      throw new SandboxError('E_SANDBOX_START', 'docker provider requires the compiled dist (pnpm build)');
    }
    const sandboxScriptDir = dirname(__dirname);
    const { uid, gid, passwdFile, groupFile } = prepareSandboxIdentity(policy);

    const containerName = `oteam-sbx-${randomUUID().slice(0, 12)}`;
    const args = buildDockerArgs(policy, {
      sandboxScriptDir,
      passwdFile,
      groupFile,
      image: detected.runtime.image,
      containerName,
      uid,
      gid,
    });
    const child = spawn(detected.runtime.dockerPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    const client = new ToolHostClient(child, {
      limits: policy.limits,
      audit: (message) => this.opts.audit?.(`[sandbox] docker ${message}`),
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
    this.opts.audit?.(`[sandbox] docker started (${containerName})`);
    return Object.assign(client, { containerName });
  }
}