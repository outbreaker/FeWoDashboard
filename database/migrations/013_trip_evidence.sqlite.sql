CREATE TABLE IF NOT EXISTS property_trip_returns (
    trip_id INTEGER NOT NULL PRIMARY KEY REFERENCES property_trips(id) ON DELETE CASCADE,
    return_date TEXT NOT NULL
);
INSERT OR IGNORE INTO property_trip_returns (trip_id, return_date)
    SELECT id, trip_date FROM property_trips WHERE return_km > 0;

CREATE TABLE IF NOT EXISTS property_trip_evidence (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id INTEGER NOT NULL REFERENCES property_trips(id) ON DELETE CASCADE,
    document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
    evidence_type TEXT NOT NULL,
    evidence_date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount NUMERIC,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS property_trip_evidence_trip_idx ON property_trip_evidence (trip_id, evidence_date);
