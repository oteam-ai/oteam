import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { ChatStreamEvent } from '@oteam/shared';
import type {
  AgentSessionEvent,
  ModelRuntime,
  PiExtensionFactory,
  ThinkingLevel,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TranslateFn } from '../../../i18n/messages';
import { approvalRegistry } from '../../../chat/approval-registry';
import { previewValue } from '../../../chat/trace';
import type { AgentAdapter, AgentRunContext } from '../agent-adapter';
import { formatKnowledgeSystemPrompt } from '../knowledge-prompt';
import { DEFAULT_PERMISSION } from '../../permission-policy';
import { resolveSandboxPolicy } from '../../sandbox/policy';
import { sandboxSettingsEnvOverlay } from '../../sandbox/settings';
import { createSandboxProvider, lazySandboxSession } from '../../sandbox/provider';
import { sandboxToolNames } from '../../sandbox/sandbox';
import type { SandboxSession } from '../../sandbox/sandbox';
import { buildSandboxTools } from '../../sandbox/tools';
import { createMcpSandbox } from '../../sandbox/mcp-transport';
import type { McpSandboxHandle } from '../../sandbox/mcp-transport';
import { PiSdkClient } from './pi-sdk.client';
import type { AgentSession } from './pi-sdk.client';
import { needsApproval, permissionPromptPolicy } from './permission';

interface PiConfig {
  thinkingLevel?: ThinkingLevel;
}

const THINKING_LEVELS: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];

// Non-prefixed tools the pi MCP extension registers when a server offers
// resources. Allowlisted unconditionally; they stay inactive without resources.
const MCP_RESOURCE_TOOLS = [
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'read_mcp_resource',
];

/** Mirrors the SDK's createMcpToolName (extensions/mcp/tools.js): sanitize to
 * [A-Za-z0-9_], hash-suffix beyond 64 chars or on collision. The allowlist must
 * match exactly or the fail-closed assertion rejects the session. */
function mcpToolName(server: string, tool: string, taken: Set<string>): string {
  const name = `mcp__${server}__${tool}`.replace(/[^A-Za-z0-9_]/g, '_');
  if (name.length <= 64 && !taken.has(name)) {
    taken.add(name);
    return name;
  }
  const hash = createHash('sha256').update(`${server}\0${tool}`).digest('hex').slice(0, 8);
  const shortened = `${name.slice(0, 64 - hash.length - 1)}_${hash}`;
  taken.add(shortened);
  return shortened;
}

// cwd/agentDir/tools/noTools/excludeTools from agent config are deliberately
// ignored: the working directory comes from the chat context and the tool set
// from the sandbox policy, never from user-editable agent config.
function parseConfig(raw: Record<string, unknown>): PiConfig {
  const config: PiConfig = {};
  if (
    typeof raw.thinkingLevel === 'string' &&
    THINKING_LEVELS.includes(raw.thinkingLevel as ThinkingLevel)
  ) {
    config.thinkingLevel = raw.thinkingLevel as ThinkingLevel;
  }
  return config;
}

function buildPrompt(
  message: string,
  history: AgentRunContext['history'],
): string {
  const sections: string[] = [];
  if (history.length > 0) {
    const transcript = history
      .map((entry) => {
        const speaker = entry.role === 'user' ? 'User' : 'Assistant';
        return `${speaker}: ${entry.content}`;
      })
      .join('\n');
    sections.push(`Conversation so far:\n${transcript}`);
  }
  sections.push(`User: ${message}`);
  return sections.join('\n\n');
}

/**
 * Bridges a Pi SDK `AgentSession` to the transport-agnostic `AgentAdapter`
 * contract. A fresh in-memory session is created per turn and torn down once
 * the agent becomes idle.
 */
export class PiAdapter implements AgentAdapter {
  readonly kind = 'pi';

  constructor(
    private readonly sdkClient: PiSdkClient = new PiSdkClient(),
    private readonly t?: TranslateFn,
  ) {}

