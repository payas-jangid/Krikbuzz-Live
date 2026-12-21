import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { ReadinessProbe } from '../src/application/ports/health.port.js';
import { UpstreamError } from '../src/domain/errors.js';
import { UnconfiguredReadinessProbe } from '../src/infrastructure/health/unconfigured-readiness.probe.js';
import { createApp } from '../src/transport/http/create-app.js';

describe('Health & error handling', () => {
  it('GET /api/health returns exact contract { status: "ok" }', async () => {
    const app = createApp({
      corsOrigin: 'http://localhost:5173',
      readinessProbe: new UnconfiguredReadinessProbe(),
    });

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('GET /api/health/ready reports dependency states cleanly', async () => {
    const app = createApp({
      corsOrigin: 'http://localhost:5173',
      readinessProbe: new UnconfiguredReadinessProbe(),
    });

    const response = await request(app).get('/api/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ready',
      checks: {
        database: 'not_configured',
        redis: 'not_configured',
      },
    });
  });

  it('GET /api/health/ready returns 503 when database is down', async () => {
    const downProbe: ReadinessProbe = {
      async check() {
        return { database: 'down', redis: 'ok' };
      },
    };
    const app = createApp({
      corsOrigin: 'http://localhost:5173',
      readinessProbe: downProbe,
    });

    const response = await request(app).get('/api/health/ready');

    expect(response.status).toBe(503);
    expect(response.body.status).toBe('not_ready');
  });

  it('maps typed UpstreamError to HTTP 502', async () => {
    const failingProbe: ReadinessProbe = {
      async check() {
        throw new UpstreamError('LLM provider timed out');
      },
    };
    const app = createApp({
      corsOrigin: 'http://localhost:5173',
      readinessProbe: failingProbe,
    });

    const response = await request(app).get('/api/health/ready');

    expect(response.status).toBe(502);
    expect(response.body).toEqual({
      error: 'UPSTREAM_ERROR',
      message: 'LLM provider timed out',
    });
  });
});
