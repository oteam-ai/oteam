import { streamText } from 'ai';
import { createAgentModel } from '@/lib/agent-model';
import { messageText } from '@/lib/message-text';
import { messages as i18nMessages } from '@/i18n/messages';

export const runtime = 'nodejs';
export const maxDuration = 300;

const API_URL = process.env.API_URL ?? 'http://localhost:3001';

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const agentId = typeof body.agentId === 'string' ? body.agentId : '';
  const conversationId =
    typeof body.conversationId === 'string' ? body.conversationId : undefined;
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
  const userText = messageText(last as Parameters<typeof messageText>[0]) || 'hello';

  const model = createAgentModel({
    agentId,
    conversationId,
    message: userText,
    history,
    apiUrl: API_URL,
    token,
    locale,
  });

  const result = streamText({
    model,
    messages: [{ role: 'user', content: userText }],
  });

  return result.toUIMessageStreamResponse();
}
