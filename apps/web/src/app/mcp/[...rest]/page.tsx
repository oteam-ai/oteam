import { redirect } from 'next/navigation';
import { ChatPage } from '@/components/chat/chat-page';
import { parseMcpRoute } from '@/components/mcp/mcp-route';

interface McpDetailRoutePageProps {
  params: Promise<{ rest: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Deep links under `/mcp` (team/mine list and server detail URLs) boot the chat
 * shell with the embedded MCP view open on the matching page. Unknown paths
 * fall back to the MCP market list.
 */
export default async function McpDetailRoutePage({
  params,
  searchParams,
}: McpDetailRoutePageProps) {
  const [{ rest }, query] = await Promise.all([params, searchParams]);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) search.set(key, first);
  }
  const searchSuffix = search.size > 0 ? `?${search.toString()}` : '';
  const pathname = `/mcp/${rest.join('/')}`;
  const route = parseMcpRoute(pathname, search);
  if (route === null || route === 'exit') redirect('/mcp');
  return <ChatPage initialMcpOpen initialMcpPath={`${pathname}${searchSuffix}`} />;
}