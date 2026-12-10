import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { createReadinessCheck } from '../services/readiness.js';
import type { HealthResponse } from '@devdocs/shared';

const APP_VERSION = '0.1.0';

export const healthRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * Main health endpoint providing overall application state.
   */
  app.get('/health', { config: { rateLimit: false } }, async (_request, reply) => {
    const payload: HealthResponse = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: APP_VERSION,
      environment: process.env.NODE_ENV ?? 'development',
    };

    return reply.status(200).send(payload);
  });

  /**
   * Dedicated Liveness Probe (process is running).
   */
  app.get('/health/live', { config: { rateLimit: false } }, async (_request, reply) => {
    return reply.status(200).send({
      status: 'ok',
      uptime: process.uptime(),
    });
  });

  const checkDependencies = createReadinessCheck();
  app.get('/health/ready', { config: { rateLimit: false } }, async (_request, reply) => {
    const checks = await checkDependencies();
    // PostgreSQL is required for API reads and durable enqueue. Queue recovery
    // dispatches queued work after Redis returns.
    return reply.status(checks.database ? 200 : 503).send({
      status: !checks.database ? 'unavailable' : checks.redis ? 'ok' : 'degraded',
      ready: checks.database,
      checks: { api: 'ok', database: checks.database ? 'ok' : 'unavailable', redis: checks.redis ? 'ok' : 'unavailable' },
    });
  });
};
