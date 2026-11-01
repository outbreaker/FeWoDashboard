CREATE TABLE IF NOT EXISTS google_login_emails (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE,
    CONSTRAINT google_login_email_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- MySQL DDL is not transactional, so retries must also handle partially applied migrations.
SET @oauth_index_sql = (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE oauth_accounts ADD INDEX oauth_user_provider_idx (user_id, provider)',
        'DO 0')
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'oauth_accounts'
      AND index_name = 'oauth_user_provider_idx'
);
PREPARE oauth_index_statement FROM @oauth_index_sql;
EXECUTE oauth_index_statement;
DEALLOCATE PREPARE oauth_index_statement;

SET @oauth_index_sql = (
    SELECT IF(COUNT(*) > 0,
        'ALTER TABLE oauth_accounts DROP INDEX oauth_user_provider_unique',
        'DO 0')
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'oauth_accounts'
      AND index_name = 'oauth_user_provider_unique'
);
PREPARE oauth_index_statement FROM @oauth_index_sql;
EXECUTE oauth_index_statement;
DEALLOCATE PREPARE oauth_index_statement;
