import type { Ball, Match } from '../../domain/entities.js';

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

export type RealtimeEvent = BallEvent | MatchResetEvent;

/**
 * Pub/Sub abstraction so the WebSocket gateway does not know whether fan-out is
 * single-node (InMemoryEventBus) or multi-instance (RedisEventBus for G1).
 */
export interface EventBus {
  publish(event: RealtimeEvent): Promise<void>;
  subscribe(matchId: string, handler: (event: RealtimeEvent) => void): () => void;
  close(): Promise<void>;
}
