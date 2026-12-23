import { useEffect, useRef, useState } from 'react';
import { resolveWsUrl } from './config';
import type { Ball, ChatMessage, LeaderboardEntry, Match, WsEvent } from './types';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface UseMatchStreamResult {
  connectionState: ConnectionState;
  lastSeq: number;
}

export interface StreamHandlers {
  onBall: (ball: Ball, match: Match) => void;
  onMatchReset: (match: Match) => void;
  onCommentary: (seq: number, commentary: string) => void;
  onInningsSummary: (innings: number, summary: string) => void;
  onChat: (message: ChatMessage) => void;
  onLeaderboard: (leaderboard: LeaderboardEntry[]) => void;
}

/**
 * Connects to `/ws?matchId=<id>&since=<lastSeq>` and automatically reconnects
 * with exponential backoff (1s -> 10s), always sending the last received `seq`
 * so the server replays every missed ball before live updates resume.
 */
export function useMatchStream(
  matchId: string | null,
  handlers: StreamHandlers,
): UseMatchStreamResult {
  const [connectionState, setConnectionState] = useState<ConnectionState>('offline');
  const [lastSeq, setLastSeq] = useState(0);

  // Store latest callbacks and lastSeq in refs so we never tear down the WS
  // socket just because React re-rendered a parent component.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const lastSeqRef = useRef(0);

  useEffect(() => {
    if (!matchId) {
      setConnectionState('offline');
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    lastSeqRef.current = 0;
    setLastSeq(0);

    function connect() {
      if (disposed) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(resolveWsUrl(matchId!, lastSeqRef.current));
      socket = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnectionState('live');
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as WsEvent;

          if (msg.type === 'ball') {
            // Strict client-side monotonic dedup guard (mirrors server invariant).
            if (msg.seq <= lastSeqRef.current) return;
            lastSeqRef.current = msg.seq;
            setLastSeq(msg.seq);
            const { type: _t, match, ...ball } = msg;
            void _t;
            handlersRef.current.onBall(ball, match);
          } else if (msg.type === 'match_reset') {
            // Note: keep lastSeqRef unchanged so reconnects stay consistent.
            handlersRef.current.onMatchReset(msg.match);
          } else if (msg.type === 'commentary') {
            handlersRef.current.onCommentary(msg.seq, msg.commentary);
          } else if (msg.type === 'innings_summary') {
            handlersRef.current.onInningsSummary(msg.innings, msg.summary);
          } else if (msg.type === 'chat') {
            const { type: _t, ...chatMsg } = msg;
            void _t;
            handlersRef.current.onChat(chatMsg);
          } else if (msg.type === 'leaderboard') {
            handlersRef.current.onLeaderboard(msg.leaderboard);
          }
        } catch {
          // Ignore malformed frames safely rather than crashing the live view.
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        attempt += 1;
        setConnectionState('reconnecting');
        const delayMs = Math.min(1000 * 2 ** (attempt - 1), 10_000);
        retryTimer = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      socket?.close();
    };
  }, [matchId]);

  return { connectionState, lastSeq };
}
