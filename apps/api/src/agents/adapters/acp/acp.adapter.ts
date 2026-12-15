import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { basename, dirname } from 'node:path';
import type { AcpAuthScope, ChatStreamEvent, TokenUsage } from '@oteam/shared';
import type { TranslateFn } from '../../../i18n/messages';
import { approvalRegistry } from '../../../chat/approval-registry';
import { DEFAULT_PERMISSION } from '../../permission-policy';
import type { AgentAdapter, AgentMcpServerRef, AgentRunContext } from '../agent-adapter';
import { formatKnowledgeSystemPrompt } from '../knowledge-prompt';
import { formatSkillPreamble } from '../skill-prompt';
import { AcpRpcClient } from './acp-client';
import { acpSessionPool } from './acp-session-pool';
import { isValidAcpCommand } from '../../agent-config';
import {
  ACP_PRESETS,
  isAcpPresetId,
  normalizeAcpAuthScope,
} from './acp.presets';

export interface AcpAgentConfig {
  preset?: string;
  command?: string;
  args?: string[];
  allowedModels?: string[];
  authScope?: AcpAuthScope;
}

export function resolveAcpCommand(
  config: AcpAgentConfig,
  pathEnv: string,
): { command: string; args: string[]; loginHint?: string } | null {
  if (isAcpPresetId(config.preset)) {
    const preset = ACP_PRESETS[config.preset];
    const command = typeof config.command === 'string' && config.command ? config.command : preset.command;
    const args = Array.isArray(config.args) ? config.args : preset.args;

    if (isValidAcpCommand(command) && isCommandAvailable(command, pathEnv)) {
      return { command, args, loginHint: preset.loginHint };
    }
    if (
      preset.fallbackCommand &&
      isValidAcpCommand(preset.fallbackCommand) &&
      isCommandAvailable(preset.fallbackCommand, pathEnv)
    ) {
      return {
        command: preset.fallbackCommand,
        args: preset.fallbackArgs ?? [],
        loginHint: preset.loginHint,
      };
    }
    return null;
  }

  const command = typeof config.command === 'string' ? config.command : '';
  if (!isValidAcpCommand(command)) {
    return null;
  }
  if (!isCommandAvailable(command, pathEnv)) {
    return null;
  }
  return {
    command,
    args: Array.isArray(config.args) ? config.args : [],
  };
}

interface ParsedAcpModelSelection {
  modelId: string;
  thoughtConfigId?: string;
  thoughtValue?: string;
}

export function parseAcpModelSelection(raw?: string): ParsedAcpModelSelection | undefined {
  if (!raw) return undefined;
  let trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Strip frontend ModelPicker group prefix (`acp:<slug>/<modelId>[::<configId>=<value>]`).
  if (trimmed.startsWith('acp:')) {
    const slash = trimmed.indexOf('/');
    if (slash > 0 && slash < trimmed.length - 1) {
      trimmed = trimmed.slice(slash + 1);
    }
  }
  const sep = trimmed.indexOf('::');
  if (sep > 0) {
    const modelId = trimmed.slice(0, sep);
    const rest = trimmed.slice(sep + 2);
    const eq = rest.indexOf('=');
    if (eq > 0 && eq < rest.length - 1) {
      return {
        modelId,
        thoughtConfigId: rest.slice(0, eq),
        thoughtValue: rest.slice(eq + 1),
      };
    }
    return { modelId };
  }
  return { modelId: trimmed };
}

const HOST_ENV_DENY_PREFIXES = ['OTEAM_', 'PI_', 'SKILLS_SH_'];
const HOST_ENV_DENY_EXACT = new Set([
  'DATABASE_URL',
  'JWT_SECRET',
  'SESSION_SECRET',
]);

/** Build a PATH that includes host PATH, ~/.local/bin, and the running node binary dir. */
export function buildAcpPath(hostHome?: string): string {
  const parts: string[] = [];
  const nodeBin = dirname(process.execPath);
  if (nodeBin) parts.push(nodeBin);
  if (hostHome) parts.push(`${hostHome}/.local/bin`);
  if (process.env.PATH) parts.push(process.env.PATH);
  parts.push('/usr/local/bin', '/usr/bin', '/bin');
  return Array.from(new Set(parts.filter(Boolean))).join(':');
}

