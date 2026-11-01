ALTER TABLE calendar_blocks ADD COLUMN usage_type TEXT NOT NULL DEFAULT 'unavailable';

CREATE TABLE property_travel_origins (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    origin_address TEXT NOT NULL,
    PRIMARY KEY (user_id, property_id)
);

CREATE TABLE property_trips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    trip_date TEXT NOT NULL,
    purpose TEXT NOT NULL,
    origin_address TEXT NOT NULL,
    destination_address TEXT NOT NULL,
    outbound_km NUMERIC NOT NULL,
    return_km NUMERIC NOT NULL DEFAULT 0,
    distance_source TEXT NOT NULL,
    distance_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX property_trips_date_idx ON property_trips (property_id, trip_date);
