import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DATABASE_FILENAME = 'oteam.db';

/**
 * Data home directory. Override with OTEAM_HOME; defaults to ~/.oteam
 * (on Windows: %USERPROFILE%\.oteam) via os.homedir().
 */
export function resolveOteamHome(): string {
  const home = process.env.OTEAM_HOME ?? join(homedir(), '.oteam');
  process.env.OTEAM_HOME = home;
  return home;
}

/** The resolved data home (`OTEAM_HOME`, default ~/.oteam). */
export function getOteamHome(): string {
  return resolveOteamHome();
}

/** Per-user home directory: `$OTEAM_HOME/<userId>`. */
export function getUserHome(userId: string): string {
  return join(getOteamHome(), userId);
}

/**
 * Per-user skill store root: `$OTEAM_USER_HOME/.skills`, the user home being
 * `$OTEAM_HOME/<userId>`. Each skill owns `<root>/<slug>/` holding SKILL.md
 * plus the installed package files.
 */
export function getSkillsHome(userId: string): string {
  return join(getUserHome(userId), '.skills');
}

/** Legacy skill root (`$OTEAM_HOME/skills`), read only by the startup migration. */
export function getLegacySkillsHome(): string {
  return join(getOteamHome(), 'skills');
}

/**
 * Private runtime state (models.json with provider keys, Pi agent dir, sandbox
 * assets). Never mounted into agent sandboxes. Override with OTEAM_RUNTIME_DIR.
 */
export function getRuntimeDir(): string {
  return process.env.OTEAM_RUNTIME_DIR ?? join(getOteamHome(), '.runtime');
}

export function getModelsRuntimeDir(): string {
  return join(getRuntimeDir(), 'models');
}

export function getPiAgentDir(): string {
  return join(getRuntimeDir(), 'pi-agent');
}

export function getSandboxRuntimeDir(): string {
  return join(getRuntimeDir(), 'sandbox');
}

/**
 * Prisma reads DATABASE_URL when the client is constructed, i.e. before the
 * Nest container wires providers. Default it to $OTEAM_HOME/oteam.db early
 * in bootstrap; an explicitly provided DATABASE_URL wins (Prisma CLI use).
 */
export function ensureDatabaseUrl(): string {
  const home = resolveOteamHome();
  mkdirSync(home, { recursive: true });
  const url =
    process.env.DATABASE_URL ??
    `file:${join(home, DATABASE_FILENAME).replace(/\\/g, '/')}`;
  process.env.DATABASE_URL = url;
  return url;
}
