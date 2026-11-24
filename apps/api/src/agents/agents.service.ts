import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { I18nService } from '../i18n/i18n.service';
import type { MessageKey } from '../i18n/messages';
import { PrismaService } from '../prisma/prisma.service';
import { hasAllowedCliCommand, sanitizeAgentConfig } from './agent-config';
import { cliAgentsAllowed } from './adapters/cli.adapter';
import { CreateAgentDto } from './dto';

export interface AgentDto {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  adapter: string;
  config: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

type AgentRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  adapter: string;
  config: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const DEFAULT_AGENTS = [
  {
    slug: 'codex',
    name: 'Codex',
    description: 'OpenAI Codex CLI coding agent.',
    adapter: 'cli',
    config: { command: 'codex', args: ['--json'] },
  },
  {
    slug: 'opencode',
    name: 'OpenCode',
    description: 'OpenCode CLI coding agent.',
    adapter: 'cli',
    config: { command: 'opencode' },
  },
  {
    slug: 'pi',
    name: 'Pi',
    description: 'Pi coding agent via the @earendil-works/pi-coding-agent SDK.',
    adapter: 'pi',
    config: { thinkingLevel: 'medium' },
  },
];

const AGENT_DESC_KEYS: Record<string, MessageKey> = {
  codex: 'agent.desc.codex',
  opencode: 'agent.desc.opencode',
  pi: 'agent.desc.pi',
};

@Injectable()
export class AgentsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly i18n: I18nService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.seedDefaults();
  }

  async list(): Promise<AgentDto[]> {
    const agents = await this.prisma.agent.findMany({ orderBy: { name: 'asc' } });
    return agents.map((agent) => this.toDto(agent));
  }

  async findById(id: string): Promise<AgentDto> {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException(this.i18n.t('agent.notFound'));
    return this.toDto(agent);
  }

  async create(dto: CreateAgentDto): Promise<AgentDto> {
    if (dto.adapter === 'cli') {
      if (!cliAgentsAllowed()) {
        throw new BadRequestException(this.i18n.t('agent.cliDisabled'));
      }
      if (!hasAllowedCliCommand(dto.config ?? {})) {
        throw new BadRequestException(
          this.i18n.t('cli.commandNotAllowed', {
            command: String((dto.config ?? {}).command ?? ''),
          }),
        );
      }
    }
    const config = sanitizeAgentConfig(dto.adapter, dto.config ?? {});
    const agent = await this.prisma.agent.create({
      data: {
        slug: dto.slug,
        name: dto.name,
        description: dto.description ?? null,
        adapter: dto.adapter,
        config: JSON.stringify(config),
        enabled: dto.enabled ?? true,
      },
    });
    return this.toDto(agent);
  }

  async seedDefaults(): Promise<void> {
    await this.prisma.agent.deleteMany({ where: { slug: 'echo' } });
    const cliAllowed = cliAgentsAllowed();
    for (const def of DEFAULT_AGENTS) {
      const enabled = def.adapter !== 'cli' || cliAllowed;
      const existing = await this.prisma.agent.findUnique({
        where: { slug: def.slug },
      });
      if (!existing) {
        await this.prisma.agent.create({
          data: { ...def, config: JSON.stringify(def.config), enabled },
        });
      } else if (def.slug === 'pi' && existing.adapter === 'cli') {
        // Migrate the placeholder CLI entry to the native SDK adapter.
        await this.prisma.agent.update({
          where: { slug: def.slug },
          data: {
            adapter: def.adapter,
            description: def.description,
            config: JSON.stringify(def.config),
          },
        });
      }
    }
    if (!cliAllowed) {
      const disabled = await this.prisma.agent.updateMany({
        where: { adapter: 'cli', enabled: true },
        data: { enabled: false },
      });
      if (disabled.count > 0) {
        console.warn(
          `[security] disabled ${disabled.count} CLI agent(s): OTEAM_ALLOW_CLI_AGENTS is not 1`,
        );
      }
    }
  }

  private toDto(agent: AgentRow): AgentDto {
    let config: Record<string, unknown> = {};
    try {
      config = JSON.parse(agent.config) as Record<string, unknown>;
    } catch {
      config = {};
    }
    return {
      id: agent.id,
      slug: agent.slug,
      name: agent.name,
      description: this.localizeDescription(agent.slug, agent.description),
      adapter: agent.adapter,
      config,
      enabled: agent.enabled,
      createdAt: agent.createdAt.toISOString(),
      updatedAt: agent.updatedAt.toISOString(),
    };
  }

  private localizeDescription(
    slug: string,
    fallback: string | null,
  ): string | null {
    const key = AGENT_DESC_KEYS[slug];
    if (!key) return fallback;
    return this.i18n.t(key);
  }
}
