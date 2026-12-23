import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import type { LeaderboardEntry, Match, Prediction, PredictionBucket, User } from '../api/types';

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export interface PredictionsPanelProps {
  match: Match;
  user: User | null;
  myPredictions: Prediction[];
  leaderboard: LeaderboardEntry[];
  onSubmit: (input: { innings: number; over: number; bucket: PredictionBucket }) => Promise<void>;
  onRequireAuth: () => void;
}

export function PredictionsPanel({
  match,
  user,
  myPredictions,
  leaderboard,
  onSubmit,
  onRequireAuth,
}: PredictionsPanelProps) {
  const active =
    match.innings.find((inn) => inn.number === match.currentInnings) ?? match.innings[0];
  const legalBalls = active?.legalBalls ?? 0;

  // Match the server rule: ceil(legalBalls / 6) is the highest started over.
  const highestStartedOver = Math.ceil(legalBalls / 6);
  const minOpenOver = Math.min(match.oversPerInnings, highestStartedOver + 1);
  const hasOpenOver = match.status === 'live' && highestStartedOver < match.oversPerInnings;

  const openOvers: number[] = [];
  if (hasOpenOver) {
    for (let o = minOpenOver; o <= match.oversPerInnings; o += 1) {
      openOvers.push(o);
    }
  }

  const [selectedOver, setSelectedOver] = useState(minOpenOver);
  // Clamp synchronously during render so <select> never points to a locked over
  // for even a single frame while live deliveries arrive every ~2.5s.
  const effectiveOver = selectedOver < minOpenOver ? minOpenOver : selectedOver;

  const [bucket, setBucket] = useState<PredictionBucket>('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!user) {
      setFeedback(null);
    }
  }, [user]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }

    const targetOver = effectiveOver;
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmit({ innings: match.currentInnings, over: targetOver, bucket });
      setFeedback({
        kind: 'ok',
        text: `Locked prediction "${bucket}" for innings ${match.currentInnings}, over ${targetOver}.`,
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to submit prediction right now.';
      setFeedback({ kind: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div aria-label="Predictions and leaderboard">
      <section className="panel-section">
        <h3 className="panel-title">Predict next over</h3>
        <p className="panel-caption">
          10 pts exact bucket · 3 pts adjacent · Locked once the over begins.
        </p>

        {!user ? (
          <button type="button" className="btn btn-primary" onClick={onRequireAuth}>
            Sign in to predict
          </button>
        ) : !hasOpenOver ? (
          <p className="feedback-msg feedback-msg--muted">
            No upcoming overs are open for prediction right now.
          </p>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="field-group">
              <label htmlFor="predict-over" className="field-label">
                Target over (Innings {match.currentInnings})
              </label>
              <select
                id="predict-over"
                name="over"
                className="field-select tabular-nums"
                value={effectiveOver}
                onChange={(e) => setSelectedOver(Number(e.target.value))}
              >
                {openOvers.map((overNum) => (
                  <option key={overNum} value={overNum}>
                    Over {overNum}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <span className="field-label" id="predict-bucket-label">
                Runs bucket
              </span>
              <div className="bucket-grid" role="group" aria-labelledby="predict-bucket-label">
                {BUCKETS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className="bucket-btn tabular-nums"
                    aria-pressed={bucket === option}
                    onClick={() => setBucket(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Submitting…' : `Lock prediction (${bucket})`}
            </button>
          </form>
        )}

        {feedback && (
          <p
            className={
              feedback.kind === 'error' ? 'feedback-msg' : 'feedback-msg feedback-msg--muted'
            }
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </p>
        )}
      </section>

      {user && myPredictions.length > 0 && (
        <section className="panel-section">
          <h3 className="panel-title">Your predictions</h3>
          <ul className="hairline-list">
            {[...myPredictions].reverse().map((p) => (
              <li key={p.id} className="kv-row">
                <span className="tabular-nums">
                  Inn {p.innings} · Over {p.over} · {p.bucket}
                </span>
                <span className="kv-muted tabular-nums">
                  {p.pointsAwarded === null ? 'Pending' : `${p.pointsAwarded} pts`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel-section">
        <div className="section-heading">
          <span>Leaderboard</span>
          <span className="section-meta tabular-nums">
            {leaderboard.length} {leaderboard.length === 1 ? 'fan' : 'fans'}
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="empty-state">No scored predictions yet.</p>
        ) : (
          <ul className="hairline-list">
            {leaderboard.map((entry) => (
              <li key={entry.userId} className="kv-row">
                <span>
                  <span className="kv-muted tabular-nums">#{entry.rank} </span>
                  {entry.name}
                </span>
                <span className="tabular-nums">
                  {entry.points} pts <span className="kv-muted">({entry.exactHits} exact)</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
