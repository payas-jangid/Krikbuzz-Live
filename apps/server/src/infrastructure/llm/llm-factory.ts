import type { ModerationDecision, ModerationProvider } from '../../application/ports/chat.port.js';
import type { LlmProvider } from '../../application/ports/llm.port.js';
import type { AppConfig } from '../../config/env.js';
import { DeterministicModerationProvider } from '../chat/deterministic-moderation.provider.js';
import { GeminiLlmProvider } from './gemini-llm.provider.js';
import { MockLlmProvider } from './mock-llm.provider.js';
import { OpenAiCompatLlmProvider } from './openai-compat-llm.provider.js';

/**
 * Creates the configured LlmProvider. Falls back to offline MockLlmProvider
 * if a live provider is selected without its API key configured.
 */
export function createLlmProvider(config: AppConfig): {
  provider: LlmProvider;
  activeName: 'mock' | 'gemini' | 'groq' | 'openrouter';
} {
  if (config.LLM_PROVIDER === 'gemini' && config.GEMINI_API_KEY) {
    return {
      activeName: 'gemini',
      provider: new GeminiLlmProvider({
        apiKey: config.GEMINI_API_KEY,
        model: config.GEMINI_MODEL,
        timeoutMs: config.LLM_TIMEOUT_MS,
      }),
    };
  }

  if (config.LLM_PROVIDER === 'groq' && config.GROQ_API_KEY) {
    return {
      activeName: 'groq',
      provider: new OpenAiCompatLlmProvider({
        providerName: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: config.GROQ_API_KEY,
        model: config.GROQ_MODEL,
        timeoutMs: config.LLM_TIMEOUT_MS,
      }),
    };
  }

  if (config.LLM_PROVIDER === 'openrouter' && config.OPENROUTER_API_KEY) {
    return {
      activeName: 'openrouter',
      provider: new OpenAiCompatLlmProvider({
        providerName: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: config.OPENROUTER_API_KEY,
        model: config.OPENROUTER_MODEL,
        timeoutMs: config.LLM_TIMEOUT_MS,
      }),
    };
  }

  if (config.LLM_PROVIDER !== 'mock') {
    console.warn(
      `[llm] LLM_PROVIDER=${config.LLM_PROVIDER} requested without API key; falling back to offline mock.`,
    );
  }
  return { activeName: 'mock', provider: new MockLlmProvider() };
}

/**
 * Two-stage chat moderation adapter:
 *   1. Fast deterministic pre-filter blocks obvious slurs instantly at $0.
 *   2. Calls the configured LlmProvider for nuanced abuse detection.
 *   If the external LLM briefly hits a rate limit or timeout, logs the error and
 *   keeps the deterministic result so fan chat stays available during live demos.
 */
export class HybridModerationProvider implements ModerationProvider {
  private readonly prefilter = new DeterministicModerationProvider();

  constructor(private readonly llm: LlmProvider) {}

  async moderate(text: string): Promise<ModerationDecision> {
    const quickCheck = await this.prefilter.moderate(text);
    if (!quickCheck.allowed) {
      return quickCheck;
    }

    try {
      return await this.llm.moderateMessage(text);
    } catch (err) {
      console.error('[moderation] LLM unavailable; falling back to prefilter:', err);
      return quickCheck;
    }
  }
}
