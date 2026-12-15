import { Injectable } from '@nestjs/common';
import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type {
  AcpAuthScope,
  AcpLoginSession,
  AcpModelOption,
  AcpModelsResponse,
  AcpPresetId,
  AcpPresetStatus,
} from '@oteam/shared';
import {
  ACP_PRESETS,
  ACP_PRESET_LIST,
  normalizeAcpAuthScope,
} from './adapters/acp/acp.presets';
import { AcpRpcClient } from './adapters/acp/acp-client';
import {
  buildAcpEnv,
  isCommandAvailable,
  resolveAcpCommand,
} from './adapters/acp/acp.adapter';
import type { AcpAgentConfig } from './adapters/acp/acp.adapter';
import type { AgentDto } from './agents.service';

interface InternalLoginSession extends AcpLoginSession {
  userId: string;
  child?: ChildProcess;
}

const MAX_LOGIN_OUTPUT = 16_384;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const URL_REGEX = /https?:\/\/[^\s"'<>)\]]+/;
const DEVICE_CODE_REGEX = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/;

function runStatusCommand(
  binary: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(binary, args, { env, timeout: 4_000 }, (err, stdout, stderr) => {
      const output = `${stdout || ''}\n${stderr || ''}`.trim();
      resolve({ ok: !err, output });
    });
  });
}

function extractThoughtOption(configOptions: unknown): {
  thoughtConfigId: string;
  thoughtLevels: { value: string; name: string }[];
  defaultThoughtLevel?: string;
} | null {
  if (!Array.isArray(configOptions)) return null;
  const opt = (configOptions as Array<Record<string, unknown>>).find(
    (o) =>
      o.category === 'thought_level' ||
      o.id === 'thought_level' ||
      o.id === 'reasoning_effort',
  );
  if (!opt || !Array.isArray(opt.options) || typeof opt.id !== 'string') return null;
  const thoughtLevels: { value: string; name: string }[] = [];
  for (const entry of opt.options as Array<Record<string, unknown>>) {
    const value = typeof entry.value === 'string' ? entry.value : '';
    if (!value) continue;
    thoughtLevels.push({
      value,
      name: typeof entry.name === 'string' && entry.name ? entry.name : value,
    });
  }
  if (thoughtLevels.length === 0) return null;
  return {
    thoughtConfigId: opt.id,
    thoughtLevels,
    defaultThoughtLevel:
      typeof opt.currentValue === 'string' ? opt.currentValue : undefined,
  };
}

