'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Agent, User } from '@oteam/shared';
import { BrandSplash } from '@/components/brand/brand-splash';
import { ChatPanel } from '@/components/chat/chat-panel';
import { AGENTS_UPDATED_EVENT } from '@/lib/agent-logo';
import { api } from '@/lib/api';
import { clearToken, getToken } from '@/lib/auth';
import { useI18n } from '@/i18n';

/** Keep the brand splash up long enough to read, even on a fast boot. */
const MIN_SPLASH_MS = 900;

export interface ChatPageProps {
  /** Open the embedded skills view on first render (`/skills` route). */
  initialSkillsOpen?: boolean;
  /** `/skills` path (including query) to open, e.g. a detail deep link. */
  initialSkillsPath?: string;
  /** Open the embedded usage dashboard on first render (`/usage` route). */
  initialUsageOpen?: boolean;
  /** Open the embedded knowledge library on first render (`/knowledge` route). */
  initialKnowledgeOpen?: boolean;
  initialKnowledgePath?: string;
  /** Open the embedded MCP library on first render (`/mcp` route). */
  initialMcpOpen?: boolean;
  /** `/mcp` path (including query) to open, e.g. a detail deep link. */
  initialMcpPath?: string;
  /** Open the embedded home directory browser on first render (`/home` route). */
  initialHomeOpen?: boolean;
}

/**
 * Shared chat shell used by both `/chat` and `/skills`.
 *
 * The skills library is rendered inside the chat content area with the left
 * navigation persistent; `/skills` simply boots the same shell with the view
 * already open.
 */
export function ChatPage({
  initialSkillsOpen = false,
  initialSkillsPath,
  initialUsageOpen = false,
  initialKnowledgeOpen = false,
  initialKnowledgePath,
  initialMcpOpen = false,
  initialMcpPath,
  initialHomeOpen = false,
}: ChatPageProps) {
  const router = useRouter();
  const { t } = useI18n();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [minElapsed, setMinElapsed] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setMinElapsed(true), MIN_SPLASH_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    Promise.all([api.agents(), api.me()])
      .then(([agentsResult, meResult]) => {
        setAgents(agentsResult);
        setUser(meResult.user);
      })
      .catch(() => router.replace('/login'))
      .finally(() => setLoaded(true));

    const onAgentsUpdated = () => {
      void api.agents().then(setAgents).catch(() => {});
    };
    window.addEventListener(AGENTS_UPDATED_EVENT, onAgentsUpdated);
    return () => {
      window.removeEventListener(AGENTS_UPDATED_EVENT, onAgentsUpdated);
    };
  }, [router]);

  const ready = loaded && minElapsed;

  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setSplashVisible(false), 300);
    return () => window.clearTimeout(timer);
  }, [ready]);

  function handleLogout() {
    void api.logout().finally(() => {
      clearToken();
      router.replace('/login');
    });
  }

  return (
    <>
      {loaded ? (
        <ChatPanel
          agents={agents}
          user={user}
          onLogout={handleLogout}
          onUserUpdated={setUser}
          initialSkillsOpen={initialSkillsOpen}
          initialSkillsPath={initialSkillsPath}
          initialUsageOpen={initialUsageOpen}
          initialKnowledgeOpen={initialKnowledgeOpen}
          initialKnowledgePath={initialKnowledgePath}
          initialMcpOpen={initialMcpOpen}
          initialMcpPath={initialMcpPath}
          initialHomeOpen={initialHomeOpen}
        />
      ) : null}
      {splashVisible ? <BrandSplash exiting={ready} label={t('chat.loading')} /> : null}
    </>
  );
}
