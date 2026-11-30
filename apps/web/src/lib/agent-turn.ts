import type { AgentToolTrace, AgentTurnTrace, ChangedFile, ChatStreamEvent, KnowledgeCitation, KnowledgeRetrievalTrace, TokenUsage } from '@oteam/shared';

export type ToolStatus = 'running' | 'done' | 'error';

/** One tool invocation as rendered by the chat UI. */
export interface AgentToolView {
  id: string;
  name: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  status: ToolStatus;
  startedAt: number;
  durationMs?: number;
}

/** Turn-level timing statistics rendered under the assistant answer. */
export interface AgentTurnSummary {
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  thinkingMs?: number;
  firstTextMs?: number;
  toolCount: number;
  toolDurationMs: number;
  /** Provider-reported token usage for the turn. */
  usage?: TokenUsage;
  /** Workspace files added/modified during the turn. */
  files?: ChangedFile[];
  /** Skills active during the turn. */
  skills?: { id: string; name: string }[];
  knowledge?: KnowledgeRetrievalTrace;
}

export type KnowledgeRetrievalStatus = 'started' | 'completed' | 'failed';

/** UI message stream chunks this translator produces (subset of AI SDK chunks). */
export type AgentUiChunk =
  | { type: 'reasoning-start'; id: string }
  | { type: 'reasoning-delta'; id: string; delta: string }
  | { type: 'reasoning-end'; id: string }
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; delta: string }
  | { type: 'text-end'; id: string }
  | { type: 'data-agent-tool'; id: string; data: AgentToolView }
  | { type: 'data-agent-summary'; data: AgentTurnSummary }
  | { type: 'data-agent-citations'; data: KnowledgeCitation[] }
  | { type: 'data-agent-knowledge'; data: { status: KnowledgeRetrievalStatus; citationCount?: number; durationMs?: number; message?: string } }
  | { type: 'error'; errorText: string };

const TEXT_ID = 'agent-text';
const REASONING_ID_PREFIX = 'agent-reasoning';

/** Convert an AgentTurnTrace (persisted or sent on `done`) into UI views. */
export function viewsFromTrace(trace: AgentTurnTrace | undefined): {
  toolViews: AgentToolView[];
  summary?: AgentTurnSummary;
} {
  if (!trace) return { toolViews: [] };
  const toolViews = trace.tools.map((tool: AgentToolTrace): AgentToolView => ({
    ...tool,
    status: tool.isError === true ? 'error' : 'done',
  }));
  return {
    toolViews,
    summary: {
      startedAt: trace.startedAt,
      finishedAt: trace.finishedAt,
      durationMs: trace.durationMs,
      thinkingMs: trace.thinkingMs,
      firstTextMs: trace.firstTextMs,
      toolCount: toolViews.length,
      toolDurationMs: toolViews.reduce((sum, tool) => sum + (tool.durationMs ?? 0), 0),
      usage: trace.usage,
      files: trace.files,
      skills: trace.skills,
      knowledge: trace.knowledge,
    },
  };
}

/**
 * Translate the agent's semantic event stream into UI message chunks while
 * accumulating the turn trace: reasoning segments, tool lifecycle (call/result
 * merged by id), text, and timing statistics. Kept free of Next/DOM APIs so it
 * can be unit-tested with plain Node.
 */
export class AgentTurnTranslator {
  private readonly tools = new Map<string, AgentToolView>();
  private readonly toolOrder: string[] = [];
  private textStarted = false;
  private textEnded = false;
  private reasoningStarted = false;
  private reasoningEnded = false;
  private reasoningSegment = 0;
  private activeReasoningId: string | null = null;
  private thinkingStart: number | undefined;
  private thinkingMs = 0;
  private firstTextMs: number | undefined;
  private finishedAt: number | undefined;
  private summarySent = false;
  private serverTrace: AgentTurnTrace | undefined;
  private usage: TokenUsage | undefined;
  private knowledge: KnowledgeRetrievalTrace | undefined;
  private knowledgeStatus: AssistantTurnView['knowledgeStatus'];
  private citations: KnowledgeCitation[] = [];

  private readonly startedAt: number;
  private readonly now: () => number;

  constructor(startedAt: number, now: () => number = Date.now) {
    this.startedAt = startedAt;
    this.now = now;
  }

