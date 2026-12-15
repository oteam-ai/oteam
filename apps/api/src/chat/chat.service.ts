import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import type { ChatRequest, ChatStreamEvent, ModelDefinition, TokenUsage } from '@oteam/shared';
import type {
  AgentModelSelection,
  AgentRunContext,
} from '../agents/adapters/agent-adapter';
import { AgentGateway } from '../agents/gateway/agent-gateway';
import { sanitizeAgentConfig } from '../agents/agent-config';
import { parseAcpModelSelection } from '../agents/adapters/acp/acp.adapter';
import { acpSessionPool } from '../agents/adapters/acp/acp-session-pool';
import { clampPermission, maxPermissionFromEnv } from '../agents/permission-policy';
import { canonicalUserHome, verifyRootInside } from '../common/safe-path';
import { getUserHome } from '../config/paths';
import { I18nService } from '../i18n/i18n.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { McpService } from '../mcp/mcp.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ResolvedSkill } from '../skills/skills.service';
import { SkillsService } from '../skills/skills.service';
import { QuotaService } from '../usage/quota.service';
import { UsageService } from '../usage/usage.service';
import { normalizeProviderUsage, selectionSnapshot } from '../usage/usage-utils';
import { ChatGateway } from './chat.gateway';
import { applyTraceEvent, createTurnTrace } from './trace';
import { diffWorkspaceSnapshots, snapshotWorkspace } from './workspace-snapshot';

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: AgentGateway,
    private readonly skills: SkillsService,
    private readonly knowledge: KnowledgeService,
    private readonly mcp: McpService,
    private readonly i18n: I18nService,
    private readonly gateway: ChatGateway,
    private readonly usage: UsageService,
    private readonly quota: QuotaService,
  ) {}

  async *stream(
    dto: ChatRequest,
    userId: string,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent> {
    const agent = await this.prisma.agent.findUnique({
      where: { id: dto.agentId },
    });
    if (!agent || !agent.enabled) {
      yield {
        type: 'error',
        message: this.i18n.t('agent.notFoundOrDisabled'),
      };
      return;
    }

    const turnKey = randomUUID();
    try {
      await this.quota.reserveTurn(userId, turnKey);
    } catch (err) {
      yield {
        type: 'error',
        message: err instanceof Error ? err.message : this.i18n.t('usage.reservationFailed'),
      };
      return;
    }

    let conversation: Awaited<ReturnType<ChatService['ensureConversation']>> | undefined;
    let usageSelection: ReturnType<typeof selectionSnapshot> = null;
    let trace: ReturnType<typeof createTurnTrace> | undefined;
    let finalStatus: 'completed' | 'failed' | 'aborted' = 'failed';
    let assistantMessageId: string | undefined;
    try {
      conversation = await this.ensureConversation(userId, dto);
      const priorAssistantCount = await this.prisma.message.count({
        where: { conversationId: conversation.id, role: 'assistant' },
      });

      // Identity and paths come from the server, never from agent config. The
      // user home is the sandbox mount root; a workspace must live inside it.
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { isAdmin: true },
      });
      const isAdmin = user?.isAdmin === true;
      let userHome: string;
      try {
        await mkdir(getUserHome(userId), { recursive: true, mode: 0o700 });
        userHome = await canonicalUserHome(userId);
      } catch (err) {
        yield {
          type: 'error',
          message: this.i18n.t('chat.homeUnavailable', {
            message: err instanceof Error ? err.message : String(err),
          }),
        };
        return;
      }
      let workspacePath: string | undefined;
      if (conversation.workspace?.path) {
        try {
          workspacePath = await verifyRootInside(userId, conversation.workspace.path);
        } catch {
          yield { type: 'error', message: this.i18n.t('chat.workspaceDenied') };
          return;
        }
      }
      const cwd = workspacePath ?? userHome;

      const { permission, clamped } = clampPermission(dto.permission, {
        isAdmin,
        max: maxPermissionFromEnv(),
      });
      if (clamped) {
        console.warn(
          `[chat] permission clamped for user ${userId}: ${dto.permission} -> ${permission}`,
        );
      }

      const filesBefore = workspacePath === undefined
        ? null
        : await snapshotWorkspace(workspacePath).catch(() => null);
      await this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: 'user',
          content: dto.message,
        },
      });

      const model = await this.resolveModel(dto.model);
      usageSelection = selectionSnapshot(model);
      if (!usageSelection && agent.adapter === 'acp') {
        const parsedAcp = parseAcpModelSelection(dto.model);
        const acpModelId = parsedAcp?.modelId || agent.slug;
        usageSelection = {
          providerKey: `acp:${agent.slug}`,
          providerName: agent.name,
          modelId: acpModelId,
          modelName: acpModelId,
        };
      }

      let skills: ResolvedSkill[] = [];
      try {
        skills = await this.skills.resolveForTurn(
          userId,
          agent.id,
          dto.skillIds ?? [],
          dto.excludedSkillIds ?? [],
        );
      } catch (err) {
        console.warn(
          '[chat] failed to resolve skills:',
          err instanceof Error ? err.message : String(err),
        );
      }

      let mcpServers: AgentRunContext['mcpServers'] = [];
      try {
        mcpServers = await this.mcp.resolveForTurn(userId);
      } catch (err) {
        console.warn(
          '[chat] failed to resolve MCP servers:',
          err instanceof Error ? err.message : String(err),
        );
      }

      trace = createTurnTrace(Date.now());
      if (skills.length > 0) {
        trace.skills = skills.map((skill) => ({ id: skill.id, name: skill.name }));
      }

      let knowledge: AgentRunContext['knowledge'];
      try {
        const bases = await this.knowledge.resolveForTurn(
          userId,
          agent.id,
          dto.knowledgeBaseIds ?? [],
          dto.excludedKnowledgeBaseIds ?? [],
        );
        if (bases.length > 0) {
          const knowledgeBaseIds = bases.map((base) => base.id);
          const started = { type: 'knowledge-retrieval' as const, status: 'started' as const, knowledgeBaseIds };
          yield started;
          this.gateway.emit(conversation.id, started);
          const result = await this.knowledge.search(
            userId,
            knowledgeBaseIds,
            dto.message,
            signal,
          );
          knowledge = { retrievalAttempted: true, evidence: result.citations };
          trace.knowledge = {
            knowledgeBaseIds,
            citations: result.citations,
            durationMs: result.durationMs,
            model: result.model,
            toolRounds: result.toolRounds,
            usage: result.usage,
          };
          const completed = {
            type: 'knowledge-retrieval' as const,
            status: 'completed' as const,
            knowledgeBaseIds,
            citationCount: result.citations.length,
            durationMs: result.durationMs,
            message: result.citations.length === 0 ? 'noEvidence' : undefined,
          };
          yield completed;
          this.gateway.emit(conversation.id, completed);
          yield { type: 'citations', citations: result.citations };
          this.gateway.emit(conversation.id, { type: 'citations', citations: result.citations });
        }
      } catch (err) {
        if (signal?.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        const failed = { type: 'knowledge-retrieval' as const, status: 'failed' as const, message };
        yield failed;
        this.gateway.emit(conversation.id, failed);
        yield { type: 'error', message };
        return;
      }

      let config: Record<string, unknown> = {};
      try {
        config = JSON.parse(agent.config) as Record<string, unknown>;
      } catch {
        config = {};
      }
      config = sanitizeAgentConfig(agent.adapter, config);

      const context: AgentRunContext = {
        agentId: agent.id,
        agentSlug: agent.slug,
        conversationId: conversation.id,
        message: dto.message,
        history: dto.history ?? [],
        config,
        model,
        requestedModel: dto.model,
        permission,
        skills: skills.map((skill) => ({ ...skill })),
        knowledge,
        mcpServers,
        userId,
        isAdmin,
        userHome,
        cwd,
        workspacePath,
        signal,
      };

      yield {
        type: 'meta',
        conversationId: conversation.id,
        agentId: agent.id,
        turnId: turnKey,
        permission,
      };
      this.gateway.emit(conversation.id, {
        type: 'status',
        status: 'started',
        conversationId: conversation.id,
        agentId: agent.id,
      });

      if (agent.adapter !== 'acp') {
        // Switching away from an ACP provider to Pi/CLI disposes any idle ACP subprocess.
        acpSessionPool.dispose(conversation.id);
      }

      const stream = this.agents.run(
        { id: agent.id, slug: agent.slug, adapter: agent.adapter, config },
        context,
      );
      let buffer = '';
      for await (const event of stream) {
        if (signal?.aborted) break;
        // Fold every event into the turn trace. `done` only finishes the trace
        // here; the persisted message id is attached when the stream ends.
        trace = applyTraceEvent(trace, event, Date.now());

        if (event.type === 'done') continue;

        if (event.type === 'text-delta') {
          buffer += event.delta;
        } else if (event.type === 'error') {
          finalStatus = 'failed';
          yield event;
          this.gateway.emit(conversation.id, {
            type: 'status',
            status: 'failed',
            conversationId: conversation.id,
            agentId: agent.id,
          });
          return;
        } else if (event.type === 'usage') {
          await this.usage.recordTurnUsage({
            turnKey,
            userId,
            conversationId: conversation.id,
            status: 'running',
            selection: usageSelection,
            usage: event.usage,
          }).catch((error: unknown) => {
            console.warn('[usage] failed to persist running usage:', error);
          });
        }

        // Forward everything else (reasoning-delta, tool-call, tool-result,
        // text-delta) to the SSE consumer as it happens.
        yield event;
        if (event.type === 'text-delta') {
          this.gateway.emit(conversation.id, event);
        }
      }

      // Defensive: adapters normally end with `done`, but never persist an
      // unfinished trace if one does not.
      if (trace.finishedAt === undefined) {
        trace = applyTraceEvent(
          trace,
          { type: 'done', messageId: '' },
          Date.now(),
        );
      }

      if (workspacePath !== undefined && filesBefore !== null) {
        const filesAfter = await snapshotWorkspace(workspacePath).catch(() => null);
        if (filesAfter !== null) {
          const changes = diffWorkspaceSnapshots(filesBefore, filesAfter);
          if (changes.length > 0) trace.files = changes;
        }
      }
      const message = await this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          role: 'assistant',
          content: buffer,
          trace: JSON.stringify(trace),
        },
      });
      assistantMessageId = message.id;
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { updatedAt: new Date() },
      });
      // The first answer is complete: derive a concise title from the actual
      // conversation content. Await it so the client's post-stream refresh sees
      // the new title; the placeholder is kept if the title model fails.
      if (priorAssistantCount === 0 && buffer.trim() !== '') {
        await this.generateConversationTitle(
          conversation.id,
          userId,
          dto.message,
          buffer,
          dto.model,
        );
      }
      finalStatus = signal?.aborted === true ? 'aborted' : 'completed';
      yield { type: 'done', messageId: message.id, trace };
      this.gateway.emit(conversation.id, {
        type: 'status',
        status: 'completed',
        conversationId: conversation.id,
        agentId: agent.id,
      });
    } catch (err) {
      finalStatus = signal?.aborted === true ? 'aborted' : 'failed';
      const message = err instanceof Error ? err.message : String(err);
      yield { type: 'error', message };
      if (conversation !== undefined) {
        this.gateway.emit(conversation.id, {
          type: 'status',
          status: 'failed',
          conversationId: conversation.id,
          agentId: agent.id,
        });
      }
    } finally {
      if (conversation !== undefined && trace !== undefined) {
        await this.usage.recordTurnUsage({
          turnKey,
          userId,
          conversationId: conversation.id,
          assistantMessageId,
          status: finalStatus,
          selection: usageSelection,
          usage: trace.usage,
        }).catch((error: unknown) => {
          console.warn('[usage] failed to persist final usage:', error);
        });
      }
      await this.quota.releaseTurn(userId, turnKey).catch((error: unknown) => {
        console.warn('[usage] failed to release reservation:', error);
      });
    }
  }

  /** Placeholder titles assigned before the first answer exists. */
  private isPlaceholderTitle(title: string): boolean {
    const normalized = title.trim().toLowerCase();
    return (
      normalized === this.i18n.t('common.newChat').trim().toLowerCase() ||
      normalized === '新会话' ||
      normalized === 'new chat'
    );
  }

  /** Resolve the provider/model used for the title request. */
  private async resolveTitleSelection(
    selection?: string,
  ): Promise<AgentModelSelection | undefined> {
    const selected = await this.resolveModel(selection);
    if (selected !== undefined) return selected;

    const provider = await this.prisma.modelProvider.findFirst({
      where: { enabled: true, baseUrl: { not: '' }, apiKey: { not: '' } },
      orderBy: { key: 'asc' },
    });
    if (!provider) return undefined;

    let models: ModelDefinition[] = [];
    try {
      models = JSON.parse(provider.models) as ModelDefinition[];
    } catch {
      models = [];
    }
    const modelId = provider.model || models[0]?.id || models[0]?.name || '';
    if (modelId === '') return undefined;
    return {
      providerKey: provider.key,
      modelId,
      name: provider.name || provider.key,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      protocol: provider.protocol,
      models,
    };
  }

  /** Ask the configured provider for one short conversation title. */
  private async requestTitle(
    selection: AgentModelSelection,
    prompt: string,
  ): Promise<{ title: string; usage?: Partial<TokenUsage> }> {
    const base = selection.baseUrl.replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const json = async (response: Response): Promise<unknown> =>
        response.json().catch(() => undefined);

      if (selection.protocol === 'anthropic-messages') {
        const response = await fetch(`${base}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'anthropic-version': '2023-06-01',
            'x-api-key': selection.apiKey,
          },
          body: JSON.stringify({
            model: selection.modelId,
            max_tokens: 512,
            system: 'You write extremely concise conversation titles.',
            messages: [{ role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`title request failed (${response.status})`);
        const payload = (await json(response)) as {
          content?: Array<{ type?: string; text?: string }>;
          usage?: unknown;
        };
        return {
          title: (payload.content ?? [])
            .filter((part) => part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text ?? '')
            .join(' '),
          usage: normalizeProviderUsage(selection.protocol, payload.usage),
        };
      }

      if (selection.protocol === 'openai-responses') {
        const response = await fetch(`${base}/responses`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${selection.apiKey}`,
          },
          body: JSON.stringify({
            model: selection.modelId,
            instructions: 'You write extremely concise conversation titles.',
            input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
            max_output_tokens: 512,
          }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`title request failed (${response.status})`);
        const payload = (await json(response)) as {
          output_text?: unknown;
          output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
          usage?: unknown;
        };
        const title = typeof payload.output_text === 'string'
          ? payload.output_text
          : (payload.output ?? [])
            .flatMap((item) => item.content ?? [])
            .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
            .map((part) => part.text ?? '')
            .join(' ');
        return { title, usage: normalizeProviderUsage(selection.protocol, payload.usage) };
      }

      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${selection.apiKey}`,
        },
        body: JSON.stringify({
          model: selection.modelId,
          messages: [
            {
              role: 'system',
              content: 'You write extremely concise conversation titles.',
            },
            { role: 'user', content: prompt },
          ],
          max_tokens: 512,
          temperature: 0.2,
          stream: false,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`title request failed (${response.status})`);
      const payload = (await json(response)) as {
        choices?: Array<{ message?: { content?: unknown } }>;
        usage?: unknown;
      };
      const content = payload.choices?.[0]?.message?.content;
      const title = typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
            .map((part) =>
              typeof part === 'string'
                ? part
                : typeof part === 'object' && part !== null && 'text' in part
                  ? String((part as { text?: unknown }).text ?? '')
                  : '',
            )
            .join(' ')
          : '';
      return { title, usage: normalizeProviderUsage(selection.protocol, payload.usage) };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Summarize the first turn into a title and replace the placeholder. */
  private async generateConversationTitle(
    conversationId: string,
    userId: string,
    userMessage: string,
    assistantMessage: string,
    selection?: string,
  ): Promise<void> {
    try {
      const conversation = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { title: true },
      });
      if (!conversation || !this.isPlaceholderTitle(conversation.title)) return;

      const selected = await this.resolveTitleSelection(selection);
      if (!selected) return;

      const question = userMessage
        .replace(/<file\b[^>]*\/>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 3000);
      const answer = assistantMessage.replace(/\s+/g, ' ').trim().slice(0, 3000);
      const prompt =
        'Create a short conversation title from the question and answer below. ' +
        'Use the same language as the question. Keep it to at most 20 Chinese characters ' +
        'or 8 English words. Return ONLY the title, without quotes, markdown, or ending punctuation.\n\n' +
        `Question: ${question}\n\nAnswer: ${answer}`;

      const result = await this.requestTitle(selected, prompt);
      const usageSelection = selectionSnapshot(selected);
      if (usageSelection !== null) {
        await this.usage.recordTitleUsage({
          conversationId,
          userId,
          selection: usageSelection,
          usage: result.usage,
        }).catch((error: unknown) => {
          console.warn('[usage] failed to persist title usage:', error);
        });
      }
      let title = result.title
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/^[\s"'“”‘’#*\-]+|[\s"'“”‘’#*。.!！?？:：;；]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40);
      if (title === '') {
        // Reasoning-only responses can leave the content empty; fall back to a
        // trimmed question instead of leaving the placeholder forever.
        title = question
          .replace(/[。.!！?？].*$/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 20);
      }
      if (title === '') return;

      await this.prisma.conversation.updateMany({
        where: { id: conversationId, title: conversation.title },
        data: { title },
      });
    } catch (error) {
      // Title generation is best-effort; never fail the answer stream for it.
      console.warn(
        '[chat] failed to generate conversation title:',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async ensureConversation(userId: string, dto: ChatRequest) {
    const include = {
      workspace: { select: { id: true, name: true, path: true } },
    } as const;

    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId },
        include,
      });
      // An existing conversation keeps its workspace (if any).
      if (existing) return existing;
    }

    // Only a workspace that belongs to the user may be attached on creation.
    let workspaceId: string | null = null;
    if (dto.workspaceId) {
      const workspace = await this.prisma.workspace.findFirst({
        where: { id: dto.workspaceId, userId },
        select: { id: true },
      });
      workspaceId = workspace?.id ?? null;
    }

    return this.prisma.conversation.create({
      data: {
        userId,
        agentId: dto.agentId,
        workspaceId,
        title:
          dto.message
            .replace(/<file\b[^>]*\/>/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 60) || this.i18n.t('common.newChat'),
      },
      include,
    });
  }

  /**
   * Resolves a `providerKey/modelId` selection against the system-wide
   * provider configuration. Returns undefined (agent default model) when
   * the selection is absent, malformed, or no longer configured.
   */
  private async resolveModel(
    selection?: string,
  ): Promise<AgentModelSelection | undefined> {
    if (!selection) return undefined;
    const slash = selection.indexOf('/');
    if (slash <= 0) return undefined;
    const providerKey = selection.slice(0, slash);
    const modelId = selection.slice(slash + 1);
    if (!modelId) return undefined;

    const provider = await this.prisma.modelProvider.findFirst({
      where: { key: providerKey },
    });
    if (!provider || !provider.enabled || !provider.baseUrl || !provider.apiKey) {
      return undefined;
    }

    let models: ModelDefinition[] = [];
    try {
      models = JSON.parse(provider.models) as ModelDefinition[];
    } catch {
      models = [];
    }
    if (
      models.length > 0 &&
      !models.some((model) => model.id === modelId || model.name === modelId)
    ) {
      return undefined;
    }

    return {
      providerKey,
      modelId,
      name: provider.name || providerKey,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      protocol: provider.protocol,
      models,
    };
  }
}
