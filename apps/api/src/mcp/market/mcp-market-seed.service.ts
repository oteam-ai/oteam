import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PrismaService } from '../../prisma/prisma.service';

interface CategoryRow {
  id: number;
  name_zh: string;
  name_en: string;
  sort_order: number;
  mcp_count: number;
}

interface ServerRow {
  id: number;
  name: string;
  name_key: string;
  repo: string;
  url: string;
  description: string;
  description_zh: string;
  stars: number;
  transport: string;
  command: string;
  args: string;
  remote_url: string;
  fields: string;
  avatar_url: string;
  sources: string;
  alternate_repos: string;
  alternate_urls: string;
  updated_at: string;
  is_official: number;
  is_archived: number;
  tags: string;
  category_ids: string;
}

function resolveSeedPath(): string | null {
  const candidates = [
    join(process.cwd(), 'resources', 'mcp-market.db'),
    join(__dirname, '..', '..', 'resources', 'mcp-market.db'),
    join(__dirname, '..', '..', '..', 'resources', 'mcp-market.db'),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/**
 * Syncs the read-only MCP market catalog from the bundled SQLite snapshot.
 * The catalog tables are not user-editable, so every boot refreshes them to
 * pick up new entries and README-derived launch defaults.
 */
@Injectable()
export class McpMarketSeedService implements OnModuleInit {
  private readonly logger = new Logger(McpMarketSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    const path = resolveSeedPath();
    if (path === null) {
      this.logger.warn('MCP market seed database not found; keeping existing catalog');
      return;
    }

    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const categories = db
        .prepare('SELECT id, name_zh, name_en, sort_order, mcp_count FROM mcp_categories ORDER BY id')
        .all() as unknown as CategoryRow[];
      const servers = db
        .prepare(`
          SELECT id, name, name_key, repo, url, description, description_zh, stars,
                 transport, command, args, remote_url, fields, avatar_url, sources,
                 alternate_repos, alternate_urls, updated_at, is_official, is_archived,
                 tags, category_ids
          FROM mcp_servers ORDER BY id
        `)
        .all() as unknown as ServerRow[];

      await this.prisma.$transaction(async (tx) => {
        for (const row of categories) {
          const data = {
            id: row.id,
            nameZh: row.name_zh,
            nameEn: row.name_en,
            sortOrder: row.sort_order,
            mcpCount: row.mcp_count,
          };
          await tx.mcpMarketCategory.upsert({
            where: { id: row.id },
            create: data,
            update: data,
          });
        }
        await tx.mcpMarketServer.deleteMany();
        await tx.mcpMarketServer.createMany({
          data: servers.map((row) => ({
            id: row.id,
            name: row.name,
            nameKey: row.name_key,
            repo: row.repo,
            url: row.url,
            description: row.description,
            descriptionZh: row.description_zh,
            stars: row.stars,
            transport: row.transport,
            command: row.command,
            args: row.args,
            remoteUrl: row.remote_url,
            fields: row.fields,
            avatarUrl: row.avatar_url,
            sources: row.sources,
            alternateRepos: row.alternate_repos,
            alternateUrls: row.alternate_urls,
            updatedAt: row.updated_at,
            isOfficial: row.is_official,
            isArchived: row.is_archived,
            tags: row.tags,
            categoryIds: row.category_ids,
          })),
        });
      });

      this.logger.log(
        `Synced MCP market: ${categories.length} categories, ${servers.length} servers`,
      );
    } finally {
      db.close();
    }
  }
}
