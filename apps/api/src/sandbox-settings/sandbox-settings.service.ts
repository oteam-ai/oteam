import { BadRequestException, Injectable } from '@nestjs/common';
import { I18nService } from '../i18n/i18n.service';
import { clearSandboxDetectCache, detectSandboxRuntime } from '../agents/sandbox/bwrap/bwrap';
import { clearDockerDetectCache, detectDockerRuntime } from '../agents/sandbox/docker/docker';
import { parseSandboxMode } from '../agents/sandbox/policy';
import {
  isSandboxBackend,
  readSandboxSettings,
  writeSandboxSettings,
  type SandboxBackend,
} from '../agents/sandbox/settings';

@Injectable()
export class SandboxSettingsService {
  constructor(private readonly i18n: I18nService) {}

  get(): { backend: SandboxBackend } {
    const env = process.env;
    const stored = readSandboxSettings(env);
    const fallback = env.OTEAM_SANDBOX_BACKEND;
    return {
      backend: stored?.backend ?? (isSandboxBackend(fallback) ? fallback : 'bwrap'),
    };
  }

  /** Validates live system conditions before persisting; failures change nothing. */
  async update(backend: unknown): Promise<{ backend: SandboxBackend }> {
    if (!isSandboxBackend(backend)) {
      throw new BadRequestException(this.i18n.t('sandboxSettings.invalidBackend'));
    }
    const env = process.env;
    if (backend === 'host' && parseSandboxMode(env.OTEAM_SANDBOX) === 'required') {
      throw new BadRequestException(this.i18n.t('sandboxSettings.hostRequired'));
    }
    if (backend !== 'host') {
      clearSandboxDetectCache();
      clearDockerDetectCache();
      const result =
        backend === 'bwrap'
          ? await detectSandboxRuntime({
              bwrapPath: env.OTEAM_SANDBOX_BIN,
              nodePath: env.OTEAM_SANDBOX_NODE,
            })
          : await detectDockerRuntime({
              dockerPath: env.OTEAM_SANDBOX_DOCKER_BIN,
              image: env.OTEAM_SANDBOX_DOCKER_IMAGE,
            });
      if (!result.ok) {
        throw new BadRequestException(
          this.i18n.t('sandboxSettings.unavailable', { message: result.detail }),
        );
      }
    }
    writeSandboxSettings(env, { backend });
    return { backend };
  }
}