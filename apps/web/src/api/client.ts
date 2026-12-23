import { resolveApiBase } from './config';
import type {
  Ball,
  ChatMessage,
  LeaderboardEntry,
  Match,
  Prediction,
  PredictionBucket,
  SimulateBallPayload,
  User,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;

  constructor(
    message: string,
    options: { status: number; code: string; retryAfterSeconds?: number | null },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

async function requestJson<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${resolveApiBase()}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  if (!res.ok) {
    const rawRetry = res.headers.get('Retry-After');
    const retryAfterSeconds = rawRetry ? Number(rawRetry) : null;
    let message = `Request failed (${res.status}).`;
    let code = 'HTTP_ERROR';
    try {
      const errBody = (await res.json()) as { message?: string; error?: string };
      if (errBody.message) message = errBody.message;
      if (errBody.error) code = errBody.error;
    } catch {
      // Keep default status error message if response body is not JSON.
    }
    throw new ApiError(message, {
      status: res.status,
      code,
      retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : null,
    });
  }

  return (await res.json()) as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string }) {
    return requestJson<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: input,
    });
  },
  login(input: { email: string; password: string }) {
    return requestJson<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: input,
    });
  },
  getMatches() {
    return requestJson<{ matches: Match[] }>('/api/matches');
  },
  getBallsSince(matchId: string, since: number) {
    return requestJson<{ balls: Ball[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    );
  },
  submitPrediction(
    matchId: string,
    token: string,
    input: { innings: number; over: number; bucket: PredictionBucket },
  ) {
    return requestJson<{ prediction: Prediction }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: input, token },
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return requestJson<{ predictions: Prediction[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { token },
    );
  },
  getLeaderboard(matchId: string) {
    return requestJson<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  getChat(matchId: string) {
    return requestJson<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`,
    );
  },
  postChat(matchId: string, token: string, text: string) {
    return requestJson<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: { text }, token },
    );
  },
  askMatch(matchId: string, question: string) {
    return requestJson<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: { question },
    });
  },
  simulateBall(matchId: string, token: string, payload: SimulateBallPayload) {
    return requestJson<{ ball: Ball; match: Match }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: payload, token },
    );
  },
};
