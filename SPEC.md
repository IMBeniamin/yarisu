# yarisu — Personal Car Status, Fuel & Telemetry Tracker

## Goal and deployment

A simple, always-up web app for one 2021 Toyota Yaris MK4 Hybrid (XP210, M15A-FXE) with a 38.4 L usable (48 L nominal) GPL tank and a 36 L petrol tank. Show the current status within a few seconds on a phone or desktop. Support fast manual entry and first-class ingestion from external agents, Paperless-ngx, mobile shortcuts, and OBD2 uploaders.

Use the `yarisu` GitHub repository (`IMBeniamin/yarisu`). Host both the static frontend and API/MCP Worker on Cloudflare (Workers Static Assets + D1 SQLite) with full JSON backup and restore and GitHub Actions auto-deploy on `main`. Authentik handles browser authentication over OpenID Connect (PKCE + encrypted session cookie). All `/api/*` routes use a static Bearer key configured as a Worker secret and work without a browser session.

## Vehicle baseline — December 2026

- Odometer 177,709 km.
- Oil and filter last logged at 161,209 km, 16,500 km ago and 1,500 km over the 15,000 km interval. The owner's baseline notes short-term driving while dipstick and coolant levels are OK, with oil and filter next.
- Both tanks hold 38.4 L usable GPL (48 L nominal at 80% ECE R67 cutoff) and 36 L petrol.
- Owner-supplied engine reference: 1.5 L three-cylinder M15A-FXE with multipoint port injection (no GDI), no balance shaft or accessory belts, electric water pump and A/C, electric intake VVT-iE, hydraulic exhaust VVT-i, hydraulic lash adjusters (HLAs), and 14.0:1 compression.
- Owner-supplied oil reference: 3.5–3.6 L of 0W-16 API SP / ILSAC GF-6B only. Never 5W-30.
- EGR cooler internal corrosion (TSB EG-00691T-TME). Check cold pink coolant monthly for a silent drop.
- 35 Ah AGM 12 V auxiliary battery under the rear seat, noted as the leading breakdown cause for 2021 XP210s. Monitor resting voltage.
- Vacuum the HV battery cooling intake mesh under the rear seat to prevent heat buildup.
- GPF benefits from steady or highway runs for passive regeneration. GPL produces less soot.
- HLAs can mask exhaust valve seat recession. Monitor LTFT for a lean GPL map and verify contributo benzina (petrol micro-injection) at sustained 3,500–4,000+ RPM.
- GPL plug interval 45,000–60,000 km instead of OEM 90,000 km for coil protection. Replace both GPL filters every 15,000–20,000 km.
- Toyota Relax Plus reference: up to 15 years / 250,000 km, reactivated on official service. Wheel bearings capped at 160,000 km, already passed. GPL-caused faults excluded. Reference coverage includes inverter, e-CVT, ABS/brake actuator, and electric A/C.
- Toyota Battery Care reference: up to 15 years / 250,000 km through a dealer Hybrid Health Check.

| Item | Category | km | Months | Notes |
| --- | --- | ---: | ---: | --- |
| Engine Oil & Filter | FLUID | 15,000 | 12 | 3.5–3.6 L 0W-16 API SP / ILSAC GF-6B. Last done at 161,209 km. |
| Dipstick & Coolant Check | INSPECTION | | 1 | Check cold pink coolant for EGR cooler drop, TSB EG-00691T-TME. |
| GPL Filters (Gas + Liquid) | GPL | 20,000 | 12 | Gas-phase and liquid-phase filters. |
| Iridium Spark Plugs | CONSUMABLE | 50,000 | | Shortened from 90,000 km OEM interval for GPL coil protection. |
| Engine Air Filter | CONSUMABLE | 30,000 | 24 | |
| Cabin + HV Battery Mesh Filter | CONSUMABLE | 15,000 | 12 | Vacuum rear-seat HV intake mesh. |
| Brake Fluid (DOT 4) | FLUID | 30,000 | 24 | |
| Engine & Inverter Coolant | FLUID | 90,000 | | Toyota S-LLC pink. First due at 150,000 km, verify past invoices. |
| e-CVT Transaxle Fluid | FLUID | 90,000 | | About 3.5 L Toyota ATF WS drain and fill, P910 transaxle. |
| 12V Aux Battery (35Ah AGM) | CONSUMABLE | | 48 | Under rear seat, monitor resting voltage. |
| Revisione Auto | LEGAL | | 24 | Mandatory every two years after year four in Italy. |
| Sostituzione Bombola GPL | LEGAL | | 120 | Mandatory every ten years from install date (ECE R67). |
| Assicurazione (RCA) | LEGAL | | 12 | Annual RCA insurance policy renewal. |
| Bollo Auto | LEGAL | | 12 | Annual regional road tax (tassa automobilistica). |

