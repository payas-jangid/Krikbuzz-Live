export type DependencyState = 'ok' | 'degraded' | 'down' | 'not_configured';

export interface ReadinessSnapshot {
  database: DependencyState;
  redis: DependencyState;
}

export interface ReadinessProbe {
  check(): Promise<ReadinessSnapshot>;
}