  async *run(context: AgentRunContext): AsyncGenerator<ChatStreamEvent> {
    const config = parseConfig(context.config);
    // cwd/permissionPolicy are refined to the backend's path view once the
    // provider is known (bwrap presents the user home at /workspace).
    let cwd = context.cwd;
    let permissionPolicy = permissionPromptPolicy(context.permission, cwd);

    const queue: ChatStreamEvent[] = [];
    let finished = false;
    let failure: unknown = null;
    const state: { wake: (() => void) | null } = { wake: null };
    const push = (event: ChatStreamEvent): void => {
      queue.push(event);
      if (state.wake) state.wake();
    };

    // Restricted turns surface a one-time approval prompt before running a
    // tool that the current sandbox mode does not allow (read-only: every
    // write/exec tool; workspace-write: writes or shell commands that escape cwd).
    const pendingApprovalIds = new Set<string>();
    const approvalFactory: PiExtensionFactory = (pi) => {
      pi.on('tool_call', async (event) => {
        if (!needsApproval(context.permission, event.toolName, event.input, cwd)) {
          return undefined;
        }
        const approvalId = randomUUID();
        pendingApprovalIds.add(approvalId);
        const decision = approvalRegistry.request(approvalId);
        push({
          type: 'approval-request',
          approvalId,
          toolName: event.toolName,
          args: previewValue(event.input),
          permission: context.permission,
        });
        const approved = await decision;
        pendingApprovalIds.delete(approvalId);
        push({ type: 'approval-resolved', approvalId, approved });
        return approved
          ? undefined
          : { block: true, reason: 'User denied tool execution' };
      });
    };

    // Sandbox first: fail closed before any model work when the deployment
    // requires isolation and it is unavailable. Tools run inside the sandbox;
    // the Pi process and provider keys stay on the host.
    const sandboxPolicy = resolveSandboxPolicy(
      // Persisted admin selection overlays the boot env so switches apply
      // to the next turn without restarting the service.
      { ...process.env, ...sandboxSettingsEnvOverlay(process.env) },
      {
        permission: context.permission ?? DEFAULT_PERMISSION,
        userHome: context.userHome,
        workspacePath: context.workspacePath,
      },
    );
    let sandbox: SandboxSession;
    let customTools: ToolDefinition[];
    let toolAllowlist: string[];
    let sandboxBackend = 'host';
    const audit = (message: string): void =>
      console.warn(`[sandbox] user=${context.userId} conv=${context.conversationId} ${message}`);
    try {
      const provider = await createSandboxProvider(sandboxPolicy, { audit });
      sandboxBackend = provider.name;
      const view = provider.viewPaths(sandboxPolicy);
      cwd = view.workspace;
      permissionPolicy = permissionPromptPolicy(context.permission, cwd);
      sandbox = lazySandboxSession(provider, sandboxPolicy);
      const factories = await this.sdkClient.toolFactories();
      customTools = buildSandboxTools(factories, sandbox, {
        ...sandboxPolicy,
        userHome: view.home,
        workspacePath: view.workspace,
      });
      toolAllowlist = sandboxToolNames(sandboxPolicy.permission);
    } catch (err) {
      yield {
        type: 'error',
        message:
          this.t?.('sandbox.unavailable', { message: this.describe(err) }) ??
          `sandbox unavailable: ${this.describe(err)}`,
      };
      return;
    }

    // MCP servers resolved for this turn (enabled + verified only). stdio
    // transports spawn inside the same sandbox backend as the tools; HTTP
    // egresses from the host like model calls. Fail closed on setup errors.
    const mcpServers = context.mcpServers ?? [];
    let mcpSandbox: McpSandboxHandle | null = null;
    let mcpFactory: PiExtensionFactory | null = null;
    if (mcpServers.length > 0) {
      try {
        const mcpModule = await this.sdkClient.mcpModule();
        mcpSandbox = await createMcpSandbox(mcpModule, {
          policy: sandboxPolicy,
          backend: sandboxBackend,
          audit,
        });
        const extension = await this.sdkClient.mcpExtension({
          loadConfig: () => ({ servers: [], errors: [] }),
          createTransport: mcpSandbox.createTransport,
          // Servers come from the database with literal env/headers; no
          // host-side OAuth browser flow or mcp.json persistence.
          openUrl: () => undefined,
          updateConfig: () => undefined,
          logPath: join(sandboxPolicy.runtimeDir, 'mcp.log'),
        });
        const taken = new Set<string>();
        for (const server of mcpServers) {
          for (const tool of server.tools) {
            toolAllowlist.push(mcpToolName(server.name, tool, taken));
          }
        }
        toolAllowlist.push(...MCP_RESOURCE_TOOLS);
        mcpFactory = (pi) => {
          for (const server of mcpServers) {
            pi.registerMcpServer(server.name, {
              type: server.transport,
              ...(server.transport === 'stdio'
                ? { command: server.command, args: server.args, env: server.env }
                : { url: server.url, headers: server.headers }),
              exposure: 'direct',
              ...(server.description ? { description: server.description } : {}),
            });
          }
          return extension(pi);
        };
      } catch (err) {
        await mcpSandbox?.dispose().catch(() => undefined);
        await sandbox.dispose().catch(() => undefined);
        // Capability-probe errors carry our own fixed strings from pi-sdk.client.
        const unsupported =
          err instanceof Error &&
          (err.message.includes('does not support MCP') || err.message.includes('pi-mcp'));
        yield {
          type: 'error',
          message: unsupported
            ? (this.t?.('mcp.unsupported') ?? 'the installed Pi SDK does not support MCP extensions')
            : (this.t?.('mcp.connectFailed', { message: this.describe(err) }) ??
              `MCP connection failed: ${this.describe(err)}`),
        };
        return;
      }
    }

    let model: unknown;
    let modelRuntime: ModelRuntime | undefined;
    if (context.model) {
      try {
        const resolved = await this.sdkClient.createModelRuntime(context.model);
        model = resolved.model;
        modelRuntime = resolved.runtime;
      } catch (err) {
        await mcpSandbox?.dispose().catch(() => undefined);
        await sandbox.dispose().catch(() => undefined);
        yield {
          type: 'error',
          message:
            this.t?.('pi.failedModel', { message: this.describe(err) }) ??
            `failed to resolve model: ${this.describe(err)}`,
        };
        return;
      }
    }

    const appendSystemPrompt = [
      permissionPolicy,
      formatKnowledgeSystemPrompt(context.knowledge),
    ].filter((part): part is string => Boolean(part)).join('\n\n') || undefined;

    const baseOptions = {
      cwd,
      model,
      modelRuntime,
      thinkingLevel: config.thinkingLevel,
      noTools: 'builtin' as const,
      tools: toolAllowlist,
      customTools,
    };

    const skillPaths = (context.skills ?? []).map((skill) => skill.dir);
    const restricted =
      context.permission === 'read-only' || context.permission === 'workspace-write';
    const extensionFactories: PiExtensionFactory[] = [];
    if (restricted) extensionFactories.push(approvalFactory);
    if (mcpFactory) extensionFactories.push(mcpFactory);

    // The resource loader is always hardened inside createSession (no
    // workspace extensions/context files/skills discovery). A failure aborts
    // the turn — fail closed, never fall back to host-side built-in tools.
    let session: AgentSession;
    try {
      const created = await this.sdkClient.createSession(baseOptions, {
        ...(appendSystemPrompt ? { appendSystemPrompt } : {}),
        ...(extensionFactories.length > 0 ? { extensionFactories } : {}),
        ...(skillPaths.length > 0 ? { skillPaths } : {}),
      });
      session = created.session;
      const unexpected = session
        .getActiveToolNames()
        .filter((name) => !toolAllowlist.includes(name));
      if (unexpected.length > 0) {
        throw new Error(`unexpected active tools: ${unexpected.join(', ')}`);
      }
      // createAgentSession never emits session_start, and the MCP extension only
      // discovers/connects its registered servers on that event. Bind the
      // print-mode lifecycle so MCP servers connect; prompt() then waits for the
      // direct ones (before_agent_start) before the first model request.
      await session.bindExtensions({
        mode: 'print',
        onError: (error) => audit(`[mcp] extension error: ${error.error}`),
      });
    } catch (err) {
      await mcpSandbox?.dispose().catch(() => undefined);
      await sandbox.dispose().catch(() => undefined);
      yield {
        type: 'error',
        message:
          this.t?.('pi.failedStart', { message: this.describe(err) }) ??
          `failed to start Pi session: ${this.describe(err)}`,
      };
      return;
    }
    const activeSession = session;

    // Client disconnect (stop button) aborts the Pi session, which aborts the
    // in-flight tool's signal and kills the sandbox command. Wake the pump so
    // the turn unwinds immediately even while no events are arriving.
    const onAbort = (): void => {
      void activeSession.abort().catch(() => undefined);
      if (state.wake) state.wake();
    };
    context.signal?.addEventListener('abort', onAbort, { once: true });
    if (context.signal?.aborted) onAbort();

    // Per-turn provider token usage: pi reports it on each assistant
    // `message_end`; sum across tool-loop messages and stream the running total
    // so the assistant footer can show "用量 N tok".
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, totalTokens: 0, seen: false };
    // Pi ends a failed provider call as an assistant message with
    // `stopReason: "error"` instead of rejecting `prompt()`; remember the last
    // one so the turn can surface it instead of silently returning nothing.
    let lastAssistantError: string | null = null;
    const unsubscribe = activeSession.subscribe((event: AgentSessionEvent) => {
      this.forward(event, push);
      if (event.type !== 'message_end') return;
      const message = event.message as
        | { role?: unknown; usage?: { input?: unknown; output?: unknown; cacheRead?: unknown; totalTokens?: unknown }; stopReason?: unknown; errorMessage?: unknown }
        | undefined;
      if (message?.role === 'assistant') {
        lastAssistantError =
          message.stopReason === 'error' &&
          typeof message.errorMessage === 'string' &&
          message.errorMessage !== ''
            ? message.errorMessage
            : null;
      }
      if (message?.role !== 'assistant' || message.usage === undefined) return;
      const number = (value: unknown): number =>
        typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
      usage.inputTokens += number(message.usage.input);
      usage.outputTokens += number(message.usage.output);
      usage.cacheReadTokens += number(message.usage.cacheRead);
      usage.totalTokens +=
        number(message.usage.totalTokens) ||
        number(message.usage.input) + number(message.usage.output) + number(message.usage.cacheRead);
      usage.seen = true;
      push({
        type: 'usage',
        usage: {
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cacheReadTokens: usage.cacheReadTokens,
          totalTokens: usage.totalTokens,
        },
      });
    });

