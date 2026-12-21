import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import {
  buildRedisOptions,
  matchChannelName,
  RedisEventBus,
} from '../src/infrastructure/events/redis-event-bus.js';
import { CompositeReadinessProbe } from '../src/infrastructure/health/composite-readiness.probe.js';
import { createDemoMatch } from '../src/infrastructure/memory/in-memory.repositories.js';

describe('RedisEventBus & readiness probe (G1)', () => {
  it('configures enableReadyCheck: false and enables TLS only for rediss:// URLs', () => {
    const plain = buildRedisOptions('redis://localhost:6380');
    expect(plain.enableReadyCheck).toBe(false);
    expect(plain.tls).toBeUndefined();

    const tls = buildRedisOptions('rediss://user:pass@upstash.example:6379');
    expect(tls.enableReadyCheck).toBe(false);
    expect(tls.tls).toEqual({});
  });

  it('publishes and delivers match events over namespaced Redis channels', async () => {
    let onMessage: ((channel: string, payload: string) => void) | undefined;
    const subscribedChannels: string[] = [];
    const unsubscribedChannels: string[] = [];

    const fakeSubscriber = {
      on(event: string, handler: (...args: unknown[]) => void) {
        if (event === 'message') {
          onMessage = handler as (channel: string, payload: string) => void;
        }
      },
      async subscribe(channel: string) {
        subscribedChannels.push(channel);
      },
      async unsubscribe(channel: string) {
        unsubscribedChannels.push(channel);
      },
      async quit() {
        return 'OK';
      },
    } as unknown as Redis;

    const fakePublisher = {
      on() {
        // no-op
      },
      async publish(channel: string, payload: string) {
        onMessage?.(channel, payload);
        return 1;
      },
      async ping() {
        return 'PONG';
      },
      async quit() {
        return 'OK';
      },
    } as unknown as Redis;

    const bus = new RedisEventBus('redis://localhost:6380', {
      publisher: fakePublisher,
      subscriber: fakeSubscriber,
    });

    const received: number[] = [];
    const unsubscribe = bus.subscribe('demo', (event) => {
      if (event.type === 'ball') received.push(event.seq);
    });

    expect(subscribedChannels).toEqual([matchChannelName('demo')]);
    expect(await bus.ping()).toBe(true);

    await bus.publish({
      type: 'ball',
      id: 'b1',
      matchId: 'demo',
      innings: 1,
      seq: 7,
      over: 2,
      ballInOver: 1,
      batsman: 'V. Kohli',
      bowler: 'P. Cummins',
      runsOffBat: 4,
      extras: 0,
      totalRuns: 4,
      extraType: 'NONE',
      isLegal: true,
      isWicket: false,
      wicketType: null,
      commentary: null,
      createdAt: new Date().toISOString(),
      match: createDemoMatch(),
    });

    expect(received).toEqual([7]);

    unsubscribe();
    expect(unsubscribedChannels).toEqual([matchChannelName('demo')]);

    await bus.close();
  });

  it('reports Redis readiness cleanly without failing when unconfigured', async () => {
    const base = {
      async check() {
        return { database: 'ok' as const, redis: 'not_configured' as const };
      },
    };

    const withoutRedis = new CompositeReadinessProbe(base);
    expect(await withoutRedis.check()).toEqual({ database: 'ok', redis: 'not_configured' });

    const redisUp = new CompositeReadinessProbe(base, async () => true);
    expect(await redisUp.check()).toEqual({ database: 'ok', redis: 'ok' });

    const redisDown = new CompositeReadinessProbe(base, async () => false);
    expect(await redisDown.check()).toEqual({ database: 'ok', redis: 'down' });
  });
});
