CREATE TABLE chat_turn_requests (
    session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_id UUID NOT NULL,
    fingerprint TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('processing', 'failed', 'ready')),
    attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt > 0),
    lease_until TIMESTAMPTZ NOT NULL,
    user_message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
    assistant_message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
    diagnostics JSONB,
    PRIMARY KEY (session_id, user_id, request_id),
    CHECK ((status = 'ready') = (user_message_id IS NOT NULL AND assistant_message_id IS NOT NULL AND diagnostics IS NOT NULL))
);
CREATE INDEX idx_chat_turn_requests_user ON chat_turn_requests(user_id);
CREATE INDEX idx_chat_turn_requests_user_message ON chat_turn_requests(user_message_id);
CREATE INDEX idx_chat_turn_requests_assistant_message ON chat_turn_requests(assistant_message_id);
