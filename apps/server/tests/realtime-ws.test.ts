import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { MatchRepository } from '../src/application/ports/match.port.js';
import { InMemoryEventBus } from '../src/infrastructure/events/in-memory-event-bus.js';
import {
  createDemoMatch,
  InMemoryMatchRepository,
} from '../src/infrastructure/memory/in-memory.repositories.js';
import { DemoBallSimulator } from '../src/infrastructure/simulator/demo-ball-simulator.js';
import { generateSimulatedDelivery } from '../src/infrastructure/simulator/sample-deliveries.js';
import { attachWsGateway, type WsGateway } from '../src/transport/ws/ws-gateway.js';

interface ReceivedBall {
  type: string;
  seq: number;
  matchId: string;
}

function openClient(url: string): Promise<{
  socket: WebSocket;
  messages: ReceivedBall[];
  waitForCount: (count: number, timeoutMs?: number) => Promise<ReceivedBall[]>;
}> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const messages: ReceivedBall[] = [];
    const waiters: Array<{ count: number; done: () => void; timer: NodeJS.Timeout }> = [];

    socket.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as ReceivedBall;
      messages.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const waiter = waiters[i]!;
        if (messages.length >= waiter.count) {
          clearTimeout(waiter.timer);
          waiters.splice(i, 1);
          waiter.done();
        }
      }
    });

    socket.once('open', () => {
      resolve({
        socket,
        messages,
        waitForCount(count: number, timeoutMs = 2000) {
          if (messages.length >= count) {
            return Promise.resolve([...messages]);
          }
          return new Promise<ReceivedBall[]>((res, rej) => {
            const timer = setTimeout(() => {
              rej(new Error(`Timed out waiting for ${count} msgs (got ${messages.length})`));
            }, timeoutMs);
            waiters.push({
              count,
              timer,
              done: () => res([...messages]),
            });
          });
        },
      });
    });

    socket.once('error', reject);
  });
}

function waitForClose(url: string): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    socket.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

