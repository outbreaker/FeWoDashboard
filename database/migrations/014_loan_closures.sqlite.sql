ALTER TABLE loans ADD COLUMN closed_on DATE NULL;
ALTER TABLE loans ADD COLUMN close_reason VARCHAR(24) NULL;
CREATE INDEX loans_closed_on_idx ON loans (property_id, closed_on);
