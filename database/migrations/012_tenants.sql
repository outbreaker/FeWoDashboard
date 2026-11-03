CREATE TABLE tenants (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
    created_by BIGINT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tenant_memberships (
    tenant_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    role ENUM('owner', 'user', 'viewer') NOT NULL DEFAULT 'user',
    PRIMARY KEY (tenant_id, user_id),
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO tenants (id, name, created_by)
SELECT u.id, CONCAT('Mandant von ', u.name), u.id FROM users u WHERE EXISTS (SELECT 1 FROM properties p WHERE p.user_id = u.id);
INSERT INTO tenant_memberships (tenant_id, user_id, role) SELECT id, created_by, 'owner' FROM tenants;
INSERT INTO tenant_memberships (tenant_id, user_id, role)
SELECT p.user_id, a.user_id, CASE WHEN MAX(a.can_edit) = 1 THEN 'user' ELSE 'viewer' END
FROM property_access a JOIN properties p ON p.id = a.property_id
WHERE a.can_view = 1 AND a.user_id <> p.user_id GROUP BY p.user_id, a.user_id;

ALTER TABLE properties ADD COLUMN tenant_id BIGINT UNSIGNED NULL;
UPDATE properties SET tenant_id = user_id;
ALTER TABLE properties MODIFY tenant_id BIGINT UNSIGNED NOT NULL,
    ADD CONSTRAINT properties_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;

CREATE TABLE tenant_invitations (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    tenant_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    role ENUM('owner', 'user', 'viewer') NOT NULL DEFAULT 'user',
    created_by BIGINT UNSIGNED NOT NULL,
    used_by BIGINT UNSIGNED NULL,
    used_at TIMESTAMP NULL,
    revoked_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id),
    FOREIGN KEY (used_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
