/**
 * Persisted sandbox backend selection (admin settings). Stored as a 0600 JSON
 * file in the private runtime dir and cached in memory with mtime validation,
 * so every agent turn picks up changes without a service restart.
 */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const SANDBOX_BACKENDS = ['host', 'bwrap', 'docker'] as const;
export type SandboxBackend = (typeof SANDBOX_BACKENDS)[number];

export interface SandboxSettings {
  backend: SandboxBackend;
}

export function isSandboxBackend(value: unknown): value is SandboxBackend {
  return SANDBOX_BACKENDS.includes(value as SandboxBackend);
}

export function sandboxSettingsPath(env: NodeJS.ProcessEnv): string {
  const oteamHome = env.OTEAM_HOME ?? join(homedir(), '.oteam');
  const runtimeDir = env.OTEAM_RUNTIME_DIR ?? join(oteamHome, '.runtime');
  return join(runtimeDir, 'sandbox-settings.json');
}

interface CacheEntry {
  mtimeMs: number;
  size: number;
  settings: SandboxSettings | null;
}

const cache = new Map<string, CacheEntry>();

export function readSandboxSettings(env: NodeJS.ProcessEnv): SandboxSettings | null {
  const path = sandboxSettingsPath(env);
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
  let settings: SandboxSettings | null = null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { backend?: unknown };
    if (isSandboxBackend(parsed.backend)) settings = { backend: parsed.backend };
  } catch {
    settings = null;
  }
  cache.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, settings });
  return settings;
}

export function writeSandboxSettings(
  env: NodeJS.ProcessEnv,
  settings: SandboxSettings,
): void {
  const path = sandboxSettingsPath(env);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600 });
  renameSync(tmp, path);
  const stats = statSync(path);
  cache.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, settings });
}

/** Env overlay applied on top of process.env when resolving each turn's policy. */
export function sandboxSettingsEnvOverlay(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const settings = readSandboxSettings(env);
  return settings ? { OTEAM_SANDBOX_BACKEND: settings.backend } : {};
}

export function clearSandboxSettingsCache(): void {
  cache.clear();
}