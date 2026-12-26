'use client';

import { Chat, useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import {
  ArrowUp, BookOpen, ChevronDown, CirclePlus, CloudUpload, Loader2, MessageSquare, PanelLeft,
  PanelRight, Plus, Sparkles, Square, X,
} from 'lucide-react';
import {
  FormEvent, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef,
  useState, type DragEvent as ReactDragEvent, type ReactElement,
} from 'react';
import type {
  AcpModelsResponse, Agent, Conversation, KnowledgeBaseSummary, Message, ModelProviderConfig, SkillSummary, User, Workspace,
} from '@oteam/shared';
import { OteamLockup } from '@/components/brand/oteam-lockup';
import { OteamMark } from '@/components/brand/oteam-mark';
import { Button } from '@/components/ui/button';
import { ConversationView, type ConversationViewApi } from '@/components/chat/conversation-view';
import { UserHomeContext, userHomeFromWorkspacePath } from '@/lib/display-path';
import {
  ConversationActionsMenu,
  RenameConversationDialog,
  RowActionButton,
  type MenuAnchor,
} from '@/components/chat/conversation-menu';
import {
  DshArchive, DshChevronDown, DshEllipsis, DshFolder, DshFolderOpen,
  DshNewChat, DshPinFill, DshPinOutline, DshProjectAdd, DshSearch, DshSliders,
  DshTriangleRight, DshUnarchive,
} from '@/components/chat/dsh-icons';
import {
  ConversationSearchInput,
  ConversationSearchResults,
} from '@/components/chat/conversation-search';
import {
  AddWorkspaceDialog, DeleteWorkspaceDialog, RenameWorkspaceDialog, WorkspacePickerMenu,
  WorkspaceRowMenu, WorkspaceViewMenu,
} from '@/components/chat/workspace-controls';
import {
  ACTIVE_WORKSPACE_STORAGE_KEY,
  DEFAULT_WORKSPACE_VIEW,
  archivedQuery,
  readStoredExpansion,
  readStoredWorkspaceView,
  writeStoredExpansion,
  writeStoredWorkspaceView,
  type WorkspaceViewOptions,
} from '@/lib/workspace-view';
import { type PreviewTarget } from '@/components/chat/file-preview';
import { WorkspaceSidebar, type SidebarPreviewRequest } from '@/components/sidebar/workspace-sidebar';
import { HomeBrowserPage } from '@/components/home/home-browser-page';
import { extensionOf, tileStyle } from '@/components/chat/changed-files';
import { AgentModelPicker } from '@/components/chat/agent-model-picker';
import { type ModelOptionGroup } from '@/components/chat/model-picker';
import { ToolApprovalCard, type ApprovalRequest } from '@/components/chat/tool-approval';
import {
  DEFAULT_PERMISSION, FullAccessDialog, PERMISSION_MODES, PERMISSION_STORAGE_KEY, PermissionPicker,
  readStoredPermission, type PermissionMode,
} from '@/components/chat/permission-picker';
import { SettingsDialog } from '@/components/settings/settings-dialog';
import { SidebarUserMenu } from '@/components/chat/sidebar-user-menu';
import { SkillPicker } from '@/components/skills/skill-picker';
import { SkillsEmbedded } from '@/components/skills/skills-embedded';
import { KnowledgePage } from '@/components/knowledge/knowledge-page';
import { KnowledgePicker } from '@/components/knowledge/knowledge-picker';
import { UsageEmbedded } from '@/components/usage/usage-embedded';
import { parseSkillsPath, type EmbeddedSkillsRoute } from '@/components/skills/skills-route';
import { McpEmbedded } from '@/components/mcp/mcp-embedded';
import { parseMcpPath, type EmbeddedMcpRoute } from '@/components/mcp/mcp-route';
import { AGENTS_UPDATED_EVENT } from '@/lib/agent-logo';
import { api } from '@/lib/api';
import { MODELS_UPDATED_EVENT } from '@/lib/model-events';
import { SKILLS_UPDATED_EVENT } from '@/lib/skill-events';
import { KNOWLEDGE_UPDATED_EVENT } from '@/lib/knowledge-events';
import { getToken } from '@/lib/auth';
import { messageText } from '@/lib/message-text';
import { copyText } from '@/lib/clipboard';
import { buildAttachmentTags, formatAttachmentSize, parseMessageAttachments } from '@/lib/attachments';
import { markdownToPlainText } from '@/lib/message-meta';
import { providerLogo } from '@/lib/model-presets';
import { cn } from '@/lib/utils';
import { useChatSocket } from '@/lib/use-chat-socket';
import { useI18n } from '@/i18n';

/** Files over this size are rejected by the composer's attach control. */
const ATTACHMENT_MAX_BYTES = 200 * 1024 * 1024;
const ATTACHMENT_MAX_COUNT = 5;

/** Keep at most this many conversation columns mounted (LRU by lastUsed). */
const ENTRY_CACHE_LIMIT = 10;
const EMPTY_LIVE_ROWS: UIMessage[] = [];

type ConversationEntry = {
  uid: number;
  convId: string | null;
  history: Message[];
  liveRows: UIMessage[];
  workspaceId: string | null;
  dirty: boolean;
  lastUsed: number;
  scrollY: number;
  autoFollow: boolean;
};

/** localStorage key: per-agent manually selected skill ids. */
const AGENT_SKILLS_STORAGE_KEY = 'oteam_agent_skills';
/** localStorage key: per-agent unchecked preset/published skill ids. */
const AGENT_SKILL_EXCLUSIONS_STORAGE_KEY = 'oteam_agent_skill_exclusions';
/** localStorage key: per-agent manually selected knowledge base ids. */
const AGENT_KNOWLEDGE_STORAGE_KEY = 'oteam_agent_knowledge';

/** Read a persisted per-agent skill id map; corrupt storage reads as empty. */
function readAgentSkillIds(key: string): Record<string, string[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null || raw === '') return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const selection: Record<string, string[]> = {};
    for (const [agentId, ids] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(ids)) continue;
      selection[agentId] = ids.filter(
        (id): id is string => typeof id === 'string' && id !== '',
      );
    }
    return selection;
  } catch {
    return {};
  }
}

/** Persist a per-agent skill id map; storage failures are non-fatal. */
function writeAgentSkillIds(key: string, value: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private-mode storage can throw; the in-memory selection still applies.
  }
}

/** Chat content column: default ≈ 45 CJK chars at 14px (75% of the old 872px). */
const DEFAULT_CONTENT_WIDTH = 654;
const MIN_CONTENT_WIDTH = 630;
const MAX_CONTENT_WIDTH = 1200;
const CONTENT_WIDTH_STORAGE_KEY = 'oteam_chat_content_width';

function clampContentWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_CONTENT_WIDTH;
  return Math.min(MAX_CONTENT_WIDTH, Math.max(MIN_CONTENT_WIDTH, Math.round(width)));
}

/** Docked file preview pane bounds and persisted width. */
const DEFAULT_PREVIEW_WIDTH = 560;
const MIN_PREVIEW_WIDTH = 300;
const MAX_PREVIEW_WIDTH = 1100;
const MIN_MAIN_WIDTH_WITH_PREVIEW = 320;
const PREVIEW_WIDTH_STORAGE_KEY = 'oteam_file_preview_width';

function clampPreviewWidth(width: number, navWidth: number): number {
  const viewport = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const max = Math.max(
    MIN_PREVIEW_WIDTH,
    Math.min(MAX_PREVIEW_WIDTH, viewport - navWidth - MIN_MAIN_WIDTH_WITH_PREVIEW),
  );
  const value = Number.isFinite(width) ? width : DEFAULT_PREVIEW_WIDTH;
  return Math.min(max, Math.max(MIN_PREVIEW_WIDTH, Math.round(value)));
}

/** Sidebar/search titles created before attachment tags were stripped. */
function cleanConversationTitle(title: string): string {
  const text = parseMessageAttachments(title).text;
  return text === '' ? title : text;
}

/** Conversation id carried on a live UI message's metadata. */
function liveMessageConversationId(message: unknown): string | undefined {
  if (message === null || typeof message !== 'object') return undefined;
  const metadata = (message as { metadata?: unknown }).metadata;
  if (metadata === null || typeof metadata !== 'object') return undefined;
  const conversationId = (metadata as { conversationId?: unknown }).conversationId;
  return typeof conversationId === 'string' && conversationId !== '' ? conversationId : undefined;
}

/** Whether a row still carries the pre-answer placeholder title. */
function isPlaceholderConversationTitle(title: string, placeholder: string): boolean {
  const normalized = cleanConversationTitle(title).trim().toLowerCase();
  return (
    normalized === placeholder.trim().toLowerCase() ||
    normalized === '新会话' ||
    normalized === 'new chat'
  );
}

interface ComposerFile {
  id: string;
  name: string;
  size: number;
  mediaType: string;
  /** Browser object URL used for the image preview above the textarea. */
  previewUrl?: string;
  /** Absolute path after the file has been saved into the workspace. */
  path?: string;
  /** Workspace the file was saved into. */
  workspaceId?: string;
  uploading: boolean;
}

interface ChatPanelProps {
  agents: Agent[];
  user: User | null;
  onLogout: () => void;
  onUserUpdated: (user: User) => void;
  /** Boot with the embedded skills view open (`/skills` route). */
  initialSkillsOpen?: boolean;
  /** `/skills` path (including query) to boot the skills view on. */
  initialSkillsPath?: string;
  /** Boot with the embedded usage dashboard open (`/usage` route). */
  initialUsageOpen?: boolean;
  initialKnowledgeOpen?: boolean;
  initialKnowledgePath?: string;
  /** Boot with the embedded MCP library open (`/mcp` route). */
  initialMcpOpen?: boolean;
  /** `/mcp` path (including query) to boot the MCP view on. */
  initialMcpPath?: string;
  /** Boot with the embedded home directory browser open (`/home` route). */
  initialHomeOpen?: boolean;
}

