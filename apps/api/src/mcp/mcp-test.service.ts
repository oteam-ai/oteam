import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { mkdir } from 'node:fs/promises';
import type { McpTestResult, McpTestStatus, McpToolInfo } from '@oteam/shared';
import type { PiMcpServerConfig } from '@earendil-works/pi-coding-agent';
import { PiSdkClient } from '../agents/adapters/pi/pi-sdk.client';
import { createMcpSandbox } from '../agents/sandbox/mcp-transport';
import { resolveSandboxPolicy } from '../agents/sandbox/policy';
import { createSandboxProvider } from '../agents/sandbox/provider';
import { sandboxSettingsEnvOverlay } from '../agents/sandbox/settings';
import type { RequestUser } from '../auth/current-user.decorator';
import { canonicalUserHome } from '../common/safe-path';
import { getUserHome } from '../config/paths';
import { I18nService } from '../i18n/i18n.service';
import { McpService } from './mcp.service';

// First `npx` runs (e.g. Playwright MCP) download packages inside the
// sandbox and routinely exceed 15s, so allow a generous single-test budget.
const TEST_TIMEOUT_MS = 60_000;

/**
 * Connection test + tools/list preview. Uses the exact runtime channel:
 * stdio servers spawn inside the tester's sandbox, HTTP from the host.
 * A successful test records the verified tools snapshot used for allowlists.
 */
@Injectable()
export class McpTestService {
  private readonly sdkClient = new PiSdkClient();

  constructor(
    private readonly mcp: McpService,
    private readonly i18n: I18nService,
  ) {}

  private readonly statuses = new Map<string, McpTestStatus>();

  /**
   * Kicks off the connection test in the background and returns immediately.
   * The UI polls `testStatus`, so a slow stdio start never holds one long
   * request open (which browsers/proxies cut with a network error).
   */
  async startTest(viewer: RequestUser, id: string): Promise<McpTestStatus> {
    const row = await this.mcp.getForTest(viewer, id);
    const current = this.statuses.get(row.id);
    if (current?.state === 'running') return current;
    this.statuses.set(row.id, { state: 'running' });
    void this.test(viewer, id)
      .then(() => this.statuses.set(row.id, { state: 'ok' }))
      .catch((err: unknown) =>
        this.statuses.set(row.id, { state: 'error', message: this.errorMessage(err) }),
      );
    return { state: 'running' };
  }

  async testStatus(viewer: RequestUser, id: string): Promise<McpTestStatus> {
    const row = await this.mcp.getForTest(viewer, id);
    return this.statuses.get(row.id) ?? { state: 'idle' };
  }

  private errorMessage(err: unknown): string {
    if (err instanceof HttpException) {
      const response = err.getResponse();
      if (typeof response === 'string') return response;
      if (response && typeof response === 'object' && 'message' in response) {
        const message = (response as { message?: unknown }).message;
        if (typeof message === 'string') return message;
        if (Array.isArray(message)) return message.join('; ');
      }
      return err.message;
    }
    return err instanceof Error ? err.message : String(err);
  }

  async test(viewer: RequestUser, id: string): Promise<McpTestResult> {
    const row = await this.mcp.getForTest(viewer, id);
    const mcpModule = await this.sdkClient.mcpModule().catch(() => {
      throw new BadRequestException(this.i18n.t('mcp.unsupported'));
    });

    await mkdir(getUserHome(viewer.id), { recursive: true, mode: 0o700 });
    const userHome = await canonicalUserHome(viewer.id);
    // workspace-write so package managers can populate their caches in the
    // user home during the test, exactly like a real turn.
    const policy = resolveSandboxPolicy(
      { ...process.env, ...sandboxSettingsEnvOverlay(process.env) },
      { permission: 'workspace-write', userHome },
    );
    const provider = await createSandboxProvider(policy, {
      audit: (message) => console.warn(`[mcp-test] user=${viewer.id} ${message}`),
    });
    const sandbox = await createMcpSandbox(mcpModule, {
      policy,
      backend: provider.name,
      audit: (message) => console.warn(`[mcp-test] user=${viewer.id} ${message}`),
    });

    const config: PiMcpServerConfig =
      row.transport === 'http'
        ? { type: 'http', url: row.url, headers: this.parse(row.headers) }
        : {
            type: 'stdio',
            command: row.command,
            args: this.parse<string[]>(row.args),
            env: this.parse(row.env),
          };
    const transport = sandbox.createTransport(
      { name: row.name, config, source: 'oteam-test' },
      userHome,
      undefined,
    );
    const client = new mcpModule.McpClient({
      name: 'oteam-test',
      version: '1.0.0',
      requestTimeoutMs: TEST_TIMEOUT_MS,
    });

    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('test-timeout')), TEST_TIMEOUT_MS);
      });
      await Promise.race([client.connect(transport), deadline]);
      const tools = await Promise.race([
        client.listTools({ timeoutMs: TEST_TIMEOUT_MS }),
        deadline,
      ]);
      const infos: McpToolInfo[] = tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? '',
      }));
      await this.mcp.recordTestResult(id, infos);
      return { tools: infos };
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (message === 'test-timeout') {
        throw new BadRequestException(this.i18n.t('mcp.testTimeout'));
      }
      throw new BadRequestException(this.i18n.t('mcp.connectFailed', { message }));
    } finally {
      if (timer) clearTimeout(timer);
      await client.close().catch(() => undefined);
      await sandbox.dispose().catch(() => undefined);
    }
  }

  private parse<T = Record<string, string>>(raw: string): T {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return (raw === '[]' ? [] : {}) as T;
    }
  }
}