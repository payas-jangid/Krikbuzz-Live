import type { EventBus, RealtimeEvent } from '../../application/ports/event-bus.port.js';

type EventHandler = (event: RealtimeEvent) => void;

/**
 * Single-node in-memory EventBus.
 * Used when REDIS_URL is not configured (local dev, CI, single-instance deploys).
 */
export class InMemoryEventBus implements EventBus {
  private readonly handlersByMatch = new Map<string, Set<EventHandler>>();

  async publish(event: RealtimeEvent): Promise<void> {
    const handlers = this.handlersByMatch.get(event.matchId);
    if (!handlers) return;
    for (const handler of handlers) {
      handler(event);
    }
  }

  subscribe(matchId: string, handler: EventHandler): () => void {
    let handlers = this.handlersByMatch.get(matchId);
    if (!handlers) {
      handlers = new Set();
      this.handlersByMatch.set(matchId, handlers);
    }
    handlers.add(handler);

    return () => {
      const current = this.handlersByMatch.get(matchId);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlersByMatch.delete(matchId);
      }
    };
  }

  async close(): Promise<void> {
    this.handlersByMatch.clear();
  }
}
