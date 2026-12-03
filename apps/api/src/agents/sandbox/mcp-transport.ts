/**
 * Sandboxed MCP transports. stdio servers run inside the same isolation as
 * bash tools: the pi-mcp StdioTransport spawns a wrapper (bwrap / docker run)
 * whose argv carries the isolation prefix plus the user's command, so the
 * stdio pipe crosses the boundary while the server process stays confined.
 * HTTP servers use the native StreamableHttpTransport from the API host —
 * the same egress boundary as model calls.
 *
 * Config values are always literals: pi's default transport would resolve
 * `!cmd` / `${VAR}` on the host, so it is never used here.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import type { PiMcpTransport, PiMcpTransportFactory } from '@earendil-works/pi-coding-agent';
import { buildBwrapIsolationArgs, detectSandboxRuntime, SANDBOX_NODE_DIR } from './bwrap/bwrap';
import { buildDockerIsolationArgs, detectDockerRuntime } from './docker/docker';
import { buildAgentEnv } from './env';
import { SandboxError, prepareSandboxIdentity } from './sandbox';
import type { SandboxPolicy } from './sandbox';

/** Structural subset of the SDK's bundled @earendil-works/pi-mcp module. */
export interface PiMcpModule {
  StdioTransport: new (options: {
    command: string;
    args?: readonly string[];
    cwd?: string;
    env?: Record<string, string>;
    inheritEnv?: boolean;
    stderr?: 'pipe' | 'inherit';
    onStderr?: (chunk: string) => void;
    closeTimeoutMs?: number;
  }) => PiMcpTransport;
  StreamableHttpTransport: new (options: {
    url: string | URL;
    headers?: Record<string, string>;
  }) => PiMcpTransport;
  McpClient: new (options: {
    name: string;
    version: string;
    requestTimeoutMs?: number;
  }) => {
    connect(transport: PiMcpTransport): Promise<unknown>;
    listTools(options?: { timeoutMs?: number }): Promise<{ name: string; description?: string }[]>;
    close(): Promise<void>;
  };
}

export interface McpSandboxOptions {
  policy: SandboxPolicy;
  /** Resolved provider name: 'bwrap' | 'docker' | 'host'. */
  backend: string;
  audit?: (message: string) => void;
}

export interface McpSandboxHandle {
  createTransport: PiMcpTransportFactory;
  /** Reaps docker MCP containers; bwrap trees die with their parent. */
  dispose(): Promise<void>;
}

/**
 * The Pi SDK's convertMcpResult reads `result.content.length` unguarded, but the
 * MCP spec lets a tool return only `structuredContent` (no `content`). Normalize
 * tools/call responses at the transport boundary so such results carry an empty
 * content array and the SDK falls back to structuredContent instead of throwing.
 */
function withNormalizedToolResults(inner: PiMcpTransport): PiMcpTransport {
  const toolCallIds = new Set<unknown>();
  const wrapped: PiMcpTransport = {
    start: () => inner.start(),
    send: (message, options) => {
      const req = message as { id?: unknown; method?: string } | null;
      if (req && req.method === 'tools/call' && req.id !== undefined) {
        toolCallIds.add(req.id);
      }
      return inner.send(message, options);
    },
    close: () => inner.close(),
    onMessage: (listener) =>
      inner.onMessage((message) => {
        const res = message as { id?: unknown; result?: Record<string, unknown> } | null;
        if (
          res &&
          res.id !== undefined &&
          toolCallIds.delete(res.id) &&
          res.result &&
          typeof res.result === 'object' &&
          !Array.isArray(res.result.content)
        ) {
          res.result.content = [];
        }
        listener(message);
      }),
    onError: (listener) => inner.onError(listener),
    onClose: (listener) => inner.onClose(listener),
  };
  if (inner.setProtocolVersion) {
    wrapped.setProtocolVersion = (version) => inner.setProtocolVersion?.(version);
  }
  return wrapped;
}

