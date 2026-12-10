import { LogController, type FastifyServerOptions } from 'fastify';
import { randomUUID } from 'node:crypto';
import type { ApiEnv } from './env.js';

/**
 * Returns Fastify server options for structured Pino logging,
 * correlation ID / request ID tracking, and sensitive data redaction.
 */
export function getLoggerOptions(env: ApiEnv): FastifyServerOptions {
  return {
    requestIdHeader: false,
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: (req) => {
      const headerId = req.headers['x-request-id'];
      if (typeof headerId === 'string' && /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|trace-id-[a-z0-9-]{1,24})$/i.test(headerId)) {
        return headerId.trim();
      }
      return randomUUID();
    },
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          'headers.authorization',
          'headers.cookie',
          'authorization',
          'cookie',
          'password',
          'token',
          'secret',
          'apiKey',
          'apiKey.*',
          '*.password',
          '*.token',
          '*.secret',
          '*.apiKey',
        ],
        censor: '[REDACTED]',
      },
      serializers: {
        req(request) {
          return {
            id: request.id,
            method: request.method,
            route: request.routeOptions?.url,
            hostname: request.hostname,
            remoteAddress: request.ip,
          };
        },
        res(reply) {
          return {
            statusCode: reply.statusCode,
          };
        },
        err(error) {
          return {
            statusCode: error.statusCode,
            type: 'Error', message: 'Request failed', stack: '',
          };
        },
      },
    },
  };
}
