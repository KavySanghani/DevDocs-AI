import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { FeedbackRequestSchema } from '@devdocs/shared';
import { authenticate } from '../middleware/auth.js';
import { saveAnswerFeedback } from '../services/analytics/feedback.js';

export async function feedbackRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authenticate);
  app.post<{ Params: { id: string } }>('/:id/feedback', async (request, reply) => {
    const id = z.uuid().safeParse(request.params.id);
    const payload = FeedbackRequestSchema.safeParse(request.body);
    if (!id.success || !payload.success) {
      return reply.code(400).send({ error: {
        code: 'VALIDATION_ERROR', message: 'Invalid answer feedback.', statusCode: 400, requestId: request.id,
      } });
    }

    const feedback = await saveAnswerFeedback(id.data, request.user!.userId, payload.data);
    if (!feedback) {
      return reply.code(404).send({ error: {
        code: 'NOT_FOUND', message: 'Answer not found.', statusCode: 404, requestId: request.id,
      } });
    }
    return reply.code(200).send({ feedback });
  });
}
