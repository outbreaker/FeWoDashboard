CREATE TABLE tenant_invitation_settings (
    tenant_id INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    sender_email TEXT NOT NULL DEFAULT '',
    email_template TEXT NOT NULL
);
