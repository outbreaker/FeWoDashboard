CREATE TABLE push_notification_deliveries (
    event_id BIGINT UNSIGNED NOT NULL,
    subscription_id BIGINT UNSIGNED NOT NULL,
    delivered_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, subscription_id),
    CONSTRAINT push_deliveries_event_fk FOREIGN KEY (event_id) REFERENCES audit_events(id) ON DELETE CASCADE,
    CONSTRAINT push_deliveries_subscription_fk FOREIGN KEY (subscription_id) REFERENCES push_subscriptions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
