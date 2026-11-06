CREATE TABLE IF NOT EXISTS property_trip_returns (
    trip_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    return_date DATE NOT NULL,
    FOREIGN KEY (trip_id) REFERENCES property_trips(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT INTO property_trip_returns (trip_id, return_date)
    SELECT id, trip_date FROM property_trips WHERE return_km > 0
    ON DUPLICATE KEY UPDATE return_date = VALUES(return_date);

CREATE TABLE IF NOT EXISTS property_trip_evidence (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    trip_id BIGINT UNSIGNED NOT NULL,
    document_id BIGINT UNSIGNED NULL,
    evidence_type VARCHAR(20) NOT NULL,
    evidence_date DATE NOT NULL,
    description VARCHAR(500) NOT NULL,
    amount DECIMAL(10,2) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (trip_id) REFERENCES property_trips(id) ON DELETE CASCADE,
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL,
    INDEX property_trip_evidence_trip_idx (trip_id, evidence_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
