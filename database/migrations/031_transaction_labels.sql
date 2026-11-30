CREATE TABLE transaction_labels (
    transaction_id BIGINT UNSIGNED NOT NULL,
    label VARCHAR(100) NOT NULL,
    position SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (transaction_id, label),
    CONSTRAINT transaction_labels_transaction_fk FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
    INDEX transaction_labels_label_idx (label, transaction_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Keep the legacy label as the first label for older clients.
UPDATE transactions SET label = TRIM(label);
INSERT INTO transaction_labels (transaction_id, label, position)
SELECT id, label, 0 FROM transactions WHERE label <> '';
