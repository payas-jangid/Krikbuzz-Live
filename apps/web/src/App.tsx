import { useEffect, useState } from 'react';
import { resolveApiBase } from './api/config';

type HealthState = 'checking' | 'ok' | 'offline';

export function App() {
  const [health, setHealth] = useState<HealthState>('checking');

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const res = await fetch(`${resolveApiBase()}/api/health`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setHealth('offline');
          return;
        }
        const data = (await res.json()) as { status?: string };
        setHealth(data.status === 'ok' ? 'ok' : 'offline');
      } catch {
        if (!controller.signal.aborted) {
          setHealth('offline');
        }
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, []);

  const healthLabel = health === 'checking' ? 'Checking…' : health === 'ok' ? 'Online' : 'Offline';

  return (
    <div className="app-shell">
      <header className="top-bar">
        <h1 className="brand">Krikbuzz Live</h1>
        <span className="status-tag" role="status" aria-live="polite">
          Phase 0 · Foundation
        </span>
      </header>

      <main className="main-section">
        <p className="lead">
          Mobile-first live cricket match centre with reconnect replay, over predictions, moderated
          fan chat, and grounded AI commentary.
        </p>

        <ul className="row-list" aria-label="System foundation status">
          <li className="row-item">
            <span className="row-label">API health</span>
            <span className="row-value tabular-nums">{healthLabel}</span>
          </li>
          <li className="row-item">
            <span className="row-label">Demo match</span>
            <span className="row-value">Scheduled (Phase 1–2)</span>
          </li>
          <li className="row-item">
            <span className="row-label">Realtime WebSocket</span>
            <span className="row-value">Scheduled (Phase 2)</span>
          </li>
          <li className="row-item">
            <span className="row-label">Predictions &amp; chat</span>
            <span className="row-value">Scheduled (Phase 3)</span>
          </li>
          <li className="row-item">
            <span className="row-label">Grounded AI</span>
            <span className="row-value">Scheduled (Phase 4)</span>
          </li>
        </ul>

        <p className="surface-note">
          Live UI, scoreboard, feed, predictions, leaderboard, chat, and Ask the match build on top
          of this foundation starting in Phase 1.
        </p>
      </main>
    </div>
  );
}
