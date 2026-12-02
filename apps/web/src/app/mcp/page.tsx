import { ChatPage } from '@/components/chat/chat-page';

/** `/mcp` boots the chat shell with the embedded MCP library open. */
export default function McpRoutePage() {
  return <ChatPage initialMcpOpen />;
}