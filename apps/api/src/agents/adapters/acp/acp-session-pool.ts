import { AcpRpcClient } from './acp-client';

export interface PooledAcpSession {
  conversationId: string;
  agentId: string;
  commandKey: string;
  cwd: string;
  client: AcpRpcClient;
  sessionId: string;
  lastUsedAt: number;
}

const IDLE_TTL_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * In-memory pool of live ACP sessions keyed by `conversationId`.
 *
 * Hybrid switching policy:
 * - Same provider (`agentId` + `commandKey` + `cwd` unchanged): reuse the live
 *   ACP subprocess & `sessionId`, preserving native context and prompt cache,
 *   while allowing model / thinking-level changes via `session/set_config_option`.
 * - Cross-provider switch (different `agentId`, or switching to Pi): dispose the
 *   previous subprocess cleanly and let the new provider start with history context.
 */
class AcpSessionPool {
  private readonly sessions = new Map<string, PooledAcpSession>();
  private sweepTimer: NodeJS.Timeout | null = null;

  getReusable(
    conversationId: string,
    agentId: string,
    commandKey: string,
    cwd: string,
  ): PooledAcpSession | null {
    const existing = this.sessions.get(conversationId);
    if (!existing) return null;

    if (
      existing.client.isClosed ||
      existing.agentId !== agentId ||
      existing.commandKey !== commandKey ||
      existing.cwd !== cwd
    ) {
      this.dispose(conversationId);
      return null;
    }

    existing.lastUsedAt = Date.now();
    return existing;
  }

  set(session: PooledAcpSession): void {
    const prev = this.sessions.get(session.conversationId);
    if (prev && prev.client !== session.client) {
      prev.client.close();
    }
    session.lastUsedAt = Date.now();
    this.sessions.set(session.conversationId, session);
    this.ensureSweeper();
  }

  touch(conversationId: string): void {
    const existing = this.sessions.get(conversationId);
    if (existing) existing.lastUsedAt = Date.now();
  }

  dispose(conversationId: string): void {
    const existing = this.sessions.get(conversationId);
    if (!existing) return;
    this.sessions.delete(conversationId);
    existing.client.close();
  }

  disposeAll(): void {
    for (const [, entry] of this.sessions) {
      entry.client.close();
    }
    this.sessions.clear();
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  private ensureSweeper(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      const now = Date.now();
      for (const [convId, entry] of this.sessions) {
        if (entry.client.isClosed || now - entry.lastUsedAt > IDLE_TTL_MS) {
          this.sessions.delete(convId);
          entry.client.close();
        }
      }
      if (this.sessions.size === 0 && this.sweepTimer) {
        clearInterval(this.sweepTimer);
        this.sweepTimer = null;
      }
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }
}

export const acpSessionPool = new AcpSessionPool();
