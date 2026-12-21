"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultMemoryStore = exports.InMemoryStore = void 0;
class InMemoryStore {
    sessions = new Map();
    maxMessages;
    ttlMs;
    constructor(options = {}) {
        this.maxMessages = options.maxMessages || 100;
        this.ttlMs = options.ttlMs;
    }
    async get(sessionId) {
        this.cleanExpired();
        const session = this.sessions.get(sessionId);
        if (!session)
            return [];
        return [...session.messages];
    }
    async save(sessionId, messages) {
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
    async clear(sessionId) {
        this.sessions.delete(sessionId);
    }
    cleanExpired() {
        if (!this.ttlMs)
            return;
        const now = Date.now();
        for (const [id, session] of this.sessions.entries()) {
            if (session.expiresAt <= now) {
                this.sessions.delete(id);
            }
        }
    }
}
exports.InMemoryStore = InMemoryStore;
exports.defaultMemoryStore = new InMemoryStore();
