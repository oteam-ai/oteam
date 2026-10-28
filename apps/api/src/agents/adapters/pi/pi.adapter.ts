import type { ChatStreamEvent } from '@oteam/shared';
import type {
  AgentSessionEvent,
  ThinkingLevel,
} from '@earendil-works/pi-coding-agent';
import type { TranslateFn } from '../../../i18n/messages';
import type { AgentAdapter, AgentRunContext } from '../agent-adapter';
import { PiSdkClient } from './pi-sdk.client';
import type { AgentSession } from './pi-sdk.client';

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

function buildPrompt(message: string, history: AgentRunContext['history']): string {
  if (history.length === 0) return message;
  const transcript = history
    .map((entry) => {
      const speaker = entry.role === 'user' ? 'User' : 'Assistant';
      return `${speaker}: ${entry.content}`;
    })
    .join('\n');
  return `Conversation so far:\n${transcript}\n\nUser: ${message}`;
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

    let session: AgentSession;
    try {
      session = await this.sdkClient.createSession({
        cwd,
        agentDir: config.agentDir,
        thinkingLevel: config.thinkingLevel,
        tools: config.tools,
        noTools: config.noTools,
        excludeTools: config.excludeTools,
      });
    } catch (err) {
      yield {
        type: 'error',
        message:
          this.t?.('pi.failedStart', { message: this.describe(err) }) ??
          `failed to start Pi session: ${this.describe(err)}`,
      };
      return;
    }

    const queue: ChatStreamEvent[] = [];
    let finished = false;
    let failure: unknown = null;
    const state: { wake: (() => void) | null } = { wake: null };

    const push = (event: ChatStreamEvent): void => {
      queue.push(event);
      if (state.wake) state.wake();
    };

    const unsubscribe = session.subscribe((event: AgentSessionEvent) => {
      this.forward(event, push);
    });

    const run = (async (): Promise<void> => {
      try {
        await session.prompt(buildPrompt(context.message, context.history));
        await session.waitForIdle();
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
      yield { type: 'done', messageId: '' };
    } finally {
      if (!finished) {
        await session.abort().catch(() => undefined);
      }
      await run.catch(() => undefined);
      unsubscribe();
      session.dispose();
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
        }
        return;
      }
      case 'tool_execution_start':
        push({ type: 'tool-call', name: event.toolName, args: event.args });
        return;
      default:
        return;
    }
  }

  private describe(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
