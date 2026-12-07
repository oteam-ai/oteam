import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { McpServer as McpServerRow } from '@prisma/client';
import type {
  McpMarketCategoryListResponse,
  McpMarketEntry,
  McpMarketListResponse,
  McpScope,
  McpServerView,
  McpTeamServerView,
  McpToolInfo,
  McpToolPolicyEntry,
  McpTransport,
  TeamInstaller,
} from '@oteam/shared';
import type { AgentMcpServerRef } from '../agents/adapters/agent-adapter';
import type { RequestUser } from '../auth/current-user.decorator';
import { I18nService } from '../i18n/i18n.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateMcpServerDto, UpdateMcpServerDto } from './dto';
import {
  MCP_CATALOG,
  MCP_CATEGORIES,
  type CatalogMcp,
} from './market/mcp-market.catalog';

const NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HEADER_KEY_PATTERN = /^[A-Za-z0-9-]+$/;

@Injectable()
export class McpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async list(viewer: RequestUser): Promise<McpServerView[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: { OR: [{ scope: 'global' }, { ownerId: viewer.id }] },
      orderBy: [{ scope: 'asc' }, { name: 'asc' }],
    });
    return rows.map((row) => this.toView(row, viewer));
  }

  /** The viewer's own private servers ("My MCP" tab). */
  async listMine(viewer: RequestUser): Promise<McpServerView[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: { scope: 'user', ownerId: viewer.id },
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => this.toView(row, viewer));
  }

  /** One server visible to the viewer (any global, or one they own). */
  async getOne(viewer: RequestUser, id: string): Promise<McpServerView> {
    const row = await this.prisma.mcpServer.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(this.i18n.t('mcp.notFound'));
    const visible = row.scope === 'global' || row.ownerId === viewer.id;
    if (!visible) throw new ForbiddenException(this.i18n.t('mcp.forbidden'));
    return this.toView(row, viewer);
  }

  /** Admin-shared global servers ("Team MCP" tab), annotated with my copy. */
  async listTeam(viewer: RequestUser, q?: string): Promise<McpTeamServerView[]> {
    const rows = await this.prisma.mcpServer.findMany({
      where: { scope: 'global' },
      orderBy: { name: 'asc' },
    });
    const names = rows.map((row) => row.name);
    const selfUserIds = [
      ...new Set(
        rows
          .filter((row) => row.enabled && row.enabledFor)
          .map((row) => row.enabledFor as string),
      ),
    ];
    const [mine, installs, selfUsers] = await Promise.all([
      this.prisma.mcpServer.findMany({
        where: { scope: 'user', ownerId: viewer.id },
        select: { id: true, name: true },
      }),
      names.length === 0
        ? Promise.resolve([])
        : this.prisma.mcpServer.findMany({
            where: { scope: 'user', enabled: true, name: { in: names } },
            select: {
              name: true,
              owner: { select: { id: true, name: true, avatar: true } },
            },
          }),
      selfUserIds.length === 0
        ? Promise.resolve([])
        : this.prisma.user.findMany({
            where: { id: { in: selfUserIds } },
            select: { id: true, name: true, avatar: true },
          }),
    ]);
    const userById = new Map(selfUsers.map((user) => [user.id, user]));
    const mineByName = new Map(mine.map((row) => [row.name, row.id]));
    // Members who enabled their private copy, one entry per owner.
    const installersByName = new Map<string, Map<string, TeamInstaller>>();
    for (const install of installs) {
      if (!install.owner) continue;
      const owners = installersByName.get(install.name) ?? new Map<string, TeamInstaller>();
      owners.set(install.owner.id, {
        id: install.owner.id,
        name: install.owner.name,
        avatar: install.owner.avatar,
      });
      installersByName.set(install.name, owners);
    }
    // A creator's own "private enable" lives on the global row, not a copy.
    for (const row of rows) {
      if (!row.enabled || !row.enabledFor) continue;
      const user = userById.get(row.enabledFor);
      if (!user) continue;
      const owners = installersByName.get(row.name) ?? new Map<string, TeamInstaller>();
      owners.set(user.id, { id: user.id, name: user.name, avatar: user.avatar });
      installersByName.set(row.name, owners);
    }
    const query = (q ?? '').trim().toLowerCase();
    return rows
      .map((row) => {
        const installers = [...(installersByName.get(row.name)?.values() ?? [])];
        return {
          ...this.toView(row, viewer),
          myServerId: mineByName.get(row.name) ?? null,
          installCount: installers.length,
          installers: installers.slice(0, 8),
        };
      })
      .filter(
        (view) =>
          query === '' ||
          view.name.toLowerCase().includes(query) ||
          view.description.toLowerCase().includes(query),
      );
  }

  /**
   * Copy a global server into the viewer's private library so they can
   * customize it. Secret values (env/headers) are never copied — the user
   * supplies their own credentials — and the copy starts unverified.
   */
  async installTeam(viewer: RequestUser, id: string): Promise<McpServerView> {
    const row = await this.prisma.mcpServer.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(this.i18n.t('mcp.notFound'));
    if (row.scope !== 'global') {
      throw new BadRequestException(this.i18n.t('mcp.notGlobal'));
    }
    await this.assertNameFree('user', viewer.id, row.name);
    const created = await this.prisma.mcpServer.create({
      data: {
        scope: 'user',
        ownerId: viewer.id,
        name: row.name,
        description: row.description,
        transport: row.transport,
        command: row.command,
        args: row.args,
        env: '{}',
        url: row.url,
        headers: '{}',
        enabled: false,
      },
    });
    return this.toView(created, viewer);
  }

  /** Curated popular MCP servers ("MCP market" tab), localized + ranked. */
  async market(
    viewer: RequestUser,
    options: { q?: string; category?: string } = {},
  ): Promise<McpMarketListResponse> {
    const locale = this.i18n.locale();
    const mine = await this.prisma.mcpServer.findMany({
      where: { scope: 'user', ownerId: viewer.id },
      select: { id: true, name: true },
    });
    const mineByName = new Map(mine.map((row) => [row.name, row.id]));
    const query = (options.q ?? '').trim().toLowerCase();
    const category = (options.category ?? '').trim();
    const items = MCP_CATALOG.map((entry) => this.toMarketEntry(entry, locale, mineByName))
      .filter((entry) => category === '' || entry.category === category)
      .filter(
        (entry) =>
          query === '' ||
          entry.name.toLowerCase().includes(query) ||
          entry.description.toLowerCase().includes(query) ||
          entry.serverName.toLowerCase().includes(query) ||
          entry.tags.some((tag) => tag.toLowerCase().includes(query)),
      )
      .sort((a, b) => b.stars - a.stars);
    return { items, total: items.length };
  }

  marketCategories(): McpMarketCategoryListResponse {
    const locale = this.i18n.locale();
    return {
      items: MCP_CATEGORIES.map((category) => ({
        key: category.key,
        name: category.name[locale],
      })),
    };
  }

  private toMarketEntry(
    entry: CatalogMcp,
    locale: 'zh' | 'en',
    mineByName: Map<string, string>,
  ): McpMarketEntry {
    const serverName = entry.id.replace(/-/g, '_');
    return {
      id: entry.id,
      name: entry.name[locale],
      serverName,
      description: entry.description[locale],
      category: entry.category,
      transport: entry.transport,
      command: entry.command,
      args: entry.args,
      url: entry.url,
      fields: entry.fields.map((field) => ({
        key: field.key,
        label: field.label[locale],
        hint: field.hint[locale],
        placeholder: field.placeholder,
        in: field.in,
        required: field.required,
        secret: field.secret,
      })),
      stars: entry.stars,
      homepage: entry.homepage,
      tags: entry.tags,
      myServerId: mineByName.get(serverName) ?? null,
    };
  }

  async create(viewer: RequestUser, dto: CreateMcpServerDto): Promise<McpServerView> {
    const scope: McpScope = dto.scope ?? 'user';
    const privateEnable = dto.privateEnable === true;
    const enabled = dto.enabled ?? false;
    // Team-wide enable of a shared server is an admin action; private use is not.
    if (scope === 'global' && enabled && !privateEnable && !viewer.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    const name = this.normalizeName(dto.name);
    const ownerId = viewer.id;
    await this.assertNameFree(scope, ownerId, name);

    const config = this.validateConfig(
      dto.transport,
      {
        command: dto.command ?? '',
        args: dto.args ?? [],
        env: this.toStringRecord(dto.env, 'env'),
        url: dto.url ?? '',
        headers: this.toStringRecord(dto.headers, 'headers'),
      },
    );
    const row = await this.prisma.mcpServer.create({
      data: {
        scope,
        ownerId,
        name,
        description: dto.description ?? '',
        transport: dto.transport,
        command: config.command,
        args: JSON.stringify(config.args),
        env: JSON.stringify(config.env),
        url: config.url,
        headers: JSON.stringify(config.headers),
        enabled,
        enabledFor: scope === 'global' && privateEnable ? viewer.id : null,
      },
    });
    return this.toView(row, viewer);
  }

  async update(
    viewer: RequestUser,
    id: string,
    dto: UpdateMcpServerDto,
  ): Promise<McpServerView> {
    const row = await this.requireManageable(viewer, id);
    const data: Record<string, unknown> = {};
    const nextScope: McpScope = dto.scope ?? (row.scope as McpScope);
    if (nextScope !== row.scope) {
      if (row.scope === 'global') {
        throw new BadRequestException(this.i18n.t('mcp.scopeDowngrade'));
      }
      // Private → team: keep the creator as owner and preserve a private enable.
      await this.assertNameFree('global', null, row.name);
      data.scope = 'global';
      data.ownerId = row.ownerId ?? viewer.id;
      if (row.enabled && row.enabledFor === null) data.enabledFor = data.ownerId;
    }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;
    if (dto.privateEnable !== undefined) {
      data.enabledFor = nextScope === 'global' && dto.privateEnable ? viewer.id : null;
    }
    const nextEnabled = dto.enabled ?? row.enabled;
    const nextEnabledFor =
      dto.privateEnable !== undefined
        ? nextScope === 'global' && dto.privateEnable
          ? viewer.id
          : null
        : (data.enabledFor as string | null | undefined) ?? row.enabledFor;
    if (nextScope === 'global' && nextEnabled && nextEnabledFor === null && !viewer.isAdmin) {
      throw new ForbiddenException(this.i18n.t('auth.adminOnly'));
    }
    if (dto.toolPolicy !== undefined) {
      data.toolPolicy = JSON.stringify(this.normalizeToolPolicy(dto.toolPolicy));
    }

    const transport = (dto.transport ?? row.transport) as McpTransport;
    const connectionChanged =
      dto.transport !== undefined ||
      dto.command !== undefined ||
      dto.args !== undefined ||
      dto.env !== undefined ||
      dto.url !== undefined ||
      dto.headers !== undefined;
    if (connectionChanged) {
      const config = this.validateConfig(
        transport,
        {
          command: dto.command ?? row.command,
          args: dto.args ?? this.parseJson<string[]>(row.args, []),
          env: dto.env !== undefined ? this.toStringRecord(dto.env, 'env') : this.parseJson(row.env, {}),
          url: dto.url ?? row.url,
          headers:
            dto.headers !== undefined
              ? this.toStringRecord(dto.headers, 'headers')
              : this.parseJson(row.headers, {}),
        },
      );
      data.transport = transport;
      data.command = config.command;
      data.args = JSON.stringify(config.args);
      data.env = JSON.stringify(config.env);
      data.url = config.url;
      data.headers = JSON.stringify(config.headers);
      // Any connection change invalidates the verified tools snapshot.
      data.verified = false;
      data.toolsCache = '[]';
    }

    const updated = await this.prisma.mcpServer.update({ where: { id }, data });
    return this.toView(updated, viewer);
  }

  async remove(viewer: RequestUser, id: string): Promise<void> {
    await this.requireManageable(viewer, id);
    await this.prisma.mcpServer.delete({ where: { id } });
  }

  async getForTest(viewer: RequestUser, id: string): Promise<McpServerRow> {
    return this.requireManageable(viewer, id);
  }

  async recordTestResult(id: string, tools: McpToolInfo[]): Promise<void> {
    await this.prisma.mcpServer.update({
      where: { id },
      data: { verified: true, toolsCache: JSON.stringify(tools) },
    });
  }

  /**
   * Enabled + verified servers for one turn: admin globals plus the user's
   * own entries; a personal entry shadows a global with the same name.
   */
  async resolveForTurn(userId: string): Promise<AgentMcpServerRef[]> {
    const rows = (
      await this.prisma.mcpServer.findMany({
        where: {
          enabled: true,
          verified: true,
          OR: [{ scope: 'global' }, { ownerId: userId }],
        },
      })
    ).filter(
      (row) => row.scope !== 'global' || row.enabledFor === null || row.enabledFor === userId,
    );
    const byName = new Map<string, McpServerRow>();
    for (const row of rows) {
      const existing = byName.get(row.name);
      if (!existing || (row.scope === 'user' && existing.scope === 'global')) {
        byName.set(row.name, row);
      }
    }
    return [...byName.values()].map((row) => {
      const policy = this.parseJson<Record<string, McpToolPolicyEntry>>(row.toolPolicy, {});
      const tools = this.parseJson<McpToolInfo[]>(row.toolsCache, [])
        .filter((tool) => policy[tool.name]?.enabled !== false)
        .map((tool) => tool.name);
      return {
        name: row.name,
        description: row.description,
        transport: row.transport as McpTransport,
        command: row.command,
        args: this.parseJson<string[]>(row.args, []),
        env: this.parseJson<Record<string, string>>(row.env, {}),
        url: row.url,
        headers: this.parseJson<Record<string, string>>(row.headers, {}),
        tools,
      };
    });
  }

  private async requireManageable(
    viewer: RequestUser,
    id: string,
  ): Promise<McpServerRow> {
    const row = await this.prisma.mcpServer.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(this.i18n.t('mcp.notFound'));
    const allowed = viewer.isAdmin || row.ownerId === viewer.id;
    if (!allowed) throw new ForbiddenException(this.i18n.t('mcp.forbidden'));
    return row;
  }

  private async assertNameFree(
    scope: McpScope,
    ownerId: string | null,
    name: string,
  ): Promise<void> {
    // Global names stay unique across the whole team (creators differ because
    // every row records its caller as owner); user names are per owner.
    const existing = await this.prisma.mcpServer.findFirst({
      where: scope === 'global' ? { scope, name } : { scope, ownerId, name },
    });
    if (existing) {
      throw new BadRequestException(this.i18n.t('mcp.duplicateName', { name }));
    }
  }

  private normalizeName(raw: string): string {
    const name = raw.trim().toLowerCase().replace(/-/g, '_');
    if (!NAME_PATTERN.test(name)) {
      throw new BadRequestException(this.i18n.t('mcp.invalidName'));
    }
    return name;
  }

  private invalidConfig(message: string): BadRequestException {
    return new BadRequestException(this.i18n.t('mcp.invalidConfig', { message }));
  }

  private toStringRecord(
    raw: Record<string, unknown> | undefined,
    kind: 'env' | 'headers',
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw ?? {})) {
      const keyPattern = kind === 'env' ? ENV_KEY_PATTERN : HEADER_KEY_PATTERN;
      if (!keyPattern.test(key)) {
        throw this.invalidConfig(`invalid ${kind} key "${key}"`);
      }
      if (typeof value !== 'string') {
        throw this.invalidConfig(`${kind}["${key}"] must be a string`);
      }
      // pi's default transport resolves `!cmd` / `${VAR}` on the host; oteam
      // only ever passes literals, and rejects the syntax outright.
      if (value.startsWith('!') || value.includes('${')) {
        throw this.invalidConfig(`${kind}["${key}"] must be a literal value`);
      }
      out[key] = value;
    }
    return out;
  }

  private validateConfig(
    transport: McpTransport,
    config: {
      command: string;
      args: string[];
      env: Record<string, string>;
      url: string;
      headers: Record<string, string>;
    },
  ): typeof config {
    if (transport === 'stdio') {
      const command = config.command.trim();
      if (!command) throw this.invalidConfig('stdio transport requires a command');
      if (command.startsWith('~')) {
        throw this.invalidConfig('command must not start with "~"');
      }
      if (config.args.some((arg) => arg.startsWith('!') || arg.includes('${'))) {
        throw this.invalidConfig('args must be literal values');
      }
      return { ...config, command, url: '', headers: {} };
    }
    let url: URL;
    try {
      url = new URL(config.url.trim());
    } catch {
      throw this.invalidConfig('http transport requires a valid URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw this.invalidConfig('only http(s) URLs are supported');
    }
    return { ...config, url: url.toString(), command: '', args: [], env: {} };
  }

  private normalizeToolPolicy(raw: Record<string, unknown>): Record<string, McpToolPolicyEntry> {
    const out: Record<string, McpToolPolicyEntry> = {};
    for (const [name, value] of Object.entries(raw)) {
      if (typeof value === 'object' && value !== null && 'enabled' in value) {
        out[name] = { enabled: (value as { enabled: unknown }).enabled !== false };
      }
    }
    return out;
  }

  private parseJson<T>(raw: string, fallback: T): T {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private toView(row: McpServerRow, viewer: RequestUser): McpServerView {
    const env = this.parseJson<Record<string, string>>(row.env, {});
    const headers = this.parseJson<Record<string, string>>(row.headers, {});
    const canSeeSecrets = viewer.isAdmin || row.ownerId === viewer.id;
    const hasSecrets = Object.keys(env).length > 0 || Object.keys(headers).length > 0;
    return {
      id: row.id,
      scope: row.scope as McpScope,
      ownerId: row.ownerId,
      name: row.name,
      description: row.description,
      transport: row.transport as McpTransport,
      command: row.command,
      args: this.parseJson<string[]>(row.args, []),
      env: canSeeSecrets ? env : {},
      url: row.url,
      headers: canSeeSecrets ? headers : {},
      enabled: row.enabled,
      enabledFor: row.enabledFor,
      toolPolicy: this.parseJson(row.toolPolicy, {}),
      verified: row.verified,
      toolsCache: this.parseJson<McpToolInfo[]>(row.toolsCache, []),
      hasSecrets: hasSecrets && !canSeeSecrets,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}