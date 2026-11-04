/** Composer attachments: decode browser data URLs into prompt context blocks. */

/** Extensions we embed as plain text when the browser supplies no text/* type. */
const TEXT_FILE_PATTERN = /\.(md|markdown|txt|text|json|jsonc|ya?ml|toml|ini|cfg|csv|tsv|log|xml|html?|css|scss|less|jsx?|tsx?|mjs|cjs|vue|svelte|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|bash|zsh|sql|env)$/i;

/** Decode a data-URL payload to UTF-8; undefined when the URL is not a data URL. */
export function dataUrlText(url: string): string | undefined {
  const match = /^data:([^;,]*)(?:;[^,]*)?,(.*)$/s.exec(url);
  if (!match) return undefined;
  try {
    const isBase64 = url.slice(0, url.indexOf(',')).includes(';base64');
    return isBase64
      ? Buffer.from(match[2], 'base64').toString('utf8')
      : decodeURIComponent(match[2]);
  } catch {
    return undefined;
  }
}

/** Render the composer's attached files as prompt context blocks. */
export function attachmentBlocks(message: unknown): string[] {
  const parts = (message as { parts?: unknown } | undefined)?.parts;
  if (!Array.isArray(parts)) return [];
  const blocks: string[] = [];
  for (const part of parts) {
    if (part === null || typeof part !== 'object') continue;
    const file = part as { type?: unknown; mediaType?: unknown; filename?: unknown; url?: unknown };
    if (file.type !== 'file' || typeof file.url !== 'string') continue;
    const name = typeof file.filename === 'string' && file.filename !== '' ? file.filename : 'file';
    const text = dataUrlText(file.url);
    const looksText = typeof file.mediaType === 'string'
      && (file.mediaType.startsWith('text/') || TEXT_FILE_PATTERN.test(name));
    blocks.push(looksText && text !== undefined
      ? `<file name="${name}">\n${text}\n</file>`
      : `<file name="${name}" />`);
  }
  return blocks;
}
