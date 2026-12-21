/**
 * Core domain types shared across layers.
 * Kept deliberately plain (no ORM decorators, no framework imports).
 */

export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

/**
 * Safe projection returned in API responses — never exposes passwordHash.
 */
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export type MatchStatus = 'live' | 'completed';

export type ExtraType = 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';

export interface BallInput {
  batsman: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType?: string | null;
}

export interface Ball {
  id: string;
  matchId: string;
  innings: number;
  /** Strictly increasing integer sequence number per match (used for replay). */
  seq: number;
  /** 1-indexed over number (balls 0.1..0.6 are over 1, 1.1..1.6 are over 2). */
  over: number;
  /** Legal ball count within the over (1..6 for legal balls; 0..5 for extras). */
  ballInOver: number;
  batsman: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  /** Total team runs added on this delivery (runsOffBat + extras). */
  totalRuns: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  /** Filled asynchronously by the AI commentary worker in Phase 4. */
  commentary: string | null;
  createdAt: string;
}

export interface InningsState {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  /** Counts ONLY legal deliveries (wides and no-balls never increment this). */
  legalBalls: number;
  /** Formatted cricket overs string, e.g. "0.0", "1.4", "20.0". */
  overs: string;
  /** Runs per over (rounded to 2 decimals; 0 when no legal balls bowled). */
  runRate: number;
  summary: string | null;
}

export interface Match {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  oversPerInnings: number;
  currentInnings: number;
  /** 1-indexed over currently being bowled (or next over if 0 legal balls bowled). */
  currentOver: number;
  /** Latest persisted ball sequence number (0 if no balls bowled yet). */
  currentSeq: number;
  innings: InningsState[];
}
