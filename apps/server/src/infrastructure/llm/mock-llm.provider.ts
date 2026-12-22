import type { ModerationDecision } from '../../application/ports/chat.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { Ball } from '../../domain/entities.js';
import {
  buildDeterministicAnswer,
  buildDeterministicCommentary,
  buildDeterministicInningsSummary,
  type MatchFacts,
} from '../../domain/match-facts.js';
import { DeterministicModerationProvider } from '../chat/deterministic-moderation.provider.js';

/**
 * Deterministic offline LLM adapter ($0, zero API keys required).
 * Implements the exact same LlmProvider port as Gemini/Groq/OpenRouter so
 * tests and CI run offline identically to production.
 */
export class MockLlmProvider implements LlmProvider {
  private readonly moderator = new DeterministicModerationProvider();

  async generateCommentary(ball: Ball): Promise<string> {
    return buildDeterministicCommentary(ball);
  }

  async answerMatchQuestion(question: string, facts: MatchFacts): Promise<string> {
    return buildDeterministicAnswer(question, facts);
  }

  async summarizeInnings(facts: MatchFacts, inningsNumber: number): Promise<string> {
    return buildDeterministicInningsSummary(facts, inningsNumber);
  }

  async moderateMessage(text: string): Promise<ModerationDecision> {
    return this.moderator.moderate(text);
  }
}
