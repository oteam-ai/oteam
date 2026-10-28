import { existsSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type {
  AgentSession,
  CreateAgentSessionOptions,
  CreateAgentSessionResult,
  SessionManager,
} from '@earendil-works/pi-coding-agent';

const PI_PACKAGE_NAME = '@earendil-works/pi-coding-agent';

interface PiSdk {
  createAgentSession: (
    options?: CreateAgentSessionOptions,
  ) => Promise<CreateAgentSessionResult>;
  SessionManager: {
    inMemory(cwd?: string, options?: unknown, entries?: unknown[]): SessionManager;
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

  async createSession(
    options: CreateAgentSessionOptions,
  ): Promise<AgentSession> {
    const sdk = await this.load();
    const sessionManager = sdk.SessionManager.inMemory(options.cwd);
    const result = await sdk.createAgentSession({ ...options, sessionManager });
    if (!result.session) {
      throw new Error('Pi SDK returned no agent session');
    }
    return result.session;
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
      return path.resolve(path.dirname(real), '..', '..');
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