async function startTestServer(matches: MatchRepository, eventBus: InMemoryEventBus) {
  const server: Server = createServer();
  const gateway: WsGateway = attachWsGateway({ server, matches, eventBus });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const port = (server.address() as AddressInfo).port;
  return {
    url: `ws://127.0.0.1:${port}/ws`,
    gateway,
    async stop() {
      await gateway.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('WebSocket gateway, replay & simulator (M3 + G1)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  it('fans out every ball to 50 concurrent clients in under 1 second in exact order', async () => {
    const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
    const eventBus = new InMemoryEventBus();
    const srv = await startTestServer(matches, eventBus);
    cleanups.push(async () => srv.stop());

    const clients = await Promise.all(
      Array.from({ length: 50 }, () => openClient(`${srv.url}?matchId=demo&since=0`)),
    );
    cleanups.push(async () => {
      for (const c of clients) c.socket.close();
    });

    // Give replay async setup a brief tick so all 50 sockets finish joining.
    await new Promise((r) => setTimeout(r, 30));
    expect(srv.gateway.getClientCount('demo')).toBe(50);

    const simulator = new DemoBallSimulator({
      matchId: 'demo',
      intervalMs: 2500,
      matches,
      eventBus,
      generateDelivery: (m) => generateSimulatedDelivery(m, 1),
    });

    const start = Date.now();
    await simulator.tick();
    await simulator.tick();
    await simulator.tick();

    const receivedAll = await Promise.all(clients.map((c) => c.waitForCount(3, 1000)));
    const elapsedMs = Date.now() - start;

    expect(elapsedMs).toBeLessThan(1000);
    for (const msgs of receivedAll) {
      expect(msgs.map((m) => m.type)).toEqual(['ball', 'ball', 'ball']);
      expect(msgs.map((m) => m.seq)).toEqual([1, 2, 3]);
    }
  });

  it('replays missed balls and deduplicates live balls emitted mid-replay (zero gaps)', async () => {
    const backingMatches = new InMemoryMatchRepository([createDemoMatch('demo')]);
    const eventBus = new InMemoryEventBus();

    // Seed balls 1..5 before the client reconnects with since=2.
    for (let i = 0; i < 5; i += 1) {
      await backingMatches.appendBall('demo', generateSimulatedDelivery(createDemoMatch(), 1));
    }

    // Wrap listBallsSince to pause mid-query so we can force a live ball (#6)
    // to arrive WHILE the DB replay query is still in flight.
    let signalQueryStarted!: () => void;
    const queryStarted = new Promise<void>((r) => {
      signalQueryStarted = r;
    });
    let releaseQuery!: () => void;
    const queryGate = new Promise<void>((r) => {
      releaseQuery = r;
    });

    const delayedMatches: MatchRepository = {
      listMatches: () => backingMatches.listMatches(),
      findMatchById: (id) => backingMatches.findMatchById(id),
      appendBall: (id, input) => backingMatches.appendBall(id, input),
      resetMatchLoop: (id) => backingMatches.resetMatchLoop(id),
      async listBallsSince(matchId, sinceSeq) {
        signalQueryStarted();
        await queryGate;
        return backingMatches.listBallsSince(matchId, sinceSeq);
      },
    };

    const srv = await startTestServer(delayedMatches, eventBus);
    cleanups.push(async () => srv.stop());

    const client = await openClient(`${srv.url}?matchId=demo&since=2`);
    cleanups.push(async () => client.socket.close());

    // Wait until the gateway has started querying DB, then emit ball #6 live!
    await queryStarted;
    const sixth = await backingMatches.appendBall(
      'demo',
      generateSimulatedDelivery(createDemoMatch(), 4),
    );
    await eventBus.publish({ type: 'ball', ...sixth.ball, match: sixth.match });

    // Now let the DB query resolve (it includes balls 3, 4, 5, AND 6!).
    // The gateway must deduplicate #6 so client sees EXACTLY [3, 4, 5, 6].
    releaseQuery();

    const msgs = await client.waitForCount(4, 1500);
    // Wait briefly to confirm no duplicate #6 arrives afterward.
    await new Promise((r) => setTimeout(r, 40));

    expect(client.messages.map((m) => m.seq)).toEqual([3, 4, 5, 6]);
    expect(msgs.every((m) => m.type === 'ball')).toBe(true);
  });

  it('closes invalid WebSocket connections cleanly with code 1008', async () => {
    const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
    const eventBus = new InMemoryEventBus();
    const srv = await startTestServer(matches, eventBus);
    cleanups.push(async () => srv.stop());

    const missingMatch = await waitForClose(`${srv.url}`);
    expect(missingMatch.code).toBe(1008);

    const unknownMatch = await waitForClose(`${srv.url}?matchId=nope&since=0`);
    expect(unknownMatch.code).toBe(1008);

    const badSince = await waitForClose(`${srv.url}?matchId=demo&since=-5`);
    expect(badSince.code).toBe(1008);
  });

  it('loops the demo match forever while keeping ball seq strictly monotonic', async () => {
    const matches = new InMemoryMatchRepository([createDemoMatch('demo', 1)]); // 1 over/innings
    const eventBus = new InMemoryEventBus();
    const events: string[] = [];
    eventBus.subscribe('demo', (ev) => {
      events.push(ev.type === 'ball' ? `ball:${ev.seq}` : 'reset');
    });

    const simulator = new DemoBallSimulator({
      matchId: 'demo',
      intervalMs: 2500,
      matches,
      eventBus,
      // outcomeIndex 1 is always a legal single (1 run).
      generateDelivery: (m) => generateSimulatedDelivery(m, 1),
    });

    // 6 balls finish innings 1, next 6 finish innings 2, tick 13 resets, tick 14 starts loop 2!
    for (let i = 0; i < 14; i += 1) {
      await simulator.tick();
    }

    expect(events).toEqual([
      'ball:1',
      'ball:2',
      'ball:3',
      'ball:4',
      'ball:5',
      'ball:6',
      'ball:7',
      'ball:8',
      'ball:9',
      'ball:10',
      'ball:11',
      'ball:12',
      'reset',
      'ball:13',
    ]);

    const match = await matches.findMatchById('demo');
    expect(match?.status).toBe('live');
    expect(match?.currentInnings).toBe(1);
    expect(match?.currentSeq).toBe(13);
    expect(match?.innings[0]?.runs).toBe(1);
  });

  it('broadcasts balls across 2 separate WS hub instances via shared Pub/Sub (G1)', async () => {
    const matches = new InMemoryMatchRepository([createDemoMatch('demo')]);
    const sharedBus = new InMemoryEventBus();

    const instanceA = await startTestServer(matches, sharedBus);
    const instanceB = await startTestServer(matches, sharedBus);
    cleanups.push(async () => instanceA.stop());
    cleanups.push(async () => instanceB.stop());

    const clientOnB = await openClient(`${instanceB.url}?matchId=demo&since=0`);
    cleanups.push(async () => clientOnB.socket.close());
    await new Promise((r) => setTimeout(r, 20));

    // Instance A persists and publishes a ball; client on Instance B must receive it.
    const appended = await matches.appendBall(
      'demo',
      generateSimulatedDelivery(createDemoMatch(), 4),
    );
    await sharedBus.publish({ type: 'ball', ...appended.ball, match: appended.match });

    const msgs = await clientOnB.waitForCount(1, 1000);
    expect(msgs[0]).toMatchObject({ type: 'ball', seq: 1, matchId: 'demo' });
  });
});
