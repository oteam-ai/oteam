import { browserApiBase } from './api-base';

/** One `<file>` attachment parsed from a user message. */
export interface MessageAttachment {
  name: string;
  path?: string;
  size?: number;
  mediaType?: string;
  workspaceId?: string;
}

const FILE_TAG = /<file\b([^>]*?)\/>/g;

function decodeAttribute(value: string): string {
  return value
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([A-Za-z][\w-]*)="([^"]*)"/g;
  let match = pattern.exec(source);
  while (match !== null) {
    attributes[match[1]] = decodeAttribute(match[2]);
    match = pattern.exec(source);
  }
  return attributes;
}

/** Split a persisted user message into display text and its file attachments. */
export function parseMessageAttachments(content: string): {
  text: string;
  attachments: MessageAttachment[];
} {
  const attachments: MessageAttachment[] = [];
  let match = FILE_TAG.exec(content);
  while (match !== null) {
    const attributes = parseAttributes(match[1]);
    if (typeof attributes.name === 'string' && attributes.name !== '') {
      attachments.push({
        name: attributes.name,
        path: attributes.path,
        size: attributes.size === undefined ? undefined : Number(attributes.size),
        mediaType: attributes.mediaType,
        workspaceId: attributes.workspaceId,
      });
    }
    match = FILE_TAG.exec(content);
  }
  const text = content
    .replace(FILE_TAG, '')
    // A 60-char conversation title can truncate the `<file ...` tag before its
    // closing `/>`; drop the incomplete tail as well.
    .replace(/<file\b[\s\S]*$/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, attachments };
}

/** Append machine-readable attachment tags to the user message sent upstream. */
export function buildAttachmentTags(
  files: Array<{
    name: string;
    path: string;
    size: number;
    mediaType: string;
    workspaceId: string;
  }>,
): string {
  return files
    .map(
      (file) =>
        `<file name="${escapeAttribute(file.name)}" path="${escapeAttribute(file.path)}" size="${file.size}" mediaType="${escapeAttribute(file.mediaType)}" workspaceId="${escapeAttribute(file.workspaceId)}" />`,
    )
    .join('\n');
}

function fileNameOf(attachment: MessageAttachment): string {
  const source = attachment.path ?? attachment.name;
  const segments = source.split(/[\\/]/);
  return segments[segments.length - 1] ?? attachment.name;
}

/** HTTP URL for a saved workspace file (used by <img>/attachment previews). */
export function attachmentHttpUrl(
  attachment: MessageAttachment,
  fallbackWorkspaceId: string | null,
): string | null {
  const workspaceId = attachment.workspaceId ?? fallbackWorkspaceId;
  if (workspaceId === null || workspaceId === '') return null;
  return `${browserApiBase()}/api/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(fileNameOf(attachment))}`;
}

export function isImageAttachment(attachment: MessageAttachment): boolean {
  if (attachment.mediaType?.startsWith('image/') === true) return true;
  return /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(attachment.name);
}

export function formatAttachmentSize(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