  /** Translate one upstream event into zero or more UI chunks. */
  push(event: ChatStreamEvent): AgentUiChunk[] {
    switch (event.type) {
      case 'reasoning-delta':
        return this.reasoningDelta(event.delta);
      case 'text-delta':
        return this.textDelta(event.delta);
      case 'tool-call':
        return this.toolCall(event.toolCallId, event.name, event.args);
      case 'tool-result':
        return this.toolResult(event.toolCallId, event.name, {
          result: event.result,
          isError: event.isError,
          durationMs: event.durationMs,
        });
      case 'usage':
        this.usage = event.usage;
        return [];
      case 'knowledge-retrieval':
        this.knowledgeStatus = event;
        return [{ type: 'data-agent-knowledge', data: event }];
      case 'citations':
        this.citations = event.citations;
        return [{ type: 'data-agent-citations', data: event.citations }];
      case 'done':
        this.serverTrace = event.trace;
        return this.finalize();
      case 'error':
        return [{ type: 'error', errorText: event.message }];
      default:
        return [];
    }
  }

  /** Close any open text/reasoning parts and emit the timing summary once. */
  finalize(): AgentUiChunk[] {
    const chunks: AgentUiChunk[] = [];
    this.closeReasoning(chunks);
    if (this.textStarted && !this.textEnded) {
      chunks.push({ type: 'text-end', id: TEXT_ID });
      this.textEnded = true;
    }
    this.finishedAt = this.finishedAt ?? this.now();
    if (!this.summarySent) {
      this.summarySent = true;
      chunks.push({ type: 'data-agent-summary', data: this.summary() });
    }
    return chunks;
  }

  private reasoningDelta(delta: string): AgentUiChunk[] {
    // The model can think in several segments (e.g. think -> tool -> think
    // again). Every resumed segment needs its own reasoning-start/id: the
    // client deletes the active reasoning part when it receives reasoning-end,
    // and a delta for a finished part throws inside the AI SDK parser.
    const chunks: AgentUiChunk[] = [];
    if (this.summarySent) return chunks;
    if (!this.reasoningStarted || this.reasoningEnded) {
      this.reasoningSegment += 1;
      this.activeReasoningId = `${REASONING_ID_PREFIX}-${this.reasoningSegment}`;
      this.reasoningStarted = true;
      this.reasoningEnded = false;
      chunks.push({ type: 'reasoning-start', id: this.activeReasoningId });
    }
    if (this.thinkingStart === undefined) this.thinkingStart = this.now();
    chunks.push({
      type: 'reasoning-delta',
      id: this.activeReasoningId ?? `${REASONING_ID_PREFIX}-${this.reasoningSegment}`,
      delta,
    });
    return chunks;
  }

  private textDelta(delta: string): AgentUiChunk[] {
    const chunks: AgentUiChunk[] = [];
    this.closeReasoning(chunks);
    if (!this.textStarted) {
      chunks.push({ type: 'text-start', id: TEXT_ID });
      this.textStarted = true;
    }
    if (this.firstTextMs === undefined) {
      this.firstTextMs = this.now() - this.startedAt;
    }
    chunks.push({ type: 'text-delta', id: TEXT_ID, delta });
    return chunks;
  }

  private toolCall(id: string, name: string, args: unknown): AgentUiChunk[] {
    const chunks: AgentUiChunk[] = [];
    this.closeReasoning(chunks);
    const toolId = id || `tool-${this.toolOrder.length + 1}`;
    if (!this.tools.has(toolId)) this.toolOrder.push(toolId);
    const tool: AgentToolView = {
      id: toolId,
      name,
      args,
      status: 'running',
      startedAt: this.now(),
    };
    this.tools.set(toolId, tool);
    chunks.push({ type: 'data-agent-tool', id: tool.id, data: tool });
    return chunks;
  }

  private toolResult(
    id: string,
    name: string,
    result: { result?: unknown; isError: boolean; durationMs?: number },
  ): AgentUiChunk[] {
    const toolId = id || `tool-${this.toolOrder.length}`;
    const existing = this.tools.get(toolId);
    const now = this.now();
    const tool: AgentToolView = existing ?? {
      id: toolId,
      name,
      status: 'running',
      startedAt: now,
    };
    tool.name = tool.name || name;
    tool.result = result.result;
    tool.isError = result.isError;
    tool.status = result.isError ? 'error' : 'done';
    tool.durationMs = result.durationMs ?? Math.max(0, now - tool.startedAt);
    this.tools.set(toolId, tool);
    return [{ type: 'data-agent-tool', id: toolId, data: { ...tool } }];
  }

  private closeReasoning(chunks: AgentUiChunk[]): void {
    if (this.reasoningStarted && !this.reasoningEnded && this.activeReasoningId !== null) {
      chunks.push({ type: 'reasoning-end', id: this.activeReasoningId });
      this.reasoningEnded = true;
    }
    if (this.thinkingStart !== undefined) {
      this.thinkingMs += Math.max(0, this.now() - this.thinkingStart);
      this.thinkingStart = undefined;
    }
  }

