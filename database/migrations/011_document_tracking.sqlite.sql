CREATE TABLE IF NOT EXISTS document_file_hashes (
    document_id INTEGER NOT NULL PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    UNIQUE (property_id, content_hash)
);

CREATE TABLE IF NOT EXISTS document_transactions (
    document_id INTEGER NOT NULL PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    transaction_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE
);
