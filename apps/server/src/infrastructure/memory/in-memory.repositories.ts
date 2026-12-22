import { randomUUID } from 'node:crypto';
import type { CreateUserInput, UserRepository } from '../../application/ports/auth.port.js';
import type { ChatRepository } from '../../application/ports/chat.port.js';
import type { AppendBallResult, MatchRepository } from '../../application/ports/match.port.js';
import type {
  CreatePredictionInput,
  PredictionRepository,
} from '../../application/ports/prediction.port.js';
import type { ChatMessage } from '../../domain/chat.js';
import { applyBallToInnings, getCurrentOverNumber } from '../../domain/cricket-scoring.js';
import type { Ball, BallInput, InningsState, Match, User } from '../../domain/entities.js';
import { ConflictError, NotFoundError } from '../../domain/errors.js';
import {
  scorePrediction,
  type LeaderboardEntry,
  type Prediction,
} from '../../domain/predictions.js';

/**
 * In-memory repositories sharing the exact same domain rules as Prisma.
 * Used for fast offline unit/contract tests and local dev without Docker.
 */
export class InMemoryUserRepository implements UserRepository {
  private readonly usersById = new Map<string, User>();
  private readonly userIdsByEmail = new Map<string, string>();

  async findByEmail(email: string): Promise<User | null> {
    const id = this.userIdsByEmail.get(email.toLowerCase());
    if (!id) return null;
    const found = this.usersById.get(id);
    return found ? { ...found } : null;
  }

  async findById(id: string): Promise<User | null> {
    const found = this.usersById.get(id);
    return found ? { ...found } : null;
  }

  async create(input: CreateUserInput): Promise<User> {
    const normalizedEmail = input.email.toLowerCase();
    if (this.userIdsByEmail.has(normalizedEmail)) {
      throw new ConflictError('An account with this email already exists.');
    }

    const user: User = {
      id: randomUUID(),
      email: normalizedEmail,
      passwordHash: input.passwordHash,
      name: input.name,
      role: input.role,
      createdAt: new Date().toISOString(),
    };
    this.usersById.set(user.id, user);
    this.userIdsByEmail.set(normalizedEmail, user.id);
    return { ...user };
  }
}

function cloneMatch(match: Match): Match {
  return {
    ...match,
    innings: match.innings.map((inn) => ({ ...inn })),
  };
}

export function createDemoMatch(id = 'demo', oversPerInnings = 20): Match {
  return {
    id,
    title: 'IND vs AUS · T20 Demo',
    teamA: 'IND',
    teamB: 'AUS',
    status: 'live',
    oversPerInnings,
    currentInnings: 1,
    currentOver: 1,
    currentSeq: 0,
    innings: [
      {
        number: 1,
        battingTeam: 'IND',
        bowlingTeam: 'AUS',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        summary: null,
      },
      {
        number: 2,
        battingTeam: 'AUS',
        bowlingTeam: 'IND',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        summary: null,
      },
    ],
  };
}

export class InMemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<string, Match>();
  private readonly ballsByMatch = new Map<string, Ball[]>();

  constructor(seedMatches: Match[] = [createDemoMatch()]) {
    for (const match of seedMatches) {
      this.matches.set(match.id, cloneMatch(match));
      this.ballsByMatch.set(match.id, []);
    }
  }

  async listMatches(): Promise<Match[]> {
    return [...this.matches.values()].map(cloneMatch);
  }

  async findMatchById(matchId: string): Promise<Match | null> {
    const match = this.matches.get(matchId);
    return match ? cloneMatch(match) : null;
  }

  async listBallsSince(matchId: string, sinceSeq: number): Promise<Ball[]> {
    const balls = this.ballsByMatch.get(matchId) ?? [];
    return balls.filter((b) => b.seq > sinceSeq).map((b) => ({ ...b }));
  }

  async appendBall(matchId: string, input: BallInput): Promise<AppendBallResult> {
    const match = this.matches.get(matchId);
    if (!match) {
      throw new NotFoundError(`Match "${matchId}" not found.`);
    }

    const activeIndex = match.innings.findIndex((i) => i.number === match.currentInnings);
    const activeInnings = match.innings[activeIndex];
    if (!activeInnings) {
      throw new NotFoundError(
        `Active innings ${match.currentInnings} missing for match "${matchId}".`,
      );
    }

    const nextSeq = match.currentSeq + 1;
    const applied = applyBallToInnings(activeInnings, input, match.oversPerInnings);

    const ball: Ball = {
      id: randomUUID(),
      matchId,
      innings: activeInnings.number,
      seq: nextSeq,
      over: applied.derivedBall.over,
      ballInOver: applied.derivedBall.ballInOver,
      batsman: input.batsman,
      bowler: input.bowler,
      runsOffBat: input.runsOffBat,
      extras: input.extras,
      totalRuns: applied.derivedBall.totalRuns,
      extraType: input.extraType,
      isLegal: applied.derivedBall.isLegal,
      isWicket: input.isWicket,
      wicketType: input.wicketType ?? null,
      commentary: null,
      createdAt: new Date().toISOString(),
    };

    const nextInningsList: InningsState[] = match.innings.map((inn, idx) =>
      idx === activeIndex ? applied.nextInnings : inn,
    );

    let nextCurrentInnings = match.currentInnings;
    let nextStatus = match.status;
    if (applied.inningsComplete) {
      if (match.currentInnings < 2) {
        nextCurrentInnings = 2;
      } else {
        nextStatus = 'completed';
      }
    }

    const activeAfter = nextInningsList.find((i) => i.number === nextCurrentInnings);
    const updatedMatch: Match = {
      ...match,
      currentSeq: nextSeq,
      currentInnings: nextCurrentInnings,
      currentOver: getCurrentOverNumber(activeAfter?.legalBalls ?? 0),
      status: nextStatus,
      innings: nextInningsList,
    };

    this.matches.set(matchId, updatedMatch);
    const list = this.ballsByMatch.get(matchId) ?? [];
    list.push(ball);
    this.ballsByMatch.set(matchId, list);

    return {
      ball: { ...ball },
      match: cloneMatch(updatedMatch),
      overComplete: applied.overComplete,
      inningsComplete: applied.inningsComplete,
    };
  }

  async resetMatchLoop(matchId: string): Promise<Match> {
    const match = this.matches.get(matchId);
    if (!match) {
      throw new NotFoundError(`Match "${matchId}" not found.`);
    }

    const resetMatch: Match = {
      ...match,
      status: 'live',
      currentInnings: 1,
      currentOver: 1,
      // Keep currentSeq strictly monotonic across loops so WS replay never breaks.
      currentSeq: match.currentSeq,
      innings: match.innings.map((inn) => ({
        ...inn,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        summary: null,
      })),
    };

    this.matches.set(matchId, resetMatch);
    this.ballsByMatch.set(matchId, []);
    return cloneMatch(resetMatch);
  }

  async updateBallCommentary(matchId: string, seq: number, commentary: string): Promise<void> {
    const list = this.ballsByMatch.get(matchId);
    const ball = list?.find((b) => b.seq === seq);
    if (ball) {
      ball.commentary = commentary;
    }
  }

  async updateInningsSummary(
    matchId: string,
    inningsNumber: number,
    summary: string,
  ): Promise<void> {
    const match = this.matches.get(matchId);
    const innings = match?.innings.find((i) => i.number === inningsNumber);
    if (innings) {
      innings.summary = summary;
    }
  }
}

