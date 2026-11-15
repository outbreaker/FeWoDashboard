ALTER TABLE users
    ADD COLUMN privacy_policy_accepted_at TIMESTAMP NULL DEFAULT NULL,
    ADD COLUMN usage_notice_accepted_at TIMESTAMP NULL DEFAULT NULL;
