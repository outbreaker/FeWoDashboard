CREATE TABLE loan_extra_payments_backup AS SELECT * FROM loan_extra_payments;
DROP TABLE loan_extra_payments;

CREATE TABLE loans_updated (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    property_id INTEGER NOT NULL,
    bank VARCHAR(160) NOT NULL,
    principal DECIMAL(12,2) NOT NULL,
    interest_rate DECIMAL(6,3) NOT NULL,
    repayment_rate DECIMAL(6,3) NOT NULL,
    term_months INTEGER NOT NULL,
    start_date DATE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    monthly_payment DECIMAL(12,2) NULL,
    closed_on DATE NULL,
    close_reason VARCHAR(24) NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
);
INSERT INTO loans_updated (id, user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, start_date, created_at, monthly_payment, closed_on, close_reason)
SELECT id, user_id, property_id, bank, principal, interest_rate, repayment_rate, term_months, start_date, created_at, monthly_payment, closed_on, close_reason FROM loans;
DROP TABLE loans;
ALTER TABLE loans_updated RENAME TO loans;

CREATE TABLE loan_extra_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    loan_id INTEGER NOT NULL,
    payment_date DATE NOT NULL,
    amount DECIMAL(12,2) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (loan_id) REFERENCES loans(id) ON DELETE CASCADE
);
INSERT INTO loan_extra_payments (id, user_id, loan_id, payment_date, amount, created_at)
SELECT id, user_id, loan_id, payment_date, amount, created_at FROM loan_extra_payments_backup;
DROP TABLE loan_extra_payments_backup;

CREATE INDEX loan_extra_loan_date_idx ON loan_extra_payments(loan_id, payment_date);
CREATE INDEX loans_closed_on_idx ON loans(property_id, closed_on);
