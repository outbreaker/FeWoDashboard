CREATE TABLE tenant_invitation_details (
    invitation_id INTEGER PRIMARY KEY REFERENCES tenant_invitations(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL DEFAULT '',
    sender_email TEXT NOT NULL DEFAULT '',
    email_template TEXT NOT NULL,
    tenant_name TEXT NOT NULL,
    link_base TEXT NOT NULL,
    encrypted_code TEXT NOT NULL
);
