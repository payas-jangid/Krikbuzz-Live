import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';

interface QaEntry {
  id: number;
  question: string;
  answer: string;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'How many wickets have fallen?',
  'How many fours and sixes?',
  'What is the weather?',
];

export interface AskPanelProps {
  onAsk: (question: string) => Promise<string>;
}

export function AskPanel({ onAsk }: AskPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaEntry[]>([]);

  async function submitQuestion(q: string) {
    const trimmed = q.trim();
    if (!trimmed) {
      setError('Type a question about the match.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const answer = await onAsk(trimmed);
      setHistory((prev) => [{ id: Date.now(), question: trimmed, answer }, ...prev]);
      setQuestion('');
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'Unable to answer right now. Try again.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section className="panel-section" aria-label="Ask the match AI">
      <h3 className="panel-title">Ask the match</h3>
      <p className="panel-caption">
        Grounded strictly in stored ball-by-ball stats. Out-of-scope questions are refused.
      </p>

      <div className="chip-row" aria-label="Suggested questions">
        {SUGGESTIONS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="chip-btn"
            disabled={loading}
            onClick={() => void submitQuestion(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit}>
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <div className="inline-form">
          <input
            id="ask-input"
            name="question"
            type="text"
            className="field-input"
            placeholder="e.g. Who is the top scorer?"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={loading}>
            {loading ? 'Asking…' : 'Ask'}
          </button>
        </div>
      </form>

      {error && (
        <p className="feedback-msg" role="alert">
          {error}
        </p>
      )}

      {history.length === 0 ? (
        <p className="empty-state">Ask a stat question to see a grounded answer.</p>
      ) : (
        <ul className="hairline-list" aria-live="polite">
          {history.map((item) => (
            <li key={item.id} className="qa-item">
              <p className="qa-q">{item.question}</p>
              <p className="qa-a tabular-nums">{item.answer}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
