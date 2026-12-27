import type { ModerationDecision } from '../../application/ports/chat.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { Ball } from '../../domain/entities.js';
import { UpstreamError } from '../../domain/errors.js';
import type { MatchFacts } from '../../domain/match-facts.js';

export interface GeminiOptions {
  apiKey: string;
  model: string;
  timeoutMs: number;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}

/**
 * Shared prompt builders so Gemini, Groq, and OpenRouter enforce the exact
 * same grounding and moderation instructions.
 */
export function buildCommentaryPrompt(ball: Ball): string {
  const payload = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    batsman: ball.batsman,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
  };
  return [
    'Write exactly ONE crisp cricket commentary sentence (max 22 words) from ONLY this ball JSON.',
    'Do not invent player history, stadium details, or match totals.',
    JSON.stringify(payload),
  ].join('\n');
}

export function buildAskPrompt(
  question: string,
  facts: MatchFacts,
): {
  system: string;
  user: string;
} {
  return {
    system: [
      'You are Krikbuzz Live match assistant.',
      'Answer strictly using ONLY the MATCH_FACTS JSON provided.',
      'Never invent numbers, players, weather, biographies, or future predictions.',
      'If the answer is not directly present in MATCH_FACTS, respond with exactly: REFUSED',
      'Keep answers to 1-2 concise sentences.',
    ].join(' '),
    user: `MATCH_FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${question}`,
  };
}

export function buildSummaryPrompt(facts: MatchFacts, inningsNumber: number): string {
  return [
    `Write a concise innings ${inningsNumber} summary with exactly 3 numbered highlights (1., 2., 3.).`,
    'Use ONLY numbers and names present in MATCH_FACTS below. Do not invent stats.',
    JSON.stringify(facts),
  ].join('\n');
}

export function buildModerationPrompt(text: string): string {
  return [
    'Classify this live cricket fan chat message for abuse, slurs, harassment, or threats.',
    'Normal cricket slang ("killer yorker", "smash it", "destroy the stumps") is ALLOWED.',
    'Reply ONLY with strict JSON: {"allowed": true} or {"allowed": false, "reason": "short reason"}.',
    `MESSAGE: ${JSON.stringify(text)}`,
  ].join('\n');
}

export function parseModerationJson(raw: string): ModerationDecision {
  const cleaned = raw.replace(/```json|```/gi, '').trim();
  const parsed = JSON.parse(cleaned) as { allowed?: unknown; reason?: unknown };
  if (typeof parsed.allowed !== 'boolean') {
    throw new Error('Moderation response missing boolean "allowed".');
  }
  return parsed.allowed
    ? { allowed: true }
    : {
        allowed: false,
        reason:
          typeof parsed.reason === 'string' && parsed.reason.trim()
            ? parsed.reason.trim()
            : 'Message blocked by AI moderation.',
      };
}

/**
 * Native fetch adapter for Google Gemini REST API (zero SDK bloat).
 * Maps timeouts and upstream HTTP errors to typed UpstreamError (HTTP 502).
 */
export class GeminiLlmProvider implements LlmProvider {
  constructor(private readonly options: GeminiOptions) {}

  private async generate(prompt: string, systemInstruction?: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        this.options.model,
      )}:generateContent?key=${encodeURIComponent(this.options.apiKey)}`;

      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        // Headroom prevents newer thinking-capable Flash models from exhausting
        // maxOutputTokens on internal reasoning and returning empty text.
        generationConfig: { temperature: 0.2, maxOutputTokens: 512 },
      };
      if (systemInstruction) {
        body.systemInstruction = { parts: [{ text: systemInstruction }] };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new UpstreamError(`Gemini API returned HTTP ${res.status}.`);
      }

      const data = (await res.json()) as GeminiResponse;
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((part) => !part.thought && typeof part.text === 'string')
        .map((part) => part.text!.trim())
        .filter(Boolean)
        .join(' ')
        .trim();
      if (!text) {
        throw new UpstreamError('Gemini API returned an empty response.');
      }
      return text;
    } catch (err) {
      if (err instanceof UpstreamError) throw err;
      throw new UpstreamError('Gemini API request failed or timed out.', err);
    } finally {
      clearTimeout(timer);
    }
  }

  async generateCommentary(ball: Ball): Promise<string> {
    return this.generate(buildCommentaryPrompt(ball));
  }

  async answerMatchQuestion(question: string, facts: MatchFacts): Promise<string> {
    const { system, user } = buildAskPrompt(question, facts);
    return this.generate(user, system);
  }

  async summarizeInnings(facts: MatchFacts, inningsNumber: number): Promise<string> {
    return this.generate(buildSummaryPrompt(facts, inningsNumber));
  }

  async moderateMessage(text: string): Promise<ModerationDecision> {
    const raw = await this.generate(buildModerationPrompt(text));
    try {
      return parseModerationJson(raw);
    } catch (err) {
      throw new UpstreamError('Gemini moderation returned invalid JSON.', err);
    }
  }
}
