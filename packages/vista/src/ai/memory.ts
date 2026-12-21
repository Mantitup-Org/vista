import type { AgentMemory, Message } from './types';

export interface InMemoryStoreOptions {
  maxMessages?: number;
  ttlMs?: number;
}

export class InMemoryStore implements AgentMemory {
  private sessions = new Map<string, { messages: Message[]; expiresAt: number }>();
  private maxMessages: number;
  private ttlMs?: number;

  constructor(options: InMemoryStoreOptions = {}) {
    this.maxMessages = options.maxMessages || 100;
    this.ttlMs = options.ttlMs;
  }

  async get(sessionId: string): Promise<Message[]> {
    this.cleanExpired();
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    return [...session.messages];
  }

  async save(sessionId: string, messages: Message[]): Promise<void> {
    const trimmed = messages.slice(-this.maxMessages);

    // Trimming by count alone can decapitate a tool exchange: the window may
    // begin with `tool` result messages whose requesting `assistant` message
    // (the one carrying `toolCalls`) fell outside it. Replaying those orphaned
    // results confuses providers, so drop the leading run of `tool` messages.
    let start = 0;
    while (start < trimmed.length && trimmed[start].role === 'tool') {
      start++;
    }
    const sanitized = start > 0 ? trimmed.slice(start) : trimmed;

    const expiresAt = this.ttlMs ? Date.now() + this.ttlMs : Infinity;
    this.sessions.set(sessionId, { messages: sanitized, expiresAt });
  }

  async clear(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  private cleanExpired(): void {
    if (!this.ttlMs) return;
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (session.expiresAt <= now) {
        this.sessions.delete(id);
      }
    }
  }
}

export const defaultMemoryStore = new InMemoryStore();