export async function createMcpSandbox(
  mcp: PiMcpModule,
  opts: McpSandboxOptions,
): Promise<McpSandboxHandle> {
  const { policy, backend, audit } = opts;
  const containers: string[] = [];

  let bwrapRuntime: { bwrapPath: string; isolation: string[] } | null = null;
  let dockerRuntime: { dockerPath: string; image: string } | null = null;

  if (backend === 'bwrap') {
    const detected = await detectSandboxRuntime({
      bwrapPath: policy.bwrapPath,
      nodePath: policy.nodePath,
    });
    if (!detected.ok) {
      throw new SandboxError('E_SANDBOX_START', detected.detail);
    }
    if (typeof __dirname === 'undefined') {
      throw new SandboxError('E_SANDBOX_START', 'MCP sandbox requires the compiled dist (pnpm build)');
    }
    const { passwdFile, groupFile } = prepareSandboxIdentity(policy);
    const isolation = buildBwrapIsolationArgs(policy, {
      mergedUsr: detected.runtime.mergedUsr,
      sandboxScriptDir: __dirname,
      nodeDir: detected.runtime.nodeDir,
      passwdFile,
      groupFile,
    });
    // npx/node must resolve inside the namespace; the whitelisted PATH does
    // not include the ro-mounted node dir.
    isolation.push('--setenv', 'PATH', `${SANDBOX_NODE_DIR}/bin:/usr/local/bin:/usr/bin:/bin`);
    bwrapRuntime = { bwrapPath: detected.runtime.bwrapPath, isolation };
  } else if (backend === 'docker') {
    const detected = await detectDockerRuntime({
      dockerPath: policy.dockerPath,
      image: policy.dockerImage,
    });
    if (!detected.ok) {
      throw new SandboxError('E_SANDBOX_START', detected.detail);
    }
    if (typeof __dirname === 'undefined') {
      throw new SandboxError('E_SANDBOX_START', 'MCP sandbox requires the compiled dist (pnpm build)');
    }
    dockerRuntime = { dockerPath: detected.runtime.dockerPath, image: detected.runtime.image };
  } else if (backend !== 'host') {
    throw new SandboxError('E_BAD_REQUEST', `unknown sandbox backend: ${backend}`);
  } else {
    audit?.('[sandbox] MCP stdio on HOST backend — NOT A SECURITY BOUNDARY');
  }

  const createTransport: PiMcpTransportFactory = (entry) => {
    const config = entry.config;
    if (config.url) {
      return withNormalizedToolResults(
        new mcp.StreamableHttpTransport({
          url: config.url,
          headers: config.headers ?? {},
        }),
      );
    }
    const command = config.command ?? '';
    const args = config.args ?? [];
    const env = config.env ?? {};
    if (!command) {
      throw new SandboxError('E_BAD_REQUEST', `MCP server "${entry.name}" has no command`);
    }

    if (bwrapRuntime) {
      const argv = [...bwrapRuntime.isolation];
      for (const [key, value] of Object.entries(env)) {
        argv.push('--setenv', key, value);
      }
      argv.push('--', command, ...args);
      return withNormalizedToolResults(
        new mcp.StdioTransport({
          command: bwrapRuntime.bwrapPath,
          args: argv,
          stderr: 'pipe',
        }),
      );
    }

    if (dockerRuntime) {
      const containerName = `oteam-mcp-${randomUUID().slice(0, 12)}`;
      const { uid, gid, passwdFile, groupFile } = prepareSandboxIdentity(policy);
      const argv = buildDockerIsolationArgs(policy, {
        sandboxScriptDir: __dirname,
        passwdFile,
        groupFile,
        image: dockerRuntime.image,
        containerName,
        uid,
        gid,
      });
      for (const [key, value] of Object.entries(env)) {
        argv.push('-e', `${key}=${value}`);
      }
      argv.push(dockerRuntime.image, command, ...args);
      containers.push(containerName);
      return withNormalizedToolResults(
        new mcp.StdioTransport({
          command: dockerRuntime.dockerPath,
          args: argv,
          stderr: 'pipe',
        }),
      );
    }

    // Host backend: same whitelisted env as host bash tools, plus the
    // user-configured literals. No host process.env spread.
    return withNormalizedToolResults(
      new mcp.StdioTransport({
        command,
        args,
        cwd: policy.workspacePath,
        env: {
          ...buildAgentEnv({ home: policy.userHome, pathPrefix: dirname(process.execPath) }),
          ...env,
        },
        inheritEnv: false,
        stderr: 'pipe',
      }),
    );
  };

  return {
    createTransport,
    async dispose() {
      if (!dockerRuntime || containers.length === 0) return;
      // Killing the docker CLI does not stop the container; --rm alone does
      // not cover SIGKILL. Reap explicitly, best effort.
      await Promise.all(
        containers.splice(0).map(
          (name) =>
            new Promise<void>((resolve) => {
              const child = spawn(dockerRuntime.dockerPath, ['rm', '-f', name], {
                stdio: 'ignore',
              });
              child.on('error', () => resolve());
              child.on('close', () => resolve());
            }),
        ),
      );
    },
  };
}