const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class AcpAuthService {
  private readonly loginSessions = new Map<string, InternalLoginSession>();
  private readonly modelCache = new Map<string, { expiresAt: number; data: AcpModelsResponse }>();

  async listModels(
    agent: AgentDto,
    userHome: string,
    opts?: { includeAll?: boolean },
  ): Promise<AcpModelsResponse> {
    if (agent.adapter !== 'acp') return { models: [] };

    const config = (agent.config ?? {}) as AcpAgentConfig;
    const allowedModels = Array.isArray(config.allowedModels)
      ? config.allowedModels.filter((m): m is string => typeof m === 'string' && m.length > 0)
      : [];

    const applyFilter = (raw: AcpModelsResponse): AcpModelsResponse => {
      if (opts?.includeAll || allowedModels.length === 0) return raw;
      const allowSet = new Set(allowedModels);
      const filtered = raw.models.filter((m) => allowSet.has(m.modelId));
      const currentModelId =
        raw.currentModelId && allowSet.has(raw.currentModelId)
          ? raw.currentModelId
          : filtered[0]?.modelId;
      return { models: filtered, currentModelId };
    };

    const authScope = normalizeAcpAuthScope(config.authScope);
    const cacheKey = `${agent.id}:${authScope}:${authScope === 'user' ? userHome : 'host'}`;
    const cached = this.modelCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return applyFilter(cached.data);
    }

    const env = buildAcpEnv(authScope, userHome);
    const resolved = resolveAcpCommand(config, env.PATH);
    if (!resolved) {
      return { models: [] };
    }

    const client = new AcpRpcClient({
      command: resolved.command,
      args: resolved.args,
      cwd: userHome,
      env,
    });

    try {
      await client.request(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'oteam', version: '0.1.0' },
        },
        15_000,
      );
      const session = (await client.request(
        'session/new',
        { cwd: userHome, mcpServers: [] },
        15_000,
      )) as Record<string, unknown>;

      const models: AcpModelOption[] = [];
      let currentModelId: string | undefined;

      const modelsBlock = session?.models as
        | { availableModels?: Array<Record<string, unknown>>; currentModelId?: string }
        | undefined;
      if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
        for (const item of modelsBlock.availableModels) {
          const modelId = typeof item.modelId === 'string' ? item.modelId : '';
          if (!modelId) continue;
          models.push({
            modelId,
            name: typeof item.name === 'string' && item.name ? item.name : modelId,
            description: typeof item.description === 'string' ? item.description : undefined,
          });
        }
        if (typeof modelsBlock.currentModelId === 'string') {
          currentModelId = modelsBlock.currentModelId;
        }
      }

      if (models.length === 0 && Array.isArray(session?.configOptions)) {
        const modelOpt = (session.configOptions as Array<Record<string, unknown>>).find(
          (o) => o.category === 'model' || o.id === 'model',
        );
        if (modelOpt && Array.isArray(modelOpt.options)) {
          for (const opt of modelOpt.options as Array<Record<string, unknown>>) {
            const value = typeof opt.value === 'string' ? opt.value : '';
            if (!value) continue;
            models.push({
              modelId: value,
              name: typeof opt.name === 'string' && opt.name ? opt.name : value,
              description: typeof opt.description === 'string' ? opt.description : undefined,
            });
          }
          if (typeof modelOpt.currentValue === 'string') {
            currentModelId = modelOpt.currentValue;
          }
        }
      }

      const sessionId = typeof session?.sessionId === 'string' ? session.sessionId : '';
      const hasNameVariants = models.some((m) =>
        /\((Minimal|Low|Medium|High|XHigh|Extra|Max)\)\s*$/i.test(m.name),
      );
      const hasModelConfigOption =
        Array.isArray(session?.configOptions) &&
        (session.configOptions as Array<Record<string, unknown>>).some(
          (o) => o.id === 'model' || o.category === 'model',
        );

      // For ACP servers whose models are flat (no "(High)" suffix) and expose
      // model-dependent `thought_level` / `reasoning_effort` configOptions (e.g. QoderCN),
      // probe each model on the already-open session so the UI can show Thinking Level.
      if (sessionId && !hasNameVariants && hasModelConfigOption && models.length > 0) {
        const initialThought = extractThoughtOption(session.configOptions);
        if (initialThought) {
          for (const m of models) {
            if (m.modelId === currentModelId) {
              Object.assign(m, initialThought);
            }
          }
        }
        for (const m of models.slice(0, 24)) {
          if (m.modelId === currentModelId && m.thoughtLevels) continue;
          try {
            const res = (await client.request(
              'session/set_config_option',
              { sessionId, configId: 'model', value: m.modelId },
              3_000,
            )) as Record<string, unknown>;
            const thought = extractThoughtOption(res?.configOptions);
            if (thought) {
              Object.assign(m, thought);
            }
          } catch {
            // Stop probing if the server does not support session/set_config_option.
            break;
          }
        }
      }

      const data: AcpModelsResponse = { models, currentModelId };
      if (models.length > 0) {
        this.modelCache.set(cacheKey, {
          expiresAt: Date.now() + MODEL_CACHE_TTL_MS,
          data,
        });
      }
      return applyFilter(data);
    } catch {
      return { models: [] };
    } finally {
      client.close();
    }
  }

  async listStatuses(agents: AgentDto[], userHome: string): Promise<AcpPresetStatus[]> {
    const bySlug = new Map(agents.map((a) => [a.slug, a]));
    const presetSlugs = new Set(ACP_PRESET_LIST.map((p) => p.agentSlug));

    const builtIn = await Promise.all(
      ACP_PRESET_LIST.map(async (preset) => {
        const agent = bySlug.get(preset.agentSlug);
        const rawConfig = (agent?.config ?? {}) as Record<string, unknown>;
        const authScope = normalizeAcpAuthScope(rawConfig.authScope);
        const env = buildAcpEnv(authScope, userHome);

        const command =
          typeof rawConfig.command === 'string' && rawConfig.command
            ? rawConfig.command
            : preset.command;
        const primaryInstalled = isCommandAvailable(command, env.PATH);
        const authBinaryInstalled = isCommandAvailable(preset.authBinary, env.PATH);
        const fallbackAvailable = Boolean(
          preset.fallbackCommand && isCommandAvailable(preset.fallbackCommand, env.PATH),
        );
        const installed = primaryInstalled || (authBinaryInstalled && fallbackAvailable);

        let authenticated = false;
        let detail: string | undefined;

        if (installed) {
          if (authBinaryInstalled && preset.statusArgs && preset.statusArgs.length > 0) {
            const check = await runStatusCommand(preset.authBinary, preset.statusArgs, env);
            authenticated = check.ok;
            if (check.output) detail = check.output.slice(0, 200);
          } else if (preset.credentialPaths && preset.credentialPaths.length > 0) {
            authenticated = preset.credentialPaths.some((rel) => existsSync(join(env.HOME, rel)));
          }
        }

        const readiness: AcpPresetStatus['readiness'] = !installed
          ? 'not_installed'
          : authenticated
            ? 'ready'
            : 'unauthenticated';

        return {
          presetId: preset.presetId,
          custom: false,
          agentSlug: preset.agentSlug,
          agentId: agent?.id ?? null,
          name: agent?.name ?? preset.name,
          description: agent?.description ?? preset.description,
          command,
          args: Array.isArray(rawConfig.args)
            ? rawConfig.args.filter((a): a is string => typeof a === 'string')
            : preset.args,
          allowedModels: Array.isArray(rawConfig.allowedModels)
            ? rawConfig.allowedModels.filter((m): m is string => typeof m === 'string')
            : undefined,
          enabled: agent?.enabled ?? false,
          authScope,
          installed,
          authenticated,
          readiness,
          loginCommand: preset.loginHint,
          installHint: preset.installHint,
          detail,
        };
      }),
    );

    const customAgents = agents.filter(
      (a) => a.adapter === 'acp' && !presetSlugs.has(a.slug),
    );
    const customStatuses: AcpPresetStatus[] = customAgents.map((agent) => {
      const rawConfig = (agent.config ?? {}) as Record<string, unknown>;
      const authScope = normalizeAcpAuthScope(rawConfig.authScope);
      const env = buildAcpEnv(authScope, userHome);
      const command = typeof rawConfig.command === 'string' ? rawConfig.command : '';
      const args = Array.isArray(rawConfig.args)
        ? rawConfig.args.filter((a): a is string => typeof a === 'string')
        : [];
      const installed = command !== '' && isCommandAvailable(command, env.PATH);

      return {
        presetId: null,
        custom: true,
        agentSlug: agent.slug,
        agentId: agent.id,
        name: agent.name,
        description: agent.description ?? '',
        command,
        args,
        allowedModels: Array.isArray(rawConfig.allowedModels)
          ? rawConfig.allowedModels.filter((m): m is string => typeof m === 'string')
          : undefined,
        enabled: agent.enabled,
        authScope,
        installed,
        authenticated: installed,
        readiness: installed ? 'ready' : 'not_installed',
        loginCommand: command ? `${command} ${args.join(' ')}`.trim() : '',
        installHint: command ? `Ensure "${command}" is installed and in PATH.` : '',
      };
    });

    return [...builtIn, ...customStatuses];
  }

  startLogin(
    presetId: AcpPresetId,
    userId: string,
    userHome: string,
    authScope: AcpAuthScope,
  ): AcpLoginSession {
    const preset = ACP_PRESETS[presetId];
    const env = buildAcpEnv(authScope, userHome);
    const sessionId = randomUUID();
    const commandLabel = [preset.authBinary, ...preset.loginArgs].join(' ').trim();

    if (!isCommandAvailable(preset.authBinary, env.PATH)) {
      const failed: InternalLoginSession = {
        sessionId,
        userId,
        presetId,
        status: 'failed',
        output: '',
        command: commandLabel,
        error: `Command "${preset.authBinary}" is not installed. ${preset.installHint}`,
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      this.loginSessions.set(sessionId, failed);
      return this.toPublic(failed);
    }

    const session: InternalLoginSession = {
      sessionId,
      userId,
      presetId,
      status: 'pending',
      output: '',
      command: commandLabel,
      startedAt: new Date().toISOString(),
    };

    const child = spawn(preset.authBinary, preset.loginArgs, {
      cwd: userHome,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    session.child = child;
    this.loginSessions.set(sessionId, session);

    const appendOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (session.output.length < MAX_LOGIN_OUTPUT) {
        session.output += text.slice(0, MAX_LOGIN_OUTPUT - session.output.length);
      }
      if (!session.authUrl) {
        const match = session.output.match(URL_REGEX);
        if (match) session.authUrl = match[0];
      }
      if (!session.deviceCode) {
        const codeMatch = session.output.match(DEVICE_CODE_REGEX);
        if (codeMatch) session.deviceCode = codeMatch[1];
      }
    };

    child.stdout?.on('data', appendOutput);
    child.stderr?.on('data', appendOutput);

    const timer = setTimeout(() => {
      if (session.status === 'pending') {
        session.status = 'failed';
        session.error = 'Login timed out. Please try again or run the command in your terminal.';
        session.finishedAt = new Date().toISOString();
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    }, LOGIN_TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timer);
      if (session.status === 'pending') {
        session.status = 'failed';
        session.error = err.message;
        session.finishedAt = new Date().toISOString();
      }
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      session.child = undefined;
      if (session.status === 'pending') {
        session.status = code === 0 ? 'completed' : 'failed';
        if (code !== 0) {
          session.error = `Login process exited with code ${code ?? 'unknown'}.`;
        }
        session.finishedAt = new Date().toISOString();
      }
    });

    return this.toPublic(session);
  }

  getLoginSession(sessionId: string, userId: string): AcpLoginSession | null {
    const session = this.loginSessions.get(sessionId);
    if (!session || session.userId !== userId) return null;
    return this.toPublic(session);
  }

  cancelLogin(sessionId: string, userId: string): boolean {
    const session = this.loginSessions.get(sessionId);
    if (!session || session.userId !== userId) return false;
    if (session.status === 'pending') {
      session.status = 'cancelled';
      session.finishedAt = new Date().toISOString();
      try {
        session.child?.kill('SIGTERM');
      } catch {
        // ignore
      }
      session.child = undefined;
    }
    return true;
  }

  private toPublic(session: InternalLoginSession): AcpLoginSession {
    return {
      sessionId: session.sessionId,
      presetId: session.presetId,
      status: session.status,
      authUrl: session.authUrl,
      deviceCode: session.deviceCode,
      output: session.output,
      command: session.command,
      error: session.error,
      startedAt: session.startedAt,
      finishedAt: session.finishedAt,
    };
  }
}
