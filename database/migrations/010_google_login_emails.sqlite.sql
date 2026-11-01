CREATE TABLE google_login_emails (
    user_id INTEGER NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE
);

ALTER TABLE oauth_accounts RENAME TO oauth_accounts_previous;
CREATE TABLE oauth_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (provider, subject)
);
INSERT INTO oauth_accounts (id, user_id, provider, subject, created_at)
SELECT id, user_id, provider, subject, created_at FROM oauth_accounts_previous;
DROP TABLE oauth_accounts_previous;
CREATE INDEX oauth_user_provider_idx ON oauth_accounts (user_id, provider);
