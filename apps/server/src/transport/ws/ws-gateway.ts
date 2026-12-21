import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { EventBus, RealtimeEvent } from '../../application/ports/event-bus.port.js';
import type { MatchRepository } from '../../application/ports/match.port.js';

const MAX_REPLAY_BUFFER = 500;
const HEARTBEAT_INTERVAL_MS = 30_000;

interface ConnectedClient {
  socket: WebSocket;
  matchId: string;
  /** Starts in "replaying" until DB catch-up finishes, then flips to "live". */
  mode: 'replaying' | 'live';
  /** Highest ball sequence number already sent to this socket. */
  lastSentSeq: number;
  /** Live events received while the DB replay query is still running. */
  replayBuffer: RealtimeEvent[];
  /** Tracks mobile ping/pong liveness so dead sockets get cleaned up. */
  isAlive: boolean;
}

export interface WsGatewayOptions {
  server: HttpServer;
  matches: MatchRepository;
  eventBus: EventBus;
}

export interface WsGateway {
  close(): Promise<void>;
  getClientCount(matchId: string): number;
}

function sendJson(socket: WebSocket, payload: string): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(payload);
  }
}

/**
 * Attaches a WebSocket gateway at `/ws?matchId=<id>&since=<seq>`.
 *
 * ZERO-GAP RECONNECT REPLAY (the core correctness invariant):
 * If we queried the DB FIRST and subscribed to live events SECOND, any ball
 * emitted between those two awaits would be silently lost forever.
 *
 * Instead, every socket follows 4 strict steps:
 *   1. SUBSCRIBE FIRST in "replaying" mode with a temporary replayBuffer.
 *   2. QUERY DB for persisted balls where `seq > since` ordered ASC.
 *   3. REPLAY DB balls in order, updating `lastSentSeq`.
 *   4. FLUSH buffered live events where `event.seq > lastSentSeq`, then flip to "live".
 *
 * Result: zero missed balls, zero duplicates, strict ascending `seq`.
 */
export function attachWsGateway({ server, matches, eventBus }: WsGatewayOptions): WsGateway {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map<string, Set<ConnectedClient>>();
  const busUnsubscribers = new Map<string, () => void>();

  function deliverToClient(
    client: ConnectedClient,
    event: RealtimeEvent,
    serialized: string,
  ): void {
    if (client.mode === 'replaying') {
      if (client.replayBuffer.length >= MAX_REPLAY_BUFFER) {
        client.socket.close(1013, 'Replay buffer overflow; please reconnect.');
        return;
      }
      client.replayBuffer.push(event);
      return;
    }

    // Strict dedup: never send a ball whose seq was already delivered.
    if (event.type === 'ball') {
      if (event.seq <= client.lastSentSeq) return;
      client.lastSentSeq = event.seq;
    }

    sendJson(client.socket, serialized);
  }

  function joinRoom(client: ConnectedClient): void {
    let room = rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      rooms.set(client.matchId, room);

      // Subscribe to EventBus ONCE per active match room on this server instance.
      // Pre-serialize JSON once per broadcast so fanning out to 50+ clients is fast.
      const unsubscribe = eventBus.subscribe(client.matchId, (event) => {
        const currentRoom = rooms.get(client.matchId);
        if (!currentRoom || currentRoom.size === 0) return;

        const serialized = JSON.stringify(event);
        for (const member of currentRoom) {
          deliverToClient(member, event, serialized);
        }
      });
      busUnsubscribers.set(client.matchId, unsubscribe);
    }

    room.add(client);
  }

  function leaveRoom(client: ConnectedClient): void {
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);

    if (room.size === 0) {
      rooms.delete(client.matchId);
      const unsubscribe = busUnsubscribers.get(client.matchId);
      unsubscribe?.();
      busUnsubscribers.delete(client.matchId);
    }
  }

  wss.on('connection', (socket, req) => {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    const rawSince = url.searchParams.get('since');
    const since = rawSince === null || rawSince === '' ? 0 : Number(rawSince);

    if (!matchId) {
      socket.close(1008, 'Missing required query parameter: matchId');
      return;
    }
    if (!Number.isInteger(since) || since < 0) {
      socket.close(1008, 'Query parameter "since" must be a non-negative integer.');
      return;
    }

    const client: ConnectedClient = {
      socket,
      matchId,
      mode: 'replaying',
      lastSentSeq: since,
      replayBuffer: [],
      isAlive: true,
    };

    socket.on('pong', () => {
      client.isAlive = true;
    });

    socket.on('close', () => {
      leaveRoom(client);
    });

    socket.on('error', () => {
      leaveRoom(client);
    });

    // Step 1: Subscribe to live events FIRST so nothing can slip past us during DB replay.
    joinRoom(client);

    void (async () => {
      try {
        const match = await matches.findMatchById(matchId);
        if (!match) {
          leaveRoom(client);
          socket.close(1008, `Match "${matchId}" not found.`);
          return;
        }

        // Step 2: Query every persisted ball with seq > since in ascending order.
        const missedBalls = await matches.listBallsSince(matchId, since);
        if (socket.readyState !== WebSocket.OPEN) {
          leaveRoom(client);
          return;
        }

        // Step 3: Replay missed balls strictly in order.
        for (const ball of missedBalls) {
          if (ball.seq <= client.lastSentSeq) continue;
          client.lastSentSeq = ball.seq;
          sendJson(socket, JSON.stringify({ type: 'ball', ...ball, match }));
        }

        // Step 4: Flush events buffered while querying DB, deduplicated by seq, then go LIVE.
        const buffered = client.replayBuffer;
        client.replayBuffer = [];
        for (const event of buffered) {
          if (event.type === 'ball') {
            if (event.seq <= client.lastSentSeq) continue;
            client.lastSentSeq = event.seq;
          }
          sendJson(socket, JSON.stringify(event));
        }

        client.mode = 'live';
      } catch (err) {
        console.error(`[ws] replay failed for match "${matchId}":`, err);
        leaveRoom(client);
        socket.close(1011, 'Failed to replay match feed.');
      }
    })();
  });

  // Ping idle mobile connections periodically so dropped sockets don't leak memory.
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.socket.terminate();
          leaveRoom(client);
          continue;
        }
        client.isAlive = false;
        client.socket.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  return {
    getClientCount(matchId: string): number {
      return rooms.get(matchId)?.size ?? 0;
    },
    async close(): Promise<void> {
      clearInterval(heartbeat);
      for (const unsubscribe of busUnsubscribers.values()) {
        unsubscribe();
      }
      busUnsubscribers.clear();
      rooms.clear();

      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
