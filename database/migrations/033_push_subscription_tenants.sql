ALTER TABLE push_subscriptions
    ADD COLUMN tenant_id BIGINT UNSIGNED NULL AFTER user_id,
    ADD KEY idx_push_subscriptions_tenant (tenant_id),
    ADD CONSTRAINT fk_push_subscriptions_tenant FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE;
