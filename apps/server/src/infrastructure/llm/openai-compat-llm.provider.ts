import type { ModerationDecision } from '../../application/ports/chat.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { Ball } from '../../domain/entities.js';
import { UpstreamError } from '../../domain/errors.js';
import type { MatchFacts } from '../../domain/match-facts.js';
import {
  buildAskPrompt,
  buildCommentaryPrompt,
  buildModerationPrompt,
  buildSummaryPrompt,
  parseModerationJson,
} from './gemini-llm.provider.js';

export interface OpenAiCompatOptions {
  providerName: 'Groq' | 'OpenRouter';
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

/**
 * Single OpenAI-compatible adapter serving both Groq and OpenRouter via fetch.
 */
export class OpenAiCompatLlmProvider implements LlmProvider {
  constructor(private readonly options: OpenAiCompatOptions) {}

  private async complete(prompt: string, system?: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);

    try {
      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (system) messages.push({ role: 'system', content: system });
      messages.push({ role: 'user', content: prompt });

      const res = await fetch(`${this.options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.options.apiKey}`,
        },
        body: JSON.stringify({
          model: this.options.model,
          messages,
          temperature: 0.2,
          max_tokens: 200,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new UpstreamError(`${this.options.providerName} API returned HTTP ${res.status}.`);
      }

      const data = (await res.json()) as ChatCompletionResponse;
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) {
        throw new UpstreamError(`${this.options.providerName} API returned an empty response.`);
      }
      return text;
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      throw new UpstreamError(`${this.options.providerName} API request failed or timed out.`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  async generateCommentary(ball: Ball): Promise<string> {
    return this.complete(buildCommentaryPrompt(ball));
  }

  async answerMatchQuestion(question: string, facts: MatchFacts): Promise<string> {
    const { system, user } = buildAskPrompt(question, facts);
    return this.complete(user, system);
  }

  async summarizeInnings(facts: MatchFacts, inningsNumber: number): Promise<string> {
    return this.complete(buildSummaryPrompt(facts, inningsNumber));
  }

  async moderateMessage(text: string): Promise<ModerationDecision> {
    const raw = await this.complete(buildModerationPrompt(text));
    try {
      return parseModerationJson(raw);
    } catch (err) {
      throw new UpstreamError(
        `${this.options.providerName} moderation returned invalid JSON.`,
        err,
      );
    }
  }
}
