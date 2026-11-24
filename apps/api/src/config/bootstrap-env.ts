/**
 * Startup security bootstrap: restrictive umask, private data/runtime
 * directories, database file permissions, and cleanup of legacy provider-key
 * files that older versions wrote to the shared /tmp.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DATABASE_FILENAME,
  getModelsRuntimeDir,
  getOteamHome,
  getPiAgentDir,
  getRuntimeDir,
  getSandboxRuntimeDir,
} from './paths';

function ensurePrivateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch (err) {
    console.warn(`[security] could not chmod ${dir}: ${String(err)}`);
  }
}

function cleanupLegacyModelsFiles(): void {
  let entries: string[];
  try {
    entries = readdirSync(tmpdir());
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!/^oteam-models-[0-9a-f]+\.json$/.test(entry)) continue;
    const full = join(tmpdir(), entry);
    try {
      rmSync(full, { force: true });
      console.warn(`[security] removed legacy provider-key file ${full}`);
    } catch (err) {
      console.warn(`[security] could not remove ${full}: ${String(err)}`);
    }
  }
}

export function bootstrapSecurity(): void {
  process.umask(0o077);

  const home = getOteamHome();
  ensurePrivateDir(home);
  ensurePrivateDir(getRuntimeDir());
  ensurePrivateDir(getModelsRuntimeDir());
  ensurePrivateDir(getPiAgentDir());
  ensurePrivateDir(getSandboxRuntimeDir());

  const dbPath = join(home, DATABASE_FILENAME);
  if (existsSync(dbPath)) {
    try {
      chmodSync(dbPath, 0o600);
    } catch (err) {
      console.warn(`[security] could not chmod ${dbPath}: ${String(err)}`);
    }
  }

  cleanupLegacyModelsFiles();
  console.log(`[security] OTEAM_HOME=${home} (0700), runtime=${getRuntimeDir()}`);
}