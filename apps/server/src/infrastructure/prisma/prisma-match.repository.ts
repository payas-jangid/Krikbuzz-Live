import {
  ExtraType as PrismaExtraType,
  MatchStatus as PrismaMatchStatus,
  type PrismaClient,
} from '@prisma/client';
import type { AppendBallResult, MatchRepository } from '../../application/ports/match.port.js';
import {
  applyBallToInnings,
  calculateRunRate,
  formatOvers,
  getCurrentOverNumber,
} from '../../domain/cricket-scoring.js';
import type {
  Ball,
  BallInput,
  ExtraType,
  InningsState,
  Match,
  MatchStatus,
} from '../../domain/entities.js';
import { NotFoundError } from '../../domain/errors.js';

function mapStatus(status: PrismaMatchStatus): MatchStatus {
  return status === PrismaMatchStatus.COMPLETED ? 'completed' : 'live';
}

function mapExtraType(extraType: PrismaExtraType): ExtraType {
  return extraType;
}

function mapInnings(row: {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  summary: string | null;
}): InningsState {
  return {
    number: row.number,
    battingTeam: row.battingTeam,
    bowlingTeam: row.bowlingTeam,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legalBalls,
    overs: formatOvers(row.legalBalls),
    runRate: calculateRunRate(row.runs, row.legalBalls),
    summary: row.summary,
  };
}

function mapMatch(row: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: PrismaMatchStatus;
  oversPerInnings: number;
  currentInnings: number;
  currentSeq: number;
  innings: Array<{
    number: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    summary: string | null;
  }>;
}): Match {
  const innings = [...row.innings].sort((a, b) => a.number - b.number).map(mapInnings);
  const activeInnings = innings.find((i) => i.number === row.currentInnings) ?? innings[0];
  return {
    id: row.id,
    title: row.title,
    teamA: row.teamA,
    teamB: row.teamB,
    status: mapStatus(row.status),
    oversPerInnings: row.oversPerInnings,
    currentInnings: row.currentInnings,
    currentOver: getCurrentOverNumber(activeInnings?.legalBalls ?? 0),
    currentSeq: row.currentSeq,
    innings,
  };
}

function mapBall(row: {
  id: string;
  matchId: string;
  innings: number;
  seq: number;
  over: number;
  ballInOver: number;
  batsman: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: PrismaExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  commentary: string | null;
  createdAt: Date;
}): Ball {
  return {
    id: row.id,
    matchId: row.matchId,
    innings: row.innings,
    seq: row.seq,
    over: row.over,
    ballInOver: row.ballInOver,
    batsman: row.batsman,
    bowler: row.bowler,
    runsOffBat: row.runsOffBat,
    extras: row.extras,
    totalRuns: row.runsOffBat + row.extras,
    extraType: mapExtraType(row.extraType),
    isLegal: row.isLegal,
    isWicket: row.isWicket,
    wicketType: row.wicketType,
    commentary: row.commentary,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaMatchRepository implements MatchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listMatches(): Promise<Match[]> {
    const rows = await this.prisma.match.findMany({
      include: { innings: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapMatch);
  }

  async findMatchById(matchId: string): Promise<Match | null> {
    const row = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { innings: true },
    });
    return row ? mapMatch(row) : null;
  }

  async listBallsSince(matchId: string, sinceSeq: number): Promise<Ball[]> {
    const rows = await this.prisma.ball.findMany({
      where: {
        matchId,
        seq: { gt: sinceSeq },
      },
      orderBy: { seq: 'asc' },
    });
    return rows.map(mapBall);
  }

  /**
   * Appends a ball inside a single database transaction.
   * Why atomic? Incrementing Match.currentSeq via { increment: 1 } acquires a
   * row-level lock on the Match row, guaranteeing no two concurrent requests
   * can ever receive the same ball sequence number.
   */
  async appendBall(matchId: string, input: BallInput): Promise<AppendBallResult> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the match row and allocate the next monotonic sequence number.
      const bumpedMatch = await tx.match.update({
        where: { id: matchId },
        data: { currentSeq: { increment: 1 } },
        include: { innings: true },
      });

      const activeRow = bumpedMatch.innings.find((i) => i.number === bumpedMatch.currentInnings);
      if (!activeRow) {
        throw new NotFoundError(
          `Active innings ${bumpedMatch.currentInnings} missing for match "${matchId}".`,
        );
      }

      const applied = applyBallToInnings(mapInnings(activeRow), input, bumpedMatch.oversPerInnings);

      const createdBall = await tx.ball.create({
        data: {
          matchId,
          innings: activeRow.number,
          seq: bumpedMatch.currentSeq,
          over: applied.derivedBall.over,
          ballInOver: applied.derivedBall.ballInOver,
          batsman: input.batsman,
          bowler: input.bowler,
          runsOffBat: input.runsOffBat,
          extras: input.extras,
          extraType: input.extraType as PrismaExtraType,
          isLegal: applied.derivedBall.isLegal,
          isWicket: input.isWicket,
          wicketType: input.wicketType ?? null,
        },
      });

      await tx.innings.update({
        where: { id: activeRow.id },
        data: {
          runs: applied.nextInnings.runs,
          wickets: applied.nextInnings.wickets,
          legalBalls: applied.nextInnings.legalBalls,
        },
      });

      let nextCurrentInnings = bumpedMatch.currentInnings;
      let nextStatus = bumpedMatch.status;
      if (applied.inningsComplete) {
        if (bumpedMatch.currentInnings < 2) {
          nextCurrentInnings = 2;
        } else {
          nextStatus = PrismaMatchStatus.COMPLETED;
        }
      }

      const finalMatchRow =
        nextCurrentInnings !== bumpedMatch.currentInnings || nextStatus !== bumpedMatch.status
          ? await tx.match.update({
              where: { id: matchId },
              data: {
                currentInnings: nextCurrentInnings,
                status: nextStatus,
              },
              include: { innings: true },
            })
          : await tx.match.findUniqueOrThrow({
              where: { id: matchId },
              include: { innings: true },
            });

      return {
        ball: mapBall(createdBall),
        match: mapMatch(finalMatchRow),
        overComplete: applied.overComplete,
        inningsComplete: applied.inningsComplete,
      };
    });
  }

  /**
   * Loops the always-live demo match back to 0/0 without resetting currentSeq.
   * Keeping currentSeq monotonic guarantees connected/reconnecting WebSocket
   * clients never treat fresh deliveries as already-seen duplicates.
   */
  async resetMatchLoop(matchId: string): Promise<Match> {
    return this.prisma.$transaction(async (tx) => {
      await tx.ball.deleteMany({ where: { matchId } });
      await tx.prediction.deleteMany({ where: { matchId } });
      await tx.innings.updateMany({
        where: { matchId },
        data: {
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          summary: null,
        },
      });

      const resetRow = await tx.match.update({
        where: { id: matchId },
        data: {
          status: PrismaMatchStatus.LIVE,
          currentInnings: 1,
        },
        include: { innings: true },
      });

      return mapMatch(resetRow);
    });
  }

  async updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
    await this.prisma.ball.updateMany({
      where: { matchId, seq },
      data: { commentary },
    });
  }

  async updateInningsSummary(
    matchId: string,
    inningsNumber: number,
    summary: string,
  ): Promise<void> {
    await this.prisma.innings.updateMany({
      where: { matchId, number: inningsNumber },
      data: { summary },
    });
  }
}
