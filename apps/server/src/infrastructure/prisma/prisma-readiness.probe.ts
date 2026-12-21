import type { PrismaClient } from '@prisma/client';
import type { DependencyState, ReadinessProbe } from '../../application/ports/health.port.js';

/**
 * Probes PostgreSQL using a lightweight SELECT 1.
 * Redis readiness is added in Phase 2 alongside the Pub/Sub adapter.
 */
export class PrismaReadinessProbe implements ReadinessProbe {
  constructor(private readonly prisma: PrismaClient) {}

  async check(): Promise<{ database: DependencyState; redis: DependencyState }> {
    let database: DependencyState = 'ok';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }

    return {
      database,
      redis: 'not_configured',
    };
  }
}
