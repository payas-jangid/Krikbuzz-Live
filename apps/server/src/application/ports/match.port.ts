import type { Ball, BallInput, Match } from '../../domain/entities.js';

export interface AppendBallResult {
  ball: Ball;
  match: Match;
  overComplete: boolean;
  inningsComplete: boolean;
}

/**
 * Persistence boundary for matches and balls.
 * Implementations MUST guarantee monotonic ball `seq` inside an atomic write
 * (e.g. a PostgreSQL transaction with UNIQUE(matchId, seq)).
 */
export interface MatchRepository {
  listMatches(): Promise<Match[]>;
  findMatchById(matchId: string): Promise<Match | null>;
  /**
   * Returns all balls for a match where seq > sinceSeq, strictly ordered ASC.
   */
  listBallsSince(matchId: string, sinceSeq: number): Promise<Ball[]>;
  /**
   * Atomically increments match.currentSeq, updates innings totals using
   * domain scoring rules, handles innings transitions, and persists the ball.
   */
  appendBall(matchId: string, input: BallInput): Promise<AppendBallResult>;
  /**
   * Resets match scores & innings back to 0/0 so the always-live demo match
   * can loop forever — while keeping `currentSeq` strictly increasing!
   */
  resetMatchLoop(matchId: string): Promise<Match>;
  /**
   * Saves asynchronously generated AI commentary for a single delivery.
   */
  updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void>;
  /**
   * Saves the AI-generated 3-highlight summary when an innings finishes (G2).
   */
  updateInningsSummary(matchId: string, inningsNumber: number, summary: string): Promise<void>;
}
