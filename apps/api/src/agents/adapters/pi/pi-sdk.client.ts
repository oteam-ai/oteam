import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ModelDefinition } from '@oteam/shared';
import { getModelsRuntimeDir, getPiAgentDir } from '../../../config/paths';
import type { SandboxToolFactories } from '../../sandbox/tools';
import type {
  AgentSession,
  CreateAgentSessionOptions,
  CreateAgentSessionResult,
  ModelRuntime,
  PiExtensionFactory,
  PiResourceLoaderOptions,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';

const PI_PACKAGE_NAME = '@earendil-works/pi-coding-agent';

/** Wire protocol stored in oteam provider config → Pi `api` identifier. */
const API_BY_PROTOCOL: Record<string, string> = {
  'openai-chat': 'openai-completions',
  'openai-responses': 'openai-responses',
  'anthropic-messages': 'anthropic-messages',
};

export interface PiModelSelection {
  providerKey: string;
  modelId: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  protocol: string;
  models: ModelDefinition[];
}

/** Parses sizes like "128K", "1M", or "200000". */
function parseSize(raw: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*([km])?$/i.exec(raw.trim());
  if (!match) return undefined;
  const value = Number.parseFloat(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === 'm' ? 1_048_576 : unit === 'k' ? 1024 : 1;
  return Math.round(value * multiplier);
}

function buildModelsJson(selection: PiModelSelection): Record<string, unknown> {
  const api = API_BY_PROTOCOL[selection.protocol] ?? 'openai-completions';
  const models = selection.models
    .map((model) => {
      const id = model.id || model.name;
      const entry: Record<string, unknown> = {
        id,
        name: model.name || id,
        reasoning: model.reasoning === true,
        input: model.inputImage ? ['text', 'image'] : ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      };
      const contextWindow = parseSize(model.contextWindow);
      if (contextWindow) entry.contextWindow = contextWindow;
      const maxTokens = parseSize(model.maxOutputTokens);
      if (maxTokens) entry.maxTokens = maxTokens;
      // Many OpenAI-compatible gateways reject `reasoning_effort` outright
      // (or reject it combined with function tools) for non-reasoning models.
      if (api === 'openai-completions' && model.reasoning !== true) {
        entry.compat = { supportsReasoningEffort: false };
      }
      return entry;
    })
    .filter((entry) => typeof entry.id === 'string' && entry.id !== '');

  return {
    providers: {
      [selection.providerKey]: {
        name: selection.name || selection.providerKey,
        baseUrl: selection.baseUrl,
        api,
        apiKey: selection.apiKey,
        models,
      },
    },
  };
}

interface PiSdk {
  createAgentSession: (
    options?: CreateAgentSessionOptions,
  ) => Promise<CreateAgentSessionResult>;
  SessionManager: {
    inMemory(cwd?: string, options?: unknown, entries?: unknown[]): SessionManager;
  };
  DefaultResourceLoader?: new (options: PiResourceLoaderOptions) => {
    reload(options?: unknown): Promise<void>;
  };
  SettingsManager?: {
    inMemory(
      settings?: Record<string, unknown>,
      options?: { projectTrusted?: boolean },
    ): SettingsManager;
  };
  getAgentDir?: () => string;
  createReadToolDefinition?: SandboxToolFactories['createReadToolDefinition'];
  createWriteToolDefinition?: SandboxToolFactories['createWriteToolDefinition'];
  createEditToolDefinition?: SandboxToolFactories['createEditToolDefinition'];
  createLsToolDefinition?: SandboxToolFactories['createLsToolDefinition'];
  createFindToolDefinition?: SandboxToolFactories['createFindToolDefinition'];
  createBashToolDefinition?: SandboxToolFactories['createBashToolDefinition'];
  ModelRuntime: {
    create(options?: {
      authPath?: string;
      modelsPath?: string | null;
      allowModelNetwork?: boolean;
      refreshOnCreate?: boolean;
    }): Promise<ModelRuntime>;
  };
}

// The SDK ships as ESM while this NestJS app compiles to CommonJS. A plain
// dynamic `import()` gets transpiled to `require()` under `module: commonjs`,
// which cannot load the ESM package. `new Function` keeps a native dynamic
// import at runtime.
const nativeImport = new Function(
  'specifier',
  'return import(specifier)',
) as (specifier: string) => Promise<Record<string, unknown>>;

/**
 * Lazily loads and owns access to the Pi SDK.
 *
 * Resolution order:
 *   1. `PI_SDK_PATH` (absolute path to the package directory or `dist/index.js`)
 *   2. standard Node resolution (`@earendil-works/pi-coding-agent`)
 *   3. the global npm root derived from the active Node binary
 */
export class PiSdkClient {
  private sdk: PiSdk | null = null;
  private readonly runtimeCache = new Map<string, Promise<ModelRuntime>>();

  async load(): Promise<PiSdk> {
    if (this.sdk) return this.sdk;

    const errors: unknown[] = [];

    if (process.env.PI_SDK_PATH) {
      try {
        this.sdk = await this.importFrom(process.env.PI_SDK_PATH);
        return this.sdk;
      } catch (err) {
        errors.push(err);
      }
    }

    try {
      this.sdk = (await nativeImport(PI_PACKAGE_NAME)) as unknown as PiSdk;
      return this.sdk;
    } catch (err) {
      errors.push(err);
    }

    for (const candidate of this.discoverPackageDirs()) {
      try {
        this.sdk = await this.importFrom(candidate);
        return this.sdk;
      } catch (err) {
        errors.push(err);
      }
    }

    const detail = errors.map((err) => this.describe(err)).join('; ');
    throw new Error(
      `unable to load Pi SDK ("${PI_PACKAGE_NAME}"): ${detail || 'not found'}`,
    );
  }

  /** Tool factories for the sandbox bridge; fail closed when unavailable. */
  async toolFactories(): Promise<SandboxToolFactories> {
    const sdk = await this.load();
    const required = [
      'createReadToolDefinition',
      'createWriteToolDefinition',
      'createEditToolDefinition',
      'createLsToolDefinition',
      'createFindToolDefinition',
      'createBashToolDefinition',
    ] as const;
    for (const name of required) {
      if (typeof sdk[name] !== 'function') {
        throw new Error(`Pi SDK does not support sandbox tool factories (${name})`);
      }
    }
    return sdk as unknown as SandboxToolFactories;
  }

  async createSession(
    options: CreateAgentSessionOptions,
    resources?: {
      appendSystemPrompt?: string;
      extensionFactories?: PiExtensionFactory[];
      skillPaths?: string[];
    },
  ): Promise<{ session: AgentSession; resourcesApplied: boolean }> {
    const sdk = await this.load();
    const sessionManager = sdk.SessionManager.inMemory(options.cwd);

    // Always build an explicit, hardened resource loader. Without it the SDK
    // discovers workspace-local extensions, AGENTS.md context files, prompt
    // templates and settings — all attacker-controllable in a multi-user app.
    // Inline extensionFactories (the approval UI) still load with noExtensions.
    if (typeof sdk.DefaultResourceLoader !== 'function') {
      throw new Error('Pi SDK does not support resource loaders');
    }
    const agentDir = options.agentDir ?? getPiAgentDir();
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    const settingsManager = sdk.SettingsManager?.inMemory(
      { defaultProjectTrust: 'never' },
      { projectTrusted: false },
    );
    const extensionFactories = resources?.extensionFactories ?? [];
    const skillPaths = resources?.skillPaths ?? [];
    const loader = new sdk.DefaultResourceLoader({
      cwd: options.cwd ?? process.cwd(),
      agentDir,
      ...(settingsManager ? { settingsManager } : {}),
      noExtensions: true,
      noContextFiles: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      disabledBuiltinExtensions: ['mcp'],
      ...(resources?.appendSystemPrompt
        ? { appendSystemPrompt: [resources.appendSystemPrompt] }
        : {}),
      ...(extensionFactories.length > 0 ? { extensionFactories } : {}),
      ...(skillPaths.length > 0 ? { additionalSkillPaths: skillPaths } : {}),
    });
    // The SDK only reloads its own DefaultResourceLoader; a caller-supplied
    // loader must be reloaded explicitly or the inline extension factory and
    // the additional skill directories are never picked up.
    await loader.reload();

    const result = await sdk.createAgentSession({
      ...options,
      agentDir,
      resourceLoader: loader,
      ...(settingsManager ? { settingsManager } : {}),
      sessionManager,
    });
    if (!result.session) {
      throw new Error('Pi SDK returned no agent session');
    }
    return { session: result.session, resourcesApplied: true };
  }

  /**
   * Builds a Pi `ModelRuntime` for a provider-configured model selection and
   * resolves the concrete model object. Runtimes are cached per provider
   * config, so repeated turns reuse the same temp models.json.
   */
  async createModelRuntime(
    selection: PiModelSelection,
  ): Promise<{ runtime: ModelRuntime; model: unknown }> {
    const modelsJson = buildModelsJson(selection);
    const hash = createHash('sha256')
      .update(JSON.stringify(modelsJson))
      .digest('hex')
      .slice(0, 16);

    const cached = this.runtimeCache.get(hash);
    const runtimePromise =
      cached ?? this.instantiateRuntime(modelsJson, hash);
    this.runtimeCache.set(hash, runtimePromise);

    const runtime = await runtimePromise;
    const model = runtime.getModel(selection.providerKey, selection.modelId);
    if (!model) {
      throw new Error(
        `model "${selection.modelId}" not found for provider "${selection.providerKey}"`,
      );
    }
    return { runtime, model };
  }

  private async instantiateRuntime(
    modelsJson: Record<string, unknown>,
    hash: string,
  ): Promise<ModelRuntime> {
    const sdk = await this.load();
    // Provider keys must never land in the shared /tmp. The runtime dir is
    // 0700 and is not mounted into agent sandboxes; the file itself is 0600.
    // The SDK re-reads modelsPath on refresh, so the file is kept, not unlinked.
    const modelsDir = getModelsRuntimeDir();
    mkdirSync(modelsDir, { recursive: true, mode: 0o700 });
    const modelsPath = path.join(modelsDir, `oteam-models-${hash}.json`);
    writeFileSync(modelsPath, JSON.stringify(modelsJson), { encoding: 'utf8', mode: 0o600 });
    chmodSync(modelsPath, 0o600);
    return sdk.ModelRuntime.create({
      // Stored credentials outrank the models.json apiKey in the SDK's auth
      // resolution; without an explicit authPath the runtime would read the
      // pi CLI's ~/.pi/agent/auth.json and silently override oteam's keys.
      authPath: path.join(getPiAgentDir(), 'auth.json'),
      modelsPath,
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
  }

  private async importFrom(candidate: string): Promise<PiSdk> {
    const entry = this.resolveEntry(candidate);
    if (!entry) {
      throw new Error(`invalid Pi SDK path: ${candidate}`);
    }
    return (await nativeImport(entry)) as unknown as PiSdk;
  }

  private resolveEntry(candidate: string): string | null {
    const indexEntry = path.join(candidate, 'dist', 'index.js');
    if (existsSync(indexEntry)) return indexEntry;
    if (existsSync(candidate) && candidate.endsWith('.js')) return candidate;
    return null;
  }

  /** Candidate package directories, ordered by preference. */
  private discoverPackageDirs(): string[] {
    const candidates: string[] = [];

    const fromPiBin = this.resolveFromPiBin();
    if (fromPiBin) candidates.push(fromPiBin);

    const nodeRoot = path.dirname(path.dirname(process.execPath));
    candidates.push(path.join(nodeRoot, 'lib', 'node_modules', PI_PACKAGE_NAME));

    const nvmDir = process.env.NVM_DIR;
    if (nvmDir) {
      const versionsDir = path.join(nvmDir, 'versions', 'node');
      if (existsSync(versionsDir)) {
        for (const entry of readdirSync(versionsDir).sort().reverse()) {
          candidates.push(
            path.join(versionsDir, entry, 'lib', 'node_modules', PI_PACKAGE_NAME),
          );
        }
      }
    }

    return candidates.filter((candidate, index, all) => all.indexOf(candidate) === index);
  }

  private resolveFromPiBin(): string | null {
    const binPath = process.env.PI_BIN_PATH ?? this.findOnPath('pi');
    if (!binPath) return null;
    try {
      const real = realpathSync(binPath);
      const binDir = path.dirname(real);
      const agentDir = path.dirname(binDir);
      const currentVersionFile = path.join(agentDir, 'install', 'current-version');
      if (existsSync(currentVersionFile)) {
        // Managed install ("releases-v1" layout): the package lives under
        // <agentDir>/install/releases/<version>/node_modules/<package>.
        const version = readFileSync(currentVersionFile, 'utf8').trim();
        if (version) {
          return path.join(
            agentDir,
            'install',
            'releases',
            version,
            'node_modules',
            PI_PACKAGE_NAME,
          );
        }
      }
      return path.resolve(binDir, '..', '..');
    } catch {
      return null;
    }
  }

  private findOnPath(command: string): string | null {
    const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    for (const dir of dirs) {
      const candidate = path.join(dir, command);
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  private describe(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}

export type { AgentSession, CreateAgentSessionOptions };
