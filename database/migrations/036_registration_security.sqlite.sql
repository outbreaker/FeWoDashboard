ALTER TABLE users ADD COLUMN email_verified_at TEXT NULL;
UPDATE users SET email_verified_at = CURRENT_TIMESTAMP;

CREATE TABLE email_verification_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX email_verification_tokens_expiry_idx ON email_verification_tokens (expires_at);

CREATE TABLE registration_security_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    ip_hash TEXT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX registration_security_events_rate_idx ON registration_security_events (ip_hash, event_type, created_at);
CREATE INDEX registration_security_events_metrics_idx ON registration_security_events (event_type, created_at);
