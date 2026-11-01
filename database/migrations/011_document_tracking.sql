CREATE TABLE IF NOT EXISTS document_file_hashes (
    document_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    property_id BIGINT UNSIGNED NOT NULL,
    content_hash CHAR(64) NOT NULL,
    CONSTRAINT document_hash_document_fk FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
    CONSTRAINT document_hash_property_fk FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE,
    UNIQUE KEY document_hash_unique (property_id, content_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS document_transactions (
    document_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    transaction_id BIGINT UNSIGNED NOT NULL UNIQUE,
    CONSTRAINT document_transaction_document_fk FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
    CONSTRAINT document_transaction_transaction_fk FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
