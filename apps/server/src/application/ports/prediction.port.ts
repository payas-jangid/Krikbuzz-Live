import type { LeaderboardEntry, Prediction, PredictionBucket } from '../../domain/predictions.js';

export interface CreatePredictionInput {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

/**
 * Persistence boundary for predictions and match leaderboards.
 * Implementations MUST enforce UNIQUE(matchId, userId, innings, over)
 * and throw ConflictError (409) on duplicate submissions.
 */
export interface PredictionRepository {
  create(input: CreatePredictionInput): Promise<Prediction>;
  listByMatchAndUser(matchId: string, userId: string): Promise<Prediction[]>;
  /**
   * Scores every unscored prediction for (matchId, innings, over) using `actualRuns`
   * and returns how many predictions were updated.
   */
  scoreOver(matchId: string, innings: number, over: number, actualRuns: number): Promise<number>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;
  /**
   * Returns total runs scored (off bat + extras) in a specific (matchId, innings, over),
   * and whether at least one delivery (including wides/no-balls) has occurred in it.
   */
  getOverSummary(
    matchId: string,
    innings: number,
    over: number,
  ): Promise<{ totalRuns: number; ballCount: number }>;
}
