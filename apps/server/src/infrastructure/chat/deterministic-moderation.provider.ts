import type { ModerationDecision, ModerationProvider } from '../../application/ports/chat.port.js';

/**
 * Word-boundary abuse patterns used by the deterministic offline moderator.
 * Intentionally avoids flagging normal cricket slang like "kill the chase",
 * "destroy the bowling", "smash it", or "killer yorker".
 */
const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(idiot|moron|stupid\s+loser|dumbass|asshole|bastard|bitch|fuck(?:ing|er|off)?|shithead|stfu|cunt)\b/i,
    reason: 'Please keep chat respectful — abusive language is not allowed.',
  },
  {
    pattern: /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill\s+you|hurt\s+you)\b/i,
    reason: 'Threats or self-harm encouragement are not allowed.',
  },
  {
    pattern: /\b(nigger|faggot|retard(?:ed)?|chutiya|madarchod|behenchod|bhosdike)\b/i,
    reason: 'Slurs and harassment are not allowed in fan chat.',
  },
];

/**
 * Deterministic offline ModerationProvider ($0, zero API keys required).
 * Keeps CI and unit tests reproducible, and also acts as a fast pre-filter /
 * fallback in Phase 4 alongside the live Gemini moderation provider.
 */
export class DeterministicModerationProvider implements ModerationProvider {
  async moderate(text: string): Promise<ModerationDecision> {
    const normalized = text.trim();
    for (const rule of BLOCKED_PATTERNS) {
      if (rule.pattern.test(normalized)) {
        return { allowed: false, reason: rule.reason };
      }
    }
    return { allowed: true };
  }
}
