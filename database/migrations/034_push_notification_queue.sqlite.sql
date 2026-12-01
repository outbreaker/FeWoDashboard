CREATE TABLE push_notification_queue (
    event_id INTEGER PRIMARY KEY REFERENCES audit_events(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_until TEXT,
    lock_token TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX push_notification_queue_ready_idx ON push_notification_queue(status, available_at, locked_until);
