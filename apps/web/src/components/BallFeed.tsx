import type { Ball } from '../api/types';

export interface BallFeedProps {
  balls: Ball[];
  lastSeq: number;
}

function formatBadge(ball: Ball): { label: string; highlight: boolean } {
  if (ball.isWicket) return { label: 'W', highlight: true };
  if (ball.extraType === 'WIDE') return { label: `${ball.totalRuns}WD`, highlight: false };
  if (ball.extraType === 'NO_BALL') return { label: `${ball.totalRuns}NB`, highlight: false };
  if (ball.extraType === 'BYE') return { label: `${ball.totalRuns}B`, highlight: false };
  if (ball.extraType === 'LEG_BYE') return { label: `${ball.totalRuns}LB`, highlight: false };
  if (ball.runsOffBat === 6 || ball.runsOffBat === 4) {
    return { label: String(ball.runsOffBat), highlight: true };
  }
  return { label: String(ball.runsOffBat), highlight: false };
}

function formatBallSummary(ball: Ball): string {
  if (ball.isWicket) {
    return `${ball.bowler} to ${ball.batsman} — Wicket (${ball.wicketType ?? 'out'})`;
  }
  if (ball.extraType !== 'NONE') {
    return `${ball.bowler} to ${ball.batsman} — ${ball.totalRuns} (${ball.extraType.toLowerCase().replace('_', ' ')})`;
  }
  const suffix = ball.runsOffBat === 1 ? 'run' : 'runs';
  return `${ball.bowler} to ${ball.batsman} — ${ball.runsOffBat} ${suffix}`;
}

export function BallFeed({ balls, lastSeq }: BallFeedProps) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section aria-label="Ball-by-ball feed">
      <div className="section-heading">
        <span>Ball-by-ball</span>
        <span className="section-meta tabular-nums">
          {ordered.length} balls · seq #{lastSeq}
        </span>
      </div>

      {ordered.length === 0 ? (
        <p className="empty-state">Waiting for the next delivery…</p>
      ) : (
        <ul className="hairline-list">
          {ordered.map((ball) => {
            const badge = formatBadge(ball);
            return (
              <li key={`${ball.matchId}-${ball.seq}`} className="ball-row">
                <span className="ball-over tabular-nums">
                  {ball.over - 1}.{ball.ballInOver}
                </span>
                <span
                  className={
                    badge.highlight
                      ? 'ball-badge ball-badge--highlight tabular-nums'
                      : 'ball-badge tabular-nums'
                  }
                >
                  {badge.label}
                </span>
                <div className="ball-body">
                  <div className="ball-title">
                    <span>{formatBallSummary(ball)}</span>
                    <span className="ball-seq tabular-nums">#{ball.seq}</span>
                  </div>
                  <p className="ball-commentary">{ball.commentary ?? 'Generating commentary…'}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
