-- Keep the most recent rating if existing installations contain duplicate ratings.
WITH ranked AS (
    SELECT id, row_number() OVER (
        PARTITION BY message_id, user_id ORDER BY created_at DESC, id DESC
    ) AS rating_rank
    FROM feedback
    WHERE user_id IS NOT NULL
)
DELETE FROM feedback
USING ranked
WHERE feedback.id = ranked.id AND ranked.rating_rank > 1;

ALTER TABLE feedback ADD CONSTRAINT uq_feedback_message_user UNIQUE (message_id, user_id);
ALTER TABLE feedback ADD COLUMN updated_at TIMESTAMPTZ;
UPDATE feedback SET updated_at = created_at;
ALTER TABLE feedback ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE feedback ALTER COLUMN updated_at SET NOT NULL;

CREATE INDEX idx_feedback_message_updated ON feedback(message_id, updated_at);
CREATE INDEX idx_jobs_org_created ON jobs(organization_id, created_at DESC);
CREATE INDEX idx_retrieval_runs_org_created ON retrieval_runs(organization_id, created_at DESC);
