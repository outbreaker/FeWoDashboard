CREATE TABLE push_notification_deliveries (
    event_id INTEGER NOT NULL REFERENCES audit_events(id) ON DELETE CASCADE,
    subscription_id INTEGER NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
    delivered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, subscription_id)
);
