import type { ReadinessProbe, ReadinessSnapshot } from '../ports/health.port.js';

export interface ReadinessResult {
  status: 'ready' | 'not_ready';
  checks: ReadinessSnapshot;
}

export async function getReadiness(probe: ReadinessProbe): Promise<ReadinessResult> {
  const checks = await probe.check();
  const isReady = checks.database !== 'down' && checks.redis !== 'down';
  return {
    status: isReady ? 'ready' : 'not_ready',
    checks,
  };
}
