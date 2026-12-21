/**
 * Pure cricket scoring rules.
 *
 * Why this file has zero imports:
 * Every scoring invariant is a pure function you can test in milliseconds and
 * explain line-by-line during the walkthrough without touching a database.
 */
import type { BallInput, ExtraType, InningsState } from './entities.js';

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS_PER_INNINGS = 10;

/**
 * In cricket, wides and no-balls are illegal deliveries:
 * they add penalty runs to the total, but the bowler must re-bowl the ball.
 * Byes and leg-byes DO count as legal balls.
 */
export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL';
}

/**
 * Formats legal ball count into standard cricket notation:
 *   0  -> "0.0"
 *   1  -> "0.1"
 *   6  -> "1.0"
 *   11 -> "1.5"
 */
export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / BALLS_PER_OVER);
  const ballsInCurrentOver = safeBalls % BALLS_PER_OVER;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Calculates current run rate (runs per 6 legal balls).
 * Returns 0 safely before the first legal ball to avoid divide-by-zero / Infinity.
 */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  const rate = (runs * BALLS_PER_OVER) / legalBalls;
  return Number(rate.toFixed(2));
}

/**
 * Returns the 1-indexed over number currently in progress.
 * Examples (before the delivery is bowled):
 *   legalBalls = 0  -> over 1 (about to bowl 0.1)
 *   legalBalls = 5  -> over 1 (about to bowl 0.6)
 *   legalBalls = 6  -> over 2 (about to bowl 1.1)
 */
export function getCurrentOverNumber(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / BALLS_PER_OVER) + 1;
}

export interface AppliedBallResult {
  nextInnings: InningsState;
  derivedBall: {
    over: number;
    ballInOver: number;
    totalRuns: number;
    isLegal: boolean;
  };
  /** True when the batting side reached 10 wickets or bowled all allotted overs. */
  inningsComplete: boolean;
  /** True when a legal delivery just finished the 6th ball of an over. */
  overComplete: boolean;
}

/**
 * Pure state transition that applies one delivery to an innings snapshot.
 */
export function applyBallToInnings(
  innings: InningsState,
  input: BallInput,
  oversPerInnings: number,
): AppliedBallResult {
  const legal = isLegalDelivery(input.extraType);
  const totalRuns = input.runsOffBat + input.extras;

  // Determine which over this delivery belongs to BEFORE incrementing legalBalls.
  // That way legal ball #6 belongs to over 1 (ballInOver = 6), NOT over 2 (ballInOver = 0).
  const over = getCurrentOverNumber(innings.legalBalls);
  const nextLegalBalls = legal ? innings.legalBalls + 1 : innings.legalBalls;
  const ballInOver = legal
    ? ((nextLegalBalls - 1) % BALLS_PER_OVER) + 1
    : innings.legalBalls % BALLS_PER_OVER;

  const nextRuns = innings.runs + totalRuns;
  const nextWickets = input.isWicket
    ? Math.min(MAX_WICKETS_PER_INNINGS, innings.wickets + 1)
    : innings.wickets;

  const maxLegalBalls = oversPerInnings * BALLS_PER_OVER;
  const overComplete = legal && nextLegalBalls % BALLS_PER_OVER === 0;
  const inningsComplete = nextWickets >= MAX_WICKETS_PER_INNINGS || nextLegalBalls >= maxLegalBalls;

  const nextInnings: InningsState = {
    ...innings,
    runs: nextRuns,
    wickets: nextWickets,
    legalBalls: nextLegalBalls,
    overs: formatOvers(nextLegalBalls),
    runRate: calculateRunRate(nextRuns, nextLegalBalls),
  };

  return {
    nextInnings,
    derivedBall: {
      over,
      ballInOver,
      totalRuns,
      isLegal: legal,
    },
    inningsComplete,
    overComplete,
  };
}
