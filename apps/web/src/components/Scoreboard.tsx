import type { Match } from '../api/types';

export interface ScoreboardProps {
  match: Match;
}

export function Scoreboard({ match }: ScoreboardProps) {
  const active =
    match.innings.find((inn) => inn.number === match.currentInnings) ?? match.innings[0];
  const other = match.innings.find((inn) => inn.number !== active?.number);
  const completedSummaries = match.innings.filter((inn) => inn.summary);

  return (
    <section className="scoreboard" aria-label="Live scoreboard">
      <div className="match-meta-row">
        <h2 className="match-title">{match.title}</h2>
        <span className="tabular-nums">
          {match.status === 'live'
            ? `Innings ${match.currentInnings} · Over ${match.currentOver}`
            : 'Match complete'}
        </span>
      </div>

      {active && (
        <div className="score-main">
          <div className="score-primary">
            <span className="score-team">{active.battingTeam}</span>
            <span className="score-figures tabular-nums" aria-live="polite">
              {active.runs}/{active.wickets}
            </span>
            <span className="score-overs tabular-nums">({active.overs})</span>
          </div>
          <span className="score-rate tabular-nums">RR {active.runRate.toFixed(2)}</span>
        </div>
      )}

      {other && (other.legalBalls > 0 || other.runs > 0 || match.currentInnings > 1) && (
        <div className="innings-secondary-row">
          <span>{other.battingTeam}</span>
          <span className="tabular-nums">
            {other.runs}/{other.wickets} ({other.overs}) · RR {other.runRate.toFixed(2)}
          </span>
        </div>
      )}

      {completedSummaries.map((inn) => (
        <aside
          key={inn.number}
          className="summary-block"
          aria-label={`Innings ${inn.number} AI summary`}
        >
          <p className="summary-heading">Innings {inn.number} Summary · AI Highlights</p>
          <p className="summary-text tabular-nums">{inn.summary}</p>
        </aside>
      ))}
    </section>
  );
}
