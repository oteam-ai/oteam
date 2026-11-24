/**
 * Agent subprocess environment whitelist. Built from scratch — never spreads
 * process.env — so host secrets cannot leak into agent shells, CLI agents, or
 * the sandbox tool host. Shared by host-side code and the sandbox child, so
 * this module must stay dependency-free and type-strip compatible.
 */

export const AGENT_ENV_KEYS = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'TERM',
  'USER',
  'LOGNAME',
  'SHELL',
] as const;

const DEFAULT_PATH = '/usr/local/bin:/usr/bin:/bin';

const DENIED_PREFIXES = [
  'OTEAM_',
  'PI_',
  'SKILLS_SH_',
  'AWS_',
  'GOOGLE_',
  'ANTHROPIC_',
  'OPENAI_',
  'SSH_',
  'AZURE_',
  'GITHUB_',
  'VERCEL_',
];

const DENIED_EXACT = new Set([
  'DATABASE_URL',
  'NODE_OPTIONS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'PYTHONPATH',
]);

const SENSITIVE_SUFFIX = /(^|_)(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS)$/;

export function isDeniedEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  if (DENIED_EXACT.has(upper)) return true;
  if (DENIED_PREFIXES.some((prefix) => upper.startsWith(prefix))) return true;
  return SENSITIVE_SUFFIX.test(upper);
}

export interface AgentEnvOptions {
  home: string;
  tmpdir?: string;
  extra?: Record<string, string>;
  /** Host-side only: prepend the directory of the running node binary so
   * sibling tools (npx) resolve. Never set this for sandboxed processes. */
  pathPrefix?: string;
}

export function buildAgentEnv(opts: AgentEnvOptions): Record<string, string> {
  const env: Record<string, string> = {
    PATH: opts.pathPrefix ? `${opts.pathPrefix}:${DEFAULT_PATH}` : DEFAULT_PATH,
    HOME: opts.home,
    TMPDIR: opts.tmpdir ?? '/tmp',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TERM: 'dumb',
    USER: 'agent',
    LOGNAME: 'agent',
    SHELL: '/bin/bash',
  };
  for (const [key, value] of Object.entries(opts.extra ?? {})) {
    if (typeof value !== 'string') continue;
    if (Object.prototype.hasOwnProperty.call(env, key)) continue;
    if (isDeniedEnvKey(key)) continue;
    env[key] = value;
  }
  return env;
}