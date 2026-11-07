ALTER TABLE recurring_expenses ADD COLUMN interval_type TEXT NOT NULL DEFAULT 'monthly' CHECK (interval_type IN ('monthly', 'weekly'));
ALTER TABLE recurring_expenses ADD COLUMN weekday INTEGER NULL CHECK (weekday BETWEEN 1 AND 7);