  private summary(): AgentTurnSummary {
    const toolViews = this.toolOrder
      .map((id) => this.tools.get(id))
      .filter((tool): tool is AgentToolView => tool !== undefined);
    const server = this.serverTrace;
    if (server) {
      return {
        startedAt: server.startedAt,
        finishedAt: server.finishedAt,
        durationMs: server.durationMs,
        thinkingMs: server.thinkingMs,
        firstTextMs: server.firstTextMs,
        toolCount: server.tools.length,
        toolDurationMs: server.tools.reduce((sum, tool) => sum + (tool.durationMs ?? 0), 0),
        usage: server.usage ?? this.usage,
        files: server.files,
        skills: server.skills,
        knowledge: server.knowledge ?? this.knowledge,
      };
    }
    return {
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      durationMs:
        this.finishedAt === undefined ? undefined : Math.max(0, this.finishedAt - this.startedAt),
      thinkingMs: this.thinkingMs,
      firstTextMs: this.firstTextMs,
      toolCount: toolViews.length,
      toolDurationMs: toolViews.reduce((sum, tool) => sum + (tool.durationMs ?? 0), 0),
      usage: this.usage,
    };
  }
}

/** Everything needed to render one assistant turn (live stream or history). */
export interface AssistantTurnView {
  text: string;
  reasoning: string;
  toolViews: AgentToolView[];
  summary?: AgentTurnSummary;
  citations: KnowledgeCitation[];
  knowledgeStatus?: Extract<ChatStreamEvent, { type: 'knowledge-retrieval' }>;
  streaming: boolean;
}

/** Parse a persisted trace JSON string; invalid payloads render as plain text. */
export function parseAgentTrace(raw?: string | null): AgentTurnTrace | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  try {
    const parsed = JSON.parse(raw) as AgentTurnTrace;
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.tools)) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

/** Fold a live AI SDK UIMessage's parts into the rendered assistant view. */
export function viewFromParts(
  parts: readonly unknown[],
  streaming: boolean,
): AssistantTurnView {
  let text = '';
  let reasoning = '';
  let summary: AgentTurnSummary | undefined;
  let citations: KnowledgeCitation[] = [];
  let knowledgeStatus: AssistantTurnView['knowledgeStatus'];
  const toolMap = new Map<string, AgentToolView>();
  const toolOrder: string[] = [];

  for (const raw of parts) {
    if (raw === null || typeof raw !== 'object') continue;
    const part = raw as { type?: unknown; text?: unknown; data?: unknown };
    if (part.type === 'text' && typeof part.text === 'string') {
      text += part.text;
    } else if (part.type === 'reasoning' && typeof part.text === 'string') {
      reasoning = reasoning === '' ? part.text : `${reasoning}\n\n${part.text}`;
    } else if (part.type === 'data-agent-tool') {
      const tool = part.data as AgentToolView | undefined;
      if (tool && typeof tool.id === 'string') {
        if (!toolMap.has(tool.id)) toolOrder.push(tool.id);
        toolMap.set(tool.id, tool);
      }
    } else if (part.type === 'data-agent-summary') {
      summary = part.data as AgentTurnSummary;
      citations = summary.knowledge?.citations ?? citations;
    } else if (part.type === 'data-agent-citations') {
      citations = Array.isArray(part.data) ? part.data as KnowledgeCitation[] : [];
    } else if (part.type === 'data-agent-knowledge') {
      knowledgeStatus = part.data as AssistantTurnView['knowledgeStatus'];
    }
  }

  return {
    text,
    reasoning,
    toolViews: toolOrder
      .map((id) => toolMap.get(id))
      .filter((tool): tool is AgentToolView => tool !== undefined),
    summary,
    citations,
    knowledgeStatus,
    streaming,
  };
}

/** Build the assistant view for a persisted conversation message. */
export function viewFromHistoryMessage(message: {
  content: string;
  trace?: string | null;
}): AssistantTurnView {
  const trace = parseAgentTrace(message.trace);
  if (trace === undefined) {
    return { text: message.content, reasoning: '', toolViews: [], citations: [], streaming: false };
  }
  const { toolViews, summary } = viewsFromTrace(trace);
  return {
    text: message.content,
    reasoning: trace.reasoning ?? '',
    toolViews,
    summary,
    citations: trace.knowledge?.citations ?? [],
    knowledgeStatus: trace.knowledge === undefined ? undefined : {
      type: 'knowledge-retrieval',
      status: 'completed',
      knowledgeBaseIds: trace.knowledge.knowledgeBaseIds,
      citationCount: trace.knowledge.citations.length,
      durationMs: trace.knowledge.durationMs,
    },
    streaming: false,
  };
}
