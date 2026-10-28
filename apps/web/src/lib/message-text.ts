type AnyMessage = {
  role?: unknown;
  content?: unknown;
  parts?: unknown;
};

/** Robustly extracts plain text from AI SDK v4 (`content: string`) or v5 (`parts`) messages. */
export function messageText(message: AnyMessage | undefined | null): string {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.parts)) {
    return (message.parts as Array<{ type?: unknown; text?: unknown }>)
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('');
  }
  if (Array.isArray(message.content)) {
    return (message.content as Array<{ type?: unknown; text?: unknown }>)
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text as string)
      .join('');
  }
  return '';
}