/** Check if a command is resolvable in the given PATH. */
export function isCommandAvailable(command: string, pathEnv: string): boolean {
  try {
    execFileSync('which', [command], {
      env: { PATH: pathEnv },
      stdio: 'ignore',
      timeout: 2_000,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Build the environment for an ACP subprocess.
 * - `host` scope inherits host HOME and standard non-oteam env so local CLI
 *   OAuth credentials (agy / claude / codex / gemini) work out of the box.
 * - `user` scope isolates HOME to the user's oteam home directory so each
 *   user maintains independent external CLI login credentials.
 */
export function buildAcpEnv(
  authScope: AcpAuthScope,
  userHome: string,
): Record<string, string> {
  const hostHome = process.env.HOME || userHome;
  const effectiveHome = authScope === 'host' ? hostHome : userHome;
  const env: Record<string, string> = {};

  if (authScope === 'host') {
    for (const [key, value] of Object.entries(process.env)) {
      if (typeof value !== 'string') continue;
      const upper = key.toUpperCase();
      if (HOST_ENV_DENY_EXACT.has(upper)) continue;
      if (HOST_ENV_DENY_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;
      env[key] = value;
    }
  }

  env.HOME = effectiveHome;
  env.PATH = buildAcpPath(hostHome);
  env.LANG = process.env.LANG || 'C.UTF-8';
  env.TERM = 'dumb';
  return env;
}

/** Parse ACP `usage` objects (from `session/prompt` result or `usage_update`). */
export function extractAcpUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const num = (...keys: string[]): number => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
        return Math.floor(v);
      }
    }
    return 0;
  };
  const inputTokens = num('inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens');
  const outputTokens = num('outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens');
  const cacheReadTokens = num(
    'cachedReadTokens',
    'cacheReadTokens',
    'cached_read_tokens',
    'cache_read_tokens',
    'cacheReadInputTokens',
  );
  const totalTokens =
    num('totalTokens', 'total_tokens') || inputTokens + outputTokens + cacheReadTokens;
  if (totalTokens <= 0) return null;
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens > 0 ? { cacheReadTokens } : {}),
    totalTokens,
  };
}

function extractTextFromContent(content: unknown): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(extractTextFromContent).filter(Boolean).join('');
  }
  if (typeof content === 'object') {
    const obj = content as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text;
    if (obj.content) return extractTextFromContent(obj.content);
  }
  return '';
}

