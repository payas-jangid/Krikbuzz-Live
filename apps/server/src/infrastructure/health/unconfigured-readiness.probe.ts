import type { ReadinessProbe, ReadinessSnapshot } from '../../application/ports/health.port.js';

/**
 * Phase 0 placeholder probe. Phase 1 wires PostgreSQL via Prisma and Phase 2
 * wires reconnect-safe Redis readiness (enableReadyCheck: false).
 */
export class UnconfiguredReadinessProbe implements ReadinessProbe {
  async check(): Promise<ReadinessSnapshot> {
    return {
      database: 'not_configured',
      redis: 'not_configured',
    };
  }
}
