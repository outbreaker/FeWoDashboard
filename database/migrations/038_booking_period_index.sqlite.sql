CREATE INDEX IF NOT EXISTS bookings_property_period_idx ON bookings (property_id, arrival, departure);
CREATE INDEX IF NOT EXISTS calendar_blocks_property_period_idx ON calendar_blocks (property_id, start_date, end_date);
