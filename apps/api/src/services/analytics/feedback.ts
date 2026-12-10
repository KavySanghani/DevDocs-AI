import { query } from '@devdocs/db';
import type { AnswerFeedback, FeedbackRequest } from '@devdocs/shared';

export async function saveAnswerFeedback(
  messageId: string,
  userId: string,
  { organizationId, rating, note }: FeedbackRequest,
): Promise<AnswerFeedback | undefined> {
  const result = await query<AnswerFeedback>(
    `INSERT INTO feedback (message_id, user_id, rating, note)
     SELECT m.id, $2, $4, $5
     FROM messages m
     JOIN chat_sessions s ON s.id = m.session_id
     JOIN organization_members om ON om.organization_id = s.organization_id AND om.user_id = $2
     WHERE m.id = $1 AND m.role = 'assistant'
       AND s.organization_id = $3
       AND (s.user_id IS NULL OR s.user_id = $2 OR om.role = 'admin')
     ON CONFLICT (message_id, user_id) DO UPDATE SET
       rating = EXCLUDED.rating,
       note = EXCLUDED.note,
       updated_at = CASE
         WHEN (feedback.rating, feedback.note) IS DISTINCT FROM (EXCLUDED.rating, EXCLUDED.note) THEN now()
         ELSE feedback.updated_at
       END
     RETURNING rating, note`,
    [messageId, userId, organizationId, rating, note || null],
  );
  return result.rows[0];
}
