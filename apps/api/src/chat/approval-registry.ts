/**
 * In-memory bridge between a running agent turn (which awaits a tool approval)
 * and the authenticated HTTP endpoint that resolves it.
 *
 * A single NestJS process owns both sides, so a module-level registry is
 * sufficient; pending entries time out and resolve to "denied" if the client
 * disconnects without answering.
 */
interface PendingApproval {
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

class ApprovalRegistry {
  private readonly pending = new Map<string, PendingApproval>();

  /** Register a decision before the request event is streamed to the client. */
  request(id: string, timeoutMs = 300_000): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(false);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
    });
  }

  /** Resolve a pending decision; returns false when the id is unknown. */
  resolve(id: string, approved: boolean): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    entry.resolve(approved);
    return true;
  }

  /** Resolve all pending decisions for a cancelled turn. */
  cancel(id: string): void {
    this.resolve(id, false);
  }
}

export const approvalRegistry = new ApprovalRegistry();
