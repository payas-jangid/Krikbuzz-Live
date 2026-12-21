import type { Ball, BallInput, Match, UserRole } from '../../domain/entities.js';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors.js';
import type { AppendBallResult, MatchRepository } from '../ports/match.port.js';

export async function listMatches(matches: MatchRepository): Promise<Match[]> {
  return matches.listMatches();
}

export async function getBallsSince(
  matches: MatchRepository,
  matchId: string,
  sinceSeq: number,
): Promise<Ball[]> {
  if (!Number.isInteger(sinceSeq) || sinceSeq < 0) {
    throw new ValidationError('Query parameter "since" must be a non-negative integer.');
  }

  const match = await matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }

  return matches.listBallsSince(matchId, sinceSeq);
}

/**
 * Records a simulated delivery for a match.
 * Role is checked both at the HTTP middleware AND here (defense in depth),
 * so even an internal caller cannot accidentally bypass the admin check.
 */
export async function simulateBall(
  matches: MatchRepository,
  actorRole: UserRole,
  matchId: string,
  input: BallInput,
): Promise<AppendBallResult> {
  if (actorRole !== 'admin') {
    throw new ForbiddenError('Only admins can simulate deliveries.');
  }

  const match = await matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }

  if (input.runsOffBat < 0 || input.extras < 0) {
    throw new ValidationError('Runs and extras cannot be negative.');
  }

  return matches.appendBall(matchId, input);
}
