import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiErrorResponse } from '@devdocs/shared';

/**
 * Registers standardized error handlers on the Fastify instance.
 * Ensures consistent error envelopes and prevents leaking stack traces/secrets.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  // Centralized Error Handler
  app.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    const statusCode = error.statusCode && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 500;

    const code = statusCode === 429 ? 'RATE_LIMIT_EXCEEDED'
      : statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST';
    request.log.warn({ operation: 'http.error', route: request.routeOptions.url, statusCode, code });
    const message = statusCode === 429 ? 'Too many requests. Try again shortly.'
      : statusCode >= 500 ? 'An unexpected internal server error occurred'
      : 'The request could not be accepted';

    const responsePayload: ApiErrorResponse = {
      error: {
        code,
        message,
        statusCode,
        requestId: request.id,
      },
    };

    void reply.status(statusCode).send(responsePayload);
  });

  // Not Found (404) Handler
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const responsePayload: ApiErrorResponse = {
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        statusCode: 404,
        requestId: request.id,
      },
    };

    void reply.status(404).send(responsePayload);
  });
}
