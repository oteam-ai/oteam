import { randomUUID } from 'node:crypto';
import type { ChatStreamEvent } from '@oteam/shared';
import type {
  AgentSessionEvent,
  ModelRuntime,
  PiExtensionFactory,
  ThinkingLevel,
} from '@earendil-works/pi-coding-agent';
import type { TranslateFn } from '../../../i18n/messages';
import { approvalRegistry } from '../../../chat/approval-registry';
import { previewValue } from '../../../chat/trace';
import type { AgentAdapter, AgentRunContext } from '../agent-adapter';
import { formatSkillPreamble } from '../skill-prompt';
import { PiSdkClient } from './pi-sdk.client';
import type { AgentSession } from './pi-sdk.client';
import {
  needsApproval,
  permissionPromptPolicy,
  permissionSessionOptions,
  READ_ONLY_TOOLS,
} from './permission';

interface PiConfig {
  cwd?: string;
  agentDir?: string;
  thinkingLevel?: ThinkingLevel;
  tools?: string[];
  noTools?: 'all' | 'builtin';
  excludeTools?: string[];
}

const THINKING_LEVELS: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];

function parseConfig(raw: Record<string, unknown>): PiConfig {
  const config: PiConfig = {};
  if (typeof raw.cwd === 'string' && raw.cwd) config.cwd = raw.cwd;
  if (typeof raw.agentDir === 'string' && raw.agentDir) config.agentDir = raw.agentDir;
  if (
    typeof raw.thinkingLevel === 'string' &&
    THINKING_LEVELS.includes(raw.thinkingLevel as ThinkingLevel)
  ) {
    config.thinkingLevel = raw.thinkingLevel as ThinkingLevel;
  }
  if (Array.isArray(raw.tools)) {
    config.tools = raw.tools.filter((tool): tool is string => typeof tool === 'string');
  }
  if (raw.noTools === 'all' || raw.noTools === 'builtin') {
    config.noTools = raw.noTools;
  }
  if (Array.isArray(raw.excludeTools)) {
    config.excludeTools = raw.excludeTools.filter(
      (tool): tool is string => typeof tool === 'string',
    );
  }
  return config;
}

function buildPrompt(
  message: string,
  history: AgentRunContext['history'],
  policy?: string,
  skillPreamble?: string,
): string {
  const sections: string[] = [];
  if (policy) sections.push(policy);
  if (skillPreamble) sections.push(skillPreamble);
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
    const cwd = config.cwd ?? process.cwd();
    const permissionOptions = permissionSessionOptions(context.permission);
    const permissionPolicy = permissionPromptPolicy(context.permission, cwd);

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
        });
        const approved = await decision;
        pendingApprovalIds.delete(approvalId);
        push({ type: 'approval-resolved', approvalId, approved });
        return approved
          ? undefined
          : { block: true, reason: 'User denied tool execution' };
      });
    };

    let model: unknown;
    let modelRuntime: ModelRuntime | undefined;
    if (context.model) {
      try {
        const resolved = await this.sdkClient.createModelRuntime(context.model);
        model = resolved.model;
        modelRuntime = resolved.runtime;
      } catch (err) {
        yield {
          type: 'error',
          message:
            this.t?.('pi.failedModel', { message: this.describe(err) }) ??
            `failed to resolve model: ${this.describe(err)}`,
        };
        return;
      }
    }

    const baseOptions = {
      cwd,
      agentDir: config.agentDir,
      model,
      modelRuntime,
      thinkingLevel: config.thinkingLevel,
      noTools: permissionOptions.noTools ?? config.noTools,
      excludeTools: config.excludeTools,
    };

    const skillPaths = (context.skills ?? []).map((skill) => skill.dir);
    const restricted =
      context.permission === 'read-only' || context.permission === 'workspace-write';
    const needsResources = restricted || skillPaths.length > 0;

    let session: AgentSession | null = null;
    let resourcesFailed = false;
    let skillsLoaded = false;
    if (needsResources) {
      try {
        // Restricted modes intentionally stay unrestricted at the session
        // level so the approval extension can intercept denied tool calls; the
        // read-only allowlist is only the fallback. Unrestricted turns keep the
        // agent's configured tool allowlist (the same one the non-loader path
        // below passes) so enabling a skill never widens the toolset.
        const created = await this.sdkClient.createSession(
          restricted ? baseOptions : { ...baseOptions, tools: config.tools },
          {
            ...(restricted ? { extensionFactories: [approvalFactory] } : {}),
            ...(skillPaths.length > 0 ? { skillPaths } : {}),
          },
        );
        session = created.session;
        skillsLoaded = created.resourcesApplied && skillPaths.length > 0;
      } catch (err) {
        // Older SDK builds (or a broken extension/skill path) cannot load the
        // resource loader; fall back to the hard read-only allowlist (no
        // prompts) and inject skills through the prompt instead.
        console.warn(
          `[pi] resource loader unavailable, falling back: ${this.describe(err)}`,
        );
        resourcesFailed = true;
        session = null;
      }
    }
    if (session === null) {
      // If the resource loader cannot load, never let a restricted mode
      // silently run unprompted tools: read-only already carries its
      // allowlist, and a failed workspace-write gate degrades to that same
      // inspection allowlist.
      const fallbackTools =
        permissionOptions.tools ??
        (resourcesFailed && context.permission === 'workspace-write'
          ? [...READ_ONLY_TOOLS]
          : config.tools);
      try {
        const created = await this.sdkClient.createSession({
          ...baseOptions,
          tools: fallbackTools,
        });
        session = created.session;
      } catch (err) {
        yield {
          type: 'error',
          message:
            this.t?.('pi.failedStart', { message: this.describe(err) }) ??
            `failed to start Pi session: ${this.describe(err)}`,
        };
        return;
      }
    }
    const activeSession = session;

    // Skills reach Pi through their real skill directories via the resource
    // loader. Only when that loader is unavailable do we inject the rendered
    // preambles into the prompt, so the model can still follow them.
    const skillsViaPrompt = skillPaths.length > 0 && !skillsLoaded;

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
        const prompt = buildPrompt(
          context.message,
          context.history,
          permissionPolicy,
          skillsViaPrompt
            ? formatSkillPreamble(context.skills ?? [])
            : undefined,
        );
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
      if (!finished) {
        await activeSession.abort().catch(() => undefined);
      }
      for (const approvalId of pendingApprovalIds) {
        approvalRegistry.cancel(approvalId);
      }
      await run.catch(() => undefined);
      unsubscribe();
      activeSession.dispose();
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