## Maintenance and fuel

- Start every item with unknown history except the oil odometer. Track service by kilometres, elapsed months, or both. Use the maximum known percentage. Overdue at 100% or above, soon at 80% or above, OK below 80%, and unknown without a usable baseline. Logging service updates history and raises the vehicle odometer when higher.
- Log GPL and petrol fill-ups separately with date, odometer, litres, total EUR, EUR/L, full tank flag, and notes. In manual entry, typing any two of litres, total and unit price calculates the third.
- Use consecutive full-tank records of the same fuel to compute L/100 km and km/L. Include intervening partial fills for that fuel.
- Show blended EUR/100 km as the primary metric, calculated from GPL and petrol spend and distance over selected 30-day, 90-day, and all-time windows.
- Show fuel and maintenance spend by month and year.

## API and integrations

- Publish OpenAPI at `/api/docs` or `/openapi.json`. Provide single and bulk ingestion with `POST /api/services/bulk`, `POST /api/fuel/bulk`, and `POST /api/documents/bulk`, and read endpoints suitable for external agents.
- Support optional `external_id` for idempotent imports and optional `needs_review` for confirming AI/bot-parsed entries in the UI.
- Store optional `paperless_doc_id` on fuel, service, and document records. Link to the document details or preview using `PAPERLESS_BASE_URL`. An optional integration can send a Paperless workflow event for documents tagged `yaris` to an external parser that reads the OCR text and imports structured records.
- `POST /api/telemetry` receives JSON snapshots, and `DELETE /api/telemetry/{id}` removes snapshots. Support CSV uploads from OBD log exports. Optionally accept Torque Pro web uploads with bearer authentication.
- Track LTFT and STFT, 12 V auxiliary battery voltage, engine coolant temperature, HV battery SoC / temperature / SoH when available, active and pending DTCs, and optional odometer and trip distance. Display a latest snapshot, signal trends, telemetry history, and a visible dashboard alert for any DTCs. An odometer reading may raise the vehicle reading.

## Six views

1. **Overview** — Clickable odometer KPI, quick fuel, service, and odometer actions, review-queue and document-deadline alerts, DTC banner, priority-ordered maintenance list with progress and age, one-tap service, blended cost, latest GPL L/100 km and km/L, monthly and yearly spend, and latest OBD snapshot.
2. **Fuel & costs** — Quick-add modal defaults to GPL, today, and full tank with a 2-of-3 live calculator. Show blended `€/100 km` and GPL `L/100 km` trends, window controls (`30D`/`90D`/`ALL`), and reverse chronological records with filter chips, search, edit, approve, delete, CSV export, and Paperless links.
3. **Maintenance** — Two sub-tabs: **Schedule & items** (status/category filters, search, new item creation, editable intervals/spec notes, and item detail history) and **Service history** (annual/total spend strip, item filter, search, approve/edit/delete, Paperless invoice links, and CSV export).
4. **Documents** — Paperless-linked vehicle paperwork (`tracked`, `reference`, `unverified`) with scope/type/review/deadline filters, search, expandable metadata, line-item tables, and overview deadline reminders.
5. **Telemetry** — Expanded latest OBD snapshot, drag-and-drop CSV import, multi-signal trend chart, and snapshot history with deletion.
6. **Vehicle & settings** — Editable vehicle profile, tank capacities, odometer, and reference notes; Paperless base URL and OpenAPI reference; and full JSON backup/restore.

## Non-goals

No user accounts, passwords, multi-tenancy, extra vehicles, app-side OCR, image storage, LLM calls, WebBluetooth, background cron, or notification engine.
