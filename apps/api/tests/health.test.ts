import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fastify, { type FastifyInstance } from 'fastify';
import { publicFailureSummary } from '../src/config/telemetry.js';
import { getLoggerOptions } from '../src/config/logger.js';
import { registerErrorHandler } from '../src/plugins/errorHandler.js';
import { buildApp } from '../src/app.js';
import { HealthResponseSchema, ApiErrorResponseSchema } from '@devdocs/shared';
import { createReadinessCheck } from '../src/services/readiness.js';
import { query } from '@devdocs/db';
import { isRedisAvailable } from '../src/services/queue/connection.js';

vi.mock('@devdocs/db', async (original) => ({
  ...await original<typeof import('@devdocs/db')>(), query: vi.fn().mockResolvedValue({ rows: [] }),
}));
vi.mock('../src/services/queue/connection.js', async (original) => ({
  ...await original<typeof import('../src/services/queue/connection.js')>(),
  isRedisAvailable: vi.fn().mockResolvedValue(true),
}));

import { validateEnv } from '../src/config/env.js';

describe('API Health and Core Infrastructure', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const testEnv = validateEnv({
      PORT: '4001',
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    app = await buildApp({ env: testEnv });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns 200 and matches HealthResponseSchema', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    const parsed = HealthResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(body.status).toBe('ok');
    expect(body.environment).toBe('test');
    expect(typeof body.uptime).toBe('number');
  });

  it('GET /api/health works identically under API prefix', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/health',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
  });

  it('GET /health/live returns liveness status', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health/live',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
    expect(typeof body.uptime).toBe('number');
  });

  it('GET /health/ready returns readiness status', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health/ready',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
    expect(body.ready).toBe(true);
    expect(body.checks).toEqual({ api: 'ok', database: 'ok', redis: 'ok' });
  });

  it('keeps liveness available with dependency failures and reports safe readiness outcomes', async () => {
    vi.mocked(isRedisAvailable).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    expect((await app.inject('/health/ready')).json()).toMatchObject({ ready: true, status: 'degraded' });
    vi.mocked(query).mockRejectedValueOnce(new Error('postgres://private:password@host'));
    const response = await app.inject('/health/ready');
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ ready: false, checks: { database: 'unavailable', redis: 'unavailable' } });
    expect(response.body).not.toContain('password');
    expect((await app.inject('/health/live')).statusCode).toBe(200);
  });

  it('bounds outstanding probes without building up duplicate database work', async () => {
    const database = vi.fn(() => new Promise<boolean>(() => {}));
    const check = createReadinessCheck(database, async () => true, 15);
    expect(await check()).toEqual({ database: false, redis: true });
    expect(await check()).toEqual({ database: false, redis: true });
    expect(database).toHaveBeenCalledOnce();
  });

  it('keeps exception text, causes, authorization and query strings out of errors and logs', async () => {
    const lines: string[] = [];
    const opts = getLoggerOptions(validateEnv({ LOG_LEVEL: 'info' }));
    const server = fastify({
      ...opts,
      logger: { ...(typeof opts.logger === 'object' ? opts.logger : {}), stream: { write: (line) => lines.push(line) } },
    });
    registerErrorHandler(server);
    server.get('/probe', () => {
      throw new Error('upstream-secret', { cause: new Error('nested-secret') });
    });
    try {
      const result = await server.inject({
        url: '/probe?key=query-secret', headers: { authorization: 'Bearer header-secret', 'x-request-id': 'trace-id-health' },
      });
      expect(result.statusCode).toBe(500);
      expect(result.json().error.requestId).toBe('trace-id-health');
      const output = lines.join('');
      expect(output).toContain('http.error');
      expect(output).toContain('trace-id-health');
      for (const secret of ['upstream-secret', 'nested-secret', 'query-secret', 'header-secret']) {
        expect(output + result.body).not.toContain(secret);
      }
    } finally {
      await server.close();
    }
  });

  it('trusts forwarding from one configured proxy and keeps direct listeners on socket identity', async () => {
    for (const hops of [0, 1]) {
      const proxyApp = await buildApp({ env: validateEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', TRUST_PROXY_HOPS: hops }) });
      proxyApp.get('/client-ip', (request) => ({ ip: request.ip }));
      try {
        const reply = await proxyApp.inject({
          url: '/client-ip', remoteAddress: '127.0.0.1',
          headers: { 'x-forwarded-for': '198.51.100.4, 192.0.2.20' },
        });
        expect(reply.json().ip).toBe(hops === 1 ? '192.0.2.20' : '127.0.0.1');
      } finally {
        await proxyApp.close();
      }
    }
  });

  it('classifies older stored errors without returning their text', () => {
    const summary = publicFailureSummary('Gateway timeout; redis://user:private-value@host');
    expect(summary).toContain('Gateway Timeout');
    expect(summary).not.toContain('private-value');
    expect(publicFailureSummary('unknown private provider response')).not.toContain('private provider response');
    expect(publicFailureSummary(null)).toBeNull();
  });

  it('preserves x-request-id header or generates one', async () => {
    const customRequestId = 'trace-id-abc-987';
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: {
        'x-request-id': customRequestId,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toBe(customRequestId);
    const rejected = await app.inject({ url: '/health', headers: { 'x-request-id': 'Bearer fake-secret' } });
    expect(rejected.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns structured 404 error matching ApiErrorResponseSchema for unknown routes', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/unknown-endpoint-404',
    });

    expect(response.statusCode).toBe(404);
    const body = JSON.parse(response.body);
    const parsed = ApiErrorResponseSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.statusCode).toBe(404);
    expect(typeof body.error.requestId).toBe('string');
  });
});
