ALTER TABLE tenant_invitation_details
    ADD COLUMN subject VARCHAR(200) NULL,
    ADD COLUMN sender_name VARCHAR(120) NULL;
