"""SQLite storage for the single-vehicle Yarisu tracker."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any


APP_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = os.environ.get(
    "YARISU_DB_PATH", str(APP_DIR / "data" / "yarisu.sqlite3")
)
SEED_PATH = os.environ.get("YARISU_SEED_PATH", str(APP_DIR / "seed.json"))


def connect(db_path: str | os.PathLike[str] | None = None) -> sqlite3.Connection:
    path = str(db_path or DEFAULT_DB_PATH)
    if path != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


SCHEMA = """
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
 needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0,1)),
 paperless_doc_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS services_date_idx ON services(date DESC, id DESC);
CREATE TABLE IF NOT EXISTS fuel (
 id INTEGER PRIMARY KEY,
 fuel_type TEXT NOT NULL CHECK (fuel_type IN ('GPL','PETROL')),
 date TEXT NOT NULL,
 odometer_km INTEGER NOT NULL CHECK (odometer_km >= 0),
 litres REAL NOT NULL CHECK (litres > 0),
 total_eur REAL CHECK (total_eur IS NULL OR total_eur >= 0),
 unit_price_eur REAL CHECK (unit_price_eur IS NULL OR unit_price_eur >= 0),
 full_tank INTEGER NOT NULL DEFAULT 1 CHECK (full_tank IN (0,1)),
 notes TEXT NOT NULL DEFAULT '',
 external_id TEXT UNIQUE,
 needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0,1)),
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
 ltft_pct REAL, stft_pct REAL, aux_battery_v REAL,
 coolant_temp_c REAL, hv_soc_pct REAL CHECK (hv_soc_pct IS NULL OR (hv_soc_pct BETWEEN 0 AND 100)),
 hv_temp_c REAL, hv_soh_pct REAL CHECK (hv_soh_pct IS NULL OR (hv_soh_pct BETWEEN 0 AND 100)),
 active_dtcs TEXT NOT NULL DEFAULT '[]', pending_dtcs TEXT NOT NULL DEFAULT '[]',
 source TEXT NOT NULL DEFAULT 'manual', external_id TEXT UNIQUE,
 raw_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS telemetry_time_idx ON telemetry(timestamp DESC, id DESC);
CREATE TABLE IF NOT EXISTS documents (
 id INTEGER PRIMARY KEY,
 kind TEXT NOT NULL,
 title TEXT NOT NULL,
 vehicle_scope TEXT NOT NULL CHECK (vehicle_scope IN ('tracked','reference','unverified')),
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
 needs_review INTEGER NOT NULL DEFAULT 0 CHECK (needs_review IN (0,1)),
 paperless_doc_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS documents_date_idx ON documents(date DESC, id DESC);
CREATE TABLE IF NOT EXISTS settings (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL
);
"""


def initialize(
    db_path: str | os.PathLike[str] | None = None,
    seed_path: str | os.PathLike[str] | None = None,
) -> None:
    with closing(connect(db_path)) as conn, conn:
        conn.executescript(SCHEMA)
        conn.execute("BEGIN IMMEDIATE")
        # Safe for databases created by earlier app versions.
        columns = {row[1] for row in conn.execute("PRAGMA table_info(vehicle)")}
        if "model" not in columns:
            conn.execute(
                "ALTER TABLE vehicle ADD COLUMN model TEXT NOT NULL DEFAULT '2021 Toyota Yaris MK4 Hybrid (XP210, M15A-FXE)'"
            )
        if "notes" not in columns:
            conn.execute(
                "ALTER TABLE vehicle ADD COLUMN notes TEXT NOT NULL DEFAULT ''"
            )
        if conn.execute("SELECT 1 FROM vehicle WHERE id=1").fetchone() is None:
            seed_file = Path(seed_path or SEED_PATH)
            seed: dict[str, Any] = json.loads(seed_file.read_text(encoding="utf-8"))
            vehicle = seed.get("vehicle", {})
            allowed = {
                "name",
                "model",
                "notes",
                "odometer_km",
                "gpl_tank_litres",
                "petrol_tank_litres",
            }
            values = {k: v for k, v in vehicle.items() if k in allowed}
            cols = ["id", *values]
            conn.execute(
                f"INSERT INTO vehicle ({','.join(cols)}) VALUES ({','.join('?' for _ in cols)})",
                [1, *values.values()],
            )
            ids: dict[str, int] = {}
            for item in seed.get("maintenance_items", []):
                fields = {
                    k: item[k]
                    for k in (
                        "name",
                        "category",
                        "interval_km",
                        "interval_months",
                        "notes",
                        "priority",
                    )
                    if k in item
                }
                cur = conn.execute(
                    f"INSERT OR IGNORE INTO maintenance_items ({','.join(fields)}) VALUES ({','.join('?' for _ in fields)})",
                    list(fields.values()),
                )
                row = conn.execute(
                    "SELECT id FROM maintenance_items WHERE name=?", (item["name"],)
                ).fetchone()
                if row:
                    ids[item["name"]] = row["id"]
            for service in seed.get("services", []):
                fields = {
                    k: service[k]
                    for k in (
                        "item_id",
                        "item_name",
                        "date",
                        "odometer_km",
                        "cost_eur",
                        "notes",
                        "external_id",
                        "needs_review",
                        "paperless_doc_id",
                    )
                    if k in service
                }
                if "item_name" not in fields:
                    continue
                if not fields.get("item_id") and fields["item_name"] in ids:
                    fields["item_id"] = ids[fields["item_name"]]
                conn.execute(
                    f"INSERT OR IGNORE INTO services ({','.join(fields)}) VALUES ({','.join('?' for _ in fields)})",
                    list(fields.values()),
                )
            for key, value in seed.get("settings", {}).items():
                conn.execute(
                    "INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)",
                    (key, json.dumps(value)),
                )


def row_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None
