import { spawn } from 'node:child_process';
import type { ChatStreamEvent } from '@oteam/shared';
import type { TranslateFn } from '../../i18n/messages';
import type { AgentAdapter, AgentRunContext } from './agent-adapter';
import { formatSkillPreamble } from './skill-prompt';

interface CliConfig {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
}

export class CliAdapter implements AgentAdapter {
  readonly kind = 'cli';

  constructor(private readonly t?: TranslateFn) {}

  async *run(context: AgentRunContext): AsyncGenerator<ChatStreamEvent> {
    const cfg = (context.config ?? {}) as unknown as CliConfig;
    if (!cfg.command) {
      yield {
        type: 'error',
        message: this.t?.('cli.requiresCommand') ?? 'cli adapter requires "command" in config',
      };
      return;
    }

    const child = spawn(cfg.command, cfg.args ?? [], {
      cwd: cfg.cwd ?? process.cwd(),
      env: { ...process.env, ...(cfg.env ?? {}) },
      shell: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const prompt = [formatSkillPreamble(context.skills ?? []), context.message]
      .filter((part) => part !== '')
      .join('\n\n');
    child.stdin.write(`${prompt}\n`);
    child.stdin.end();

    const closed = new Promise<number | null>((resolve) =>
      child.on('close', resolve),
    );

    // Consume stderr concurrently so the pipe never blocks while we stream stdout.
    let stderr = '';
    const stderrDone = (async (): Promise<void> => {
      if (!child.stderr) return;
      for await (const chunk of child.stderr) {
        stderr += chunk.toString('utf-8');
      }
    })();

    if (child.stdout) {
      for await (const chunk of child.stdout) {
        const text = chunk.toString('utf-8');
        if (text) yield { type: 'text-delta', delta: text };
      }
    }

    await stderrDone;
    if (stderr) yield { type: 'text-delta', delta: stderr };

    const code = await closed;
    if (code !== 0) {
      yield {
        type: 'error',
        message:
          this.t?.('cli.exitCode', { code: code ?? 'unknown' }) ??
          `agent cli exited with code ${code}`,
      };
      return;
    }
    yield { type: 'done', messageId: '' };
  }
}
