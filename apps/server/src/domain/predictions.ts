/**
 * Pure over-prediction domain rules.
 *
 * Scoring invariant:
 *   - 10 points for exact bucket match
 *   -  3 points for adjacent bucket ("0-5" <-> "6-10", "6-10" <-> "11+")
 *   -  0 points otherwise ("0-5" vs "11+")
 *
 * Locking invariant:
 *   A fan may only predict an over that has NOT started yet.
 *   We check both legalBalls (Math.ceil(legalBalls / 6)) AND whether any ball
 *   (including an opening wide/no-ball) already exists in that over.
 */
import { BALLS_PER_OVER } from './cricket-scoring.js';
import type { Match } from './entities.js';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface Prediction {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  /** Null until the over finishes; 0, 3, or 10 once scored. */
  pointsAwarded: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  totalPredictions: number;
}

export function isValidPredictionBucket(value: string): value is PredictionBucket {
  return (PREDICTION_BUCKETS as readonly string[]).includes(value);
}

/**
 * Maps total runs scored in an over (including extras) to its bucket.
 */
export function bucketForRuns(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  return '11+';
}

/**
 * Scores a fan's predicted bucket against the actual runs scored in that over.
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actual = bucketForRuns(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/**
 * Checks whether a target (innings, over) is still open for predictions.
 *
 * Examples during innings 1 (20-over match):
 *   legalBalls = 0 (no ball bowled yet)  -> ceil(0/6) = 0 -> over 1..20 OPEN
 *   legalBalls = 1 (0.1 bowled)          -> ceil(1/6) = 1 -> over 1 LOCKED, 2..20 OPEN
 *   legalBalls = 6 (1.0 finished)        -> ceil(6/6) = 1 -> over 1 LOCKED, 2..20 OPEN
 *   legalBalls = 7 (1.1 bowled)          -> ceil(7/6) = 2 -> over 1..2 LOCKED, 3..20 OPEN
 *
 * If an opening wide/no-ball has already been bowled in `over`, passing
 * `overHasAnyBall = true` locks that over immediately as well.
 */
export function checkPredictionOpen(
  match: Match,
  innings: number,
  over: number,
  overHasAnyBall = false,
): { open: true } | { open: false; reason: string } {
  if (match.status === 'completed') {
    return { open: false, reason: 'Match is already completed.' };
  }
  if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
    return { open: false, reason: 'Innings must be 1 or 2.' };
  }
  if (!Number.isInteger(over) || over < 1 || over > match.oversPerInnings) {
    return { open: false, reason: `Over must be between 1 and ${match.oversPerInnings}.` };
  }
  if (innings < match.currentInnings) {
    return { open: false, reason: `Innings ${innings} has already finished.` };
  }
  if (innings === match.currentInnings) {
    const active = match.innings.find((inn) => inn.number === match.currentInnings);
    const highestStartedOver = Math.ceil((active?.legalBalls ?? 0) / BALLS_PER_OVER);
    if (over <= highestStartedOver || overHasAnyBall) {
      return { open: false, reason: `Over ${over} has already started and is locked.` };
    }
  }
  return { open: true };
}
