CREATE TABLE tenant_invitation_settings (
    tenant_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    sender_email VARCHAR(254) NOT NULL DEFAULT '',
    email_template TEXT NOT NULL,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
