CREATE TABLE tenant_invitation_details (
    invitation_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    recipient_email VARCHAR(254) NOT NULL DEFAULT '',
    sender_email VARCHAR(254) NOT NULL DEFAULT '',
    email_template TEXT NOT NULL,
    tenant_name VARCHAR(160) NOT NULL,
    link_base TEXT NOT NULL,
    encrypted_code TEXT NOT NULL,
    FOREIGN KEY (invitation_id) REFERENCES tenant_invitations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
