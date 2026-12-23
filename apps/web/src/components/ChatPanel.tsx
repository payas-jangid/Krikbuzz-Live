import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import type { ChatMessage, User } from '../api/types';

const CHAT_MAX_LENGTH = 300;

export interface ChatPanelProps {
  messages: ChatMessage[];
  user: User | null;
  onSend: (text: string) => Promise<void>;
  onRequireAuth: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({ messages, user, onSend, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }

    const trimmed = text.trim();
    if (!trimmed) {
      setError('Enter a message before sending.');
      return;
    }

    setSending(true);
    setError(null);
    try {
      await onSend(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setError(`Slow down — rate limit reached. Try again in ${err.retryAfterSeconds}s.`);
        } else if (err.status === 422) {
          setError(`Blocked by moderation: ${err.message}`);
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel-section" aria-label="Live fan chat">
      <h3 className="panel-title">Fan chat</h3>
      <p className="panel-caption">Max 5 messages per 10s · AI moderated.</p>

      <div className="chat-list" role="log" aria-live="polite" aria-label="Chat messages">
        {messages.length === 0 ? (
          <p className="empty-state">No messages yet. Say hello to the room.</p>
        ) : (
          <ul className="hairline-list">
            {messages.map((msg) => (
              <li key={msg.id} className="chat-row">
                <div className="chat-meta">
                  <span className="chat-author">{msg.userName}</span>
                  <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
                </div>
                <p className="chat-text">{msg.text}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!user ? (
        <button type="button" className="btn btn-primary" onClick={onRequireAuth}>
          Sign in to chat
        </button>
      ) : (
        <form onSubmit={handleSubmit}>
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <div className="inline-form">
            <input
              id="chat-input"
              name="message"
              type="text"
              className="field-input"
              placeholder="Write a message…"
              maxLength={CHAT_MAX_LENGTH}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={sending}>
              {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
          <p className="char-hint tabular-nums">
            {text.length}/{CHAT_MAX_LENGTH}
          </p>
        </form>
      )}

      {error && (
        <p className="feedback-msg" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
