CREATE TABLE IF NOT EXISTS vehicle (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT 'Toyota Yaris Hybrid',
  model TEXT NOT NULL DEFAULT '2021 Toyota Yaris MK4 Hybrid (XP210, M15A-FXE)',
  notes TEXT NOT NULL DEFAULT '',
  odometer_km INTEGER NOT NULL DEFAULT 177709 CHECK (odometer_km >= 0),
  gpl_tank_litres REAL NOT NULL DEFAULT 36 CHECK (gpl_tank_litres > 0),
  petrol_tank_litres REAL NOT NULL DEFAULT 36 CHECK (petrol_tank_litres > 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS maintenance_items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'OTHER',
  interval_km INTEGER CHECK (interval_km IS NULL OR interval_km > 0),
  interval_months INTEGER CHECK (interval_months IS NULL OR interval_months > 0),
  notes TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY,
  item_id INTEGER REFERENCES maintenance_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  date TEXT,
  odometer_km INTEGER CHECK (odometer_km IS NULL OR odometer_km >= 0),
  cost_eur REAL CHECK (cost_eur IS NULL OR cost_eur >= 0),
  notes TEXT NOT NULL DEFAULT '',
  external_id TEXT UNIQUE,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  paperless_doc_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS services_date_idx ON services(date DESC, id DESC);

CREATE TABLE IF NOT EXISTS fuel (
  id INTEGER PRIMARY KEY,
  fuel_type TEXT NOT NULL CHECK (fuel_type IN ('GPL', 'PETROL')),
  date TEXT NOT NULL,
  odometer_km INTEGER NOT NULL CHECK (odometer_km >= 0),
  litres REAL NOT NULL CHECK (litres > 0),
  total_eur REAL CHECK (total_eur IS NULL OR total_eur >= 0),
  unit_price_eur REAL CHECK (unit_price_eur IS NULL OR unit_price_eur >= 0),
  full_tank INTEGER NOT NULL DEFAULT 1 CHECK (full_tank IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  external_id TEXT UNIQUE,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  paperless_doc_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS fuel_date_idx ON fuel(date DESC, id DESC);

CREATE TABLE IF NOT EXISTS telemetry (
  id INTEGER PRIMARY KEY,
  timestamp TEXT NOT NULL,
  odometer_km INTEGER CHECK (odometer_km IS NULL OR odometer_km >= 0),
  trip_distance_km REAL CHECK (trip_distance_km IS NULL OR trip_distance_km >= 0),
  ltft_pct REAL,
  stft_pct REAL,
  aux_battery_v REAL,
  coolant_temp_c REAL,
  hv_soc_pct REAL CHECK (hv_soc_pct IS NULL OR (hv_soc_pct BETWEEN 0 AND 100)),
  hv_temp_c REAL,
  hv_soh_pct REAL CHECK (hv_soh_pct IS NULL OR (hv_soh_pct BETWEEN 0 AND 100)),
  active_dtcs TEXT NOT NULL DEFAULT '[]',
  pending_dtcs TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual',
  external_id TEXT UNIQUE,
  raw_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS telemetry_time_idx ON telemetry(timestamp DESC, id DESC);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  vehicle_scope TEXT NOT NULL CHECK (vehicle_scope IN ('tracked', 'reference', 'unverified')),
  issuer TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  date TEXT,
  valid_from TEXT,
  valid_until TEXT,
  odometer_km INTEGER CHECK (odometer_km IS NULL OR odometer_km >= 0),
  currency TEXT,
  subtotal REAL,
  tax REAL,
  total REAL,
  paid_amount REAL,
  details TEXT NOT NULL DEFAULT '[]',
  line_items TEXT NOT NULL DEFAULT '[]',
  deadlines TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  external_id TEXT UNIQUE,
  needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0, 1)),
  paperless_doc_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS documents_date_idx ON documents(date DESC, id DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
