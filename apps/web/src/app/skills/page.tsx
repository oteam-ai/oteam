import { ChatPage } from '@/components/chat/chat-page';

/** `/skills` boots the chat shell with the embedded skills library open. */
export default function SkillsRoutePage() {
  return <ChatPage initialSkillsOpen />;
}
