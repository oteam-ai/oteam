import { redirect } from 'next/navigation';
import { ChatPage } from '@/components/chat/chat-page';
import { parseSkillsRoute } from '@/components/skills/skills-route';

interface SkillsDetailRoutePageProps {
  params: Promise<{ rest: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * Deep links under `/skills` (market/team/mine detail URLs) boot the chat shell
 * with the embedded skills view open on the matching detail page. Unknown
 * paths fall back to the skills list.
 */
export default async function SkillsDetailRoutePage({
  params,
  searchParams,
}: SkillsDetailRoutePageProps) {
  const [{ rest }, query] = await Promise.all([params, searchParams]);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) search.set(key, first);
  }
  const searchSuffix = search.size > 0 ? `?${search.toString()}` : '';
  const pathname = `/skills/${rest.join('/')}`;
  const route = parseSkillsRoute(pathname, search);
  if (route === null || route === 'exit') redirect('/skills');
  return <ChatPage initialSkillsOpen initialSkillsPath={`${pathname}${searchSuffix}`} />;
}
