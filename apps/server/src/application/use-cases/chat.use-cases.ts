import {
  CHAT_MAX_LENGTH,
  CHAT_RATE_LIMIT_MAX_MESSAGES,
  CHAT_RATE_LIMIT_WINDOW_MS,
  type ChatMessage,
} from '../../domain/chat.js';
import {
  NotFoundError,
  RateLimitError,
  UnprocessableEntityError,
  ValidationError,
} from '../../domain/errors.js';
import type { ChatRepository, ModerationProvider, RateLimiter } from '../ports/chat.port.js';
import type { EventBus } from '../ports/event-bus.port.js';
import type { MatchRepository } from '../ports/match.port.js';

export interface ChatUseCaseDeps {
  matches: MatchRepository;
  chats: ChatRepository;
  rateLimiter: RateLimiter;
  moderation: ModerationProvider;
  eventBus?: EventBus;
}

/**
 * Handles a fan chat message in strict safety order:
 *   1. Validate match exists and text length is sane.
 *   2. Enforce 5 messages / 10s rate limit BEFORE moderation (protects LLM quota).
 *   3. Run AI moderation -> reject abuse with HTTP 422 (never saved, never broadcast).
 *   4. Persist message and publish over EventBus for realtime fan-out.
 */
export async function postChatMessage(
  deps: ChatUseCaseDeps,
  input: { matchId: string; userId: string; text: string },
): Promise<ChatMessage> {
  const text = input.text.trim();
  if (!text) {
    throw new ValidationError('Message cannot be empty.');
  }
  if (text.length > CHAT_MAX_LENGTH) {
    throw new ValidationError(`Message must be ${CHAT_MAX_LENGTH} characters or fewer.`);
  }

  const match = await deps.matches.findMatchById(input.matchId);
  if (!match) {
    throw new NotFoundError(`Match "${input.matchId}" not found.`);
  }

  // Per-user, per-match sliding window: max 5 messages per 10 seconds.
  const limitKey = `chat:${input.matchId}:${input.userId}`;
  const limit = await deps.rateLimiter.consume(
    limitKey,
    CHAT_RATE_LIMIT_MAX_MESSAGES,
    CHAT_RATE_LIMIT_WINDOW_MS,
  );
  if (!limit.allowed) {
    throw new RateLimitError(
      `Rate limit exceeded: max ${CHAT_RATE_LIMIT_MAX_MESSAGES} messages per 10 seconds.`,
      limit.retryAfterSeconds,
    );
  }

  const moderation = await deps.moderation.moderate(text);
  if (!moderation.allowed) {
    throw new UnprocessableEntityError(
      moderation.reason ?? 'Message blocked by chat moderation.',
      'MODERATION_BLOCKED',
    );
  }

  const message = await deps.chats.create({
    matchId: input.matchId,
    userId: input.userId,
    text,
  });

  if (deps.eventBus) {
    await deps.eventBus.publish({
      type: 'chat',
      ...message,
    });
  }

  return message;
}

export async function listRecentChatMessages(
  deps: Pick<ChatUseCaseDeps, 'matches' | 'chats'>,
  matchId: string,
  limit = 50,
): Promise<ChatMessage[]> {
  const match = await deps.matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }
  return deps.chats.listRecent(matchId, Math.min(Math.max(1, limit), 100));
}
