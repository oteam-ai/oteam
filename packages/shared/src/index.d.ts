export declare const API_PREFIX = "/api";
export type AgentAdapterKind = 'cli' | 'http' | 'mcp' | 'pi';
export interface Agent {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    adapter: AgentAdapterKind;
    config: Record<string, unknown>;
    enabled: boolean;
    createdAt: string;
    updatedAt: string;
}
export interface User {
    id: string;
    email: string;
    name: string;
    createdAt: string;
}
export interface Conversation {
    id: string;
    userId: string;
    agentId: string | null;
    title: string;
    createdAt: string;
    updatedAt: string;
}
export type MessageRole = 'user' | 'assistant' | 'system';
export interface Message {
    id: string;
    conversationId: string;
    role: MessageRole;
    content: string;
    createdAt: string;
}
export interface AuthResponse {
    user: User;
    token: string;
}
export interface ChatRequest {
    agentId: string;
    conversationId?: string;
    message: string;
    history?: {
        role: MessageRole;
        content: string;
    }[];
}
export type ChatStreamEvent = {
    type: 'meta';
    conversationId: string;
    agentId: string;
} | {
    type: 'text-delta';
    delta: string;
} | {
    type: 'tool-call';
    name: string;
    args: unknown;
} | {
    type: 'done';
    messageId: string;
} | {
    type: 'error';
    message: string;
};
export type ChatWsEvent = {
    type: 'status';
    status: 'started' | 'completed' | 'failed';
    conversationId: string;
    agentId: string;
} | {
    type: 'text-delta';
    delta: string;
};
