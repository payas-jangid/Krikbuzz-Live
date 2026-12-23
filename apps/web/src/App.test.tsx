import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Match } from './api/types';
import { App } from './App';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ApiError } from './api/client';

const SAMPLE_MATCH: Match = {
  id: 'demo',
  title: 'IND vs AUS · T20 Demo',
  teamA: 'IND',
  teamB: 'AUS',
  status: 'live',
  oversPerInnings: 20,
  currentInnings: 1,
  currentOver: 1,
  currentSeq: 0,
  innings: [
    {
      number: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      runs: 14,
      wickets: 1,
      legalBalls: 8,
      overs: '1.2',
      runRate: 10.5,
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

class FakeWebSocket {
  static OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(_url: string) {
    setTimeout(() => {
      this.onopen?.();
    }, 0);
  }
  close() {
    this.readyState = 3;
  }
}

describe('Krikbuzz Live web UI (M7)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('loads the live scoreboard and connects to the match stream', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/matches')) {
        return new Response(JSON.stringify({ matches: [SAMPLE_MATCH] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/chat')) {
        return new Response(JSON.stringify({ messages: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ leaderboard: [] }), { status: 200 });
    });

    render(<App />);

    expect(await screen.findByText('14/1')).toBeInTheDocument();
    expect(screen.getByText('IND vs AUS · T20 Demo')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Live')).toBeInTheDocument();
    });
  });

  it('shows an error alert and retry button when the server is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

    render(<App />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to reach the match server. Please retry.',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('dismisses AuthModal on Escape key', () => {
    const onClose = vi.fn();
    render(
      <AuthModal
        open={true}
        onClose={onClose}
        onLogin={async () => {}}
        onSignup={async () => {}}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('displays clear moderation (422) and rate limit (429) errors in ChatPanel', async () => {
    const onSend = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError('Abusive language is not allowed.', {
          status: 422,
          code: 'MODERATION_BLOCKED',
        }),
      )
      .mockRejectedValueOnce(
        new ApiError('Too many messages.', {
          status: 429,
          code: 'RATE_LIMITED',
          retryAfterSeconds: 6,
        }),
      );

    render(
      <ChatPanel
        messages={[]}
        user={{ id: 'u1', email: 'fan@test.local', name: 'Priya', role: 'fan' }}
        onSend={onSend}
        onRequireAuth={() => {}}
      />,
    );

    const input = screen.getByLabelText('Chat message');
    fireEvent.change(input, { target: { value: 'bad message' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Blocked by moderation: Abusive language is not allowed.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 6s.');
  });

  it('shows grounded Q&A answers in AskPanel', async () => {
    const onAsk = vi.fn(async () => 'V. Kohli is the top scorer with 10 runs off 2 balls.');
    render(<AskPanel onAsk={onAsk} />);

    fireEvent.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));
    expect(
      await screen.findByText('V. Kohli is the top scorer with 10 runs off 2 balls.'),
    ).toBeInTheDocument();
    expect(onAsk).toHaveBeenCalledWith('Who is the top scorer?');
  });

  it('submits the default open over prediction immediately and pluralizes "1 fan"', async () => {
    const onSubmit = vi.fn(async () => {});
    render(
      <PredictionsPanel
        match={SAMPLE_MATCH}
        user={{ id: 'u1', email: 'fan@test.local', name: 'Priya', role: 'fan' }}
        myPredictions={[]}
        leaderboard={[
          { rank: 1, userId: 'u1', name: 'Priya', points: 10, exactHits: 1, totalPredictions: 1 },
        ]}
        onSubmit={onSubmit}
        onRequireAuth={() => {}}
      />,
    );

    expect(screen.getByText('1 fan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Lock prediction (6-10)' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ innings: 1, over: 3, bucket: '6-10' });
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Locked prediction "6-10" for innings 1, over 3.',
    );
  });
});
