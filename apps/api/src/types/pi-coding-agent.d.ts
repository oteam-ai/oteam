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
    getActiveToolNames(): string[];
    bindExtensions(bindings: ExtensionBindings): Promise<void>;
    readonly isIdle: boolean;
  }

  export interface ExtensionError {
    extensionPath: string;
    event: string;
    error: string;
    stack?: string;
  }

  export interface ExtensionBindings {
    mode?: 'tui' | 'rpc' | 'json' | 'print';
    onError?: (error: ExtensionError) => void;
    abortHandler?: () => void;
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
    registerMcpServer(name: string, config: PiMcpServerConfig): void;
  }

  export type PiExtensionFactory = (pi: PiExtensionAPI) => void | Promise<void>;

  /** MCP server configuration accepted by pi.registerMcpServer. */
  export interface PiMcpServerConfig {
    type?: 'stdio' | 'http';
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    cwd?: string;
    url?: string;
    headers?: Record<string, string>;
    exposure?: 'direct' | 'codemode' | 'hidden';
    toolExposure?: Record<string, 'direct' | 'codemode' | 'hidden'>;
    enabled?: boolean;
    /** Per-request timeout in seconds. */
    timeout?: number;
    description?: string;
  }

  /** Structural subset of @earendil-works/pi-mcp's McpTransport. */
  export interface PiMcpTransport {
    start(): Promise<void>;
    send(message: unknown, options?: { signal?: AbortSignal }): Promise<void>;
    close(): Promise<void>;
    onMessage(listener: (message: unknown) => void): () => void;
    onError(listener: (error: Error) => void): () => void;
    onClose(listener: () => void): () => void;
    setProtocolVersion?(version: string): void;
  }

  export interface PiMcpServerEntry {
    name: string;
    config: PiMcpServerConfig;
    source: string;
    scope?: 'global' | 'project' | 'extension';
  }

  export type PiMcpTransportFactory = (
    entry: PiMcpServerEntry,
    cwd: string,
    authProvider: unknown,
  ) => PiMcpTransport;

  export interface McpExtensionOptions {
    loadConfig?: (ctx: unknown) => {
      servers: PiMcpServerEntry[];
      errors: string[];
      autoEnableCodemode?: boolean;
    };
    createTransport?: PiMcpTransportFactory;
    credentials?: unknown;
    logPath?: string;
    openUrl?: (url: string) => void;
    updateConfig?: (entry: unknown, patch: unknown) => void;
    startupWaitMs?: number;
  }

  export function createMcpExtension(options?: McpExtensionOptions): PiExtensionFactory;

  export class SettingsManager {
    static inMemory(
      settings?: Record<string, unknown>,
      options?: { projectTrusted?: boolean },
    ): SettingsManager;
  }

  export interface PiResourceLoaderOptions {
    cwd: string;
    agentDir?: string;
    settingsManager?: SettingsManager;
    extensionFactories?: PiExtensionFactory[];
    additionalSkillPaths?: string[];
    noExtensions?: boolean;
    noContextFiles?: boolean;
    noSkills?: boolean;
    noPromptTemplates?: boolean;
    noThemes?: boolean;
    disabledBuiltinExtensions?: string[];
  appendSystemPrompt?: string[];
  }

  export class DefaultResourceLoader {
    constructor(options: PiResourceLoaderOptions);
    reload(options?: unknown): Promise<void>;
  }

  export function getAgentDir(): string;

  /** Opaque handle for SDK-created tool definitions passed to customTools. */
  export interface ToolDefinition {
    name: string;
    label?: string;
    description?: string;
    parameters?: unknown;
    promptSnippet?: string;
    promptGuidelines?: string[];
  }

  export interface ReadOperations {
    readFile: (absolutePath: string) => Promise<Buffer>;
    access: (absolutePath: string) => Promise<void>;
    detectImageMimeType?: (absolutePath: string) => Promise<string | null | undefined>;
  }

  export interface WriteOperations {
    writeFile: (absolutePath: string, content: string) => Promise<void>;
    mkdir: (dir: string) => Promise<void>;
  }

  export interface EditOperations {
    readFile: (absolutePath: string) => Promise<Buffer>;
    writeFile: (absolutePath: string, content: string) => Promise<void>;
    access: (absolutePath: string) => Promise<void>;
  }

  export interface LsOperations {
    exists: (absolutePath: string) => Promise<boolean> | boolean;
    stat: (absolutePath: string) => Promise<{ isDirectory: () => boolean }> | { isDirectory: () => boolean };
    readdir: (absolutePath: string) => Promise<string[]> | string[];
  }

  export interface FindOperations {
    exists: (absolutePath: string) => Promise<boolean> | boolean;
    glob: (
      pattern: string,
      cwd: string,
      options: { ignore: string[]; limit: number },
    ) => Promise<string[]> | string[];
  }

  export interface BashOperations {
    /** timeout is in seconds; report signal kills as exitCode 128 + signum.
     * Throw Error('aborted') on abort and Error('timeout:<seconds>') on timeout. */
    exec: (
      command: string,
      cwd: string,
      options: {
        onData: (data: Buffer) => void;
        signal?: AbortSignal;
        timeout?: number;
        env?: NodeJS.ProcessEnv;
      },
    ) => Promise<{ exitCode: number | null }>;
  }

  export function createReadToolDefinition(
    cwd: string,
    options?: { operations?: ReadOperations; autoResizeImages?: boolean },
  ): ToolDefinition;
  export function createWriteToolDefinition(
    cwd: string,
    options?: { operations?: WriteOperations },
  ): ToolDefinition;
  export function createEditToolDefinition(
    cwd: string,
    options?: { operations?: EditOperations },
  ): ToolDefinition;
  export function createLsToolDefinition(
    cwd: string,
    options?: { operations?: LsOperations },
  ): ToolDefinition;
  export function createFindToolDefinition(
    cwd: string,
    options?: { operations?: FindOperations },
  ): ToolDefinition;
  export function createBashToolDefinition(
    cwd: string,
    options?: {
      operations?: BashOperations;
      exposeSessionEnvironment?: boolean;
      commandPrefix?: string;
      shellPath?: string;
    },
  ): ToolDefinition;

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
    customTools?: ToolDefinition[];
    sessionManager?: SessionManager;
    settingsManager?: SettingsManager;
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