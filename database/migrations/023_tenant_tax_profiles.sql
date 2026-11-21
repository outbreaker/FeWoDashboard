CREATE TABLE tenant_tax_profiles (
    tenant_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    client_name VARCHAR(160) NOT NULL DEFAULT '',
    client_address VARCHAR(500) NOT NULL DEFAULT '',
    tax_number VARCHAR(80) NOT NULL DEFAULT '',
    tax_id VARCHAR(32) NOT NULL DEFAULT '',
    advisor_name VARCHAR(160) NOT NULL DEFAULT '',
    advisor_email VARCHAR(254) NOT NULL DEFAULT '',
    advisor_phone VARCHAR(80) NOT NULL DEFAULT '',
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
