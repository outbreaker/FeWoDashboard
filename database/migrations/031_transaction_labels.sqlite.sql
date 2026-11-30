CREATE TABLE transaction_labels (
    transaction_id INTEGER NOT NULL,
    label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
    position INTEGER NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 19),
    PRIMARY KEY (transaction_id, label),
    FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
);
CREATE INDEX transaction_labels_label_idx ON transaction_labels (label, transaction_id);

-- Keep the legacy label as the first label for older clients.
UPDATE transactions SET label = TRIM(label);
INSERT INTO transaction_labels (transaction_id, label, position)
SELECT id, label, 0 FROM transactions WHERE label <> '';
