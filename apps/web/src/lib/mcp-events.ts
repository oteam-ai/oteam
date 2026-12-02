/** Window event fired whenever the user's MCP library changes (install/edit/delete). */
export const MCP_UPDATED_EVENT = 'oteam:mcp-updated';

export function notifyMcpUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(MCP_UPDATED_EVENT));
}