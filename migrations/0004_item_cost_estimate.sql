ALTER TABLE maintenance_items ADD COLUMN estimated_cost_eur REAL CHECK (estimated_cost_eur IS NULL OR estimated_cost_eur >= 0);
