ALTER TABLE recurring_expenses
    ADD interval_type ENUM('monthly', 'weekly') NOT NULL DEFAULT 'monthly',
    ADD weekday TINYINT UNSIGNED NULL;
