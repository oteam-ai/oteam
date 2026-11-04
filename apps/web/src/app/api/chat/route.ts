import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import type { UIMessageChunk } from 'ai';
import { PERMISSION_MODES } from '@oteam/shared';
import type { PermissionMode } from '@oteam/shared';
import { AgentTurnTranslator } from '@/lib/agent-turn';
import { streamAgentTurn } from '@/lib/agent-stream';
import { messageText } from '@/lib/message-text';
import { messages as i18nMessages } from '@/i18n/messages';
import { attachmentBlocks } from '@/lib/attachment-prompt';

export const runtime = 'nodejs';
export const maxDuration = 300;

const API_URL = process.env.API_URL ?? 'http://localhost:5081';

/** Files uploaded into a workspace are passed to the agent by absolute path. */
function attachedFileBlocks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const blocks: string[] = [];
  for (const item of value) {
    if (item === null || typeof item !== 'object') continue;
    const file = item as { name?: unknown; path?: unknown; size?: unknown; mediaType?: unknown };
    if (typeof file.path !== 'string' || file.path === '') continue;
    const name = typeof file.name === 'string' && file.name !== '' ? file.name : 'file';
    const escape = (text: string): string => text.replaceAll('"', '&quot;');
    const size = typeof file.size === 'number' ? ` size="${file.size}"` : '';
    const mediaType =
      typeof file.mediaType === 'string' && file.mediaType !== ''
        ? ` mediaType="${escape(file.mediaType)}"`
        : '';
    blocks.push(
      `<file name="${escape(name)}" path="${escape(file.path)}"${size}${mediaType} />`,
    );
  }
  return blocks;
}

/** Accept only a known permission mode; anything else leaves the agent default. */
function parsePermission(raw: unknown): PermissionMode | undefined {
  return typeof raw === 'string' && (PERMISSION_MODES as readonly string[]).includes(raw)
    ? (raw as PermissionMode)
    : undefined;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const agentId = typeof body.agentId === 'string' ? body.agentId : '';
  const conversationId =
    typeof body.conversationId === 'string' ? body.conversationId : undefined;
  const selectedModel = typeof body.model === 'string' ? body.model : undefined;
  const workspaceId =
    typeof body.workspaceId === 'string' && body.workspaceId !== ''
      ? body.workspaceId
      : undefined;
  const permission = parsePermission(body.permission);
  const token = typeof body.token === 'string' ? body.token : '';
  const locale = typeof body.locale === 'string' ? body.locale : 'en';
  const messages = Array.isArray(body.messages) ? body.messages : [];

  if (!agentId) {
    const localeKey = locale.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    return Response.json(
      { error: i18nMessages[localeKey]['error.agentIdRequired'] },
      { status: 400 },
    );
  }

  const history = messages
    .slice(0, -1)
    .map((message) => ({
      role:
        typeof (message as { role?: unknown }).role === 'string'
          ? ((message as { role: string }).role as string)
          : 'user',
      content: messageText(message as Parameters<typeof messageText>[0]),
    }))
    .filter((item) => item.content.length > 0);

  const last = messages[messages.length - 1];
  const attachedFiles = attachedFileBlocks(body.attachedFiles);
  const userText = [
    messageText(last as Parameters<typeof messageText>[0]),
    ...attachmentBlocks(last),
    ...attachedFiles,
  ].filter((part) => part.length > 0).join('\n\n') || 'hello';

  // The assistant turn is streamed as a UI message stream so thinking, the
  // tool chain and timings can be interleaved with the answer text; the
  // translator owns chunk ordering (reasoning → tools → text → summary).
  const startedAt = Date.now();
  const translator = new AgentTurnTranslator(startedAt);

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      const write = (chunk: unknown): void => {
        writer.write(chunk as UIMessageChunk);
      };

      write({ type: 'start', messageId: crypto.randomUUID() });
      try {
        for await (const event of streamAgentTurn(
          {
            agentId,
            conversationId,
            model: selectedModel,
            permission,
            workspaceId,
            message: userText,
            history,
            apiUrl: API_URL,
            token,
            locale,
          },
          req.signal,
        )) {
          if (event.type === 'approval-request') {
            write({
              type: 'data-agent-approval',
              id: event.approvalId,
              data: {
                approvalId: event.approvalId,
                toolName: event.toolName,
                args: event.args,
              },
            });
            continue;
          }
          if (event.type === 'approval-resolved') {
            write({
              type: 'data-agent-approval-resolved',
              id: event.approvalId,
              data: {
                approvalId: event.approvalId,
                approved: event.approved,
              },
            });
            continue;
          }
          for (const chunk of translator.push(event)) write(chunk);
        }
      } catch (err) {
        write({
          type: 'error',
          errorText: err instanceof Error ? err.message : String(err),
        });
      }
      for (const chunk of translator.finalize()) write(chunk);
      write({ type: 'finish', finishReason: 'stop' });
    },
    onError: (error) => (error instanceof Error ? error.message : String(error)),
  });

  return createUIMessageStreamResponse({ stream });
}
