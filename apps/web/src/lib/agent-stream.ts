import type { ChatStreamEvent, PermissionMode } from '@oteam/shared';
import { Agent } from 'undici';

/**
 * Node's fetch defaults to a 5-minute body timeout. Long agent turns can easily
 * spend longer than that inside a single tool call without emitting SSE chunks,
 * which surfaced in the chat as "terminated". Double it to 10 minutes and expose
 * the value for local tuning.
 */
const CHAT_STREAM_TIMEOUT_MS = Number(
  process.env.CHAT_STREAM_TIMEOUT_MS ?? 600_000,
);

const streamDispatcher = new Agent({
  bodyTimeout: CHAT_STREAM_TIMEOUT_MS,
  headersTimeout: CHAT_STREAM_TIMEOUT_MS,
  keepAliveTimeout: 60_000,
});

/** Request shape for one streamed agent turn (the NestJS SSE endpoint). */
export interface AgentTurnRequest {
  agentId: string;
  conversationId?: string;
  model?: string;
  permission?: PermissionMode;
  /** Workspace to attach when this turn creates a new conversation. */
  workspaceId?: string;
  /** Skills selected in the composer for this turn. */
  skillIds?: string[];
  /** Preset / published skills the user unchecked in the composer for this turn. */
  excludedSkillIds?: string[];
  knowledgeBaseIds?: string[];
  excludedKnowledgeBaseIds?: string[];
  message: string;
  history: { role: string; content: string }[];
  apiUrl: string;
  token: string;
  locale?: string;
}

/** Parse one `data: {json}` SSE line; ignores comments/blank/unknown lines. */
export function parseStreamLine(raw: string): ChatStreamEvent | null {
  const line = raw.trim();
  if (!line.startsWith('data:')) return null;
  const payload = line.slice('data:'.length).trim();
  if (!payload) return null;
  try {
    return JSON.parse(payload) as ChatStreamEvent;
  } catch {
    return null;
  }
}

/**
 * Bridge the NestJS agent SSE endpoint into a typed event stream. Errors are
 * yielded as `error` events so the caller can surface them in the UI.
 */
export async function* streamAgentTurn(
  opts: AgentTurnRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatStreamEvent> {
  let res: Response;
  try {
    res = await fetch(`${opts.apiUrl}/api/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': opts.locale === 'zh' ? 'zh-CN' : 'en',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: JSON.stringify({
        agentId: opts.agentId,
        conversationId: opts.conversationId,
        model: opts.model,
        permission: opts.permission,
        workspaceId: opts.workspaceId,
        skillIds: opts.skillIds,
        excludedSkillIds: opts.excludedSkillIds,
        knowledgeBaseIds: opts.knowledgeBaseIds,
        excludedKnowledgeBaseIds: opts.excludedKnowledgeBaseIds,
        message: opts.message,
        history: opts.history,
      }),
      signal,
      // Node/undici extension: allow up to 10 minutes between SSE chunks.
      dispatcher: streamDispatcher,
    } as RequestInit & { dispatcher: Agent });
  } catch (err) {
    yield {
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    return;
  }

  if (!res.ok || !res.body) {
    yield { type: 'error', message: `upstream stream failed (${res.status})` };
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const event = parseStreamLine(raw);
        if (event !== null) yield event;
      }
    }
    const tail = parseStreamLine(buffer);
    if (tail !== null) yield tail;
  } finally {
    reader.releaseLock();
  }
}
