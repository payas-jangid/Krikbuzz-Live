import cors from 'cors';
import express, { type Express } from 'express';
import type { ReadinessProbe } from '../../application/ports/health.port.js';
import { getReadiness } from '../../application/use-cases/get-readiness.use-case.js';
import { errorHandler } from './error-handler.js';

export interface CreateAppOptions {
  corsOrigin: string;
  readinessProbe: ReadinessProbe;
}

export function createApp({ corsOrigin, readinessProbe }: CreateAppOptions): Express {
  const app = express();

  // Required behind Render's reverse proxy so IP-based rate limiting reads the real client IP.
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: corsOrigin.split(',').map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/health/ready', async (_req, res, next) => {
    try {
      const readiness = await getReadiness(readinessProbe);
      res.status(readiness.status === 'ready' ? 200 : 503).json(readiness);
    } catch (err) {
      next(err);
    }
  });

  app.use(errorHandler);

  return app;
}
