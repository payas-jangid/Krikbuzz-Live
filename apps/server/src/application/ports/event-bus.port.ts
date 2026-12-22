import type { ChatMessage } from '../../domain/chat.js';
import type { Ball, Match } from '../../domain/entities.js';
import type { LeaderboardEntry } from '../../domain/predictions.js';

/**
 * Contract for WebSocket ball messages:
 * Every ball MUST contain `"type": "ball"` and an increasing integer `"seq"`.
 * Spreading Ball fields at the top level keeps the wire format flat and matches
 * automated contract checks directly (msg.type === "ball", msg.seq === 1).
 */
export interface BallEvent extends Ball {
  type: 'ball';
  match: Match;
}

/**
 * Broadcast when the always-live demo match loops back to 0/0 after completing
 * innings 2. Note: `currentSeq` is NOT reset, so reconnecting clients stay consistent.
 */
export interface MatchResetEvent {
  type: 'match_reset';
  matchId: string;
  match: Match;
}

/**
 * Broadcast after a chat message passes rate limiting and AI moderation.
 */
export interface ChatEvent extends ChatMessage {
  type: 'chat';
}

/**
 * Broadcast whenever an over completes and predictions are scored.
 */
export interface LeaderboardEvent {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

/**
 * Broadcast asynchronously AFTER the live ball event so LLM latency never
 * blocks real-time delivery (< 1s fan-out).
 */
export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
}

/**
 * Broadcast asynchronously when an innings finishes with 3 AI highlights (G2).
 */
export interface InningsSummaryEvent {
  type: 'innings_summary';
  matchId: string;
  innings: number;
  summary: string;
}

export type RealtimeEvent =
  | BallEvent
  | MatchResetEvent
  | ChatEvent
  | LeaderboardEvent
  | CommentaryEvent
  | InningsSummaryEvent;

/**
 * Pub/Sub abstraction so the WebSocket gateway does not know whether fan-out is
 * single-node (InMemoryEventBus) or multi-instance (RedisEventBus for G1).
 */
export interface EventBus {
  publish(event: RealtimeEvent): Promise<void>;
  subscribe(matchId: string, handler: (event: RealtimeEvent) => void): () => void;
  close(): Promise<void>;
}
