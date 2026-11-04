/**
 * Minimal ambient type declarations for `@earendil-works/pi-coding-agent`.
 *
 * The package is published as ESM and is currently installed globally on the
 * host rather than inside this pnpm workspace. These declarations let the API
 * type-check against the SDK surface without requiring the dependency to be
 * installed locally; the actual package types take precedence once it is added
 * to `apps/api/package.json` and installed.
 */
declare module '@earendil-works/pi-coding-agent' {
  export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

  export type AssistantMessageEvent =
    | { type: 'start'; partial: unknown }
    | { type: 'text_start'; contentIndex: number; partial: unknown }
    | { type: 'text_delta'; contentIndex: number; delta: string; partial: unknown }
    | { type: 'text_end'; contentIndex: number; content: string; partial: unknown }
    | { type: 'thinking_start'; contentIndex: number; partial: unknown }
    | { type: 'thinking_delta'; contentIndex: number; delta: string; partial: unknown }
    | { type: 'thinking_end'; contentIndex: number; content: string; partial: unknown }
    | { type: 'toolcall_start'; contentIndex: number; partial: unknown }
    | { type: 'toolcall_delta'; contentIndex: number; delta: string; partial: unknown }
    | { type: 'toolcall_end'; contentIndex: number; toolCall: unknown; partial: unknown }
    | { type: 'done'; reason: string; message: unknown }
    | { type: 'error'; reason: string; error: unknown };

  export type AgentSessionEvent =
    | { type: 'agent_start' }
    | { type: 'agent_end'; messages: unknown[]; willRetry: boolean }
    | { type: 'agent_settled'; aborted: boolean }
    | { type: 'turn_start' }
    | { type: 'turn_end'; message: unknown; toolResults: unknown[] }
    | { type: 'message_start'; message: unknown }
    | { type: 'message_update'; message: unknown; assistantMessageEvent: AssistantMessageEvent }
    | { type: 'message_end'; message: unknown }
    | { type: 'tool_execution_start'; toolCallId: string; toolName: string; args: unknown }
    | { type: 'tool_execution_update'; toolCallId: string; toolName: string; args: unknown; partialResult: unknown }
    | { type: 'tool_execution_end'; toolCallId: string; toolName: string; result: unknown; isError: boolean; durationMs?: number }
    | { type: 'bash_execution_update'; id?: string; delta: string };

  export type AgentSessionEventListener = (event: AgentSessionEvent) => void;

  export class AgentSession {
    subscribe(listener: AgentSessionEventListener): () => void;
    prompt(
      text: string,
      options?: {
        expandPromptTemplates?: boolean;
        streamingBehavior?: 'steer' | 'followUp';
      },
    ): Promise<void>;
    abort(): Promise<void>;
    waitForIdle(): Promise<void>;
    dispose(): void;
    getLastAssistantText(): string | undefined;
    readonly isIdle: boolean;
  }

  export class SessionManager {
    static inMemory(cwd?: string, options?: unknown, entries?: unknown[]): SessionManager;
  }

  export interface PiToolCallEvent {
    type: 'tool_call';
    toolCallId: string;
    toolName: string;
    input: unknown;
  }

  export interface PiToolCallResult {
    block?: boolean;
    reason?: string;
  }

  export interface PiExtensionAPI {
    on(
      event: 'tool_call',
      handler: (
        event: PiToolCallEvent,
      ) => Promise<PiToolCallResult | void> | PiToolCallResult | void,
    ): void;
  }

  export type PiExtensionFactory = (pi: PiExtensionAPI) => void;

  export interface PiResourceLoaderOptions {
    cwd: string;
    agentDir?: string;
    extensionFactories?: PiExtensionFactory[];
    noExtensions?: boolean;
  }

  export class DefaultResourceLoader {
    constructor(options: PiResourceLoaderOptions);
  }

  export function getAgentDir(): string;

  export interface CreateAgentSessionOptions {
    resourceLoader?: unknown;
    cwd?: string;
    agentDir?: string;
    model?: unknown;
    modelRuntime?: ModelRuntime;
    thinkingLevel?: ThinkingLevel;
    noTools?: 'all' | 'builtin';
    tools?: string[];
    excludeTools?: string[];
    sessionManager?: SessionManager;
    settingsManager?: unknown;
  }

  export interface CreateModelRuntimeOptions {
    authPath?: string;
    modelsPath?: string | null;
    allowModelNetwork?: boolean;
    refreshOnCreate?: boolean;
  }

  export class ModelRuntime {
    static create(options?: CreateModelRuntimeOptions): Promise<ModelRuntime>;
    getModel(providerId: string, modelId: string): unknown;
  }

  export interface CreateAgentSessionResult {
    session: AgentSession;
    extensionsResult: unknown;
    modelFallbackMessage?: string;
  }

  export function createAgentSession(
    options?: CreateAgentSessionOptions,
  ): Promise<CreateAgentSessionResult>;
}
