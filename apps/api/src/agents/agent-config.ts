/**
 * Sanitization for user-supplied agent config. Identity, paths, environment
 * and tool selection are server-controlled; stored config may only carry
 * adapter-specific tuning (e.g. thinkingLevel, CLI command/args).
 */
import { basename } from 'node:path';

const UNSAFE_KEYS = ['cwd', 'agentDir', 'env', 'tools', 'noTools', 'excludeTools'];

const ALLOWED_CLI_COMMANDS = new Set(['codex', 'opencode']);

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