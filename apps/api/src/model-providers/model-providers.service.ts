import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { UpdateModelProviderDto } from './dto';

interface ModelProviderRow {
  key: string;
  name: string;
  custom: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  updatedAt: Date;
}

export interface PublicModelProvider {
  key: string;
  name: string;
  custom: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  updatedAt: string;
}

@Injectable()
export class ModelProvidersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PublicModelProvider[]> {
    const rows = await this.prisma.modelProvider.findMany({
      where: { userId },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => this.toPublic(row));
  }

  async update(
    userId: string,
    key: string,
    dto: UpdateModelProviderDto,
  ): Promise<PublicModelProvider> {
    const data: {
      name?: string;
      custom?: boolean;
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      enabled?: boolean;
    } = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.custom !== undefined) data.custom = dto.custom;
    if (dto.baseUrl !== undefined) data.baseUrl = dto.baseUrl;
    if (dto.apiKey !== undefined) data.apiKey = dto.apiKey;
    if (dto.model !== undefined) data.model = dto.model;
    if (dto.enabled !== undefined) data.enabled = dto.enabled;

    const row = await this.prisma.modelProvider.upsert({
      where: { userId_key: { userId, key } },
      update: data,
      create: { userId, key, ...data },
    });
    return this.toPublic(row);
  }

  async remove(userId: string, key: string): Promise<void> {
    await this.prisma.modelProvider.deleteMany({ where: { userId, key } });
  }

  private toPublic(row: ModelProviderRow): PublicModelProvider {
    return {
      key: row.key,
      name: row.name,
      custom: row.custom,
      baseUrl: row.baseUrl,
      apiKey: row.apiKey,
      model: row.model,
      enabled: row.enabled,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
