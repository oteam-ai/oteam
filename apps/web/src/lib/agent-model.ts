import type { LanguageModel } from 'ai';
import type { PermissionMode } from '@oteam/shared';

type LanguageModelV2 = Extract<LanguageModel, { specificationVersion: 'v2' }>;
type StreamPart = Awaited<
  ReturnType<LanguageModelV2['doStream']>
> extends { stream: ReadableStream<infer S> }
  ? S
  : never;

export interface AgentModelOptions {
  agentId: string;
  conversationId?: string;
  /** Selected model as `providerKey/modelId`, forwarded to the API. */
  model?: string;
  /** Composer permission mode for this turn, forwarded to the API. */
  permission?: PermissionMode;
  message: string;
  history: { role: string; content: string }[];
  apiUrl: string;
  token: string;
  locale?: string;
}

interface WireEvent {
  type: string;
  delta?: string;
  message?: string;
  conversationId?: string;
}

function parseSseLine(raw: string): WireEvent | null {
  const line = raw.trim();
  if (!line.startsWith('data:')) return null;
  const payload = line.slice('data:'.length).trim();
  if (!payload) return null;
  try {
    return JSON.parse(payload) as WireEvent;
  } catch {
    return null;
  }
}

/**
 * Custom `LanguageModelV2` provider that bridges Vercel AI SDK to the NestJS
 * agent streaming endpoint (`POST /api/chat/stream`).
 */
export function createAgentModel(opts: AgentModelOptions): LanguageModel {
  return {
    specificationVersion: 'v2',
    provider: 'oteam',
    modelId: opts.agentId,
    supportedUrls: {},

    doGenerate: async () => {
      throw new Error('non-streaming generation is not supported');
    },

    doStream: async () => {
      const stream = new ReadableStream<StreamPart>({
        async start(controller) {
          const textId = 'text-0';
          try {
            const res = await fetch(`${opts.apiUrl}/api/chat/stream`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Accept-Language': opts.locale === 'zh' ? 'zh-CN' : 'en',
                ...(opts.token
                  ? { Authorization: `Bearer ${opts.token}` }
                  : {}),
              },
              body: JSON.stringify({
                agentId: opts.agentId,
                conversationId: opts.conversationId,
                model: opts.model,
                permission: opts.permission,
                message: opts.message,
                history: opts.history,
              }),
            });

            if (!res.ok || !res.body) {
              controller.enqueue({
                type: 'error',
                error: new Error(`upstream stream failed (${res.status})`),
              });
              controller.close();
              return;
            }

            controller.enqueue({ type: 'text-start', id: textId });

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });

              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';

              for (const raw of lines) {
                const event = parseSseLine(raw);
                if (!event) continue;

                if (event.type === 'text-delta' && typeof event.delta === 'string') {
                  controller.enqueue({
                    type: 'text-delta',
                    id: textId,
                    delta: event.delta,
                  });
                } else if (event.type === 'error') {
                  controller.enqueue({
                    type: 'error',
                    error: new Error(event.message ?? 'agent error'),
                  });
                  controller.close();
                  return;
                }
              }
            }

            controller.enqueue({ type: 'text-end', id: textId });
            controller.enqueue({
              type: 'finish',
              finishReason: 'stop',
              usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
            });
            controller.close();
          } catch (err) {
            controller.enqueue({ type: 'error', error: err });
            controller.close();
          }
        },
      });

      return { stream };
    },
  };
}
