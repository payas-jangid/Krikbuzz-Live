import type {
  DependencyState,
  ReadinessProbe,
  ReadinessSnapshot,
} from '../../application/ports/health.port.js';

/**
 * Combines PostgreSQL and optional Redis readiness checks into one probe.
 * If Redis is not configured, it reports "not_configured" (never fails readiness).
 * If Redis IS configured and ping() fails, it reports "down" so orchestrators see it.
 */
export class CompositeReadinessProbe implements ReadinessProbe {
  constructor(
    private readonly baseProbe: ReadinessProbe,
    private readonly redisPing?: () => Promise<boolean>,
  ) {}

  async check(): Promise<ReadinessSnapshot> {
    const base = await this.baseProbe.check();
    let redis: DependencyState = 'not_configured';

    if (this.redisPing) {
      redis = (await this.redisPing()) ? 'ok' : 'down';
    }

    return {
      database: base.database,
      redis,
    };
  }
}