export function ChatPanel({
  agents,
  user,
  onLogout,
  onUserUpdated,
  initialSkillsOpen = false,
  initialSkillsPath,
  initialUsageOpen = false,
  initialKnowledgeOpen = false,
  initialKnowledgePath,
  initialMcpOpen = false,
  initialMcpPath,
  initialHomeOpen = false,
}: ChatPanelProps) {
  const { t, locale } = useI18n();
  const [agentId, setAgentId] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Skills and usage render inside the chat content block; the nav stays visible.
  const [embeddedView, setEmbeddedView] = useState<'chat' | 'skills' | 'knowledge' | 'usage' | 'mcp' | 'home'>(
    initialHomeOpen ? 'home' : initialUsageOpen ? 'usage' : initialKnowledgeOpen ? 'knowledge' : initialMcpOpen ? 'mcp' : initialSkillsOpen ? 'skills' : 'chat',
  );
  const skillsOpen = embeddedView === 'skills';
  const mcpOpen = embeddedView === 'mcp';
  const [knowledgeBaseId, setKnowledgeBaseId] = useState<string | null>(() =>
    initialKnowledgePath?.startsWith('/knowledge/') ? initialKnowledgePath.slice('/knowledge/'.length) : null,
  );
  const [skillsVisited, setSkillsVisited] = useState(initialSkillsOpen);
  // Bumped when the sidebar 技能 button is clicked; the embedded view returns
  // to the list so the URL (`/skills`) and the visible view stay in sync.
  const [skillsListNonce, setSkillsListNonce] = useState(0);
  const [initialSkillsRoute] = useState<EmbeddedSkillsRoute | undefined>(() =>
    initialSkillsPath === undefined ? undefined : parseSkillsPath(initialSkillsPath),
  );
  const [mcpVisited, setMcpVisited] = useState(initialMcpOpen);
  const [mcpListNonce, setMcpListNonce] = useState(0);
  const [initialMcpRoute] = useState<EmbeddedMcpRoute | undefined>(() =>
    initialMcpPath === undefined ? undefined : parseMcpPath(initialMcpPath),
  );

  /** Open the embedded MCP view and mirror the route as `/mcp`. */
  const openMcp = useCallback((): void => {
    setEmbeddedView('mcp');
    setMcpVisited(true);
    setMcpListNonce((value) => value + 1);
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/mcp')) {
      window.history.pushState({ mcpView: true }, '', '/mcp');
    }
  }, []);

  const closeMcp = useCallback((): void => {
    setEmbeddedView('chat');
    if (typeof window !== 'undefined') window.history.replaceState(null, '', '/chat');
  }, []);

  const closeHome = useCallback((): void => {
    setEmbeddedView('chat');
    if (typeof window !== 'undefined') window.history.replaceState(null, '', '/chat');
  }, []);

  /** Open the embedded skills view and mirror the route as `/skills`. */
  const openSkills = useCallback((): void => {
    setEmbeddedView('skills');
    setSkillsVisited(true);
    setSkillsListNonce((value) => value + 1);
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/skills')) {
      window.history.pushState({ skillsView: true }, '', '/skills');
    }
  }, []);

  const openUsage = useCallback((): void => {
    setEmbeddedView('usage');
    if (typeof window !== 'undefined' && window.location.pathname !== '/usage') {
      window.history.pushState({ usageView: true }, '', '/usage');
    }
  }, []);

  const openKnowledge = useCallback((): void => {
    setKnowledgeBaseId(null);
    setEmbeddedView('knowledge');
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/knowledge')) {
      window.history.pushState({ knowledgeView: true }, '', '/knowledge');
    }
  }, []);

  const closeKnowledge = useCallback((): void => {
    setEmbeddedView('chat');
    if (typeof window !== 'undefined') window.history.replaceState(null, '', '/chat');
  }, []);

  /** Close an embedded view and mirror the route back as `/chat`. */
  const closeSkills = useCallback((): void => {
    setEmbeddedView('chat');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/chat');
    }
  }, []);
  const closeUsage = useCallback((): void => {
    setEmbeddedView('chat');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/chat');
    }
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [narrowViewport, setNarrowViewport] = useState(false);
  const navCollapsed = collapsed || narrowViewport;
  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const update = (): void => setNarrowViewport(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [history, setHistory] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [providers, setProviders] = useState<ModelProviderConfig[]>([]);
  const [modelKey, setModelKey] = useState('');
  const [acpModelsByAgent, setAcpModelsByAgent] = useState<Record<string, AcpModelsResponse>>({});
  const [acpModelByAgent, setAcpModelByAgent] = useState<Record<string, string>>({});
  const [permission, setPermission] = useState<PermissionMode>(DEFAULT_PERMISSION);
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false);
  const [decidedApprovals, setDecidedApprovals] = useState<string[]>([]);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [files, setFiles] = useState<ComposerFile[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const [conversationMenu, setConversationMenu] = useState<{
    conversation: Conversation;
    anchor: MenuAnchor;
  } | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [viewOptions, setViewOptions] = useState<WorkspaceViewOptions>(DEFAULT_WORKSPACE_VIEW);
  const [viewMenuAnchor, setViewMenuAnchor] = useState<MenuAnchor | null>(null);
  const [workspaceChipAnchor, setWorkspaceChipAnchor] = useState<MenuAnchor | null>(null);
  const [workspaceExpansion, setWorkspaceExpansion] = useState<Record<string, boolean>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Conversation[]>([]);
  const [searchPending, setSearchPending] = useState(false);
  const [addWorkspaceOpen, setAddWorkspaceOpen] = useState(false);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [workspaceMenu, setWorkspaceMenu] = useState<{
    workspace: Workspace;
    anchor: MenuAnchor;
  } | null>(null);
  const [renameWorkspaceTarget, setRenameWorkspaceTarget] = useState<Workspace | null>(null);
  const [deleteWorkspaceTarget, setDeleteWorkspaceTarget] = useState<Workspace | null>(null);
  const [workspaceActionBusy, setWorkspaceActionBusy] = useState(false);
  const [workspaceActionError, setWorkspaceActionError] = useState<string | null>(null);
  const [draggingConversationId, setDraggingConversationId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [accessibleSkills, setAccessibleSkills] = useState<SkillSummary[]>([]);
  const [skillsLoadFailed, setSkillsLoadFailed] = useState(false);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBaseSummary[]>([]);
  const [knowledgeLoadFailed, setKnowledgeLoadFailed] = useState(false);
  const [knowledgeSelection, setKnowledgeSelection] = useState<Record<string, string[]>>(
    () => readAgentSkillIds(AGENT_KNOWLEDGE_STORAGE_KEY),
  );
  const manualKnowledgeIds = useMemo(
    () => knowledgeSelection[agentId] ?? [],
    [knowledgeSelection, agentId],
  );
  // Per-agent manual skill selection (composer), persisted in localStorage.
  const [skillSelection, setSkillSelection] = useState<Record<string, string[]>>(
    () => readAgentSkillIds(AGENT_SKILLS_STORAGE_KEY),
  );
  const manualSkillIds = useMemo(
    () => skillSelection[agentId] ?? [],
    [skillSelection, agentId],
  );
  // Per-agent unchecked preset/published skills, persisted alongside the selection.
  const [skillExclusions, setSkillExclusions] = useState<Record<string, string[]>>(
    () => readAgentSkillIds(AGENT_SKILL_EXCLUSIONS_STORAGE_KEY),
  );
  const excludedSkillIds = useMemo(
    () => skillExclusions[agentId] ?? [],
    [skillExclusions, agentId],
  );
  // Live message timestamps: assigned lazily during render into a ref (state
  // here would re-render on every stream chunk and can trip React's nested
  // update limit on long streams — "Maximum update depth exceeded").
  const messageTimesRef = useRef<Record<string, string>>({});
  const [contentWidth, setContentWidth] = useState(DEFAULT_CONTENT_WIDTH);
  const contentWidthRef = useRef(contentWidth);
  // Which conversation currently owns the live answer (null while unknown for a
  // brand-new chat), and conversations that finished answering while unfocused.
  const [streamingConversationId, setStreamingConversationId] = useState<string | null>(null);
  // Conversation that owns the live useChat message array. It stays set while
  // the answer streams in the background so another open conversation never
  // renders those parts.
  const [liveMessagesOwnerId, setLiveMessagesOwnerId] = useState<string | null>(null);
  const streamingConversationIdRef = useRef<string | null>(null);
  const streamingWasNewChatRef = useRef(false);
  const draftConversationIdRef = useRef<string | null>(null);
  const draftConversationPromiseRef = useRef<Promise<string | null> | null>(null);
  const submittingRef = useRef(false);
  const headerRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const autoFollowRef = useRef(true);
  const questionAnchorsRef = useRef<Array<{ id: string; question: string; answer: string }>>([]);
  const anchorElementsRef = useRef(new Map<string, HTMLElement>());
  const [footerHeight, setFooterHeight] = useState(0);
  const [jumpToBottomVisible, setJumpToBottomVisible] = useState(false);
  const [mainBounds, setMainBounds] = useState({ x: 0, width: 0 });
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [previewQuestionId, setPreviewQuestionId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [sidebarRequest, setSidebarRequest] = useState<SidebarPreviewRequest | null>(null);
  const [sidebarActiveFile, setSidebarActiveFile] = useState<PreviewTarget | null>(null);
  const sidebarRequestNonceRef = useRef(0);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  );
  const [previewWidth, setPreviewWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_PREVIEW_WIDTH;
    try {
      const stored = Number(window.localStorage.getItem(PREVIEW_WIDTH_STORAGE_KEY));
      if (Number.isFinite(stored) && stored > 0) {
        return clampPreviewWidth(
          stored,
          window.matchMedia('(max-width: 767px)').matches ? 56 : 256,
        );
      }
    } catch {
      // Ignore storage failures; fall back to the default width.
    }
    return DEFAULT_PREVIEW_WIDTH;
  });
  const openPreview = useCallback((target: PreviewTarget): void => {
    sidebarRequestNonceRef.current += 1;
    setSidebarRequest({ target, nonce: sidebarRequestNonceRef.current });
    setSidebarOpen(true);
  }, []);
  const closeSidebar = useCallback((): void => {
    setSidebarOpen(false);
    setSidebarExpanded(false);
  }, []);
  const suppressScrollTrackingRef = useRef(false);
  const [unreadConversationIds, setUnreadConversationIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const messagesViewportRef = useRef<HTMLDivElement>(null);
  const [availableContentWidth, setAvailableContentWidth] = useState(0);
  contentWidthRef.current = contentWidth;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { eventCount } = useChatSocket(conversationId);

  const agentIdRef = useRef(agentId);
  const conversationIdRef = useRef(conversationId);
  const localeRef = useRef(locale);
  const modelRef = useRef(modelKey);
  const permissionRef = useRef(permission);
  const workspaceRef = useRef<string | null>(activeWorkspaceId);
  const filesRef = useRef<ComposerFile[]>([]);
  const viewOptionsRef = useRef(viewOptions);
  // Latest manual skill ids; the transport body reads this at send time.
  const manualSkillIdsRef = useRef<string[]>(manualSkillIds);
  manualSkillIdsRef.current = manualSkillIds;
  const excludedSkillIdsRef = useRef<string[]>(excludedSkillIds);
  excludedSkillIdsRef.current = excludedSkillIds;
  const manualKnowledgeIdsRef = useRef<string[]>(manualKnowledgeIds);
  manualKnowledgeIdsRef.current = manualKnowledgeIds;
  agentIdRef.current = agentId;
  workspaceRef.current = activeWorkspaceId;
  viewOptionsRef.current = viewOptions;
  conversationIdRef.current = conversationId;
  localeRef.current = locale;
  modelRef.current = modelKey;
  permissionRef.current = permission;
  filesRef.current = files;

  // Release image preview object URLs when the composer unmounts.
  useEffect(() => {
    return () => {
      for (const file of filesRef.current) {
        if (file.previewUrl !== undefined) URL.revokeObjectURL(file.previewUrl);
      }
    };
  }, []);

  // Browser history: /skills (list or detail) shows the in-page library, /chat
  // shows the chat. Detail pages also listen and swap their own view.
  useEffect(() => {
    const onPopState = (): void => {
      const path = window.location.pathname;
      const skills = path.startsWith('/skills');
      const knowledge = path.startsWith('/knowledge');
      const mcp = path.startsWith('/mcp');
      const home = path === '/home';
      if (skills) setSkillsVisited(true);
      if (mcp) setMcpVisited(true);
      setKnowledgeBaseId(knowledge && path !== '/knowledge' ? path.slice('/knowledge/'.length) : null);
      setEmbeddedView(
        skills
          ? 'skills'
          : knowledge
            ? 'knowledge'
            : mcp
              ? 'mcp'
              : path === '/usage'
                ? 'usage'
                : home
                  ? 'home'
                  : 'chat',
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (embeddedView === 'chat' && !sidebarOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[role="dialog"], [role="menu"]') !== null) return;
      if (sidebarOpen) {
        closeSidebar();
        return;
      }
      if (embeddedView === 'usage') closeUsage();
      else if (embeddedView === 'knowledge') closeKnowledge();
      else if (embeddedView === 'mcp') closeMcp();
      else if (embeddedView === 'home') closeHome();
      else closeSkills();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [embeddedView, sidebarOpen, closeSidebar, closeHome, closeKnowledge, closeSkills, closeUsage, closeMcp]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Restore the resized chat column width.
  useEffect(() => {
    try {
      const stored = Number(window.localStorage.getItem(CONTENT_WIDTH_STORAGE_KEY));
      if (Number.isFinite(stored) && stored > 0) setContentWidth(clampContentWidth(stored));
    } catch {
      // Ignore storage failures; the default width stays.
    }
  }, []);

  useEffect(() => {
    const update = (): void => {
      setViewportWidth(window.innerWidth);
      setPreviewWidth((current) => {
        const next = clampPreviewWidth(current, navCollapsed ? 56 : 256);
        return next === current ? current : next;
      });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [navCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREVIEW_WIDTH_STORAGE_KEY, String(previewWidth));
    } catch {
      // Ignore storage failures; the in-memory width still applies.
    }
  }, [previewWidth]);

  const [chat] = useState(
    () =>
      new Chat({
        transport: new DefaultChatTransport({
          api: '/api/chat',
          body: () => ({
            agentId: agentIdRef.current,
            conversationId: conversationIdRef.current ?? undefined,
            model: modelRef.current || undefined,
            permission: permissionRef.current,
            skillIds: manualSkillIdsRef.current,
            excludedSkillIds: excludedSkillIdsRef.current,
            knowledgeBaseIds: manualKnowledgeIdsRef.current,
            excludedKnowledgeBaseIds: [],
            workspaceId: workspaceRef.current ?? undefined,
            token: getToken() ?? '',
            locale: localeRef.current,
          }),
        }),
        onFinish: (options) => void handleFinish(options.message),
      }),
  );

  const { messages, status, error, stop, sendMessage, setMessages } = useChat({
    chat,
    experimental_throttle: 50,
  });

  const streaming = status === 'streaming' || status === 'submitted';
  const visibleMessages = useMemo(() => {
    return messages.filter((message) => {
      const owner = liveMessageConversationId(message);
      if (owner !== undefined) return owner === conversationId;
      // Older/live messages without metadata fall back to the owner ref.
      return liveMessagesOwnerId === null || liveMessagesOwnerId === conversationId;
    });
  }, [messages, conversationId, liveMessagesOwnerId]);
  const liveMessagesVisible = visibleMessages.length > 0 || liveMessagesOwnerId === null;

  // Keep-mounted conversation cache: creation order is the render order (stable
  // keys preserve internal scroll/state); lastUsed only drives eviction.
  const [entries, setEntries] = useState<ConversationEntry[]>([]);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const uidRef = useRef(0);
  const pendingScrollRestoreRef = useRef<
    { mode: 'restore'; y: number; autoFollow: boolean } | { mode: 'bottom' } | null
  >(null);
  const activeRootRef = useRef<HTMLDivElement | null>(null);
  const viewApiRef = useRef<ConversationViewApi | null>(null);
  const registerActiveRoot = useCallback((element: HTMLDivElement | null) => {
    activeRootRef.current = element;
  }, []);

  function createEntry(convId: string | null, history: Message[]): ConversationEntry {
    uidRef.current += 1;
    return {
      uid: uidRef.current,
      convId,
      history,
      liveRows: EMPTY_LIVE_ROWS,
      workspaceId: attachmentWorkspaceId,
      dirty: false,
      lastUsed: Date.now(),
      scrollY: 0,
      autoFollow: true,
    };
  }

  function commitEntries(next: ConversationEntry[]): void {
    const activeConvId = conversationIdRef.current;
    let list = next;
    while (list.length > ENTRY_CACHE_LIMIT) {
      let oldest: ConversationEntry | null = null;
      for (const entry of list) {
        if (entry.convId === activeConvId) continue;
        if (oldest === null || entry.lastUsed < oldest.lastUsed) oldest = entry;
      }
      if (oldest === null) break;
      list = list.filter((entry) => entry !== oldest);
    }
    entriesRef.current = list;
    setEntries(list);
  }

  function saveActiveEntry(): void {
    const entry = entriesRef.current.find(
      (item) => item.convId === conversationIdRef.current,
    );
    if (entry === undefined) return;
    entry.scrollY = window.scrollY;
    entry.autoFollow = autoFollowRef.current;
    entry.lastUsed = Date.now();
    const streamingHere =
      streamingConversationIdRef.current !== null &&
      streamingConversationIdRef.current === conversationIdRef.current;
    if (streamingHere) {
      entry.dirty = true;
    } else if (visibleMessages.length > 0) {
      entry.liveRows = visibleMessages;
    }
  }

  function markEntryDirty(id: string): void {
    const entry = entriesRef.current.find((item) => item.convId === id);
    if (entry !== undefined && entry.convId !== conversationIdRef.current) {
      entry.dirty = true;
    }
  }

  /** Rename the draft entry to its settled conversation id without remounting. */
  function adoptDraftEntry(settledId: string): void {
    const list = entriesRef.current;
    const draft = list.find((entry) => entry.convId === null);
    const mine = draft ?? list.find((entry) => entry.convId === settledId);
    if (mine === undefined) {
      commitEntries([...list, createEntry(settledId, [])]);
      return;
    }
    if (mine.convId === settledId) {
      mine.lastUsed = Date.now();
      return;
    }
    const stale = list.find((entry) => entry.convId === settledId);
    mine.convId = settledId;
    mine.lastUsed = Date.now();
    commitEntries(stale === undefined ? list.slice() : list.filter((entry) => entry !== stale));
  }

  const pendingApproval = useMemo<ApprovalRequest | null>(() => {
    const found = new Map<string, ApprovalRequest>();
    const resolved = new Set<string>();
    for (const message of visibleMessages) {
      const parts =
        (message as { parts?: Array<{ type?: string; data?: unknown }> }).parts ??
        [];
      for (const part of parts) {
        const data = part.data as
          | {
            approvalId?: unknown;
            toolName?: unknown;
            args?: unknown;
            permission?: unknown;
          }
          | undefined;
        if (
          part.type === 'data-agent-approval' &&
          data !== undefined &&
          typeof data.approvalId === 'string'
        ) {
          found.set(data.approvalId, {
            approvalId: data.approvalId,
            toolName:
              typeof data.toolName === 'string' ? data.toolName : 'tool',
            args: data.args,
            ...(typeof data.permission === 'string' &&
              (PERMISSION_MODES as readonly string[]).includes(data.permission)
              ? { permission: data.permission as PermissionMode }
              : {}),
          });
        } else if (
          part.type === 'data-agent-approval-resolved' &&
          data !== undefined &&
          typeof data.approvalId === 'string'
        ) {
          resolved.add(data.approvalId);
        }
      }
    }
    const decided = new Set(decidedApprovals);
    for (const [id, approval] of found) {
      if (!resolved.has(id) && !decided.has(id)) return approval;
    }
    return null;
  }, [visibleMessages, decidedApprovals]);

  async function decideApproval(approved: boolean): Promise<void> {
    if (!pendingApproval || resolvingApproval) return;
    setResolvingApproval(true);
    try {
      await api.resolveApproval(pendingApproval.approvalId, approved);
      setDecidedApprovals((prev) => [...prev, pendingApproval.approvalId]);
    } catch {
      // Keep the card visible so the user can retry the decision.
    } finally {
      setResolvingApproval(false);
    }
  }

  useEffect(() => {
    if (!agentId && agents.length > 0) {
      const preferred =
        agents.find((agent) => agent.slug === 'pi') ?? agents[0];
      setAgentId(preferred.id);
    }
  }, [agents, agentId]);

  // Restore the workspace view preferences + workspace list, then load the list
  // with the same archived filter and ordering.
  useEffect(() => {
    const storedView = readStoredWorkspaceView();
    setViewOptions(storedView);
    writeStoredWorkspaceView(storedView);
    setWorkspaceExpansion(readStoredExpansion());
    let storedActive: string | null = null;
    try {
      storedActive = window.localStorage.getItem(ACTIVE_WORKSPACE_STORAGE_KEY);
    } catch {
      storedActive = null;
    }
    api
      .workspaces()
      .then((list) => {
        if (!Array.isArray(list)) return;
        setWorkspaces(list);
        const active =
          list.find((workspace) => workspace.id === storedActive)?.id ??
          list[0]?.id ??
          null;
        setActiveWorkspaceId(active);
        if (active !== null) {
          try {
            window.localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, active);
          } catch {
            // Ignore storage failures; the in-memory selection still applies.
          }
        }
      })
      .catch(() => undefined);
    api
      .conversations({
        archived: archivedQuery(storedView.archivedFilter),
        sort: storedView.orderBy === 'manual' ? 'manual' : 'updated',
      })
      .then((list) => {
        if (Array.isArray(list)) {
          setConversations(
            list.map((conversation) => ({
              ...conversation,
              title: cleanConversationTitle(conversation.title),
            })),
          );
        }
      })
      .catch(() => undefined);
  }, []);

  // Archived filter / ordering changes refetch; grouping is client-side only.
  useEffect(() => {
    void reloadConversations();
    // reloadConversations reads the latest ref-backed view options.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewOptions.archivedFilter, viewOptions.orderBy]);

  // Debounced title search across all of the user's conversations.
  useEffect(() => {
    if (!searchOpen) return undefined;
    const query = searchQuery.trim();
    if (query === '') {
      setSearchResults([]);
      setSearchPending(false);
      return undefined;
    }
    setSearchPending(true);
    const timer = window.setTimeout(() => {
      api
        .conversations({ q: query, archived: 'all', sort: 'updated' })
        .then((list) =>
          setSearchResults(
            list.map((conversation) => ({
              ...conversation,
              title: cleanConversationTitle(conversation.title),
            })),
          ),
        )
        .catch(() => setSearchResults([]))
        .finally(() => setSearchPending(false));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchOpen, searchQuery]);

  const refreshProviders = useCallback((): void => {
    api
      .modelProviders()
      .then(setProviders)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshProviders();
  }, [refreshProviders]);

  // Skills available to the current user; reloaded whenever the library changes.
  const loadSkills = useCallback((): void => {
    api
      .skills('all')
      .then((list) => {
        setAccessibleSkills(Array.isArray(list) ? list : []);
        setSkillsLoadFailed(false);
      })
      .catch(() => {
        // Keep the current list; the picker surfaces the load failure.
        setSkillsLoadFailed(true);
      });
  }, []);

  useEffect(() => {
    loadSkills();
  }, [loadSkills]);

  useEffect(() => {
    const handler = (): void => refreshProviders();
    window.addEventListener(MODELS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(MODELS_UPDATED_EVENT, handler);
  }, [refreshProviders]);

  useEffect(() => {
    const handler = (): void => loadSkills();
    window.addEventListener(SKILLS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(SKILLS_UPDATED_EVENT, handler);
  }, [loadSkills]);

  const loadKnowledge = useCallback((): void => {
    api.knowledgeBases()
      .then((list) => {
        setKnowledgeBases(Array.isArray(list) ? list : []);
        setKnowledgeLoadFailed(false);
      })
      .catch(() => setKnowledgeLoadFailed(true));
  }, []);

  useEffect(() => {
    loadKnowledge();
    window.addEventListener(KNOWLEDGE_UPDATED_EVENT, loadKnowledge);
    return () => window.removeEventListener(KNOWLEDGE_UPDATED_EVENT, loadKnowledge);
  }, [loadKnowledge]);

  function updateManualKnowledge(ids: string[]): void {
    setKnowledgeSelection((current) => {
      const next = { ...current, [agentId]: ids };
      writeAgentSkillIds(AGENT_KNOWLEDGE_STORAGE_KEY, next);
      return next;
    });
  }

  const modelGroups = useMemo<ModelOptionGroup[]>(
    () =>
      providers
        .filter((provider) => provider.enabled)
        .map((provider) => ({
          key: provider.key,
          name: provider.name || provider.key,
          logo: providerLogo(provider.key, provider.custom),
          models: provider.models
            .map((model) => ({
              id: model.id || model.name,
              name: model.name || model.id,
              reasoning: model.reasoning,
            }))
            .filter((model) => model.id),
        }))
        .filter((group) => group.models.length > 0),
    [providers],
  );

  useEffect(() => {
    if (modelGroups.length === 0) return;
    const hasOption = (value: string): boolean =>
      modelGroups.some((group) =>
        group.models.some((model) => `${group.key}/${model.id}` === value),
      );
    if (modelKey && hasOption(modelKey)) return;
    const saved = window.localStorage.getItem('oteam_model');
    if (saved && hasOption(saved)) {
      setModelKey(saved);
      return;
    }
    const first = modelGroups[0];
    const provider = providers.find((item) => item.enabled && item.key === first.key);
    const preferred =
      provider?.model && first.models.some((model) => model.id === provider.model)
        ? provider.model
        : first.models[0].id;
    setModelKey(`${first.key}/${preferred}`);
  }, [modelGroups, providers, modelKey]);

  function selectModel(value: string): void {
    setModelKey(value);
    window.localStorage.setItem('oteam_model', value);
  }

  // Permission mode is a composer preference (persisted per browser); the
  // backend clamps it to the deployment cap and reports the effective mode.
  useEffect(() => {
    setPermission(readStoredPermission());
  }, []);

  const applyPermission = useCallback((mode: PermissionMode): void => {
    setPermission(mode);
    try {
      window.localStorage.setItem(PERMISSION_STORAGE_KEY, mode);
    } catch {
      // Private-mode storage can throw; the session still keeps the value.
    }
  }, []);

  // Mirror the server's effective permission (e.g. a non-admin full-access
  // request clamped to workspace-write) so the picker never overstates access.
  useEffect(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const meta = (messages[index] as { metadata?: { permission?: unknown } })
        .metadata;
      const effective = meta?.permission;
      if (typeof effective !== 'string') continue;
      if (
        (PERMISSION_MODES as readonly string[]).includes(effective) &&
        effective !== permissionRef.current
      ) {
        applyPermission(effective as PermissionMode);
      }
      break;
    }
  }, [messages, applyPermission]);

  function selectPermission(mode: PermissionMode): void {
    if (mode === 'danger-full-access' && permission !== 'danger-full-access') {
      setFullAccessConfirmOpen(true);
      return;
    }
    applyPermission(mode);
  }

  /** Replace the current agent's manual skill selection and persist it. */
  function updateManualSkills(ids: string[]): void {
    const next = {
      ...skillSelection,
      [agentIdRef.current]: Array.from(new Set(ids.filter((id) => id !== ''))),
    };
    setSkillSelection(next);
    writeAgentSkillIds(AGENT_SKILLS_STORAGE_KEY, next);
  }

  /** Replace the current agent's unchecked preset skills and persist them. */
  function updateSkillExclusions(ids: string[]): void {
    const next = {
      ...skillExclusions,
      [agentIdRef.current]: Array.from(new Set(ids.filter((id) => id !== ''))),
    };
    setSkillExclusions(next);
    writeAgentSkillIds(AGENT_SKILL_EXCLUSIONS_STORAGE_KEY, next);
  }

  // Auto-grow the draft area: reset to zero first so shrinking is measured too.
  useEffect(() => {
    const element = textareaRef.current;
    if (element === null) return;
    element.style.height = '0px';
    element.style.height = `${element.scrollHeight}px`;
  }, [input]);

  async function addFiles(list: FileList | File[] | null): Promise<void> {
    if (list === null) return;
    const activeConversation = conversations.find(
      (conversation) => conversation.id === conversationIdRef.current,
    );
    const workspaceId = activeConversation?.workspaceId ?? activeWorkspaceId;
    if (workspaceId === null) {
      setToast(t('chat.chooseWorkspaceFirst'));
      return;
    }

    const candidates = Array.from(list).slice(
      0,
      Math.max(0, ATTACHMENT_MAX_COUNT - files.length),
    );
    const oversized = candidates.find((file) => file.size > ATTACHMENT_MAX_BYTES);
    if (oversized !== undefined) {
      setToast(t('chat.uploadFailed'));
      return;
    }
    if (candidates.length === 0) return;

    const pending = candidates.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      size: file.size,
      mediaType: file.type || 'application/octet-stream',
      previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      workspaceId,
      uploading: true,
    }));
    setFiles((current) => [...current, ...pending]);

    await Promise.all(
      candidates.map(async (file, index) => {
        const entry = pending[index];
        if (entry === undefined) return;
        try {
          const saved = await api.uploadWorkspaceFile(workspaceId, file);
          setFiles((current) =>
            current.map((item) =>
              item.id === entry.id
                ? {
                    ...item,
                    name: saved.name,
                    size: saved.size,
                    mediaType: saved.mediaType,
                    path: saved.path,
                    workspaceId,
                    uploading: false,
                  }
                : item,
            ),
          );
        } catch {
          if (entry.previewUrl !== undefined) URL.revokeObjectURL(entry.previewUrl);
          setFiles((current) => current.filter((item) => item.id !== entry.id));
          setToast(t('chat.uploadFailed'));
        }
      }),
    );
  }

  function removeFile(id: string): void {
    setFiles((current) => {
      const target = current.find((file) => file.id === id);
      if (target?.previewUrl !== undefined) URL.revokeObjectURL(target.previewUrl);
      return current.filter((file) => file.id !== id);
    });
  }

  // Drag-and-drop upload onto the composer. A depth counter keeps the highlight
  // steady while the pointer crosses child elements (dragenter/dragleave fire
  // for each one), and only file drags are intercepted so text selection drags
  // behave normally.
  function isFileDrag(event: ReactDragEvent): boolean {
    return Array.from(event.dataTransfer.types).includes('Files');
  }

  function onComposerDragEnter(event: ReactDragEvent): void {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }

  function onComposerDragOver(event: ReactDragEvent): void {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onComposerDragLeave(event: ReactDragEvent): void {
    if (!isFileDrag(event)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }

  function onComposerDrop(event: ReactDragEvent): void {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    void addFiles(event.dataTransfer.files);
  }

  // The browser tab shows the active conversation title. While the skills view
  // is open it owns the tab title instead (see SkillsEmbedded / detail pages).
  useEffect(() => {
    if (embeddedView !== 'chat') return;
    const active = conversations.find(
      (conversation) => conversation.id === conversationId,
    );
    document.title = active === undefined ? 'oteam' : cleanConversationTitle(active.title);
  }, [embeddedView, conversationId, conversations]);

  useEffect(() => () => {
    document.title = 'oteam';
  }, []);

  async function fetchConversationList(
    view: WorkspaceViewOptions = viewOptionsRef.current,
  ): Promise<Conversation[]> {
    const list = await api
      .conversations({
        archived: archivedQuery(view.archivedFilter),
        sort: view.orderBy === 'manual' ? 'manual' : 'updated',
      })
      .catch(() => [] as Conversation[]);
    return Array.isArray(list)
      ? list.map((conversation) => ({
          ...conversation,
          title: cleanConversationTitle(conversation.title),
        }))
      : [];
  }

  async function handleFinish(finishedMessage?: unknown): Promise<void> {
    const messageConversationId = liveMessageConversationId(finishedMessage);
    const activeStreamId = streamingConversationIdRef.current;
    // A different response finished while another conversation is still
    // streaming: refresh its title/unread state without touching the live
    // messages of the conversation being viewed.
    if (
      messageConversationId !== undefined &&
      messageConversationId !== activeStreamId
    ) {
      const list = await fetchConversationList();
      setConversations(list);
      if (messageConversationId === conversationIdRef.current) {
        clearConversationUnread(messageConversationId);
      } else {
        markConversationUnread(messageConversationId);
      }
      markEntryDirty(messageConversationId);
      return;
    }
    const finishedId = messageConversationId ?? streamingConversationIdRef.current;
    const wasNewChat = streamingWasNewChatRef.current;
    streamingWasNewChatRef.current = false;
    markConversationStreaming(null);
    const list = await fetchConversationList();
    setConversations(list);
    // The updated conversation is first; for a brand-new chat that is the one
    // the just-finished answer belongs to.
    const settledId = finishedId ?? list[0]?.id ?? null;
    let selectedId = conversationIdRef.current;
    if (wasNewChat && settledId !== null && selectedId === null) {
      // Adopt the freshly created conversation unless the user picked another
      // one while the answer was streaming.
      setConversationId(settledId);
      adoptDraftEntry(settledId);
      selectedId = settledId;
    }
    if (settledId !== null) {
      if (selectedId === settledId) {
        clearConversationUnread(settledId);
        setLiveMessagesOwnerId(settledId);
      } else {
        // The user is looking at another conversation (or a fresh hero): do not
        // let the background answer bleed into that view.
        setMessages([]);
        setLiveMessagesOwnerId(null);
        markConversationUnread(settledId);
        markEntryDirty(settledId);
      }
    } else if (selectedId === null && !wasNewChat) {
      // An older conversation finished in the background while the hero is
      // showing; drop its streaming parts from the new-chat view.
      setMessages([]);
      setLiveMessagesOwnerId(null);
    }
  }

  async function ensureDraftConversation(
    workspaceIdOverride?: string | null,
  ): Promise<string | null> {
    const workspaceId =
      workspaceIdOverride !== undefined
        ? workspaceIdOverride
        : activeWorkspaceId ?? workspaces[0]?.id ?? null;

    const existingId = draftConversationIdRef.current;
    if (existingId !== null) {
      const existing = conversations.find((conversation) => conversation.id === existingId);
      if (existing !== undefined) {
        if ((existing.workspaceId ?? null) !== workspaceId) {
          const updated = await api
            .updateConversation(existingId, { workspaceId })
            .catch(() => null);
          if (updated !== null) {
            const cleaned = {
              ...updated,
              title: cleanConversationTitle(updated.title),
            };
            setConversations((current) =>
              current.map((conversation) =>
                conversation.id === cleaned.id ? cleaned : conversation,
              ),
            );
          }
        }
        return existingId;
      }
      draftConversationIdRef.current = null;
    }

    // After a reload there is no in-memory draft id; reuse an empty placeholder
    // row in the same workspace instead of leaving another empty conversation.
    const placeholderTitle = t('chat.newChat');
    const candidates = conversations.filter(
      (conversation) =>
        conversation.archived !== true &&
        (conversation.workspaceId ?? null) === workspaceId &&
        isPlaceholderConversationTitle(conversation.title, placeholderTitle),
    );
    for (const candidate of candidates.slice(0, 3)) {
      const detail = await api.conversation(candidate.id).catch(() => null);
      if (detail !== null && (detail.messages?.length ?? 0) === 0) {
        draftConversationIdRef.current = candidate.id;
        return candidate.id;
      }
    }

    if (draftConversationPromiseRef.current !== null) {
      return draftConversationPromiseRef.current;
    }

    const promise = (async (): Promise<string | null> => {
      try {
        const created = await api.createConversation({
          agentId: agentIdRef.current === '' ? undefined : agentIdRef.current,
          title: t('chat.newChat'),
          ...(workspaceId === null ? {} : { workspaceId }),
        });
        const cleaned = {
          ...created,
          title: cleanConversationTitle(created.title),
        };
        draftConversationIdRef.current = cleaned.id;
        setConversations((current) => [
          cleaned,
          ...current.filter((conversation) => conversation.id !== cleaned.id),
        ]);
        return cleaned.id;
      } catch {
        return null;
      }
    })().finally(() => {
      draftConversationPromiseRef.current = null;
    });
    draftConversationPromiseRef.current = promise;
    return promise;
  }

  async function selectConversation(id: string): Promise<void> {
    saveActiveEntry();
    closeSkills();
    const streamingId = streamingConversationIdRef.current;
    setConversationId(id);
    setMessages([]);
    // Keep ownership with a background answer if the user opens another
    // conversation; otherwise the live array now belongs to `id`.
    setLiveMessagesOwnerId(streamingId !== null && streamingId !== id ? streamingId : id);
    clearConversationUnread(id);
    anchorElementsRef.current.clear();
    setActiveQuestionId(null);
    let entry = entriesRef.current.find((item) => item.convId === id);
    const streamingHere = streamingId === id;
    if (entry !== undefined && !entry.dirty && !streamingHere) {
      entry.lastUsed = Date.now();
      pendingScrollRestoreRef.current = {
        mode: 'restore',
        y: entry.scrollY,
        autoFollow: entry.autoFollow,
      };
      setHistory(entry.history);
      setEntries(entriesRef.current.slice());
      return;
    }
    if (entry === undefined) {
      entry = createEntry(id, []);
      commitEntries([...entriesRef.current, entry]);
    }
    entry.dirty = false;
    entry.lastUsed = Date.now();
    pendingScrollRestoreRef.current = { mode: 'bottom' };
    // Keep the previous content of this entry visible while fetching; the
    // column is per-conversation so nothing can bleed across.
    setHistory(entry.history);
    setEntries(entriesRef.current.slice());
    const conversation = await api.conversation(id).catch(() => null);
    const target = entriesRef.current.find((item) => item.convId === id);
    if (target === undefined) return;
    target.history = conversation?.messages ?? [];
    target.liveRows = EMPTY_LIVE_ROWS;
    target.scrollY = 0;
    target.autoFollow = true;
    entriesRef.current = entriesRef.current.slice();
    setEntries(entriesRef.current);
    if (conversationIdRef.current === id) {
      pendingScrollRestoreRef.current = { mode: 'bottom' };
      setHistory(target.history);
    }
  }

  function resetNewChatState(): void {
    saveActiveEntry();
    closeSkills();
    setConversationId(null);
    setMessages([]);
    // A background answer from another conversation must stay hidden.
    setLiveMessagesOwnerId(streamingConversationIdRef.current);
    let draft = entriesRef.current.find((entry) => entry.convId === null);
    if (draft === undefined) {
      draft = createEntry(null, []);
      commitEntries([...entriesRef.current, draft]);
    }
    draft.lastUsed = Date.now();
    pendingScrollRestoreRef.current = null;
    setHistory(draft.history);
    setEntries(entriesRef.current.slice());
  }

  function startNewChat(): void {
    resetNewChatState();
    void ensureDraftConversation(activeWorkspaceId);
  }

  async function reloadConversations(): Promise<Conversation[]> {
    const list = await fetchConversationList();
    setConversations(list);
    return list;
  }

  function applyViewOptions(next: WorkspaceViewOptions): void {
    setViewOptions(next);
    writeStoredWorkspaceView(next);
  }

  function selectActiveWorkspace(id: string | null): void {
    setActiveWorkspaceId(id);
    try {
      if (id === null) window.localStorage.removeItem(ACTIVE_WORKSPACE_STORAGE_KEY);
      else window.localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, id);
    } catch {
      // Ignore storage failures.
    }
  }

  function toggleWorkspaceExpanded(id: string): void {
    setWorkspaceExpansion((previous) => {
      const next = { ...previous, [id]: previous[id] === false };
      writeStoredExpansion(next);
      return next;
    });
  }

  function openWorkspaceChipMenu(event: React.MouseEvent<HTMLButtonElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 204;
    const height = Math.min(workspaces.length * 34 + 8 + 34 + 9, 360);
    setWorkspaceChipAnchor({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
    });
  }

  function openViewMenu(event: React.MouseEvent<HTMLButtonElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 204;
    const height = 330;
    setViewMenuAnchor({
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
    });
  }

  async function createWorkspace(name: string): Promise<void> {
    setWorkspaceBusy(true);
    setWorkspaceError(null);
    try {
      const workspace = await api.createWorkspace(name);
      const list = await api.workspaces().catch(() => [...workspaces, workspace]);
      setWorkspaces(list);
      selectActiveWorkspace(workspace.id);
      setAddWorkspaceOpen(false);
      setToast(t('chat.workspaceCreated', { name: workspace.name }));
    } catch (error) {
      setWorkspaceError(
        error instanceof Error && error.message !== ''
          ? error.message
          : t('chat.workspaceCreateFailed'),
      );
    } finally {
      setWorkspaceBusy(false);
    }
  }

  function openWorkspaceMenu(
    workspace: Workspace,
    event: React.MouseEvent<HTMLButtonElement>,
  ): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 168;
    const height = 2 * 34 + 8;
    setWorkspaceMenu({
      workspace,
      anchor: {
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      },
    });
  }

  function startNewChatInWorkspace(workspace: Workspace): void {
    selectActiveWorkspace(workspace.id);
    resetNewChatState();
    void ensureDraftConversation(workspace.id);
  }

  async function saveWorkspaceRename(name: string): Promise<void> {
    const target = renameWorkspaceTarget;
    if (target === null) return;
    setWorkspaceActionBusy(true);
    setWorkspaceActionError(null);
    try {
      const updated = await api.renameWorkspace(target.id, name);
      setWorkspaces((previous) =>
        previous.map((workspace) => (workspace.id === updated.id ? updated : workspace)),
      );
      setRenameWorkspaceTarget(null);
      setToast(t('chat.workspaceRenamed'));
      await reloadConversations();
    } catch (error) {
      setWorkspaceActionError(
        error instanceof Error && error.message !== ''
          ? error.message
          : t('chat.workspaceActionFailed'),
      );
    } finally {
      setWorkspaceActionBusy(false);
    }
  }

  async function deleteWorkspace(): Promise<void> {
    const target = deleteWorkspaceTarget;
    if (target === null) return;
    setWorkspaceActionBusy(true);
    try {
      await api.deleteWorkspace(target.id);
      const list = await api
        .workspaces()
        .catch(() => workspaces.filter((workspace) => workspace.id !== target.id));
      setWorkspaces(list);
      if (activeWorkspaceId === target.id) {
        selectActiveWorkspace(list[0]?.id ?? null);
      }
      setDeleteWorkspaceTarget(null);
      setToast(t('chat.workspaceDeleted'));
      await reloadConversations();
    } catch {
      setToast(t('chat.workspaceActionFailed'));
    } finally {
      setWorkspaceActionBusy(false);
    }
  }

  function openSearch(): void {
    setSearchOpen(true);
    setSearchQuery('');
    setSearchResults([]);
    setSearchPending(false);
  }

  function closeSearch(): void {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setSearchPending(false);
  }

  async function reorderConversations(
    section: Conversation[],
    draggedId: string,
    targetId: string,
  ): Promise<void> {
    const from = section.findIndex((conversation) => conversation.id === draggedId);
    const to = section.findIndex((conversation) => conversation.id === targetId);
    if (from < 0 || to < 0 || from === to) return;
    const nextSection = [...section];
    const [moved] = nextSection.splice(from, 1);
    if (moved === undefined) return;
    nextSection.splice(to, 0, moved);
    const sectionIds = new Set(section.map((conversation) => conversation.id));
    const next: Conversation[] = [];
    let inserted = false;
    for (const conversation of conversations) {
      if (!sectionIds.has(conversation.id)) {
        next.push(conversation);
      } else if (!inserted) {
        next.push(...nextSection);
        inserted = true;
      }
    }
    setConversations(next);
    try {
      await api.reorderConversations(next.map((conversation) => conversation.id));
    } catch {
      setToast(t('chat.conversationActionFailed'));
    }
  }

  function openConversationMenu(
    conversation: Conversation,
    event: React.MouseEvent<HTMLButtonElement>,
  ): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 144;
    const height = 5 * 34 + 8;
    setConversationMenu({
      conversation,
      anchor: {
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      },
    });
  }

  async function togglePin(conversation: Conversation): Promise<void> {
    try {
      await api.updateConversation(conversation.id, { pinned: !conversation.pinned });
      await reloadConversations();
    } catch {
      setToast(t('chat.conversationActionFailed'));
    }
  }

  async function archiveConversation(conversation: Conversation): Promise<void> {
    const archiving = conversation.archived !== true;
    try {
      await api.updateConversation(conversation.id, { archived: archiving });
      const list = await reloadConversations();
      if (!archiving || conversation.id !== conversationId) return;
      const next = list[0];
      if (next === undefined) {
        resetNewChatState();
        return;
      }
      await selectConversation(next.id);
    } catch {
      setToast(t('chat.conversationActionFailed'));
    }
  }

  async function forkConversation(conversation: Conversation): Promise<void> {
    try {
      const forked = await api.forkConversation(conversation.id);
      await reloadConversations();
      saveActiveEntry();
      const forkedMessages = forked.messages ?? [];
      const entry = createEntry(forked.id, forkedMessages);
      commitEntries([
        ...entriesRef.current.filter((item) => item.convId !== forked.id),
        entry,
      ]);
      setConversationId(forked.id);
      setMessages([]);
      setHistory(forkedMessages);
      pendingScrollRestoreRef.current = { mode: 'bottom' };
    } catch {
      setToast(t('chat.conversationActionFailed'));
    }
  }

  function forkCurrentConversation(): void {
    if (conversationId === null) return;
    const target = conversations.find((conversation) => conversation.id === conversationId);
    if (target !== undefined) void forkConversation(target);
  }

  // Stable identity for memoized message rows; the ref always sees fresh state.
  const forkCurrentRef = useRef(forkCurrentConversation);
  forkCurrentRef.current = forkCurrentConversation;
  const forkCurrent = useCallback(() => forkCurrentRef.current(), []);

  async function saveRename(title: string): Promise<void> {
    const target = renameTarget;
    if (target === null) return;
    try {
      await api.updateConversation(target.id, { title });
      setRenameTarget(null);
      await reloadConversations();
    } catch {
      setToast(t('chat.conversationActionFailed'));
    }
  }

  async function copySessionId(conversation: Conversation): Promise<void> {
    try {
      const copied = await copyText(conversation.id);
      if (!copied) throw new Error('copy failed');
      setToast(t('chat.copiedSessionId'));
    } catch {
      setToast(conversation.id);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submittingRef.current) return;
    const text = input.trim();
    if (!agentId || (text === '' && files.length === 0)) return;
    if (files.some((file) => file.uploading)) {
      setToast(t('chat.uploadWait'));
      return;
    }
    submittingRef.current = true;
    const savedFiles = files
      .filter((file): file is ComposerFile & { path: string; workspaceId: string } =>
        file.path !== undefined && file.workspaceId !== undefined,
      )
      .map((file) => ({
        name: file.name,
        path: file.path,
        size: file.size,
        mediaType: file.mediaType,
        workspaceId: file.workspaceId,
      }));
    if (files.length > 0 && savedFiles.length === 0) {
      setToast(t('chat.uploadWait'));
      return;
    }
    // Attachment tags travel in the message so both the live bubble and the
    // persisted history can render the previews above the question.
    const attachmentTags = buildAttachmentTags(savedFiles);
    const messageTextToSend = [
      text === '' ? t('chat.attachmentsOnly') : text,
      attachmentTags,
    ]
      .filter((part) => part !== '')
      .join('\n\n');
    let targetConversationId = conversationIdRef.current;
    if (targetConversationId === null) {
      // A new chat already has a placeholder row in the workspace; use it so
      // the first turn attaches to the rendered conversation.
      const draftId = await ensureDraftConversation(activeWorkspaceId);
      if (draftId !== null) {
        targetConversationId = draftId;
        conversationIdRef.current = draftId;
        setConversationId(draftId);
        adoptDraftEntry(draftId);
      }
    }
    if (draftConversationIdRef.current === targetConversationId) {
      draftConversationIdRef.current = null;
    }
    streamingWasNewChatRef.current = targetConversationId === null;
    setLiveMessagesOwnerId(targetConversationId);
    markConversationStreaming(targetConversationId);
    if (targetConversationId === null) {
      window.setTimeout(adoptStreamingConversation, 700);
    }
    autoFollowRef.current = true;
    try {
      void sendMessage({
        text: messageTextToSend,
        metadata:
          targetConversationId === null
            ? undefined
            : { conversationId: targetConversationId },
      });
    } finally {
      submittingRef.current = false;
    }
    window.requestAnimationFrame(scrollPageToBottom);
    setInput('');
    for (const file of files) {
      if (file.previewUrl !== undefined) URL.revokeObjectURL(file.previewUrl);
    }
    setFiles([]);
  }

  const conversationGroups = useMemo(() => {
    if (viewOptions.groupBy === 'flat') return [];
    const byWorkspace = new Map<string, Conversation[]>();
    const ungrouped: Conversation[] = [];
    for (const conversation of conversations) {
      if (conversation.workspaceId !== null && conversation.workspaceId !== undefined) {
        const bucket = byWorkspace.get(conversation.workspaceId) ?? [];
        bucket.push(conversation);
        byWorkspace.set(conversation.workspaceId, bucket);
      } else {
        ungrouped.push(conversation);
      }
    }
    const groups: Array<{
      key: string;
      name: string;
      workspaceId: string | null;
      conversations: Conversation[];
    }> = [];
    for (const workspace of workspaces) {
      groups.push({
        key: workspace.id,
        name: workspace.name,
        workspaceId: workspace.id,
        conversations: byWorkspace.get(workspace.id) ?? [],
      });
    }
    for (const [workspaceId, bucket] of byWorkspace) {
      if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
        groups.push({ key: workspaceId, name: workspaceId, workspaceId, conversations: bucket });
      }
    }
    if (ungrouped.length > 0 || viewOptions.groupBy === 'workspace-tree') {
      groups.push({
        key: '__ungrouped__',
        name: t('chat.ungrouped'),
        workspaceId: null,
        conversations: ungrouped,
      });
    }
    return groups;
  }, [conversations, workspaces, viewOptions.groupBy, t]);

  // Blue folder only while the open conversation lives in that workspace.
  const currentWorkspaceId = useMemo(() => {
    const active = conversations.find(
      (conversation) => conversation.id === conversationId,
    );
    return active?.workspaceId ?? null;
  }, [conversations, conversationId]);

  function renderConversationRow(
    conversation: Conversation,
    section: Conversation[],
  ): ReactElement {
    const active = conversation.id === conversationId;
    const manual = viewOptions.orderBy === 'manual';
    const dragging = draggingConversationId === conversation.id;
    const answering = conversation.id === streamingConversationId;
    const unread = unreadConversationIds.has(conversation.id);
    return (
      <div
        key={conversation.id}
        data-conversation-id={conversation.id}
        data-conversation-streaming={answering ? 'true' : undefined}
        data-conversation-unread={unread ? 'true' : undefined}
        draggable={manual}
        onDragStart={
          manual
            ? (event) => {
              event.dataTransfer.setData('text/plain', conversation.id);
              event.dataTransfer.effectAllowed = 'move';
              setDraggingConversationId(conversation.id);
            }
            : undefined
        }
        onDragOver={
          manual
            ? (event) => {
              if (
                draggingConversationId !== null &&
                section.some((item) => item.id === draggingConversationId)
              ) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
              }
            }
            : undefined
        }
        onDrop={
          manual
            ? (event) => {
              event.preventDefault();
              const draggedId = draggingConversationId;
              setDraggingConversationId(null);
              if (draggedId !== null && draggedId !== conversation.id) {
                void reorderConversations(section, draggedId, conversation.id);
              }
            }
            : undefined
        }
        onDragEnd={manual ? () => setDraggingConversationId(null) : undefined}
        className={cn(
          'group flex h-8 w-full items-center gap-1 rounded-[8px] pl-3 pr-2 text-[13px] transition-colors',
          active
            ? 'bg-[var(--oteam-nav-hover)] text-[var(--oteam-nav-hover-foreground)]'
            : 'hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]',
          conversation.archived === true && 'opacity-70',
          manual && 'cursor-grab',
          dragging && 'opacity-40',
        )}
      >
        <button
          type="button"
          onClick={() => void selectConversation(conversation.id)}
          aria-current={active ? 'true' : undefined}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {answering ? (
            <span
              role="status"
              aria-label={t('chat.answering')}
              title={t('chat.answering')}
              className="flex size-4 shrink-0 items-center justify-center"
            >
              <OteamMark animated className="size-4" />
            </span>
          ) : unread ? (
            <span
              role="status"
              aria-label={t('chat.unreadAnswer')}
              title={t('chat.unreadAnswer')}
              className="size-2 shrink-0 rounded-full bg-[#089446] dark:bg-[#4ADE80]"
            />
          ) : null}
          <ConversationTitle title={conversation.title} />
        </button>
        <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground group-hover:hidden">
          {relativeTime(conversation.updatedAt, locale)}
        </span>
        <div className="hidden shrink-0 items-center gap-[15px] group-hover:flex group-focus-within:flex">
          <RowActionButton
            label={t('chat.moreActions')}
            onClick={(event) => openConversationMenu(conversation, event)}
          >
            <DshEllipsis size={16} />
          </RowActionButton>
          <RowActionButton
            label={
              conversation.archived === true
                ? t('chat.unarchiveConversation')
                : t('chat.archiveConversation')
            }
            onClick={() => void archiveConversation(conversation)}
          >
            {conversation.archived === true ? <DshUnarchive size={14} /> : <DshArchive size={14} />}
          </RowActionButton>
          <RowActionButton
            label={conversation.pinned ? t('chat.unpinConversation') : t('chat.pinConversation')}
            pressed={conversation.pinned}
            onClick={() => void togglePin(conversation)}
          >
            {conversation.pinned ? <DshPinFill size={14} /> : <DshPinOutline size={14} />}
          </RowActionButton>
        </div>
      </div>
    );
  }

  function persistContentWidth(width: number): void {
    try {
      window.localStorage.setItem(CONTENT_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // Ignore storage failures; the in-memory width still applies.
    }
  }

  function beginContentResize(
    event: React.PointerEvent<HTMLDivElement>,
    side: 'left' | 'right',
  ): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = contentWidthRef.current;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (move: PointerEvent): void => {
      const delta = move.clientX - startX;
      // The column is centred: dragging one edge by d grows the width by 2d.
      setContentWidth(clampContentWidth(startWidth + (side === 'right' ? delta * 2 : -delta * 2)));
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      persistContentWidth(contentWidthRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function resizeContentByKeyboard(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 24 : -24;
    const next = clampContentWidth(contentWidthRef.current + delta);
    setContentWidth(next);
    persistContentWidth(next);
  }

  function markConversationStreaming(id: string | null): void {
    streamingConversationIdRef.current = id;
    setStreamingConversationId(id);
  }

  function markConversationUnread(id: string): void {
    setUnreadConversationIds((previous) => {
      if (previous.has(id)) return previous;
      const next = new Set(previous);
      next.add(id);
      return next;
    });
  }

  function clearConversationUnread(id: string): void {
    setUnreadConversationIds((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }

  /** A brand-new chat gets its conversation row once the backend persisted it. */
  function adoptStreamingConversation(): void {
    if (streamingConversationIdRef.current !== null) return;
    void fetchConversationList()
      .then((list) => {
        if (streamingConversationIdRef.current !== null) return;
        const newest = list[0]?.id ?? null;
        if (newest === null) return;
        setConversations(list);
        markConversationStreaming(newest);
        if (conversationIdRef.current === null) {
          setConversationId(newest);
          adoptDraftEntry(newest);
        }
      })
      .catch(() => undefined);
  }

  const messageTime = useCallback((messageId: string): string => {
    const existing = messageTimesRef.current[messageId];
    if (existing !== undefined) return existing;
    const iso = new Date().toISOString();
    messageTimesRef.current[messageId] = iso;
    return iso;
  }, []);

  const renderedContentWidth =
    availableContentWidth > 0 ? Math.min(contentWidth, availableContentWidth) : contentWidth;
  const emptyState =
    conversationId === null && visibleMessages.length === 0 && history.length === 0;
  const activeEntry = entries.find((entry) => entry.convId === conversationId) ?? null;

  // Question anchors power the right-edge preview rail: one marker per user
  // message, with the following assistant answer as the hover preview.
  // Deferred + cached: anchors are hover-only previews, so they may lag one
  // frame behind the stream instead of re-deriving every message per chunk.
  const deferredMessages = useDeferredValue(visibleMessages);
  // On a cache hit the live array is empty; the snapshotted rows still power
  // the rail so the last turn keeps its marker.
  const anchorLiveRows =
    visibleMessages.length > 0 ? deferredMessages : (activeEntry?.liveRows ?? EMPTY_LIVE_ROWS);
  const plainTextCacheRef = useRef(new Map<string, { content: string; plain: string }>());
  const questionAnchors = useMemo(() => {
    const cache = plainTextCacheRef.current;
    const toPlain = (id: string, content: string): string => {
      const hit = cache.get(id);
      if (hit !== undefined && hit.content === content) return hit.plain;
      const plain = markdownToPlainText(content);
      cache.set(id, { content, plain });
      return plain;
    };
    const items: Array<{ id: string; role: string; text: string }> = [];
    for (const message of history) {
      items.push({ id: message.id, role: message.role, text: message.content });
    }
    for (const message of anchorLiveRows) {
      items.push({ id: message.id, role: message.role, text: messageText(message) });
    }
    const anchors: Array<{ id: string; question: string; answer: string }> = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item === undefined || item.role !== 'user') continue;
      const next = items[index + 1];
      const question = item.role === 'user' ? parseMessageAttachments(item.text).text : item.text;
      anchors.push({
        id: item.id,
        question: toPlain(item.id, question).slice(0, 240),
        answer:
          next !== undefined && next.role === 'assistant'
            ? toPlain(next.id, next.text).slice(0, 300)
            : '',
      });
    }
    return anchors;
  }, [history, anchorLiveRows]);

  const compactMarkerCount = questionAnchors.length;
  const markerHeight = compactMarkerCount > 64 ? 4 : compactMarkerCount > 24 ? 6 : 12;
  const markerGap = compactMarkerCount > 24 ? 2 : 7;

  function scrollToQuestion(messageId: string): void {
    const index = history.findIndex((message) => message.id === messageId);
    if (index >= 0) viewApiRef.current?.ensureRendered(index);
    // The target may live in a batch that is only now being rendered.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = activeRootRef.current?.querySelector<HTMLElement>(
          `[data-message-anchor="${CSS.escape(messageId)}"]`,
        );
        if (target === null || target === undefined) return;
        const headerHeight = headerRef.current?.offsetHeight ?? 0;
        const top = target.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
        // Keep the clicked marker active through the programmatic smooth scroll;
        // the next manual interaction re-enables position tracking.
        suppressScrollTrackingRef.current = true;
        autoFollowRef.current = false;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        setActiveQuestionId(messageId);
        setHighlightedMessageId(messageId);
        window.setTimeout(() => {
          setHighlightedMessageId((current) => (current === messageId ? null : current));
        }, 1600);
      });
    });
  }

  function anchorElement(id: string): HTMLElement | null {
    const cache = anchorElementsRef.current;
    const cached = cache.get(id);
    if (cached !== undefined && cached.isConnected) return cached;
    // Scope to the active column: display:none nodes report zero rects.
    const element = activeRootRef.current?.querySelector<HTMLElement>(
      `[data-message-anchor="${CSS.escape(id)}"]`,
    );
    if (element === null || element === undefined) {
      cache.delete(id);
      return null;
    }
    cache.set(id, element);
    return element;
  }

  function trackQuestionScroll(): void {
    if (suppressScrollTrackingRef.current) return;
    const headerHeight = headerRef.current?.offsetHeight ?? 0;
    const readTop = headerHeight + 80;
    let current: string | null = null;
    for (const anchor of questionAnchorsRef.current) {
      const element = anchorElement(anchor.id);
      if (element === null) continue;
      if (element.getBoundingClientRect().top <= readTop) current = anchor.id;
    }
    setActiveQuestionId((previous) => (previous === current ? previous : current));
  }

  function scrollPageToBottom(): void {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
  }

  function jumpToBottom(): void {
    autoFollowRef.current = true;
    suppressScrollTrackingRef.current = false;
    setJumpToBottomVisible(false);
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  }

  questionAnchorsRef.current = questionAnchors;

  // Follow the stream / new messages while the user is at the bottom of the page.
  useEffect(() => {
    if (emptyState || !autoFollowRef.current) return undefined;
    const frame = window.requestAnimationFrame(() => {
      scrollPageToBottom();
      // Programmatic scrolls may not fire a `scroll` event (e.g. hidden tab);
      // hide explicitly so the jump button never goes stale.
      setJumpToBottomVisible(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [messages, streaming, emptyState, footerHeight]);

  // Reveal the custom scrollbars only while actually scrolling. `scroll`
  // events do not bubble, but they are visible in the capture phase, so one
  // listener covers the page (html) and every inner scroll container.
  useEffect(() => {
    const HIDE_DELAY = 700;
    const timers = new WeakMap<Element, number>();
    const onScroll = (event: Event): void => {
      const element =
        event.target === document
          ? document.documentElement
          : event.target;
      if (!(element instanceof Element)) return;
      // Programmatic restore/jump scrolls must not flash the custom scrollbar.
      if (suppressScrollTrackingRef.current && element === document.documentElement) return;
      element.classList.add('oteam-scrolling');
      const existing = timers.get(element);
      if (existing !== undefined) window.clearTimeout(existing);
      timers.set(
        element,
        window.setTimeout(() => {
          element.classList.remove('oteam-scrolling');
        }, HIDE_DELAY),
      );
    };
    document.addEventListener('scroll', onScroll, {
      capture: true,
      passive: true,
    });
    return () =>
      document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);

  // The browser window owns the scrollbar: keep the marker rail and reading
  // position in sync, and pause auto-follow when the user scrolls up.
  // Scroll events coalesce into one rAF so layout is read at most once a frame.
  useEffect(() => {
    if (emptyState) return undefined;
    let frame: number | null = null;
    const remainingToBottom = (): number =>
      document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
    const update = (): void => {
      frame = null;
      trackQuestionScroll();
      setJumpToBottomVisible(remainingToBottom() > 160);
    };
    const onScroll = (): void => {
      if (frame === null) frame = window.requestAnimationFrame(update);
    };
    const onManual = (): void => {
      suppressScrollTrackingRef.current = false;
      if (frame !== null) window.cancelAnimationFrame(frame);
      // Re-evaluate after the browser applies this wheel/touch scroll.
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const remaining = remainingToBottom();
        autoFollowRef.current = remaining < 160;
        setJumpToBottomVisible(remaining > 160);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onManual, { passive: true });
    window.addEventListener('touchmove', onManual, { passive: true });
    window.addEventListener('pointerdown', onManual, { passive: true });
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onManual);
      window.removeEventListener('touchmove', onManual);
      window.removeEventListener('pointerdown', onManual);
    };
  }, [emptyState]);

  // Switching conversations restores the saved position on a cache hit, or
  // jumps to the newest message after a fetch. Consumed once per transition.
  useLayoutEffect(() => {
    const pending = pendingScrollRestoreRef.current;
    if (pending === null || emptyState) return undefined;
    pendingScrollRestoreRef.current = null;
    if (pending.mode === 'restore') {
      autoFollowRef.current = pending.autoFollow;
      suppressScrollTrackingRef.current = true;
      setJumpToBottomVisible(false);
      window.scrollTo(0, pending.y);
      const frame = window.requestAnimationFrame(() => {
        suppressScrollTrackingRef.current = false;
      });
      return () => window.cancelAnimationFrame(frame);
    }
    autoFollowRef.current = true;
    setJumpToBottomVisible(false);
    // Scroll synchronously so the position lands even when rAF is throttled
    // (hidden tab); the double rAF refines it once padding/fonts settle.
    scrollPageToBottom();
    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(scrollPageToBottom);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [conversationId, history, emptyState]);

  // Measure the fixed composer so the last message can clear it.
  useEffect(() => {
    const element = footerRef.current;
    if (element === null || emptyState) return undefined;
    const observer = new ResizeObserver((entries) => {
      // Border-box height: the jump button and message padding must clear the
      // footer's padding too, not just its content box.
      const height =
        (entries[0]?.target as HTMLElement | undefined)?.offsetHeight ?? 0;
      setFooterHeight(Math.round(height));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [emptyState]);

  // Track the main column so fixed resize handles sit on its content edges.
  useEffect(() => {
    const element = mainRef.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => {
      const box = element.getBoundingClientRect();
      setMainBounds({ x: Math.round(box.x), width: Math.round(box.width) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Track the viewport width so the resize handles sit on the rendered column
  // edges even when a narrow window clamps the column below its configured width.
  useEffect(() => {
    const element = messagesViewportRef.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setAvailableContentWidth(Math.max(0, width - 32));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [emptyState]);
  const activeWorkspace = workspaces.find(
    (workspace) => workspace.id === activeWorkspaceId,
  );
  const attachmentWorkspaceId =
    conversationId === null ? activeWorkspaceId : (currentWorkspaceId ?? activeWorkspaceId);
  // The user home is constant across a user's workspaces, so any workspace path
  // yields it; tool paths under it render as `~/...` in the trace.
  const userHome = userHomeFromWorkspacePath(activeWorkspace?.path ?? workspaces[0]?.path);
  const attachmentWorkspace = workspaces.find(
    (workspace) => workspace.id === attachmentWorkspaceId,
  );
  const attachmentWorkspaceDir = attachmentWorkspace?.name ?? null;
  const workspaceFolderOrder = useMemo(
    () => workspaces.map((workspace) => workspace.name),
    [workspaces],
  );

  // Skills the agent always receives for this id: globally published or a
  // personal preset. Derived from the accessible list so stale ids drop out.
  const autoSkillIds = useMemo(
    () =>
      accessibleSkills
        .filter(
          (skill) =>
            skill.publishedAgentIds.includes(agentId) || skill.agentIds.includes(agentId),
        )
        .map((skill) => skill.id),
    [accessibleSkills, agentId],
  );

  // Everything active for the next turn: automatic skills the user hasn't
  // unchecked, then the manual selection (accessible ids only), de-duplicated.
  const activeSkillIds = useMemo(() => {
    const accessible = new Set(accessibleSkills.map((skill) => skill.id));
    const excluded = new Set(excludedSkillIds);
    const ids: string[] = [];
    for (const id of autoSkillIds) {
      if (!excluded.has(id) && !ids.includes(id)) ids.push(id);
    }
    for (const id of manualSkillIds) {
      if (accessible.has(id) && !ids.includes(id)) ids.push(id);
    }
    return ids;
  }, [accessibleSkills, autoSkillIds, manualSkillIds, excludedSkillIds]);
  const autoSkillIdSet = useMemo(() => new Set(autoSkillIds), [autoSkillIds]);
  const activeSkills = useMemo(
    () =>
      activeSkillIds
        .map((id) => accessibleSkills.find((skill) => skill.id === id))
        .filter((skill): skill is SkillSummary => skill !== undefined),
    [activeSkillIds, accessibleSkills],
  );

  const activeKnowledge = useMemo(() => {
    const accessible = new Set(knowledgeBases.map((base) => base.id));
    return manualKnowledgeIds
      .filter((id) => accessible.has(id))
      .map((id) => knowledgeBases.find((base) => base.id === id))
      .filter((base): base is KnowledgeBaseSummary => base !== undefined);
  }, [knowledgeBases, manualKnowledgeIds]);

  const enabledAgents = useMemo(() => agents.filter((agent) => agent.enabled), [agents]);
  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const isAcpAgent = selectedAgent?.adapter === 'acp';

  useEffect(() => {
    const onAgentsUpdated = () => {
      setAcpModelsByAgent({});
    };
    window.addEventListener(AGENTS_UPDATED_EVENT, onAgentsUpdated);
    return () => {
      window.removeEventListener(AGENTS_UPDATED_EVENT, onAgentsUpdated);
    };
  }, []);

  useEffect(() => {
    const acpAgents = enabledAgents.filter((a) => a.adapter === 'acp');
    if (acpAgents.length === 0) return;
    let cancelled = false;
    for (const acpAgent of acpAgents) {
      if (acpModelsByAgent[acpAgent.id]) continue;
      const targetId = acpAgent.id;
      const targetSlug = acpAgent.slug;
      void api.acpModels(targetId).then((res) => {
        if (cancelled) return;
        setAcpModelsByAgent((prev) => ({ ...prev, [targetId]: res }));
        const defaultModel =
          res.models.find((m) => m.modelId === res.currentModelId) ?? res.models[0];
        if (defaultModel) {
          const thoughtVal = defaultModel.defaultThoughtLevel ?? defaultModel.thoughtLevels?.[0]?.value;
          const initialKey =
            defaultModel.thoughtConfigId && thoughtVal
              ? `acp:${targetSlug}/${defaultModel.modelId}::${defaultModel.thoughtConfigId}=${thoughtVal}`
              : `acp:${targetSlug}/${defaultModel.modelId}`;
          setAcpModelByAgent((prev) =>
            prev[targetId] ? prev : { ...prev, [targetId]: initialKey },
          );
        }
      }).catch(() => {
        if (cancelled) return;
        setAcpModelsByAgent((prev) => ({ ...prev, [targetId]: { models: [] } }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [enabledAgents, acpModelsByAgent]);

  const activeAcpModelKey = selectedAgent ? (acpModelByAgent[selectedAgent.id] ?? '') : '';
  modelRef.current = isAcpAgent ? activeAcpModelKey : modelKey;
  const navWidth = navCollapsed ? 56 : 256;
  const sidebarRenderWidth = sidebarExpanded
    ? Math.max(MIN_PREVIEW_WIDTH, viewportWidth - navWidth)
    : previewWidth;
  const previewInset = sidebarOpen ? sidebarRenderWidth : 0;

  return (
    <div className="min-h-dvh w-full">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex min-h-0 shrink-0 flex-col overflow-hidden border-r bg-muted/30 transition-[width] duration-200 ease-out',
          navCollapsed ? 'w-14' : 'w-64',
        )}
      >
        {navCollapsed ? (
          <div className="flex h-[57px] shrink-0 items-center justify-center">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label={t('chat.expandNav')}
              title={t('chat.expandNav')}
              className="hidden size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)] md:flex"
            >
              <PanelLeft className="size-5" strokeWidth={1.5} />
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 items-center justify-between gap-2 p-4">
            <div className="flex min-w-0 flex-col items-start gap-1.5">
              <OteamLockup className="oteam-sidebar-brand" />
              <p className="oteam-sidebar-slogan">让AI在企业里真干活</p>
            </div>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label={t('chat.collapseNav')}
              title={t('chat.collapseNav')}
              className="-mr-2 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]"
            >
              <PanelLeft className="size-5" strokeWidth={1.5} />
            </button>
          </div>
        )}

        <div className={navCollapsed ? 'flex shrink-0 justify-center py-2' : 'shrink-0 p-2'}>
          <Button
            variant={navCollapsed ? 'ghost' : 'outline'}
            size={navCollapsed ? 'icon' : 'default'}
            className={
              navCollapsed
                ? 'hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]'
                : 'w-full justify-center rounded-lg font-normal hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]'
            }
            onClick={startNewChat}
            aria-label={t('chat.newChat')}
            title={t('chat.newChat')}
          >
            <CirclePlus />
            {navCollapsed ? null : t('chat.newChat')}
          </Button>
        </div>

        {navCollapsed ? (
          <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-1">
            {conversations.map((conversation) => (
              <button
                key={conversation.id}
                type="button"
                onClick={() => void selectConversation(conversation.id)}
                aria-label={conversation.title}
                title={conversation.title}
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[var(--oteam-nav-hover)] hover:text-[var(--oteam-nav-hover-foreground)]',
                  conversation.id === conversationId &&
                    'bg-[var(--oteam-nav-hover)] text-[var(--oteam-nav-hover-foreground)]',
                )}
              >
                {conversation.id === streamingConversationId ? (
                  <OteamMark animated className="size-4" />
                ) : (
                  <span className="relative">
                    <MessageSquare className="size-4" />
                    {unreadConversationIds.has(conversation.id) ? (
                      <span className="absolute -right-1 -top-1 size-1.5 rounded-full bg-[#089446] dark:bg-[#4ADE80]" />
                    ) : null}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 pt-4">
            <div className="mb-1 flex h-9 items-center gap-1 px-1">
              {searchOpen ? (
                <ConversationSearchInput
                  value={searchQuery}
                  pending={searchPending}
                  onChange={setSearchQuery}
                  onClose={closeSearch}
                />
              ) : (
                <>
                  <p className="min-w-0 flex-1 truncate text-sm font-normal text-muted-foreground">
                    {t('chat.conversations')}
                  </p>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <WorkspaceHeaderButton
                      label={t('chat.searchSessions')}
                      onClick={openSearch}
                    >
                      <DshSearch size={16} />
                    </WorkspaceHeaderButton>
                    <WorkspaceHeaderButton
                      label={t('chat.viewOptions')}
                      onClick={openViewMenu}
                    >
                      <DshSliders size={16} />
                    </WorkspaceHeaderButton>
                    <WorkspaceHeaderButton
                      label={t('chat.addWorkspace')}
                      onClick={() => {
                        setWorkspaceError(null);
                        setAddWorkspaceOpen(true);
                      }}
                    >
                      <DshProjectAdd size={16} />
                    </WorkspaceHeaderButton>
                  </div>
                </>
              )}
            </div>

            {searchOpen && searchQuery.trim() !== '' ? (
              <ConversationSearchResults
                query={searchQuery}
                pending={searchPending}
                results={searchResults}
                activeId={conversationId}
                onSelect={(conversation) => {
                  closeSearch();
                  void selectConversation(conversation.id);
                }}
              />
            ) : viewOptions.groupBy === 'flat' ? (
              <div className="space-y-1">
                {conversations.map((conversation) =>
                  renderConversationRow(conversation, conversations),
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {conversationGroups.map((group) => {
                  const expansionKey = group.workspaceId ?? '__ungrouped__';
                  const expanded = workspaceExpansion[expansionKey] !== false;
                  const workspace =
                    group.workspaceId === null
                      ? undefined
                      : workspaces.find((item) => item.id === group.workspaceId);
                  return (
                    <div key={group.key} className="space-y-1">
                      <div
                        data-workspace-id={group.workspaceId ?? '__ungrouped__'}
                        className={cn(
                          'group/workspace flex h-8 w-full items-center gap-1 rounded-[8px] px-2 transition-colors hover:bg-[var(--oteam-nav-hover)]',
                        )}
                      >
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => {
                            if (group.workspaceId !== null) selectActiveWorkspace(group.workspaceId);
                            toggleWorkspaceExpanded(expansionKey);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-[13px] leading-5 text-[#0F1115] dark:text-[#F9FAFB]"
                        >
                          <span
                            data-folder-state={
                              group.workspaceId !== null && group.workspaceId === currentWorkspaceId
                                ? 'active'
                                : expanded
                                  ? 'open'
                                  : 'closed'
                            }
                            className={cn(
                              'inline-flex size-4 shrink-0 items-center justify-center group-hover/workspace:hidden group-focus-within/workspace:hidden',
                              group.workspaceId !== null && group.workspaceId === currentWorkspaceId
                                ? 'text-[#4176E6] dark:text-[#7AAAFF]'
                                : 'text-[#81858C] dark:text-[#ADB2B8]',
                            )}
                          >
                            {expanded ? <DshFolderOpen size={16} /> : <DshFolder size={16} />}
                          </span>
                          <DshTriangleRight
                            size={12}
                            className={cn(
                              'hidden shrink-0 text-[#81858C] transition-transform group-hover/workspace:inline-flex group-focus-within/workspace:inline-flex dark:text-[#ADB2B8]',
                              expanded && 'rotate-90',
                            )}
                          />
                          <span className="min-w-0 flex-1 truncate">{group.name}</span>
                        </button>
                        {workspace !== undefined ? (
                          <div className="hidden shrink-0 items-center gap-1 group-hover/workspace:flex group-focus-within/workspace:flex">
                            <WorkspaceHeaderButton
                              label={t('chat.moreActions')}
                              onClick={(event) => openWorkspaceMenu(workspace, event)}
                            >
                              <DshEllipsis size={16} />
                            </WorkspaceHeaderButton>
                            <WorkspaceHeaderButton
                              label={t('chat.newSessionInWorkspace')}
                              onClick={() => startNewChatInWorkspace(workspace)}
                            >
                              <DshNewChat size={16} />
                            </WorkspaceHeaderButton>
                          </div>
                        ) : null}
                      </div>
                      {expanded
                        ? group.conversations.map((conversation) =>
                          renderConversationRow(conversation, group.conversations),
                        )
                        : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div
          className={cn(
            'shrink-0',
            navCollapsed ? 'flex justify-center p-2' : 'p-2',
          )}
        >
          <SidebarUserMenu
            user={user}
            collapsed={navCollapsed}
            onOpenSkills={openSkills}
            onOpenKnowledge={openKnowledge}
            onOpenUsage={openUsage}
            onOpenMcp={openMcp}
            onOpenSettings={() => setSettingsOpen(true)}
            onLogout={onLogout}
          />
        </div>
      </aside>

      <main
        ref={mainRef}
        className="flex min-h-dvh min-w-0 flex-col transition-[margin-left] duration-200 ease-out"
        style={{ marginLeft: navWidth, marginRight: previewInset }}
      >
        <header
          ref={headerRef}
          className="sticky top-0 z-20 flex shrink-0 items-center gap-2 border-b bg-background px-4 py-3"
          style={{ display: emptyState ? 'none' : undefined }}
        >
          <span className="font-medium">{selectedAgent?.name ?? t('chat.selectAgent')}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {selectedAgent?.description}
          </span>
          <button
            type="button"
            onClick={() => {
              if (sidebarOpen) closeSidebar();
              else setSidebarOpen(true);
            }}
            aria-label={sidebarOpen ? t('chat.preview.closeSidebar') : t('chat.preview.openSidebar')}
            title={sidebarOpen ? t('chat.preview.closeSidebar') : t('chat.preview.openSidebar')}
            aria-pressed={sidebarOpen}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-[#61666B] transition-colors hover:bg-black/5 dark:text-[#CFD3D6] dark:hover:bg-white/10"
          >
            <PanelRight size={18} strokeWidth={1.5} />
          </button>
        </header>

        <div
          ref={messagesViewportRef}
          className="relative min-w-0 flex-1"
          style={{ '--chat-content-width': `${contentWidth}px`, display: emptyState ? 'none' : undefined } as React.CSSProperties}
        >
        <div className="px-4 pt-4" style={{ paddingBottom: Math.max(footerHeight, 96) + 56 }}>
          <UserHomeContext.Provider value={userHome}>
          {entries.map((entry) => {
            const isActive = entry.convId === conversationId;
            return (
              <ConversationView
                key={entry.uid}
                history={entry.history}
                liveRows={entry.liveRows}
                liveMessages={isActive && visibleMessages.length > 0 ? visibleMessages : null}
                isActive={isActive}
                isStreamingTail={isActive && streaming}
                contentWidth={contentWidth}
                workspaceId={isActive ? attachmentWorkspaceId : entry.workspaceId}
                highlightedMessageId={isActive ? highlightedMessageId : null}
                errorMessage={isActive && liveMessagesVisible && error ? error.message : null}
                onFork={entry.convId === null ? undefined : forkCurrent}
                onPreviewFile={openPreview}
                messageTime={messageTime}
                registerActiveRoot={registerActiveRoot}
                apiRef={viewApiRef}
              />
            );
          })}
          </UserHomeContext.Provider>
        </div>
        <ContentResizeHandle
          side="left"
          width={renderedContentWidth}
          mainX={mainBounds.x}
          mainWidth={mainBounds.width}
          label={t('chat.resizeContent')}
          onPointerDown={(event) => beginContentResize(event, 'left')}
          onKeyDown={resizeContentByKeyboard}
        />
        <ContentResizeHandle
          side="right"
          width={renderedContentWidth}
          mainX={mainBounds.x}
          mainWidth={mainBounds.width}
          label={t('chat.resizeContent')}
          onPointerDown={(event) => beginContentResize(event, 'right')}
          onKeyDown={resizeContentByKeyboard}
        />
        {questionAnchors.length > 0 ? (
          <nav
            aria-label={t('chat.questionMarkers')}
            className="fixed top-1/2 z-20 flex -translate-y-1/2 flex-col items-center"
            style={{ gap: markerGap, right: sidebarOpen ? sidebarRenderWidth + 15 : 15 }}
          >
            {questionAnchors.map((anchor, index) => {
              const active = anchor.id === activeQuestionId;
              return (
                <button
                  key={anchor.id}
                  type="button"
                  onClick={() => scrollToQuestion(anchor.id)}
                  aria-label={`${t('chat.previewQuestion')} ${index + 1}: ${anchor.question.slice(0, 60)}`}
                  aria-current={active ? 'true' : undefined}
                  onMouseEnter={() => setPreviewQuestionId(anchor.id)}
                  onMouseLeave={() => setPreviewQuestionId((previous) => (previous === anchor.id ? null : previous))}
                  onFocus={() => setPreviewQuestionId(anchor.id)}
                  onBlur={() => setPreviewQuestionId((previous) => (previous === anchor.id ? null : previous))}
                  className="group/marker relative flex w-4 cursor-pointer items-center justify-end"
                  style={{ height: markerHeight }}
                >
                  <span
                    className={cn(
                      'h-[2px] rounded-full transition-all',
                      active
                        ? 'w-4 bg-[#0F1115] dark:bg-[#F9FAFB]'
                        : 'w-2.5 bg-[#ADB2B8] group-hover/marker:w-4 group-hover/marker:bg-[#61666B] dark:bg-[#81858C] dark:group-hover/marker:bg-[#CFD3D6]',
                    )}
                  />
                  {previewQuestionId === anchor.id ? (
                  <span className={cn(
                    'pointer-events-none absolute right-full mr-3 w-[280px] rounded-2xl bg-card p-3 text-left shadow-[0_0_0_0.5px_rgba(0,0,0,0.08),0_8px_24px_rgba(0,0,0,0.10)] dark:bg-[#2C2C2E] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.10),0_8px_24px_rgba(0,0,0,0.35)]',
                    questionAnchors.length === 1 || (index > 0 && index < questionAnchors.length - 1)
                      ? 'top-1/2 -translate-y-1/2'
                      : index === 0
                        ? 'top-0'
                        : 'bottom-0',
                  )}>
                    <span className="block truncate text-sm font-medium text-[#0F1115] dark:text-[#F9FAFB]">
                      {anchor.question === '' ? t('chat.attachmentsOnly') : anchor.question}
                    </span>
                    <span
                      className="mt-1 text-[13px] leading-5 text-[#81858C] dark:text-[#ADB2B8]"
                      style={{
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        WebkitLineClamp: 2,
                        overflow: 'hidden',
                      } as React.CSSProperties}
                    >
                      {anchor.answer === '' ? t('chat.previewNoAnswer') : anchor.answer}
                    </span>
                  </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        ) : null}
        </div>

        {!emptyState && jumpToBottomVisible ? (
          <button
            type="button"
            aria-label={t('chat.jumpToBottom')}
            title={t('chat.jumpToBottom')}
            onClick={jumpToBottom}
            className="fixed z-20 flex size-9 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-[#D6D9DE] bg-card text-[#0F1115] transition-colors hover:bg-muted dark:border-[#43454A] dark:text-[#F9FAFB]"
            style={{
              left: mainBounds.width > 0 ? mainBounds.x + mainBounds.width / 2 : '50%',
              bottom: Math.max(footerHeight, 96) + 12,
            }}
          >
            <ChevronDown className="size-5" strokeWidth={2} />
          </button>
        ) : null}

        <footer
          ref={footerRef}
          className={
            emptyState
              ? 'flex flex-1 flex-col items-center justify-center px-4 py-6'
              : 'fixed bottom-0 z-30 bg-background px-4 pb-4 pt-2'
          }
          style={
            emptyState
              ? undefined
              : mainBounds.width > 0
                ? { left: mainBounds.x, width: mainBounds.width }
                : { left: navCollapsed ? 56 : 256, right: 0 }
          }
        >
          <div className="mx-auto w-full min-w-0" style={{ maxWidth: contentWidth }}>
            {emptyState ? (
              <>
                <div className="mb-8 flex flex-col items-center gap-3">
                  <div className="flex items-center gap-3 [--oteam-lockup:40px]">
                    <OteamMark className="oteam-lockup__mark shrink-0" />
                    <h1 className="text-[28px] font-medium leading-10 text-foreground">
                      {t('chat.heroTitle')}
                    </h1>
                  </div>
                </div>
                <div className="mb-2 flex items-center gap-2 px-1">
                  <button
                    type="button"
                    aria-label={t('chat.chooseWorkspace')}
                    title={t('chat.chooseWorkspace')}
                    onClick={openWorkspaceChipMenu}
                    className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[12px] bg-[#F2F3F5] px-3 text-[13px] text-[#0F1115] transition-colors hover:bg-[#ECEEF0] dark:bg-[#2C2C2E] dark:text-[#F9FAFB] dark:hover:bg-[#353638]"
                  >
                    <DshFolder size={14} className="text-[#81858C] dark:text-[#ADB2B8]" />
                    <span className="max-w-[180px] truncate">
                      {activeWorkspace?.name ?? t('chat.chooseWorkspace')}
                    </span>
                    <DshChevronDown size={12} className="text-[#81858C] dark:text-[#ADB2B8]" />
                  </button>
                </div>
              </>
            ) : null}
            {!emptyState && pendingApproval ? (
              <div className="mb-2">
                <ToolApprovalCard
                  approval={pendingApproval}
                  permission={permission}
                  busy={resolvingApproval}
                  onDecision={(approved) => void decideApproval(approved)}
                />
              </div>
            ) : null}
            <form
              onSubmit={onSubmit}
              onDragEnter={onComposerDragEnter}
              onDragOver={onComposerDragOver}
              onDragLeave={onComposerDragLeave}
              onDrop={onComposerDrop}
              className="relative rounded-[28px] bg-card text-card-foreground shadow-[0_0_0_0.5px_rgba(0,0,0,0.1),0_4px_16px_rgba(0,0,0,0.03),0_0_24px_rgba(0,0,0,0.03)] dark:bg-[#2C2C2E] dark:shadow-[0_0_0_0.5px_rgba(255,255,255,0.12),0_4px_16px_rgba(0,0,0,0.03),0_0_24px_rgba(0,0,0,0.03)]"
            >
              {dragActive ? (
                <div
                  data-drop-overlay
                  className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 rounded-[28px] border-2 border-dashed border-[#4176E6] bg-[#4176E6]/[0.07] backdrop-blur-[1px] dark:border-[#7AAAFF] dark:bg-[#7AAAFF]/[0.12]"
                >
                  <CloudUpload className="size-7 text-[#4176E6] dark:text-[#7AAAFF]" strokeWidth={1.75} />
                  <span className="text-[13px] font-medium text-[#4176E6] dark:text-[#7AAAFF]">
                    {t('chat.dropToUpload')}
                  </span>
                </div>
              ) : null}
              <div className="px-[14px] pt-2">
                {files.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-2 pb-0.5" data-attachment-preview>
                    {files.map((file) => {
                      const tile = tileStyle(extensionOf(file.name));
                      return (
                        <div
                          key={file.id}
                          className="group relative flex min-w-0 max-w-[260px] items-center gap-2 rounded-xl border border-black/[0.06] bg-[#F7F8F9] p-1.5 pr-2 dark:border-white/10 dark:bg-[#353638]"
                        >
                          {file.previewUrl !== undefined ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={file.previewUrl}
                              alt={file.name}
                              className="size-11 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <span className={`grid size-11 shrink-0 place-items-center rounded-xl text-[11px] font-semibold ${tile.className}`}>
                              {tile.label}
                            </span>
                          )}
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="block truncate text-[12px] font-medium leading-4 text-[#0F1115] dark:text-[#F9FAFB]">
                              {file.name}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1 text-[11px] leading-4 text-[#81858C] dark:text-[#ADB2B8]">
                              {file.uploading ? (
                                <>
                                  <Loader2 className="size-3 animate-spin" />
                                  {t('chat.uploading')}
                                </>
                              ) : (
                                formatAttachmentSize(file.size)
                              )}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFile(file.id)}
                            aria-label={t('chat.removeAttachment')}
                            title={t('chat.removeAttachment')}
                            className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-[#81858C] transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {activeSkills.length > 0 ? (
                  <div
                    className="mb-2 flex flex-wrap items-center gap-1.5 pb-0.5 text-[11px] leading-4"
                    data-active-skills
                  >
                    <span className="text-[#81858C] dark:text-[#ADB2B8]">
                      {t('chat.skills')}
                    </span>
                    {activeSkills.map((skill) => {
                      const automatic = autoSkillIdSet.has(skill.id);
                      return (
                        <span
                          key={skill.id}
                          className="inline-flex items-center gap-1 rounded-md bg-[#F2F3F5] py-0.5 pl-1.5 pr-1 text-[#61666B] dark:bg-[#2C2C2E] dark:text-[#CFD3D6]"
                        >
                          <Sparkles className="size-3 shrink-0" strokeWidth={1.8} />
                          <span className="max-w-[160px] truncate">{skill.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              automatic
                                ? updateSkillExclusions([...excludedSkillIds, skill.id])
                                : updateManualSkills(
                                    manualSkillIds.filter((id) => id !== skill.id),
                                  )
                            }
                            aria-label={`${t('chat.skills')} ${skill.name}`}
                            title={`${t('chat.skills')} ${skill.name}`}
                            className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-full text-[#81858C] transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                          >
                            <X className="size-2.5" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ) : null}
                {activeKnowledge.length > 0 ? (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5 pb-0.5 text-[11px] leading-4">
                    <span className="text-[#81858C] dark:text-[#ADB2B8]">{t('chat.knowledge')}</span>
                    {activeKnowledge.map((base) => (
                      <span key={base.id} className="inline-flex items-center gap-1 rounded-md bg-[#F2F3F5] py-0.5 pl-1.5 pr-1 text-[#61666B] dark:bg-[#2C2C2E] dark:text-[#CFD3D6]">
                        <BookOpen className="size-3 shrink-0" strokeWidth={1.8} />
                        <span className="max-w-[160px] truncate">{base.name}</span>
                        <button type="button" onClick={() => updateManualKnowledge(manualKnowledgeIds.filter((id) => id !== base.id))} aria-label={`${t('chat.knowledge')} ${base.name}`} className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10">
                          <X className="size-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onPaste={(event) => {
                    // Ctrl+V / Cmd+V both surface here as a native paste event.
                    const clipboard = event.clipboardData;
                    if (clipboard === null) return;
                    const pastedFiles = Array.from(clipboard.items)
                      .filter((item) => item.kind === 'file')
                      .map((item) => item.getAsFile())
                      .filter((file): file is File => file !== null);
                    if (pastedFiles.length === 0) return;
                    event.preventDefault();
                    void addFiles(pastedFiles);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={emptyState ? t('chat.inputPlaceholder') : t('chat.inputPlaceholderAfterFirst')}
                  data-placeholder={emptyState ? t('chat.inputPlaceholder') : t('chat.inputPlaceholderAfterFirst')}
                  rows={1}
                  className="block max-h-[336px] min-h-9 w-full resize-none overflow-y-auto border-0 bg-transparent p-0 pt-1 text-sm leading-6 text-foreground outline-none placeholder:text-[#ADB2B8] focus:outline-none focus-visible:ring-0 dark:placeholder:text-[#81858C]"
                />
              </div>

              <div className="mt-3 flex flex-nowrap items-center justify-between gap-2 px-2 pb-1.5 pt-0.5">
                <div className="flex min-w-0 shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label={t('chat.attach')}
                    title={t('chat.attach')}
                    className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-[#F5F6F7] text-[#0F1115] transition-colors hover:bg-[#F1F3F5] dark:bg-[#353638] dark:text-[#F9FAFB] dark:hover:bg-[#43454A]"
                  >
                    <Plus className="size-4" strokeWidth={1.6} />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(event) => {
                      void addFiles(event.target.files);
                      event.target.value = '';
                    }}
                  />
                  <PermissionPicker value={permission} onChange={selectPermission} />
                  <KnowledgePicker
                    bases={knowledgeBases}
                    value={manualKnowledgeIds}
                    onChange={updateManualKnowledge}
                    onManage={openKnowledge}
                    loadFailed={knowledgeLoadFailed}
                  />
                  <SkillPicker
                    skills={accessibleSkills}
                    agentId={agentId}
                    value={manualSkillIds}
                    onChange={updateManualSkills}
                    excluded={excludedSkillIds}
                    onExcludedChange={updateSkillExclusions}
                    onManage={openSkills}
                    loadFailed={skillsLoadFailed}
                  />
                </div>

                <div className="ml-auto flex min-w-0 items-center gap-2.5">
                  <AgentModelPicker
                    agents={enabledAgents}
                    agentId={agentId}
                    onSelectAgent={setAgentId}
                    piModelGroups={modelGroups}
                    piModelKey={modelKey}
                    onSelectPiModel={selectModel}
                    acpModelsByAgent={acpModelsByAgent}
                    acpModelByAgent={acpModelByAgent}
                    onSelectAcpModel={(id, value) =>
                      setAcpModelByAgent((prev) => ({ ...prev, [id]: value }))
                    }
                    disabled={streaming}
                  />
                  {streaming ? (
                    <button
                      type="button"
                      onClick={() => {
                        markConversationStreaming(null);
                        stop();
                      }}
                      aria-label={t('chat.generate.stop')}
                      title={t('chat.generate.stop')}
                      className="grid size-[34px] shrink-0 -translate-y-0.5 cursor-pointer place-items-center rounded-full bg-[#4176E6] text-white transition-colors hover:bg-[#7AAAFF] dark:bg-[#7AAAFF] dark:hover:bg-[#4176E6]"
                    >
                      <Square className="size-3.5 fill-current" strokeWidth={0} />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      aria-label={t('chat.send')}
                      title={t('chat.send')}
                      disabled={(!input.trim() && files.length === 0) || !agentId}
                      className="grid size-[34px] shrink-0 -translate-y-0.5 cursor-pointer place-items-center rounded-full bg-[#4176E6] text-white transition-colors hover:bg-[#7AAAFF] disabled:cursor-default disabled:opacity-40 dark:bg-[#7AAAFF] dark:hover:bg-[#4176E6]"
                    >
                      <ArrowUp className="size-[18px]" strokeWidth={2} />
                    </button>
                  )}
                </div>
              </div>
            </form>
            {emptyState ? null : (
              <p className="mt-1 text-right text-[11px] leading-4 text-[#ADB2B8] dark:text-[#81858C]">
                {streaming
                  ? t('chat.generating')
                  : t('chat.recentEvents', { count: eventCount })}
              </p>
            )}
          </div>
        </footer>
      </main>

      {skillsVisited ? (
        <div
          hidden={!skillsOpen}
          className="fixed inset-y-0 z-40 overflow-y-auto bg-background"
          style={{ left: navWidth, right: previewInset }}
        >
          <SkillsEmbedded
            onExit={closeSkills}
            initialRoute={initialSkillsRoute}
            listNonce={skillsListNonce}
          />
        </div>
      ) : null}

      {embeddedView === 'knowledge' ? (
        <div
          className="fixed inset-y-0 z-40 overflow-y-auto bg-background"
          style={{ left: navWidth, right: previewInset }}
        >
          <KnowledgePage
            currentUserId={user?.id ?? ''}
            initialBaseId={knowledgeBaseId ?? undefined}
            onBaseOpen={(id) => {
              setKnowledgeBaseId(id);
              const href = id === null ? '/knowledge' : `/knowledge/${encodeURIComponent(id)}`;
              if (window.location.pathname !== href) window.history.pushState({ knowledgeView: true }, '', href);
            }}
          />
        </div>
      ) : null}

      {embeddedView === 'usage' ? (
        <div
          className="fixed inset-y-0 z-40 overflow-y-auto bg-background"
          style={{ left: navWidth, right: previewInset }}
        >
          <UsageEmbedded user={user} onExit={closeUsage} />
        </div>
      ) : null}

      {mcpVisited && user !== null ? (
        <div
          hidden={!mcpOpen}
          className="fixed inset-y-0 z-40 overflow-y-auto bg-background"
          style={{ left: navWidth, right: previewInset }}
        >
          <McpEmbedded
            me={user}
            onExit={closeMcp}
            initialRoute={initialMcpRoute}
            listNonce={mcpListNonce}
          />
        </div>
      ) : null}

      {embeddedView === 'home' ? (
        <div
          className="fixed inset-y-0 z-40 overflow-y-auto bg-background"
          style={{ left: navWidth, right: previewInset }}
        >
          <HomeBrowserPage
            onExit={closeHome}
            onPreview={openPreview}
            preview={sidebarOpen ? sidebarActiveFile : null}
            folderOrder={workspaceFolderOrder}
          />
        </div>
      ) : null}

      <WorkspaceSidebar
        open={sidebarOpen}
        width={sidebarRenderWidth}
        expanded={sidebarExpanded}
        onWidthChange={(next) => {
          setSidebarExpanded(false);
          setPreviewWidth(clampPreviewWidth(next, navCollapsed ? 56 : 256));
        }}
        onToggleExpand={() => setSidebarExpanded((value) => !value)}
        onClose={closeSidebar}
        request={sidebarRequest}
        workspaceId={attachmentWorkspaceId}
        workspaceDir={attachmentWorkspaceDir}
        workspaceOrder={workspaceFolderOrder}
        onActiveFileChange={setSidebarActiveFile}
      />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        user={user}
        onUserUpdated={onUserUpdated}
      />

      <FullAccessDialog
        open={fullAccessConfirmOpen}
        onOpenChange={setFullAccessConfirmOpen}
        onConfirm={() => applyPermission('danger-full-access')}
      />

      {conversationMenu ? (
        <ConversationActionsMenu
          conversation={conversationMenu.conversation}
          anchor={conversationMenu.anchor}
          onClose={() => setConversationMenu(null)}
          onTogglePin={(conversation) => void togglePin(conversation)}
          onRename={(conversation) => setRenameTarget(conversation)}
          onFork={(conversation) => void forkConversation(conversation)}
          onArchive={(conversation) => void archiveConversation(conversation)}
          onCopyId={(conversation) => void copySessionId(conversation)}
        />
      ) : null}

      <RenameConversationDialog
        conversation={renameTarget}
        onClose={() => setRenameTarget(null)}
        onSave={(title) => void saveRename(title)}
      />

      {viewMenuAnchor ? (
        <WorkspaceViewMenu
          anchor={viewMenuAnchor}
          value={viewOptions}
          onChange={applyViewOptions}
          onClose={() => setViewMenuAnchor(null)}
        />
      ) : null}

      <AddWorkspaceDialog
        open={addWorkspaceOpen}
        busy={workspaceBusy}
        error={workspaceError}
        onClose={() => setAddWorkspaceOpen(false)}
        onCreate={(name) => void createWorkspace(name)}
      />

      {workspaceChipAnchor ? (
        <WorkspacePickerMenu
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          anchor={workspaceChipAnchor}
          onSelect={(workspace) => selectActiveWorkspace(workspace.id)}
          onAdd={() => {
            setWorkspaceError(null);
            setAddWorkspaceOpen(true);
          }}
          onClose={() => setWorkspaceChipAnchor(null)}
        />
      ) : null}

      {workspaceMenu ? (
        <WorkspaceRowMenu
          workspace={workspaceMenu.workspace}
          anchor={workspaceMenu.anchor}
          onClose={() => setWorkspaceMenu(null)}
          onRename={(workspace) => {
            setWorkspaceActionError(null);
            setRenameWorkspaceTarget(workspace);
          }}
          onDelete={(workspace) => setDeleteWorkspaceTarget(workspace)}
        />
      ) : null}

      <RenameWorkspaceDialog
        workspace={renameWorkspaceTarget}
        busy={workspaceActionBusy}
        error={workspaceActionError}
        onClose={() => {
          if (!workspaceActionBusy) setRenameWorkspaceTarget(null);
        }}
        onSave={(name) => void saveWorkspaceRename(name)}
      />

      <DeleteWorkspaceDialog
        workspace={deleteWorkspaceTarget}
        busy={workspaceActionBusy}
        onClose={() => {
          if (!workspaceActionBusy) setDeleteWorkspaceTarget(null);
        }}
        onConfirm={() => void deleteWorkspace()}
      />

      {toast ? (
        <div className="fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 rounded-full bg-[#0F1115] px-4 py-2 text-xs text-white shadow-lg dark:bg-[#F9FAFB] dark:text-[#0F1115]">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

/** Truncated title that loops left on hover once it overflows. */
function ConversationTitle({ title }: { title: string }) {
  const displayTitle = cleanConversationTitle(title);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [duration, setDuration] = useState(8);

  useEffect(() => {
    const element = measureRef.current;
    if (element === null) return undefined;
    const measure = (): void => {
      // Hidden on hover by group-hover, which would otherwise reset the state.
      if (element.clientWidth === 0) return;
      const overflows = element.scrollWidth > element.clientWidth + 1;
      setOverflow(overflows);
      if (overflows) {
        setDuration(Math.max(4, Math.round((element.scrollWidth + 24) / 40)));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [displayTitle]);

  return (
    <span className="relative min-w-0 flex-1 overflow-hidden">
      <span
        ref={measureRef}
        className={cn('block truncate font-normal', overflow && 'group-hover:hidden')}
      >
        {displayTitle}
      </span>
      {overflow ? (
        <span className="oteam-marquee-window hidden overflow-hidden group-hover:block">
          <span
            className="oteam-marquee flex w-max"
            style={{ animationDuration: `${duration}s` }}
          >
            <span className="whitespace-nowrap pr-6">{displayTitle}</span>
            <span aria-hidden="true" className="whitespace-nowrap pr-6">
              {displayTitle}
            </span>
          </span>
        </span>
      ) : null}
    </span>
  );
}

/** Compact relative time for the workspace list ("5分钟", "7天", "1个月"). */
function relativeTime(iso: string, locale: 'zh' | 'en', now = Date.now()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return locale === 'zh' ? '刚刚' : 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return locale === 'zh' ? `${minutes}分钟` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return locale === 'zh' ? `${hours}小时` : `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return locale === 'zh' ? `${days}天` : `${days}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return locale === 'zh' ? `${months}个月` : `${months}mo`;
  return locale === 'zh' ? `${Math.floor(months / 12)}年` : `${Math.floor(months / 12)}y`;
}

function ContentResizeHandle({
  side,
  width,
  mainX,
  mainWidth,
  label,
  onPointerDown,
  onKeyDown,
}: {
  side: 'left' | 'right';
  width: number;
  mainX: number;
  mainWidth: number;
  label: string;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const center = mainX + mainWidth / 2;
  const edge = side === 'left' ? center - width / 2 : center + width / 2;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      style={{ left: edge, top: 0, bottom: 0 }}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={cn(
        'group/handle fixed z-20 flex w-2 -translate-x-1/2 touch-none items-center justify-center outline-none',
        'cursor-col-resize focus-visible:outline-none',
      )}
    >
      <span className="h-12 w-[3px] rounded-full bg-black/15 opacity-0 transition-opacity group-hover/handle:opacity-100 group-focus/handle:opacity-100 dark:bg-white/25" />
    </div>
  );
}

function WorkspaceHeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-[#81858C] transition-colors hover:bg-[var(--oteam-nav-hover)] hover:text-[#0F1115] dark:text-[#ADB2B8] dark:hover:text-[#F9FAFB]"
    >
      {children}
    </button>
  );
}
