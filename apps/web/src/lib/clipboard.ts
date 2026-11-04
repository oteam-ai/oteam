/**
 * Copy text with a legacy fallback for insecure contexts (e.g. the app opened
 * over plain HTTP from a LAN IP, where `navigator.clipboard` is unavailable).
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined') {
    const clipboard = navigator.clipboard;
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to the textarea/execCommand fallback.
      }
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.fontSize = '12pt';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}
