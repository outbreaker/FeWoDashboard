ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE users ADD COLUMN can_create_properties INTEGER NOT NULL DEFAULT 0;

UPDATE users SET account_status = 'active', can_create_properties = 1;

CREATE TABLE IF NOT EXISTS property_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    property_id INTEGER NOT NULL,
    can_view INTEGER NOT NULL DEFAULT 0,
    can_edit INTEGER NOT NULL DEFAULT 0,
    granted_by INTEGER NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
    FOREIGN KEY (granted_by) REFERENCES users(id),
    UNIQUE (user_id, property_id)
);
CREATE INDEX IF NOT EXISTS property_access_property_idx ON property_access(property_id);

CREATE TABLE IF NOT EXISTS admin_bootstrap_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1)
);
INSERT OR IGNORE INTO admin_bootstrap_lock (id) VALUES (1);
