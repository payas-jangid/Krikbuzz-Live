import type { ChatMessage } from '../../domain/chat.js';

export interface ChatRepository {
  create(input: { matchId: string; userId: string; text: string }): Promise<ChatMessage>;
  /**
   * Returns the most recent chat messages for a match, ordered oldest -> newest.
   */
  listRecent(matchId: string, limit?: number): Promise<ChatMessage[]>;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds the client should wait before retrying when blocked. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitDecision>;
}

export interface ModerationDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Port for AI chat moderation.
 * Phase 3 ships a deterministic offline adapter ($0 in tests/CI).
 * Phase 4 plugs Gemini (with safe fallback) behind the exact same interface.
 */
export interface ModerationProvider {
  moderate(text: string): Promise<ModerationDecision>;
}
