import type { AgentToolTrace, AgentTurnTrace, ChatStreamEvent } from '@oteam/shared';

/** Default character budget for a serialized tool argument/result preview. */
export const DEFAULT_PREVIEW_LENGTH = 4000;

const ELLIPSIS = '…';

/**
 * Non-serialized bookkeeping attached to a trace object. A stateful builder is
 * unavoidable because `AgentTurnTrace` must stay exactly the public contract
 * (no extra enumerable fields), yet thinking time needs to know when the
 * current reasoning segment started. The state therefore lives on a symbol
 * property: `JSON.stringify` ignores it, so persisted/streamed traces remain
 * plain `AgentTurnTrace` objects.
 */
const TRACE_STATE: unique symbol = Symbol('oteam.turnTraceState');

interface TraceState {
  /** Start of the currently open reasoning segment, or null when idle. */
  thinkingStartedAt: number | null;
  /** Sum of already closed reasoning segment durations. */
  thinkingMs: number;
}

type TraceWithState = AgentTurnTrace & { [TRACE_STATE]?: TraceState };

function stateOf(trace: AgentTurnTrace): TraceState {
  const carrier = trace as TraceWithState;
  const existing = carrier[TRACE_STATE];
  if (existing) return existing;
  const state: TraceState = { thinkingStartedAt: null, thinkingMs: 0 };
  Object.defineProperty(trace, TRACE_STATE, {
    value: state,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return state;
}

/** Copies accumulated thinking time onto the trace, if any reasoning happened. */
function syncThinkingMs(trace: AgentTurnTrace, state: TraceState): void {
  if (trace.reasoning !== undefined) trace.thinkingMs = state.thinkingMs;
}

/** Closes the currently open reasoning segment (if any) at `now`. */
function closeThinkingSegment(
  trace: AgentTurnTrace,
  state: TraceState,
  now: number,
): void {
  if (state.thinkingStartedAt !== null) {
    state.thinkingMs += Math.max(0, now - state.thinkingStartedAt);
    state.thinkingStartedAt = null;
  }
  syncThinkingMs(trace, state);
}

function truncate(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}${ELLIPSIS}`;
}

/**
 * `JSON.stringify` with a `WeakSet` replacer so circular graphs and bigint
 * values do not throw. Returns `undefined` when the value cannot be
 * represented at all (e.g. a function at the top level).
 */
function stringifySafely(value: unknown): string | undefined {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, function replacer(_key: string, current: unknown) {
      if (typeof current === 'bigint') return current.toString();
      if (current !== null && typeof current === 'object') {
        if (seen.has(current)) return '[Circular]';
        seen.add(current);
      }
      return current;
    });
  } catch {
    return undefined;
  }
}

/**
 * Reduces an arbitrary tool argument/result to a wire-safe, bounded preview.
 *
 * - Strings are truncated directly (no extra JSON quoting).
 * - JSON-safe values are kept as structured values when they fit the budget.
 * - Oversized values become a JSON string truncated to `maxLength` + `…`.
 * - Circular structures are replaced with `[Circular]` rather than throwing.
 */
export function previewValue(
  value: unknown,
  maxLength: number = DEFAULT_PREVIEW_LENGTH,
): unknown {
  const limit = Number.isFinite(maxLength)
    ? Math.max(0, Math.floor(maxLength))
    : DEFAULT_PREVIEW_LENGTH;

  if (value === undefined) return undefined;
  if (typeof value === 'string') return truncate(value, limit);
  if (typeof value === 'bigint') return truncate(value.toString(), limit);
  if (typeof value === 'function' || typeof value === 'symbol') {
    return truncate(String(value), limit);
  }

  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    json = stringifySafely(value);
  }

  if (json === undefined) return truncate(String(value), limit);
  if (json.length <= limit) {
    // Keep structured values structured; only valid JSON reaches here.
    try {
      return JSON.parse(json) as unknown;
    } catch {
      return truncate(json, limit);
    }
  }
  return `${json.slice(0, limit)}${ELLIPSIS}`;
}

/** Creates the trace for a turn that started at `now` (epoch milliseconds). */
export function createTurnTrace(now: number): AgentTurnTrace {
  const trace: AgentTurnTrace = { startedAt: now, tools: [] };
  stateOf(trace);
  return trace;
}

type ToolResultEvent = Extract<ChatStreamEvent, { type: 'tool-result' }>;

function applyToolResult(
  trace: AgentTurnTrace,
  state: TraceState,
  event: ToolResultEvent,
  now: number,
): AgentTurnTrace {
  closeThinkingSegment(trace, state, now);

  const result = previewValue(event.result);
  for (let i = trace.tools.length - 1; i >= 0; i -= 1) {
    const tool = trace.tools[i];
    if (tool.id !== event.toolCallId) continue;
    tool.result = result;
    tool.isError = event.isError;
    tool.durationMs = event.durationMs ?? now - tool.startedAt;
    return trace;
  }

  // Orphan result (no matching call seen): still record it with a best-effort
  // start time so the duration stays consistent.
  const startedAt =
    typeof event.durationMs === 'number' ? now - event.durationMs : now;
  trace.tools.push({
    id: event.toolCallId,
    name: event.name,
    result,
    isError: event.isError,
    startedAt,
    durationMs: event.durationMs ?? now - startedAt,
  });
  return trace;
}

/**
 * Folds one stream event into an accumulating trace. Mutates and returns the
 * same trace object; all time-related computations use the explicit `now`
 * argument so the builder is deterministic and unit-testable.
 *
 * Unknown event types (including `meta`/`error`) are no-ops.
 */
export function applyTraceEvent(
  trace: AgentTurnTrace,
  event: ChatStreamEvent,
  now: number,
): AgentTurnTrace {
  const state = stateOf(trace);

  switch (event.type) {
    case 'reasoning-delta': {
      const delta = typeof event.delta === 'string' ? event.delta : '';
      if (!delta) return trace;
      if (state.thinkingStartedAt === null) state.thinkingStartedAt = now;
      trace.reasoning = `${trace.reasoning ?? ''}${delta}`;
      return trace;
    }
    case 'text-delta': {
      closeThinkingSegment(trace, state, now);
      if (trace.firstTextMs === undefined) {
        trace.firstTextMs = now - trace.startedAt;
      }
      return trace;
    }
    case 'tool-call': {
      closeThinkingSegment(trace, state, now);
      const tool: AgentToolTrace = {
        id: event.toolCallId,
        name: event.name,
        args: previewValue(event.args),
        startedAt: now,
      };
      trace.tools.push(tool);
      return trace;
    }
    case 'tool-result':
      return applyToolResult(trace, state, event, now);
    case 'usage': {
      trace.usage = event.usage;
      return trace;
    }
    case 'done': {
      closeThinkingSegment(trace, state, now);
      if (trace.finishedAt === undefined) {
        trace.finishedAt = now;
        trace.durationMs = now - trace.startedAt;
      }
      return trace;
    }
    default:
      return trace;
  }
}
