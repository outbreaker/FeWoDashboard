CREATE TABLE IF NOT EXISTS google_login_emails (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE,
    CONSTRAINT google_login_email_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE oauth_accounts
    ADD INDEX oauth_user_provider_idx (user_id, provider),
    DROP INDEX oauth_user_provider_unique;
