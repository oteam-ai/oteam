/**
 * Sanitization for user-supplied agent config. Identity, paths, environment
 * and tool selection are server-controlled; stored config may only carry
 * adapter-specific tuning (e.g. thinkingLevel, CLI command/args).
 */
import { basename } from 'node:path';
import {
  isAcpPresetId,
  normalizeAcpAuthScope,
} from './adapters/acp/acp.presets';

const UNSAFE_KEYS = ['cwd', 'agentDir', 'env', 'tools', 'noTools', 'excludeTools'];

const ALLOWED_CLI_COMMANDS = new Set(['codex', 'opencode']);

/**
 * Valid executable name or absolute path for admin-configured ACP agents:
 * non-empty, no whitespace or shell metacharacters, no parent traversal.
 */
export function isValidAcpCommand(command: unknown): command is string {
  if (typeof command !== 'string') return false;
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > 256) return false;
  if (/[\s;&|`$<>\\'"\0\r\n]/.test(trimmed)) return false;
  if (trimmed.includes('..')) return false;
  return basename(trimmed).length > 0;
}

export function sanitizeAgentConfig(
  adapter: string,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const config: Record<string, unknown> = { ...raw };
  for (const key of UNSAFE_KEYS) {
    delete config[key];
  }
  if (adapter === 'cli') {
    const command = typeof config.command === 'string' ? config.command : '';
    if (!ALLOWED_CLI_COMMANDS.has(basename(command))) {
      delete config.command;
    }
    if (Array.isArray(config.args)) {
      config.args = config.args.filter((arg): arg is string => typeof arg === 'string');
    } else {
      delete config.args;
    }
  } else if (adapter === 'acp') {
    if (isAcpPresetId(config.preset)) {
      config.preset = config.preset;
    } else {
      delete config.preset;
    }
    if (isValidAcpCommand(config.command)) {
      config.command = config.command.trim();
    } else {
      delete config.command;
    }
    if (Array.isArray(config.args)) {
      config.args = config.args.filter((arg): arg is string => typeof arg === 'string');
    } else {
      delete config.args;
    }
    if (Array.isArray(config.allowedModels)) {
      const cleaned = Array.from(
        new Set(
          config.allowedModels
            .filter((m): m is string => typeof m === 'string')
            .map((m) => m.trim())
            .filter(Boolean),
        ),
      );
      if (cleaned.length > 0) {
        config.allowedModels = cleaned;
      } else {
        delete config.allowedModels;
      }
    } else {
      delete config.allowedModels;
    }
    config.authScope = normalizeAcpAuthScope(config.authScope);
  }
  return config;
}

/** True when the config still carries an allowed CLI command after sanitizing. */
export function hasAllowedCliCommand(config: Record<string, unknown>): boolean {
  return (
    typeof config.command === 'string' &&
    ALLOWED_CLI_COMMANDS.has(basename(config.command))
  );
}

/** True when an ACP agent config carries a known preset or a valid executable command. */
export function hasAllowedAcpConfig(config: Record<string, unknown>): boolean {
  if (isAcpPresetId(config.preset)) return true;
  return isValidAcpCommand(config.command);
}