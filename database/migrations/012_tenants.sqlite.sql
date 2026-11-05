CREATE TABLE tenants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE tenant_memberships (
    tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('owner', 'user', 'viewer')),
    PRIMARY KEY (tenant_id, user_id)
);
INSERT INTO tenants (id, name, created_by)
SELECT u.id, 'Mandant von ' || u.name, u.id FROM users u WHERE EXISTS (SELECT 1 FROM properties p WHERE p.user_id = u.id);
INSERT INTO tenant_memberships (tenant_id, user_id, role) SELECT id, created_by, 'owner' FROM tenants;
INSERT INTO tenant_memberships (tenant_id, user_id, role)
SELECT p.user_id, a.user_id, CASE WHEN MAX(a.can_edit) = 1 THEN 'user' ELSE 'viewer' END
FROM property_access a JOIN properties p ON p.id = a.property_id
WHERE a.can_view = 1 AND a.user_id <> p.user_id GROUP BY p.user_id, a.user_id;
ALTER TABLE properties ADD COLUMN tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE;
UPDATE properties SET tenant_id = user_id;
CREATE INDEX properties_tenant_idx ON properties(tenant_id);
CREATE TRIGGER properties_tenant_insert BEFORE INSERT ON properties WHEN NEW.tenant_id IS NULL
BEGIN SELECT RAISE(ABORT, 'tenant_id is required'); END;
CREATE TRIGGER properties_tenant_update BEFORE UPDATE OF tenant_id ON properties WHEN NEW.tenant_id IS NULL
BEGIN SELECT RAISE(ABORT, 'tenant_id is required'); END;
CREATE TABLE tenant_invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('owner', 'user', 'viewer')),
    created_by INTEGER NOT NULL REFERENCES users(id),
    used_by INTEGER REFERENCES users(id),
    used_at TEXT,
    revoked_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
