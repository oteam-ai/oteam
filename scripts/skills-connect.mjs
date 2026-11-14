#!/usr/bin/env node
/**
 * Connect this oteam deployment to the skills.sh relay (oteam.ai).
 *
 * Two ways to prove your GitHub identity:
 *   1. GitHub Device Flow (recommended): requires the public Client ID of an
 *      OAuth App with "Device Flow" enabled (no client secret is used).
 *        pnpm skills:connect
 *        GITHUB_OAUTH_CLIENT_ID=<client id> pnpm skills:connect
 *   2. Existing GitHub token/PAT (fastest, e.g. GITHUB_TOKEN already configured):
 *        GITHUB_TOKEN=<token> pnpm skills:connect
 *        pnpm skills:connect --github-token <token>
 *
 * The relay verifies the GitHub token, issues (or rotates) one skills.sh proxy
 * key for this GitHub account, and this script writes it to apps/api/.env:
 *   SKILLS_SH_API_BASE=https://oteam.ai
 *   SKILLS_SH_API_TOKEN=sk_oteam_...
 *
 * Options:
 *   --client-id <id>      GitHub OAuth App client id (device flow)
 *   --github-token <tok>  skip device flow, use this GitHub token
 *   --relay <url>         relay base (default https://oteam.ai)
 *   --env-out <path>      env file to update (default apps/api/.env)
 *   --print               print the env lines instead of writing the file
 *   --yes                 do not ask for confirmation (non-interactive)
 *   -h, --help            show this help
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const VERSION = 'oteam-skills-connect/1.0.0';
// Public Client ID of the oteam GitHub OAuth App (Device Flow enabled). It is
// safe to ship: only the client secret would be sensitive and Device Flow does
// not use it. Override with --client-id or GITHUB_OAUTH_CLIENT_ID if needed.
const DEFAULT_GITHUB_OAUTH_CLIENT_ID = 'Ov23liI2MSb0Y8ykyFBM';

function parseArgs(argv) {
  const out = { clientId: '', githubToken: '', relay: '', envFile: '', print: false, yes: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length) throw new Error(`missing value for ${arg}`);
      return argv[i];
    };
    switch (arg) {
      case '--client-id': out.clientId = next(); break;
      case '--github-token': out.githubToken = next(); break;
      case '--relay': out.relay = next(); break;
      case '--env-out': out.envFile = next(); break;
      case '--print': out.print = true; break;
      case '--yes': out.yes = true; break;
      case '-h':
      case '--help': out.help = true; break;
      default: throw new Error(`unknown option: ${arg}`);
    }
  }
  return out;
}

function usage() {
  console.log(`Connect oteam to the skills.sh relay (oteam.ai)\n\n` +
    `  pnpm skills:connect                         # GitHub Device Flow (public client ID built in)\n` +
    `  GITHUB_TOKEN=<token> pnpm skills:connect    # skip device flow, use an existing token\n\n` +
    `Options: --client-id, --github-token, --relay, --env-out, --print, --yes`);
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // GitHub can answer non-JSON on errors.
  }
  return { status: res.status, json, text };
}

async function githubDeviceFlow({ clientId, githubBase }) {
  const scope = 'read:user';
  const start = await postJson(`${githubBase}/login/device/code`, { client_id: clientId, scope });
  if (start.status >= 400 || !start.json?.device_code) {
    throw new Error(`GitHub device-code request failed (${start.status}): ${start.json?.error_description ?? start.json?.error ?? start.text.slice(0, 200)}`);
  }
  const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, expires_in: expiresIn, interval } = start.json;
  console.log('\n请在浏览器打开： ' + verificationUri);
  console.log('输入代码：       ' + userCode);
  console.log(`(代码约 ${Math.ceil((expiresIn ?? 900) / 60)} 分钟内有效)\n`);

  let waitMs = Math.max(5, Number(interval) || 5) * 1000;
  const deadline = Date.now() + Math.min(Number(expiresIn) || 900, 900) * 1000;
  for (;;) {
    if (Date.now() > deadline) throw new Error('GitHub device flow expired; run the command again');
    await sleep(waitMs);
    const poll = await postJson(`${githubBase}/login/oauth/access_token`, {
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (poll.json?.access_token) {
      console.log('GitHub 授权成功。');
      return poll.json.access_token;
    }
    const error = poll.json?.error;
    if (error === 'authorization_pending') {
      process.stdout.write('.');
      continue;
    }
    if (error === 'slow_down') {
      waitMs += 5000;
      continue;
    }
    throw new Error(`GitHub device flow failed: ${error ?? poll.status}`);
  }
}

async function register({ relay, githubToken, instanceId }) {
  const base = relay.replace(/\/+$/, '');
  const res = await fetch(`${base}/skills-sh/v1/register`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${githubToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': VERSION,
    },
    body: JSON.stringify({ instanceId, version: 'oteam (skills-connect)' }),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // handled below
  }
  if (!res.ok || !json?.key) {
    const message = json?.error ?? json?.message ?? text.slice(0, 200);
    throw new Error(`relay register failed (HTTP ${res.status}): ${message}`);
  }
  return json;
}

function updateEnvFile(path, values) {
  let text = '';
  if (existsSync(path)) text = readFileSync(path, 'utf8');
  const lines = text === '' ? [] : text.split(/\r?\n/);
  const output = [];
  const seen = new Set();
  for (const line of lines) {
    const match = /^\s*(SKILLS_SH_API_BASE|SKILLS_SH_API_TOKEN)\s*=/.exec(line);
    if (match) {
      const key = match[1];
      output.push(`${key}=${values[key]}`);
      seen.add(key);
    } else {
      output.push(line);
    }
  }
  for (const key of ['SKILLS_SH_API_BASE', 'SKILLS_SH_API_TOKEN']) {
    if (!seen.has(key)) output.push(`${key}=${values[key]}`);
  }
  const result = output.join('\n').replace(/\n+$/, '\n');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, result, { mode: 0o600 });
  chmodSync(path, 0o600);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { usage(); return; }

  const relay = args.relay || process.env.OTEAM_SKILLS_RELAY || 'https://oteam.ai';
  const envFile = resolve(args.envFile || process.env.OTEAM_SKILLS_ENV_FILE || resolve(REPO_ROOT, 'apps/api/.env'));
  const githubBase = (process.env.SKILLS_CONNECT_GITHUB_BASE || 'https://github.com').replace(/\/+$/, '');
  const clientId = args.clientId || process.env.GITHUB_OAUTH_CLIENT_ID || DEFAULT_GITHUB_OAUTH_CLIENT_ID;
  let githubToken = args.githubToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

  console.log(`relay:    ${relay}`);
  console.log(`env file: ${envFile}`);

  if (!githubToken) {
    if (!clientId) {
      throw new Error('缺少 GitHub OAuth App Client ID（可在 oteam 中配置 GITHUB_OAUTH_CLIENT_ID，或使用 GITHUB_TOKEN）');
    }
    githubToken = await githubDeviceFlow({ clientId, githubBase });
  } else {
    console.log('使用已有的 GitHub token（跳过 Device Flow）。');
  }

  const instanceId = process.env.OTEAM_INSTANCE_ID || randomUUID();
  const result = await register({ relay, githubToken, instanceId });
  const key = result.key;
  const values = {
    SKILLS_SH_API_BASE: relay,
    SKILLS_SH_API_TOKEN: key,
  };

  console.log(`\n已为 GitHub @${result.github?.login ?? '?'} 获取 skills.sh key：${key.slice(0, 12)}…（id=${result.record?.id ?? '?'}）`);

  if (args.print) {
    console.log('\n把下面两行加入 oteam API 的环境变量后重启：');
    console.log(`SKILLS_SH_API_BASE=${values.SKILLS_SH_API_BASE}`);
    console.log(`SKILLS_SH_API_TOKEN=${values.SKILLS_SH_API_TOKEN}`);
    return;
  }
  updateEnvFile(envFile, values);
  console.log(`\n已写入 ${envFile}（权限 0600）并更新 SKILLS_SH_API_BASE / SKILLS_SH_API_TOKEN。`);
  console.log('重启 oteam API（例如重新执行 `pnpm dev`）后即可使用 skills.sh 市场。');
  console.log('如需轮换/吊销：在 oteam.ai 管理端按 GitHub owner 操作，或重新运行本命令（会自动 rotate）。');
}

main().catch((error) => {
  console.error(`\n[skills-connect] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
