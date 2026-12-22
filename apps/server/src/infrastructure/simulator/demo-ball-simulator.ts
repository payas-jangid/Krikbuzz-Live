import type { EventBus } from '../../application/ports/event-bus.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';
import type { Ball, BallInput, Match } from '../../domain/entities.js';

export interface DemoBallSimulatorOptions {
  matchId: string;
  intervalMs: number;
  matches: MatchRepository;
  eventBus: EventBus;
  generateDelivery: (match: Match) => BallInput;
  /** Called when an over (or innings) completes so predictions can be scored. */
  onOverComplete?: (context: { matchId: string; innings: number; over: number }) => Promise<void>;
  /** Called after ball broadcast (fire-and-forget) for async AI commentary & G2 summary. */
  onBallPersisted?: (context: { ball: Ball; inningsComplete: boolean }) => void;
  /** Called when the always-live demo match loops back to 0/0. */
  onMatchReset?: (matchId: string) => void;
}

/**
 * Always-live background simulator driving the "demo" match forever.
 *
 * Key safeguards:
 *  - `inFlight` flag prevents overlapping ticks if the database is briefly slow.
 *  - When innings 2 finishes, calls `resetMatchLoop()` so the match restarts at
 *    0/0 while keeping `currentSeq` strictly increasing (no WS replay bugs!).
 */
export class DemoBallSimulator {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;

  constructor(private readonly options: DemoBallSimulatorOptions) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.options.intervalMs);
    // Allow graceful process exit if tests forget to call stop().
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Executes one simulation step. Public so tests can drive it deterministically.
   */
  async tick(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;

    try {
      const current = await this.options.matches.findMatchById(this.options.matchId);
      if (!current) {
        return;
      }

      if (current.status === 'completed') {
        const resetMatch = await this.options.matches.resetMatchLoop(this.options.matchId);
        this.options.onMatchReset?.(this.options.matchId);
        await this.options.eventBus.publish({
          type: 'match_reset',
          matchId: resetMatch.id,
          match: resetMatch,
        });
        return;
      }

      const delivery = this.options.generateDelivery(current);
      const result = await this.options.matches.appendBall(this.options.matchId, delivery);

      await this.options.eventBus.publish({
        type: 'ball',
        ...result.ball,
        match: result.match,
      });

      // Fire-and-forget: AI commentary and innings summary must never stall the tick loop.
      this.options.onBallPersisted?.({
        ball: result.ball,
        inningsComplete: result.inningsComplete,
      });

      if ((result.overComplete || result.inningsComplete) && this.options.onOverComplete) {
        await this.options.onOverComplete({
          matchId: this.options.matchId,
          innings: result.ball.innings,
          over: result.ball.over,
        });
      }
    } catch (err) {
      console.error(`[simulator] tick error for "${this.options.matchId}":`, err);
    } finally {
      this.inFlight = false;
    }
  }
}
