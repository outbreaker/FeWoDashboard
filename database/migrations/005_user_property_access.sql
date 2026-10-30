ALTER TABLE users
    ADD COLUMN account_status ENUM('pending', 'active', 'disabled') NOT NULL DEFAULT 'pending',
    ADD COLUMN can_create_properties BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE users SET account_status = 'active', can_create_properties = TRUE;

CREATE TABLE IF NOT EXISTS property_access (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    property_id BIGINT UNSIGNED NOT NULL,
    can_view BOOLEAN NOT NULL DEFAULT FALSE,
    can_edit BOOLEAN NOT NULL DEFAULT FALSE,
    granted_by BIGINT UNSIGNED NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT property_access_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT property_access_property_fk FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
    CONSTRAINT property_access_grantor_fk FOREIGN KEY (granted_by) REFERENCES users(id),
    UNIQUE KEY property_access_user_property_uq (user_id, property_id),
    INDEX property_access_property_idx (property_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_bootstrap_lock (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB;

INSERT IGNORE INTO admin_bootstrap_lock (id) VALUES (1);
