/** Message footnote helpers: clock labels and compact token counts. */

export function formatMessageTime(iso: string | undefined, locale: 'zh' | 'en'): string {
  if (iso === undefined || iso === '') return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** Compact usage label matching the DSH footer ("36.3M tok", "1.2k tok"). */
export function formatTokenUsage(total: number): string {
  if (!Number.isFinite(total) || total <= 0) return '';
  if (total >= 1_000_000) return `${(total / 1_000_000).toFixed(1)}M`;
  if (total >= 1_000) return `${(total / 1_000).toFixed(1)}k`;
  return String(Math.round(total));
}

/** Flatten markdown to a compact plain-text preview (no ** / # / list markers). */
export function markdownToPlainText(source: string): string {
  let text = source.replace(/\r\n?/g, '\n');
  text = text.replace(/```[^\n]*\n?/g, '');
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s{0,3}(?:[-*+]|\d+\.)\s+/gm, '');
  text = text.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*$/gm, ' ');
  text = text.replace(/\|/g, ' ');
  text = text.replace(/[`*_~]/g, '');
  text = text.replace(/<[^>]+>/g, '');
  return text.replace(/\s+/g, ' ').trim();
}
