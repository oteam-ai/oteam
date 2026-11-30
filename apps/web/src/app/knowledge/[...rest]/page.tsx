import { redirect } from 'next/navigation';
import { ChatPage } from '@/components/chat/chat-page';

interface KnowledgeDetailRoutePageProps {
  params: Promise<{ rest: string[] }>;
}

export default async function KnowledgeDetailRoutePage({ params }: KnowledgeDetailRoutePageProps) {
  const { rest } = await params;
  if (rest.length !== 1 || rest[0] === '') redirect('/knowledge');
  return <ChatPage initialKnowledgeOpen initialKnowledgePath={`/knowledge/${rest[0]}`} />;
}