export class InMemoryPredictionRepository implements PredictionRepository {
  private readonly rows: Prediction[] = [];

  constructor(
    private readonly matches: InMemoryMatchRepository,
    private readonly users: InMemoryUserRepository,
  ) {}

  async create(input: CreatePredictionInput): Promise<Prediction> {
    const duplicate = this.rows.find(
      (p) =>
        p.matchId === input.matchId &&
        p.userId === input.userId &&
        p.innings === input.innings &&
        p.over === input.over,
    );
    if (duplicate) {
      throw new ConflictError('You already submitted a prediction for this over.');
    }

    const prediction: Prediction = {
      id: randomUUID(),
      matchId: input.matchId,
      userId: input.userId,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      pointsAwarded: null,
      createdAt: new Date().toISOString(),
    };
    this.rows.push(prediction);
    return { ...prediction };
  }

  async listByMatchAndUser(matchId: string, userId: string): Promise<Prediction[]> {
    return this.rows
      .filter((p) => p.matchId === matchId && p.userId === userId)
      .sort((a, b) => a.innings - b.innings || a.over - b.over)
      .map((p) => ({ ...p }));
  }

  async getOverSummary(
    matchId: string,
    innings: number,
    over: number,
  ): Promise<{ totalRuns: number; ballCount: number }> {
    const allBalls = await this.matches.listBallsSince(matchId, 0);
    const overBalls = allBalls.filter((b) => b.innings === innings && b.over === over);
    const totalRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    return { totalRuns, ballCount: overBalls.length };
  }

  async scoreOver(
    matchId: string,
    innings: number,
    over: number,
    actualRuns: number,
  ): Promise<number> {
    let scored = 0;
    for (const row of this.rows) {
      if (
        row.matchId === matchId &&
        row.innings === innings &&
        row.over === over &&
        row.pointsAwarded === null
      ) {
        row.pointsAwarded = scorePrediction(row.bucket, actualRuns);
        scored += 1;
      }
    }
    return scored;
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
    const totals = new Map<
      string,
      { userId: string; name: string; points: number; exactHits: number; totalPredictions: number }
    >();

    for (const row of this.rows) {
      if (row.matchId !== matchId) continue;
      let entry = totals.get(row.userId);
      if (!entry) {
        const user = await this.users.findById(row.userId);
        entry = {
          userId: row.userId,
          name: user?.name ?? 'Fan',
          points: 0,
          exactHits: 0,
          totalPredictions: 0,
        };
        totals.set(row.userId, entry);
      }

      entry.totalPredictions += 1;
      if (row.pointsAwarded !== null) {
        entry.points += row.pointsAwarded;
        if (row.pointsAwarded === 10) {
          entry.exactHits += 1;
        }
      }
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

  clearForMatch(matchId: string): void {
    for (let i = this.rows.length - 1; i >= 0; i -= 1) {
      if (this.rows[i]?.matchId === matchId) {
        this.rows.splice(i, 1);
      }
    }
  }
}

export class InMemoryChatRepository implements ChatRepository {
  private readonly messages: ChatMessage[] = [];

  constructor(private readonly users: InMemoryUserRepository) {}

  async create(input: { matchId: string; userId: string; text: string }): Promise<ChatMessage> {
    const user = await this.users.findById(input.userId);
    const message: ChatMessage = {
      id: randomUUID(),
      matchId: input.matchId,
      userId: input.userId,
      userName: user?.name ?? 'Fan',
      text: input.text,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(message);
    return { ...message };
  }

  async listRecent(matchId: string, limit = 50): Promise<ChatMessage[]> {
    const matchMsgs = this.messages.filter((m) => m.matchId === matchId);
    return matchMsgs.slice(-limit).map((m) => ({ ...m }));
  }
}
