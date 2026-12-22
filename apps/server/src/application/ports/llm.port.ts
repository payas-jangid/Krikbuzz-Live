import type { Ball } from '../../domain/entities.js';
import type { MatchFacts } from '../../domain/match-facts.js';
import type { ModerationDecision } from './chat.port.js';

/**
 * Provider-agnostic AI port.
 * Swap between `mock` ($0 offline CI/tests), `gemini` (primary prod),
 * `groq`, or `openrouter` purely via LLM_PROVIDER env variable.
 */
export interface LlmProvider {
  generateCommentary(ball: Ball): Promise<string>;
  answerMatchQuestion(question: string, facts: MatchFacts): Promise<string>;
  summarizeInnings(facts: MatchFacts, inningsNumber: number): Promise<string>;
  moderateMessage(text: string): Promise<ModerationDecision>;
}
