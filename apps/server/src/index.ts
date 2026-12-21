import { loadConfig } from './config/env.js';
import { UnconfiguredReadinessProbe } from './infrastructure/health/unconfigured-readiness.probe.js';
import { createApp } from './transport/http/create-app.js';

const config = loadConfig();
const app = createApp({
  corsOrigin: config.CORS_ORIGIN,
  readinessProbe: new UnconfiguredReadinessProbe(),
});

const server = app.listen(config.PORT, () => {
  console.log(
    `[krikbuzz-server] listening on http://localhost:${config.PORT} (env=${config.NODE_ENV}, llm=${config.LLM_PROVIDER})`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      process.exit(0);
    });
  });
}
