import type { Redis } from 'ioredis';
import type { RateLimitDecision, RateLimiter } from '../../application/ports/chat.port.js';

/**
 * Exact sliding-window rate limiter stored in process memory.
 * Used when Redis is not configured (single-node dev, CI, unit/contract tests).
 *
 * How it works:
 *   Keep the timestamps of recent requests per key.
 *   On every request, drop timestamps older than `windowMs`.
 *   If count >= maxRequests, reject and return seconds until the oldest drops off.
 */
export class InMemorySlidingWindowRateLimiter implements RateLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitDecision> {
    const currentTime = this.now();
    const cutoff = currentTime - windowMs;
    const recent = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldest = recent[0] ?? currentTime;
      const waitMs = Math.max(1000, oldest + windowMs - currentTime);
      this.buckets.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(waitMs / 1000),
      };
    }

    recent.push(currentTime);
    this.buckets.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/**
 * Multi-instance sliding-window rate limiter backed by Redis Sorted Sets.
 * Ensures a fan cannot bypass the 5 msg / 10s limit by hitting two different WS/API pods.
 */
export class RedisSlidingWindowRateLimiter implements RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = 'krikbuzz:rl:',
  ) {}

  async consume(key: string, maxRequests: number, windowMs: number): Promise<RateLimitDecision> {
    const fullKey = `${this.prefix}${key}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

    // Remove expired entries and check count BEFORE adding so blocked spam doesn't extend the window.
    await this.redis.zremrangebyscore(fullKey, 0, cutoff);
    const count = await this.redis.zcard(fullKey);

    if (count >= maxRequests) {
      const oldestEntries = await this.redis.zrange(fullKey, 0, 0, 'WITHSCORES');
      const oldestTs = Number(oldestEntries[1] ?? now);
      const waitMs = Math.max(1000, oldestTs + windowMs - now);
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil(waitMs / 1000),
      };
    }

    await this.redis
      .multi()
      .zadd(fullKey, now, member)
      .pexpire(fullKey, windowMs + 1000)
      .exec();

    return { allowed: true, retryAfterSeconds: 0 };
  }
}
