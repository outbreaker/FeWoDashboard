CREATE TABLE recurring_expenses_updated (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    property_id INTEGER NOT NULL,
    category VARCHAR(80) NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    interval_months INTEGER NOT NULL CHECK (interval_months BETWEEN 1 AND 65535),
    start_date DATE NOT NULL,
    end_date DATE NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
);
INSERT INTO recurring_expenses_updated (id, user_id, property_id, category, amount, description, interval_months, start_date, end_date, active, created_at)
SELECT id, user_id, property_id, category, amount, description, interval_months, start_date, end_date, active, created_at FROM recurring_expenses;
DROP TABLE recurring_expenses;
ALTER TABLE recurring_expenses_updated RENAME TO recurring_expenses;
CREATE INDEX recurring_expenses_property_active_idx ON recurring_expenses(property_id, active);
