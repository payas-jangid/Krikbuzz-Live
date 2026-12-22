import { ConflictError, NotFoundError, ValidationError } from '../../domain/errors.js';
import {
  checkPredictionOpen,
  isValidPredictionBucket,
  type LeaderboardEntry,
  type Prediction,
} from '../../domain/predictions.js';
import type { EventBus } from '../ports/event-bus.port.js';
import type { MatchRepository } from '../ports/match.port.js';
import type { PredictionRepository } from '../ports/prediction.port.js';

export interface SubmitPredictionDeps {
  matches: MatchRepository;
  predictions: PredictionRepository;
}

/**
 * Validates and persists one fan prediction for an upcoming over.
 * Checks both match state (locked once over starts) and DB uniqueness
 * (one prediction per fan per over).
 */
export async function submitPrediction(
  deps: SubmitPredictionDeps,
  input: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: string;
  },
): Promise<Prediction> {
  if (!isValidPredictionBucket(input.bucket)) {
    throw new ValidationError('Prediction bucket must be one of "0-5", "6-10", or "11+".');
  }

  const match = await deps.matches.findMatchById(input.matchId);
  if (!match) {
    throw new NotFoundError(`Match "${input.matchId}" not found.`);
  }

  // Checking actual ball rows catches even an opening wide/no-ball at 0.0.
  const overSummary = await deps.predictions.getOverSummary(
    input.matchId,
    input.innings,
    input.over,
  );
  const openCheck = checkPredictionOpen(
    match,
    input.innings,
    input.over,
    overSummary.ballCount > 0,
  );
  if (!openCheck.open) {
    // Out-of-range innings/over is a 400; an already-started/finished over is a 409 conflict.
    if (openCheck.reason.startsWith('Innings must') || openCheck.reason.startsWith('Over must')) {
      throw new ValidationError(openCheck.reason);
    }
    throw new ConflictError(openCheck.reason);
  }

  return deps.predictions.create({
    matchId: input.matchId,
    userId: input.userId,
    innings: input.innings,
    over: input.over,
    bucket: input.bucket,
  });
}

export async function getMyPredictions(
  deps: SubmitPredictionDeps,
  matchId: string,
  userId: string,
): Promise<Prediction[]> {
  const match = await deps.matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }
  return deps.predictions.listByMatchAndUser(matchId, userId);
}

export async function getMatchLeaderboard(
  deps: SubmitPredictionDeps,
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const match = await deps.matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }
  return deps.predictions.getLeaderboard(matchId);
}

/**
 * Called right after an over (or innings) completes.
 * Scores all predictions for that over and broadcasts the refreshed leaderboard.
 */
export async function settleCompletedOver(
  predictions: PredictionRepository,
  eventBus: EventBus | undefined,
  input: { matchId: string; innings: number; over: number },
): Promise<{ scoredCount: number; leaderboard: LeaderboardEntry[] }> {
  const summary = await predictions.getOverSummary(input.matchId, input.innings, input.over);
  const scoredCount = await predictions.scoreOver(
    input.matchId,
    input.innings,
    input.over,
    summary.totalRuns,
  );
  const leaderboard = await predictions.getLeaderboard(input.matchId);

  if (eventBus && scoredCount > 0) {
    await eventBus.publish({
      type: 'leaderboard',
      matchId: input.matchId,
      leaderboard,
    });
  }

  return { scoredCount, leaderboard };
}
