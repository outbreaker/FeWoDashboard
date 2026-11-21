ALTER TABLE properties ADD COLUMN building_price DECIMAL(12,2) NULL DEFAULT NULL;
UPDATE properties SET building_price = ROUND(purchase_price * building_share / 100.0, 2);
