import { Redis, type RedisOptions } from 'ioredis';
import type { EventBus, RealtimeEvent } from '../../application/ports/event-bus.port.js';

const CHANNEL_PREFIX = 'krikbuzz:match:';

export function matchChannelName(matchId: string): string {
  return `${CHANNEL_PREFIX}${matchId}`;
}

/**
 * Redis connection options tuned for managed TLS Redis (e.g. Upstash / Render Key Value).
 * - enableReadyCheck: false prevents INFO-command failures on restricted/serverless Redis.
 * - retryStrategy backs off cleanly so temporary network blips self-heal.
 */
export function buildRedisOptions(redisUrl: string): RedisOptions {
  return {
    enableReadyCheck: false,
    maxRetriesPerRequest: 2,
    lazyConnect: false,
    tls: redisUrl.startsWith('rediss://') ? {} : undefined,
    retryStrategy(times) {
      return Math.min(times * 250, 3000);
    },
  };
}

/**
 * Redis Pub/Sub EventBus for multi-instance WebSocket scale-out (G1).
 * Uses TWO separate Redis connections because a connection in SUBSCRIBE mode
 * cannot run PUBLISH commands.
 */
export class RedisEventBus implements EventBus {
  private readonly publisher: Redis;
  private readonly subscriber: Redis;
  private readonly handlersByMatch = new Map<string, Set<(event: RealtimeEvent) => void>>();

  constructor(redisUrl: string, clients?: { publisher: Redis; subscriber: Redis }) {
    const options = buildRedisOptions(redisUrl);
    this.publisher = clients?.publisher ?? new Redis(redisUrl, options);
    this.subscriber = clients?.subscriber ?? new Redis(redisUrl, options);

    // Log connection errors instead of letting ioredis emit unhandled 'error' events.
    this.publisher.on('error', (err) => {
      console.error('[redis:pub] error:', err.message);
    });
    this.subscriber.on('error', (err) => {
      console.error('[redis:sub] error:', err.message);
    });

    this.subscriber.on('message', (channel, payload) => {
      if (!channel.startsWith(CHANNEL_PREFIX)) return;
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      const handlers = this.handlersByMatch.get(matchId);
      if (!handlers || handlers.size === 0) return;

      try {
        const event = JSON.parse(payload) as RealtimeEvent;
        for (const handler of handlers) {
          handler(event);
        }
      } catch (err) {
        console.error('[redis:sub] failed to parse event payload:', err);
      }
    });
  }

  async publish(event: RealtimeEvent): Promise<void> {
    await this.publisher.publish(matchChannelName(event.matchId), JSON.stringify(event));
  }

  subscribe(matchId: string, handler: (event: RealtimeEvent) => void): () => void {
    let handlers = this.handlersByMatch.get(matchId);
    const channel = matchChannelName(matchId);

    if (!handlers) {
      handlers = new Set();
      this.handlersByMatch.set(matchId, handlers);
      void this.subscriber.subscribe(channel).catch((err: Error) => {
        console.error(`[redis:sub] subscribe failed for ${channel}:`, err.message);
      });
    }
    handlers.add(handler);

    return () => {
      const current = this.handlersByMatch.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlersByMatch.delete(matchId);
        void this.subscriber.unsubscribe(channel).catch((err: Error) => {
          console.error(`[redis:sub] unsubscribe failed for ${channel}:`, err.message);
        });
      }
    };
  }

  getPublisherClient(): Redis {
    return this.publisher;
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.publisher.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.handlersByMatch.clear();
    await Promise.allSettled([this.publisher.quit(), this.subscriber.quit()]);
  }
}
