import fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { type ApiEnv, getEnv, setEnv } from './config/env.js';
import { operationContext } from './config/telemetry.js';
import { getLoggerOptions } from './config/logger.js';
import { registerErrorHandler } from './plugins/errorHandler.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { organizationRoutes } from './routes/organizations.js';
import { documentRoutes } from './routes/documents.js';
import { searchRoutes } from './routes/search.js';
import { chatRoutes } from './routes/chat.js';
import { jobRoutes } from './routes/jobs.js';
import { githubRoutes } from './routes/github.js';
import { feedbackRoutes } from './routes/feedback.js';

export interface BuildAppOptions {
  env?: ApiEnv;
}

/**
 * App factory function.
 * Creates and configures the Fastify server instance.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  if (options.env) {
    setEnv(options.env);
  }
  const env = options.env ?? getEnv();
  const serverOptions = getLoggerOptions(env);

  const app = fastify({ ...serverOptions, trustProxy: env.TRUST_PROXY_HOPS === 1 ? (_address, hop) => hop === 0 : false });

  app.addHook('onRequest', (request, reply, done) => {
    reply.header('x-request-id', request.id);
    operationContext.run({ requestId: request.id, logger: request.log }, done);
  });
  app.addHook('onResponse', async (request, reply) => {
    request.log.info({
      operation: 'http.request', route: request.routeOptions.url, method: request.method,
      userId: request.user?.userId, organizationId: request.orgMember?.organizationId,
      statusCode: reply.statusCode, durationMs: reply.elapsedTime,
      outcome: reply.statusCode < 400 ? 'success' : 'failure',
    });
  });

  // Register Rate Limiting
  if (env.NODE_ENV === 'test') {
    await app.register(rateLimit, {
      max: 100,
      timeWindow: '1 minute',
      allowList: () => true,
    });
  } else {
    await app.register(rateLimit, {
      max: 100,
      timeWindow: '1 minute',
    });
  }

  // Register CORS
  await app.register(cors, {
    origin: (origin, cb) => {
      // Allow requests with no origin (e.g. curl, mobile, server-to-server)
      if (!origin) {
        cb(null, true);
        return;
      }

      // Check against configured CORS_ORIGIN
      if (origin === env.CORS_ORIGIN || env.CORS_ORIGIN === '*') {
        cb(null, true);
        return;
      }

      // In development, permit localhost ports
      if (env.NODE_ENV === 'development' && /^http:\/\/localhost(:\d+)?$/.test(origin)) {
        cb(null, true);
        return;
      }

      const error = Object.assign(new Error('Origin not allowed'), { statusCode: 403 });
      cb(error, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });

  // Register Multipart File Uploads (Phase 4)
  await app.register(multipart, {
    limits: {
      fileSize: env.MAX_FILE_SIZE_BYTES,
      files: 1,
    },
  });

  // Register custom error handler
  registerErrorHandler(app);

  // Register routes
  await app.register(healthRoutes);
  await app.register(healthRoutes, { prefix: '/api' });
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(organizationRoutes, { prefix: '/api/organizations' });
  await app.register(documentRoutes, { prefix: '/api/documents' });
  await app.register(searchRoutes, { prefix: '/api' });
  await app.register(chatRoutes, { prefix: '/api/chat' });
  await app.register(feedbackRoutes, { prefix: '/api/messages' });
  await app.register(jobRoutes, { prefix: '/api/jobs' });
  await app.register(githubRoutes, { prefix: '/api/github' });

  return app;
}
