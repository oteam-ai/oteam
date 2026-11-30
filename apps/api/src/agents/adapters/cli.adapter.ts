import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import type { ChatStreamEvent } from '@oteam/shared';
import type { TranslateFn } from '../../i18n/messages';
import { buildAgentEnv } from '../sandbox/env';
import type { AgentAdapter, AgentRunContext } from './agent-adapter';
import { formatKnowledgeSystemPrompt } from './knowledge-prompt';
import { formatSkillPreamble } from './skill-prompt';

interface CliConfig {
  command: string;
  args?: string[];
}

/** Only these CLI coding agents may be configured; arbitrary commands are RCE. */
const ALLOWED_COMMANDS = new Set(['codex', 'opencode']);

const CLI_TIMEOUT_MS = 10 * 60 * 1000;
const CLI_MAX_OUTPUT_BYTES = 10 * 1024 * 1024;

export function cliAgentsAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OTEAM_ALLOW_CLI_AGENTS === '1';
}

export class CliAdapter implements AgentAdapter {
  readonly kind = 'cli';

  constructor(private readonly t?: TranslateFn) {}

  async *run(context: AgentRunContext): AsyncGenerator<ChatStreamEvent> {
    if (!cliAgentsAllowed()) {
      yield {
        type: 'error',
        message: this.t?.('agent.cliDisabled') ?? 'CLI agents are disabled on this deployment',
      };
      return;
    }

    const cfg = (context.config ?? {}) as unknown as CliConfig;
    if (!cfg.command) {
      yield {
        type: 'error',
        message: this.t?.('cli.requiresCommand') ?? 'cli adapter requires "command" in config',
      };
      return;
    }
    if (!ALLOWED_COMMANDS.has(basename(cfg.command))) {
      yield {
        type: 'error',
        message:
          this.t?.('cli.commandNotAllowed', { command: cfg.command }) ??
          `CLI command not allowed: ${cfg.command}`,
      };
      return;
    }

    // cwd and env come from the server-side run context, never from config.
    const knowledgePrompt = formatKnowledgeSystemPrompt(context.knowledge);
    if (knowledgePrompt && cfg.command !== 'codex') {
      yield {
        type: 'error',
        message: 'This CLI agent does not support isolated knowledge evidence instructions',
      };
      return;
    }
    const args = [...(cfg.args ?? [])];
    if (knowledgePrompt) {
      args.push('-c', `developer_instructions=${JSON.stringify(knowledgePrompt)}`);
    }
    const child = spawn(cfg.command, args, {
      cwd: context.cwd,
      env: buildAgentEnv({ home: context.userHome }),
      shell: false,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const killGroup = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(killGroup, CLI_TIMEOUT_MS);
    timer.unref?.();

    const prompt = [
      formatSkillPreamble(context.skills ?? []),
      context.message,
    ]
      .filter((part) => part !== '')
      .join('\n\n');
    child.stdin.write(`${prompt}\n`);
    child.stdin.end();

    const closed = new Promise<number | null>((resolve) =>
      child.on('close', resolve),
    );

    let outputBytes = 0;
    let truncated = false;
    const withinLimit = (chunk: Buffer): boolean => {
      outputBytes += chunk.length;
      if (outputBytes > CLI_MAX_OUTPUT_BYTES) {
        if (!truncated) {
          truncated = true;
          killGroup();
        }
        return false;
      }
      return true;
    };

    try {
      // Consume stderr concurrently so the pipe never blocks while we stream stdout.
      let stderr = '';
      const stderrDone = (async (): Promise<void> => {
        if (!child.stderr) return;
        for await (const chunk of child.stderr) {
          if (!withinLimit(chunk)) break;
          stderr += chunk.toString('utf-8');
        }
      })();

      if (child.stdout) {
        for await (const chunk of child.stdout) {
          if (!withinLimit(chunk)) break;
          const text = chunk.toString('utf-8');
          if (text) yield { type: 'text-delta', delta: text };
        }
      }

      await stderrDone;
      if (stderr) yield { type: 'text-delta', delta: stderr };

      const code = await closed;
      if (truncated) {
        yield {
          type: 'text-delta',
          delta: '\n[output truncated: exceeded the 10 MiB limit]',
        };
      }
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
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null && child.signalCode === null) killGroup();
    }
  }
}