import { query } from '@devdocs/db';
import type { AnalyticsResponse } from '@devdocs/shared';

export async function organizationAnalytics(organizationId: string, days: number): Promise<AnalyticsResponse> {
  const until = new Date();
  const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);
  const window = [organizationId, since, until];

  const result = await query<Omit<AnalyticsResponse, 'organizationId' | 'since' | 'until'>>(
    `WITH document_counts AS (
       SELECT d.source_type AS source, coalesce(v.status, 'queued') AS status, count(*)::int AS count
       FROM documents d LEFT JOIN document_versions v ON v.id = d.current_version_id
       WHERE d.organization_id = $1
       GROUP BY 1, 2 ORDER BY 1, 2
     ), active_chunks AS (
       SELECT count(*)::int AS count
       FROM documents d JOIN document_versions v ON v.id = d.current_version_id AND v.status = 'ready'
       JOIN chunks c ON c.document_version_id = v.id
       WHERE d.organization_id = $1
     ), job_counts AS (
       SELECT status, count(*)::int AS count, count(*) FILTER (WHERE attempts > 1)::int AS retried
       FROM jobs WHERE organization_id = $1 AND created_at >= $2 AND created_at < $3
       GROUP BY 1 ORDER BY 1
     ), recent_failures AS (
       SELECT id AS "jobId", type, attempts, updated_at AS "updatedAt"
       FROM jobs WHERE organization_id = $1 AND status = 'failed' AND created_at >= $2 AND created_at < $3
       ORDER BY updated_at DESC, id LIMIT 10
     ), retrieval_counts AS (
       SELECT retriever AS mode, count(*)::int AS count, round(avg(latency_ms), 1)::float AS "averageMs",
              round(avg(candidate_count), 1)::float AS "averageCandidates"
       FROM retrieval_runs WHERE organization_id = $1 AND created_at >= $2 AND created_at < $3
       GROUP BY 1 ORDER BY 1
     ), feedback_counts AS (
       SELECT f.rating, count(*)::int AS count
       FROM chat_sessions s JOIN messages m ON m.session_id = s.id
       JOIN feedback f ON f.message_id = m.id AND f.updated_at >= $2 AND f.updated_at < $3
       WHERE s.organization_id = $1
       GROUP BY 1 ORDER BY 1
     )
     SELECT
       coalesce((SELECT json_agg(document_counts) FROM document_counts), '[]'::json) AS documents,
       (SELECT count FROM active_chunks) AS "activeChunks",
       coalesce((SELECT json_agg(job_counts) FROM job_counts), '[]'::json) AS jobs,
       coalesce((SELECT json_agg(recent_failures ORDER BY "updatedAt" DESC, "jobId") FROM recent_failures), '[]'::json) AS "recentFailures",
       coalesce((SELECT json_agg(retrieval_counts) FROM retrieval_counts), '[]'::json) AS retrieval,
       coalesce((SELECT json_agg(feedback_counts) FROM feedback_counts), '[]'::json) AS feedback`,
    window,
  );

  return { ...result.rows[0]!, organizationId, since: since.toISOString(), until: until.toISOString() };
}
