ALTER TABLE bookings ADD INDEX bookings_property_period_idx (property_id, arrival, departure);
ALTER TABLE calendar_blocks ADD INDEX calendar_blocks_property_period_idx (property_id, start_date, end_date);
