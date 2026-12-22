import type { Ball } from '../../domain/entities.js';
import { NotFoundError, ValidationError } from '../../domain/errors.js';
import {
  areNumbersGroundedInFacts,
  buildDeterministicAnswer,
  buildDeterministicCommentary,
  buildDeterministicInningsSummary,
  buildMatchFacts,
  isUnanswerableQuestion,
  REFUSAL_MESSAGE,
} from '../../domain/match-facts.js';
import type { EventBus } from '../ports/event-bus.port.js';
import type { LlmProvider } from '../ports/llm.port.js';
import type { MatchRepository } from '../ports/match.port.js';

export interface AiDeps {
  matches: MatchRepository;
  llm: LlmProvider;
  eventBus?: EventBus;
}

/**
 * Answers a fan's question strictly from stored database rows.
 *
 * 4-layer anti-hallucination flow:
 *   1. Build exact MatchFacts JSON from stored Match + Ball rows (no LLM math).
 *   2. Reject out-of-scope questions BEFORE calling the LLM.
 *   3. Call LLM with ONLY the verified facts JSON.
 *   4. Verify every number in the LLM's reply exists in MatchFacts; if not,
 *      fall back cleanly to a deterministic grounded template.
 */
export async function askTheMatch(
  deps: AiDeps,
  matchId: string,
  rawQuestion: string,
): Promise<{ answer: string }> {
  const question = rawQuestion.trim();
  if (!question) {
    throw new ValidationError('Question cannot be empty.');
  }
  if (question.length > 300) {
    throw new ValidationError('Question must be 300 characters or fewer.');
  }

  const match = await deps.matches.findMatchById(matchId);
  if (!match) {
    throw new NotFoundError(`Match "${matchId}" not found.`);
  }

  if (isUnanswerableQuestion(question)) {
    return { answer: REFUSAL_MESSAGE };
  }

  const balls = await deps.matches.listBallsSince(matchId, 0);
  const facts = buildMatchFacts(match, balls);
  if (facts.totalBallsRecorded === 0) {
    return {
      answer:
        'No balls have been recorded for this match yet, so there are no match stats to report.',
    };
  }

  const candidate = (await deps.llm.answerMatchQuestion(question, facts)).trim();
  if (!candidate || candidate.toUpperCase() === 'REFUSED') {
    return { answer: REFUSAL_MESSAGE };
  }

  if (!areNumbersGroundedInFacts(candidate, facts)) {
    // LLM invented a number not backed by the DB — never ship ungrounded stats.
    return { answer: buildDeterministicAnswer(question, facts) };
  }

  return { answer: candidate };
}

/**
 * Generates one-line commentary for a single ball, stores it, and broadcasts
 * a lightweight `"commentary"` WS event.
 *
 * Designed to be called WITHOUT awaiting inside the live ball hot path so
 * external LLM latency NEVER delays real-time ball delivery.
 */
export async function generateAndBroadcastCommentary(deps: AiDeps, ball: Ball): Promise<string> {
  let commentary: string;
  try {
    const generated = (await deps.llm.generateCommentary(ball)).trim();
    commentary = generated || buildDeterministicCommentary(ball);
  } catch (err) {
    console.error(`[ai] commentary failed for ${ball.matchId}#${ball.seq}:`, err);
    commentary = buildDeterministicCommentary(ball);
  }

  await deps.matches.updateBallCommentary(ball.matchId, ball.seq, commentary);
  if (deps.eventBus) {
    await deps.eventBus.publish({
      type: 'commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary,
    });
  }
  return commentary;
}

/**
 * Generates a grounded 3-highlight summary when an innings finishes (G2).
 */
export async function generateAndBroadcastInningsSummary(
  deps: AiDeps,
  matchId: string,
  inningsNumber: number,
): Promise<string> {
  const match = await deps.matches.findMatchById(matchId);
  if (!match) {
    return '';
  }

  const allBalls = await deps.matches.listBallsSince(matchId, 0);
  const inningsBalls = allBalls.filter((b) => b.innings === inningsNumber);
  const facts = buildMatchFacts(match, inningsBalls);

  let summary: string;
  try {
    const generated = (await deps.llm.summarizeInnings(facts, inningsNumber)).trim();
    summary =
      generated && areNumbersGroundedInFacts(generated, facts)
        ? generated
        : buildDeterministicInningsSummary(facts, inningsNumber);
  } catch (err) {
    console.error(`[ai] innings summary failed for ${matchId} inn ${inningsNumber}:`, err);
    summary = buildDeterministicInningsSummary(facts, inningsNumber);
  }

  await deps.matches.updateInningsSummary(matchId, inningsNumber, summary);
  if (deps.eventBus) {
    await deps.eventBus.publish({
      type: 'innings_summary',
      matchId,
      innings: inningsNumber,
      summary,
    });
  }
  return summary;
}
