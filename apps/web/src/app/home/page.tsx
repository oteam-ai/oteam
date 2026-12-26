import { ChatPage } from '@/components/chat/chat-page';

/** `/home` boots the chat shell with the embedded home directory browser open. */
export default function HomeRoutePage() {
  return <ChatPage initialHomeOpen />;
}
