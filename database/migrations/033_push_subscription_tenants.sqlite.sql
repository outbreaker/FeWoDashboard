ALTER TABLE push_subscriptions ADD COLUMN tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE;
CREATE INDEX idx_push_subscriptions_tenant ON push_subscriptions(tenant_id);
