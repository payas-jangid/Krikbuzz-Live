import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  CreatePredictionInput,
  PredictionRepository,
} from '../../application/ports/prediction.port.js';
import { ConflictError } from '../../domain/errors.js';
import {
  scorePrediction,
  type LeaderboardEntry,
  type Prediction,
  type PredictionBucket,
} from '../../domain/predictions.js';

function mapPredictionRow(row: {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: string;
  pointsAwarded: number | null;
  createdAt: Date;
}): Prediction {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    innings: row.innings,
    over: row.over,
    bucket: row.bucket as PredictionBucket,
    pointsAwarded: row.pointsAwarded,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaPredictionRepository implements PredictionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async create(input: CreatePredictionInput): Promise<Prediction> {
    try {
      const row = await this.prisma.prediction.create({
        data: {
          matchId: input.matchId,
          userId: input.userId,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
        },
      });
      return mapPredictionRow(row);
    } catch (err) {
      // Translate UNIQUE(matchId, userId, innings, over) violation into HTTP 409.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('You already submitted a prediction for this over.');
      }
      throw err;
    }
  }

  async listByMatchAndUser(matchId: string, userId: string): Promise<Prediction[]> {
    const rows = await this.prisma.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ innings: 'asc' }, { over: 'asc' }],
    });
    return rows.map(mapPredictionRow);
  }

  async getOverSummary(
    matchId: string,
    innings: number,
    over: number,
  ): Promise<{ totalRuns: number; ballCount: number }> {
    const aggregate = await this.prisma.ball.aggregate({
      where: { matchId, innings, over },
      _sum: { runsOffBat: true, extras: true },
      _count: { id: true },
    });

    return {
      totalRuns: (aggregate._sum.runsOffBat ?? 0) + (aggregate._sum.extras ?? 0),
      ballCount: aggregate._count.id,
    };
  }

  async scoreOver(
    matchId: string,
    innings: number,
    over: number,
    actualRuns: number,
  ): Promise<number> {
    const pending = await this.prisma.prediction.findMany({
      where: { matchId, innings, over, pointsAwarded: null },
    });
    if (pending.length === 0) {
      return 0;
    }

    await this.prisma.$transaction(
      pending.map((row) =>
        this.prisma.prediction.update({
          where: { id: row.id },
          data: {
            pointsAwarded: scorePrediction(row.bucket as PredictionBucket, actualRuns),
          },
        }),
      ),
    );

    return pending.length;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const rows = await this.prisma.prediction.findMany({
      where: { matchId },
      include: { user: { select: { name: true } } },
    });

    const totals = new Map<
      string,
      { userId: string; name: string; points: number; exactHits: number; totalPredictions: number }
    >();

    for (const row of rows) {
      const current = totals.get(row.userId) ?? {
        userId: row.userId,
        name: row.user.name,
        points: 0,
        exactHits: 0,
        totalPredictions: 0,
      };
      current.totalPredictions += 1;
      if (row.pointsAwarded !== null) {
        current.points += row.pointsAwarded;
        if (row.pointsAwarded === 10) {
          current.exactHits += 1;
        }
      }
      totals.set(row.userId, current);
    }

    return [...totals.values()]
      .sort(
        (a, b) => b.points - a.points || b.exactHits - a.exactHits || a.name.localeCompare(b.name),
      )
      .map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
      }));
  }
}