    const run = (async (): Promise<void> => {
      try {
        const prompt = buildPrompt(context.message, context.history);
        await activeSession.prompt(prompt);
        await activeSession.waitForIdle();
      } catch (err) {
        failure = err;
      } finally {
        finished = true;
        if (state.wake) state.wake();
      }
    })();

    try {
      while (!finished || queue.length > 0) {
        while (queue.length > 0) {
          yield queue.shift()!;
        }
        if (finished && queue.length === 0) break;
        await new Promise<void>((resolve) => {
          state.wake = resolve;
        });
        state.wake = null;
      }

      if (failure) {
        yield { type: 'error', message: this.describe(failure) };
        return;
      }
      if (lastAssistantError !== null) {
        yield { type: 'error', message: lastAssistantError };
        return;
      }
      yield { type: 'done', messageId: '' };
    } finally {
      context.signal?.removeEventListener('abort', onAbort);
      if (!finished) {
        await activeSession.abort().catch(() => undefined);
      }
      for (const approvalId of pendingApprovalIds) {
        approvalRegistry.cancel(approvalId);
      }
      await run.catch(() => undefined);
      unsubscribe();
      activeSession.dispose();
      await sandbox.dispose().catch(() => undefined);
      // Reaps docker MCP containers; bwrap trees die with the parent already.
      await mcpSandbox?.dispose().catch(() => undefined);
    }
  }

  private forward(
    event: AgentSessionEvent,
    push: (event: ChatStreamEvent) => void,
  ): void {
    switch (event.type) {
      case 'message_update': {
        const delta = event.assistantMessageEvent;
        if (delta.type === 'text_delta' && delta.delta) {
          push({ type: 'text-delta', delta: delta.delta });
        } else if (delta.type === 'thinking_delta' && delta.delta) {
          push({ type: 'reasoning-delta', delta: delta.delta });
        }
        return;
      }
      case 'tool_execution_start':
        push({
          type: 'tool-call',
          toolCallId: event.toolCallId,
          name: event.toolName,
          args: previewValue(event.args),
        });
        return;
      case 'tool_execution_end':
        push({
          type: 'tool-result',
          toolCallId: event.toolCallId,
          name: event.toolName,
          result: previewValue(event.result),
          isError: event.isError,
          durationMs: event.durationMs,
        });
        return;
      default:
        return;
    }
  }

  private describe(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