function buildPromptText(context: AgentRunContext, includeHistory: boolean): string {
  const sections: string[] = [];

  if (context.knowledge) {
    const knowledgePrompt = formatKnowledgeSystemPrompt(context.knowledge);
    if (knowledgePrompt) sections.push(knowledgePrompt);
  }
  if (context.skills && context.skills.length > 0) {
    const skillPreamble = formatSkillPreamble(context.skills);
    if (skillPreamble) sections.push(skillPreamble);
  }

  // Only inject prior transcript when starting a fresh ACP session (e.g. new
  // conversation or after switching from another provider). Reused sessions
  // already retain their native conversation context and prompt cache.
  if (includeHistory) {
    const prior = context.history.slice(-12);
    if (prior.length > 0) {
      const transcript = prior
        .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'User'}: ${m.content}`)
        .join('\n\n');
      sections.push(`Previous conversation context:\n${transcript}`);
    }
  }

  sections.push(context.message);
  return sections.join('\n\n');
}

function mapMcpServersForAcp(servers?: AgentMcpServerRef[]): unknown[] {
  if (!servers || servers.length === 0) return [];
  return servers.map((server) => {
    if (server.transport === 'http') {
      return {
        type: 'http',
        name: server.name,
        url: server.url,
        headers: Object.entries(server.headers).map(([name, value]) => ({ name, value })),
      };
    }
    return {
      name: server.name,
      command: server.command,
      args: server.args,
      env: Object.entries(server.env).map(([name, value]) => ({ name, value })),
    };
  });
}

class AsyncEventQueue<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = [];
  private ended = false;

  push(item: T): void {
    if (this.ended) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    while (this.waiters.length > 0) {
      this.waiters.shift()!({ value: undefined as unknown as T, done: true });
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    while (true) {
      if (this.items.length > 0) {
        yield this.items.shift()!;
        continue;
      }
      if (this.ended) return;
      const next = await new Promise<IteratorResult<T>>((resolve) => {
        this.waiters.push(resolve);
      });
      if (next.done) return;
      yield next.value;
    }
  }
}

export class AcpAdapter implements AgentAdapter {
  readonly kind = 'acp';

  constructor(private readonly t?: TranslateFn) {}

  async *run(context: AgentRunContext): AsyncGenerator<ChatStreamEvent> {
    const config = context.config as AcpAgentConfig;
    const authScope = normalizeAcpAuthScope(config.authScope);
    const env = buildAcpEnv(authScope, context.userHome);

    const resolved = resolveAcpCommand(config, env.PATH);
    if (!resolved) {
      yield {
        type: 'error',
        message:
          this.t?.('acp.notInstalled', {
            agent: context.agentSlug,
          }) ?? `ACP agent "${context.agentSlug}" is not installed or not allowed on this host.`,
      };
      return;
    }

    const permission = context.permission ?? DEFAULT_PERMISSION;
    const queue = new AsyncEventQueue<ChatStreamEvent>();
    const toolNames = new Map<string, string>();
    const toolStartedAt = new Map<string, number>();
    const pendingApprovals = new Set<string>();
    let lastUsage: TokenUsage | null = null;

    const commandKey = `${resolved.command}\0${resolved.args.join('\0')}\0${authScope}`;
    const reusable = acpSessionPool.getReusable(
      context.conversationId,
      context.agentId,
      commandKey,
      context.cwd,
    );
    const isReused = reusable !== null;
    let sessionId = reusable?.sessionId ?? '';
    let shouldDisposeOnFinish = false;

    const handlers = {
      onNotification: (method: string, params: Record<string, unknown>) => {
        if (method !== 'session/update') return;
        const update = (params.update ?? params) as Record<string, unknown>;
        const updateType = String(update.sessionUpdate ?? update.type ?? '');

        if (updateType === 'agent_message_chunk') {
          const delta = extractTextFromContent(update.content);
          if (delta) queue.push({ type: 'text-delta', delta });
          return;
        }

        if (updateType === 'agent_thought_chunk') {
          const delta = extractTextFromContent(update.content);
          if (delta) queue.push({ type: 'reasoning-delta', delta });
          return;
        }

        if (updateType === 'tool_call') {
          const toolCallId = String(update.toolCallId ?? randomUUID());
          const name = String(update.title ?? update.name ?? update.kind ?? 'tool');
          toolNames.set(toolCallId, name);
          toolStartedAt.set(toolCallId, Date.now());
          queue.push({
            type: 'tool-call',
            toolCallId,
            name,
            args: update.rawInput ?? update.locations ?? {},
          });
          return;
        }

        if (updateType === 'usage_update') {
          const meta = update._meta as Record<string, unknown> | undefined;
          const agyMeta = meta?.antigravity as Record<string, unknown> | undefined;
          const parsed =
            extractAcpUsage(update.usage) ??
            extractAcpUsage(agyMeta?.turnUsage);
          if (parsed) lastUsage = parsed;
          return;
        }

        if (updateType === 'tool_call_update') {
          const status = String(update.status ?? '');
          if (status === 'completed' || status === 'failed') {
            const toolCallId = String(update.toolCallId ?? '');
            const name =
              toolNames.get(toolCallId) ?? String(update.title ?? update.name ?? 'tool');
            const started = toolStartedAt.get(toolCallId);
            const durationMs = started ? Date.now() - started : undefined;
            const textOutput = extractTextFromContent(update.content);
            queue.push({
              type: 'tool-result',
              toolCallId,
              name,
              result: update.rawOutput ?? (textOutput || undefined),
              isError: status === 'failed',
              durationMs,
            });
          }
        }
      },
      onRequest: async (method: string, params: Record<string, unknown>) => {
        if (method !== 'session/request_permission') {
          return {};
        }

        const options = Array.isArray(params.options)
          ? (params.options as Array<Record<string, unknown>>)
          : [];
        const allowOption =
          options.find((o) => o.kind === 'allow_once') ??
          options.find((o) => o.kind === 'allow_always') ??
          options[0];
        const rejectOption =
          options.find((o) => o.kind === 'reject_once') ??
          options.find((o) => o.kind === 'reject_always');

        if (permission === 'danger-full-access') {
          if (allowOption && typeof allowOption.optionId === 'string') {
            return { outcome: { outcome: 'selected', optionId: allowOption.optionId } };
          }
          return { outcome: { outcome: 'cancelled' } };
        }

        const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
        const approvalId = randomUUID();
        const toolName = String(toolCall.title ?? toolCall.kind ?? 'acp_tool');
        const args = toolCall.rawInput ?? toolCall.locations ?? {};

        pendingApprovals.add(approvalId);
        const decision = approvalRegistry.request(approvalId);
        queue.push({
          type: 'approval-request',
          approvalId,
          toolName,
          args,
          permission,
        });

        const approved = await decision;
        pendingApprovals.delete(approvalId);
        queue.push({ type: 'approval-resolved', approvalId, approved });

        if (approved && allowOption && typeof allowOption.optionId === 'string') {
          return { outcome: { outcome: 'selected', optionId: allowOption.optionId } };
        }
        if (!approved && rejectOption && typeof rejectOption.optionId === 'string') {
          return { outcome: { outcome: 'selected', optionId: rejectOption.optionId } };
        }
        return { outcome: { outcome: 'cancelled' } };
      },
    };

    const client =
      reusable?.client ??
      new AcpRpcClient({
        command: resolved.command,
        args: resolved.args,
        cwd: context.cwd,
        env,
      });
    client.setHandlers(handlers);

    const onAbort = () => {
      shouldDisposeOnFinish = true;
      if (sessionId) {
        client.notify('session/cancel', { sessionId });
      }
      for (const id of pendingApprovals) {
        approvalRegistry.cancel(id);
      }
      acpSessionPool.dispose(context.conversationId);
      client.close();
      queue.end();
    };
    context.signal?.addEventListener('abort', onAbort, { once: true });

    const runPromise = (async () => {
      try {
        if (!isReused) {
          await client.request(
            'initialize',
            {
              protocolVersion: 1,
              clientCapabilities: {},
              clientInfo: { name: 'oteam', version: '0.1.0' },
            },
            30_000,
          );

          const sessionResult = (await client.request(
            'session/new',
            {
              cwd: context.cwd,
              mcpServers: mapMcpServersForAcp(context.mcpServers),
            },
            30_000,
          )) as { sessionId?: string };

          if (!sessionResult?.sessionId) {
            throw new Error('ACP agent did not return a sessionId');
          }
          sessionId = sessionResult.sessionId;
          acpSessionPool.set({
            conversationId: context.conversationId,
            agentId: context.agentId,
            commandKey,
            cwd: context.cwd,
            client,
            sessionId,
            lastUsedAt: Date.now(),
          });
        }

        const allowedModels = Array.isArray(config.allowedModels)
          ? config.allowedModels.filter((m): m is string => typeof m === 'string' && m.length > 0)
          : [];
        let targetModel = parseAcpModelSelection(context.requestedModel);
        if (allowedModels.length > 0) {
          if (!targetModel || !allowedModels.includes(targetModel.modelId)) {
            targetModel = { modelId: allowedModels[0] };
          }
        }
        if (targetModel) {
          try {
            await client.request(
              'session/set_config_option',
              { sessionId, configId: 'model', value: targetModel.modelId },
              15_000,
            );
          } catch {
            try {
              await client.request(
                'session/set_model',
                { sessionId, modelId: targetModel.modelId },
                15_000,
              );
            } catch {
              // Some ACP servers do not implement model switching; fall back to default.
            }
          }
          if (targetModel.thoughtConfigId && targetModel.thoughtValue) {
            try {
              await client.request(
                'session/set_config_option',
                {
                  sessionId,
                  configId: targetModel.thoughtConfigId,
                  value: targetModel.thoughtValue,
                },
                15_000,
              );
            } catch {
              // Ignore if thought level option is not supported for this model.
            }
          }
        }

        const promptText = buildPromptText(context, !isReused);
        const promptResult = (await client.request('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: promptText }],
        })) as Record<string, unknown> | undefined;

        const finalUsage = extractAcpUsage(promptResult?.usage) ?? lastUsage;
        if (finalUsage && !context.signal?.aborted) {
          queue.push({ type: 'usage', usage: finalUsage });
        }

        acpSessionPool.touch(context.conversationId);

        if (!context.signal?.aborted) {
          queue.push({ type: 'done', messageId: '' });
        }
      } catch (err) {
        shouldDisposeOnFinish = true;
        if (!context.signal?.aborted) {
          const message = err instanceof Error ? err.message : String(err);
          const hint = resolved.loginHint ? ` (Try: ${resolved.loginHint})` : '';
          queue.push({
            type: 'error',
            message: `${message}${/auth|login|unauthenticated|credential/i.test(message) ? hint : ''}`,
          });
        }
      } finally {
        for (const id of pendingApprovals) {
          approvalRegistry.cancel(id);
        }
        context.signal?.removeEventListener('abort', onAbort);
        client.setHandlers({});
        if (shouldDisposeOnFinish || client.isClosed) {
          acpSessionPool.dispose(context.conversationId);
          client.close();
        }
        queue.end();
      }
    })();

    for await (const event of queue) {
      yield event;
    }
    await runPromise;
  }
}
