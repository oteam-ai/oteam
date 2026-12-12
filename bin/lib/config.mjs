import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ENV_TEMPLATE = `# oteam 运行配置（KEY=VALUE，行首 # 为注释；shell 中的同名环境变量优先）
# 数据目录默认为 ~/.oteam，可在 shell 中通过 OTEAM_HOME 覆盖。
#
# Agent 工具沙箱：auto（默认；缺少 bwrap/docker 时回退 host 并告警）| required | off
OTEAM_SANDBOX=auto
# OTEAM_SANDBOX_BACKEND=bwrap
# OTEAM_MAX_PERMISSION=workspace-write
# OTEAM_AGENT_NETWORK=on
# OTEAM_ALLOW_CLI_AGENTS=0
# WEB_ORIGIN=http://localhost:5080
# SESSION_TTL_DAYS=30
# PI_SDK_PATH=
# OTEAM_PAGEINDEX_PYTHON=
`;

export function resolveHome() {
  return process.env.OTEAM_HOME || join(homedir(), '.oteam');
}

export function ensureHome(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const envFile = join(home, 'oteam.env');
  if (!existsSync(envFile)) {
    writeFileSync(envFile, ENV_TEMPLATE, { mode: 0o600 });
    try {
      chmodSync(envFile, 0o600);
    } catch {
      // best effort on filesystems without chmod support
    }
  }
  return envFile;
}

function parseEnvFile(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadRuntimeEnv(home) {
  const envFile = ensureHome(home);
  const fromFile = parseEnvFile(readFileSync(envFile, 'utf8'));
  const env = { ...process.env };
  for (const [key, value] of Object.entries(fromFile)) {
    if (env[key] === undefined) env[key] = value;
  }
  env.OTEAM_HOME = home;
  if (!env.OTEAM_SANDBOX) env.OTEAM_SANDBOX = 'auto';
  return { env, envFile };
}
