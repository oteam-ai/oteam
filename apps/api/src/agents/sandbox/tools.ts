/**
 * Pi tool bridge: maps SandboxSession onto the SDK's injectable operations.
 * Depends only on the SandboxSession interface — never on bwrap/RPC details.
 * grep is never registered (the SDK offers no operations injection for it).
 */
import type {
  BashOperations,
  EditOperations,
  FindOperations,
  LsOperations,
  ReadOperations,
  ToolDefinition,
  WriteOperations,
} from '@earendil-works/pi-coding-agent';
import { SandboxError, sandboxToolNames } from './sandbox';
import type { SandboxPolicy, SandboxSession } from './sandbox';

export interface SandboxToolFactories {
  createReadToolDefinition: (cwd: string, options?: { operations?: ReadOperations }) => ToolDefinition;
  createWriteToolDefinition: (cwd: string, options?: { operations?: WriteOperations }) => ToolDefinition;
  createEditToolDefinition: (cwd: string, options?: { operations?: EditOperations }) => ToolDefinition;
  createLsToolDefinition: (cwd: string, options?: { operations?: LsOperations }) => ToolDefinition;
  createFindToolDefinition: (cwd: string, options?: { operations?: FindOperations }) => ToolDefinition;
  createBashToolDefinition: (
    cwd: string,
    options?: { operations?: BashOperations; exposeSessionEnvironment?: boolean },
  ) => ToolDefinition;
}

export function buildSandboxTools(
  sdk: SandboxToolFactories,
  session: SandboxSession,
  policy: SandboxPolicy,
): ToolDefinition[] {
  const cwd = policy.workspacePath;
  const names = new Set(sandboxToolNames(policy.permission));
  const tools: ToolDefinition[] = [];

  const readFile = (p: string): Promise<Buffer> => session.readFile(p);
  const writeFile = (p: string, content: string): Promise<void> => session.writeFile(p, content);

  if (names.has('read')) {
    tools.push(sdk.createReadToolDefinition(cwd, {
      operations: {
        readFile,
        access: (p) => session.access(p, 'r'),
        detectImageMimeType: (p) => session.detectImageMimeType(p),
      },
    }));
  }
  if (names.has('ls')) {
    tools.push(sdk.createLsToolDefinition(cwd, {
      operations: {
        exists: (p) => session.exists(p),
        // SDK expects isDirectory as a function, session returns a boolean.
        stat: async (p) => {
          const info = await session.stat(p);
          return { isDirectory: () => info.isDirectory };
        },
        readdir: (p) => session.readdir(p),
      },
    }));
  }
  if (names.has('find')) {
    tools.push(sdk.createFindToolDefinition(cwd, {
      operations: {
        exists: (p) => session.exists(p),
        glob: (pattern, globCwd, opts) => session.glob(pattern, globCwd, opts),
      },
    }));
  }
  if (names.has('write')) {
    tools.push(sdk.createWriteToolDefinition(cwd, { operations: { writeFile, mkdir: (dir) => session.mkdir(dir) } }));
  }
  if (names.has('edit')) {
    tools.push(sdk.createEditToolDefinition(cwd, {
      operations: { readFile, writeFile, access: (p) => session.access(p, 'r') },
    }));
  }
  if (names.has('bash')) {
    const operations: BashOperations = {
      exec: async (command, execCwd, options) => {
        // options.env carries the full host process.env — never forward it.
        const requestedMs = options.timeout !== undefined ? options.timeout * 1000 : undefined;
        const effectiveMs = Math.min(
          requestedMs ?? policy.limits.bashTimeoutMs,
          policy.limits.bashMaxTimeoutMs,
        );
        try {
          const result = await session.exec(command, {
            cwd: execCwd,
            onData: options.onData,
            signal: options.signal,
            timeoutMs: requestedMs,
          });
          return { exitCode: result.exitCode };
        } catch (err) {
          if (err instanceof SandboxError && err.code === 'E_TIMEOUT') {
            throw new Error(`timeout:${Math.round(effectiveMs / 1000)}`);
          }
          if (err instanceof SandboxError && err.code === 'E_ABORTED') {
            throw new Error('aborted');
          }
          throw err;
        }
      },
    };
    const bash = sdk.createBashToolDefinition(cwd, {
      operations,
      exposeSessionEnvironment: false,
    });
    tools.push({
      ...bash,
      promptGuidelines: [
        ...(bash.promptGuidelines ?? []),
        'Commands run in a sandbox: only the user workspace and a private /tmp are visible. Truncated-output full files are not accessible.',
      ],
    });
  }
  return tools;
}