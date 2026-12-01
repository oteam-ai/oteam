/**
 * Persisted knowledge runtime settings. Stored as a 0600 JSON file in the
 * private runtime dir and cached in memory with mtime validation, so index
 * concurrency changes apply without a service restart.
 */
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT = 3;
export const KNOWLEDGE_INDEX_CONCURRENCY_MAX = 8;

export interface KnowledgeSettings {
  indexConcurrency: number;
}

export function knowledgeSettingsPath(env: NodeJS.ProcessEnv): string {
  const oteamHome = env.OTEAM_HOME ?? join(homedir(), '.oteam');
  const runtimeDir = env.OTEAM_RUNTIME_DIR ?? join(oteamHome, '.runtime');
  return join(runtimeDir, 'knowledge-settings.json');
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  settings: KnowledgeSettings | null;
}

const cache = new Map<string, CacheEntry>();

export function readKnowledgeSettings(env: NodeJS.ProcessEnv): KnowledgeSettings | null {
  const path = knowledgeSettingsPath(env);
  let stats;
  try {
    stats = statSync(path);
  } catch {
    cache.delete(path);
    return null;
  }
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === stats.mtimeMs && hit.size === stats.size) {
    return hit.settings;
  }
  let settings: KnowledgeSettings | null = null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { indexConcurrency?: unknown };
    const value = parsed.indexConcurrency;
    if (
      typeof value === 'number'
      && Number.isInteger(value)
      && value >= 1
      && value <= KNOWLEDGE_INDEX_CONCURRENCY_MAX
    ) {
      settings = { indexConcurrency: value };
    }
  } catch {
    settings = null;
  }
  cache.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, settings });
  return settings;
}

export function knowledgeIndexConcurrency(env: NodeJS.ProcessEnv): number {
  return readKnowledgeSettings(env)?.indexConcurrency ?? KNOWLEDGE_INDEX_CONCURRENCY_DEFAULT;
}

export function clearKnowledgeSettingsCache(): void {
  cache.clear();
}