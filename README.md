<div align="center">

<img src="public/favicon.svg" alt="Yarisu logo" width="64" height="64" />

# yarisu.

**A self-hosted car journal for a 2021 Toyota Yaris Hybrid running on GPL and petrol.**

Track what you spend at the pump, stay ahead of mileage and time-based maintenance, organize Paperless-linked paperwork, and inspect OBD2 diagnostics — running on Cloudflare Workers, D1 (SQLite), and static assets with Authentik OIDC.

<p>
  <img src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-f38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers + D1" />
  <img src="https://img.shields.io/badge/TypeScript-5%2B-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Frontend-Zero--Build%20JS-2563eb?style=flat-square" alt="Zero-Build JS" />
  <img src="https://img.shields.io/badge/Charts-Chart.js%204.6-d97706?style=flat-square" alt="Chart.js 4.6" />
  <img src="https://img.shields.io/badge/MCP-Streamable%20HTTP-147a5b?style=flat-square" alt="MCP Streamable HTTP" />
  <img src="https://img.shields.io/badge/Auth-Authentik%20OIDC-c23934?style=flat-square" alt="Authentik OIDC" />
</p>

[Screenshots](#screenshots) · [Quick Start](#quick-start) · [Deployment](#deploy-on-cloudflare) · [MCP](#connect-gemini-or-a-chatgpt-dot) · [API & Imports](#api-and-imports) · [Documents](#vehicle-documents) · [Scanning](#digitize-vehicle-paperwork-on-benstation)

</div>

---

> [!NOTE]
> The hosted instance at [yarisu.imben.co](https://yarisu.imben.co) sits behind Authentik sign-in. This repository holds the application code and starter baseline (`seed.json`); the live database and backups stay private on the server.

## What’s inside

Yarisu organizes every aspect of ownership across six focused views on desktop and mobile:

| Page | Purpose |
| --- | --- |
| **Overview** | Clickable odometer KPI, review-queue and document-deadline alerts, DTC banner, priority-ranked maintenance list, monthly Fuel vs. Maintenance spend chart, and latest OBD snapshot |
| **Fuel & costs** | `30D` / `90D` / `ALL` window controls, blended `€/100 km` and GPL `L/100 km` charts, live 2-of-3 fill-up calculator, duplicate detection, one-click review confirmation, and CSV export |
| **Maintenance** | **Schedule & items** (status & category filters, progress bars, spec notes, item history modal) and **Service history** (annual/total spend strip, item filter, Paperless invoice links, CSV export) |
| **Documents** | Paperless-linked registration, insurance, warranties, invoices, and diagnostics with scope/type filters, expandable line-item tables, deadline tracking, and review confirmations |
| **Telemetry** | Expanded 12V battery, fuel trim, coolant, and HV battery snapshot with health badges, drag-and-drop OBD CSV import, multi-signal trend chart, and snapshot management |
| **Vehicle & settings** | Editable vehicle profile, tank capacities, and reference notes; Paperless URL & OpenAPI spec link; and full JSON backup/restore |

## Screenshots

All screenshots below use a disposable synthetic demo database.

<table>
  <tr>
    <td width="50%">
      <a href="docs/screenshots/overview.png">
        <img src="docs/screenshots/overview.png" alt="Yarisu overview showing KPI cards, maintenance priorities, and monthly spend chart" />
      </a>
      <br /><sub><strong>Overview</strong> — Priorities, monthly spend, and quick odometer update</sub>
    </td>
    <td width="50%">
      <a href="docs/screenshots/fuel-log.png">
        <img src="docs/screenshots/fuel-log.png" alt="Yarisu fuel and costs page showing blended cost and GPL consumption charts" />
      </a>
      <br /><sub><strong>Fuel &amp; costs</strong> — Dual-fuel efficiency trends and fill-up log</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <a href="docs/screenshots/maintenance.png">
        <img src="docs/screenshots/maintenance.png" alt="Yarisu maintenance schedule showing status filters, intervals, and progress bars" />
      </a>
      <br /><sub><strong>Maintenance</strong> — Interval progress, specs, and service history</sub>
    </td>
    <td width="50%">
      <a href="docs/screenshots/telemetry.png">
        <img src="docs/screenshots/telemetry.png" alt="Yarisu telemetry page showing OBD snapshot, CSV dropzone, and 12V trend chart" />
      </a>
      <br /><sub><strong>Telemetry</strong> — OBD2 snapshot, signal trends, and CSV import</sub>
    </td>
  </tr>
</table>

## Quick start

Run locally with Wrangler and local D1 (zero remote dependencies):

```sh
pnpm install
npx wrangler d1 migrations apply yarisu --local
YARISU_DEV_AUTH_BYPASS=1 pnpm run dev --var YARISU_API_TOKEN:dev-token
```

Or put `YARISU_DEV_AUTH_BYPASS=1` and `YARISU_API_TOKEN=dev-token` in a git-ignored `.dev.vars` file and run `pnpm run dev`. Open the local Wrangler URL (`http://127.0.0.1:8787`); local migrations seed the baseline vehicle and maintenance items from `migrations/0002_seed.sql`.

- Run typecheck and the Workers Vitest suite (`@cloudflare/vitest-plugin`) anytime:

```sh
pnpm run typecheck
pnpm test
```

### Project layout

```text
yarisu/
├── src/               # Cloudflare Worker (routing, Authentik OIDC, analytics, telemetry, MCP, D1)
├── migrations/        # Cloudflare D1 SQLite schema & seed migrations
├── test/              # Vitest Workers runtime suite (@cloudflare/vitest-plugin)
├── public/            # Zero-build frontend (index.html, style.css, app.js, favicon.svg, Chart.js 4.6.3)
├── wrangler.jsonc     # Worker, Static Assets, D1, observability, and custom domain config
├── .github/workflows/ # CI tests and automatic Wrangler deploy on push to main
├── openapi.json       # OpenAPI 3 specification served at /api/openapi.json
├── seed.json          # Reference vehicle baseline and maintenance schedule
└── tools/             # Benstation Epson scan capture & Paperless draft worker
```

<details>
<summary>Frontend assets &amp; Content Security Policy notes</summary>

Charts use the vendored Chart.js 4.6.3 browser bundle and MIT license in `public/vendor`, served from the same origin with zero external CDN requests. The Worker enforces a strict Content Security Policy (`default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`).

</details>

## Deploy on Cloudflare

Yarisu runs entirely on Cloudflare's free tier: Workers Static Assets serves `./public`, the Worker handles `/api/*`, `/ui/*`, `/auth/*`, and `/mcp`, and Cloudflare D1 stores SQLite data. Browser authentication uses Authentik OIDC (`AUTHENTIK_ISSUER`) with PKCE (`S256`), JWKS ID token verification, and an AES-256-GCM encrypted `__Host-yarisu_session` cookie.

| Binding / Secret | Purpose |
| --- | --- |
| `DB` (D1) | Cloudflare D1 database (`yarisu`) storing vehicle, fuel, service, document, telemetry, and settings tables. |
| `YARISU_API_TOKEN` | Worker secret: Bearer key for machine requests under `/api/*`. |
| `YARISU_MCP_TOKEN` | Worker secret: optional scoped Bearer token for non-OAuth Streamable HTTP MCP clients. |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | Worker secrets for the Authentik OAuth2/OIDC provider (`https://yarisu.imben.co/auth/oidc/callback`). |
| `SESSION_SECRET` | Worker secret used to derive AES-256-GCM keys for encrypted browser session and OIDC state cookies. |
| `PAPERLESS_BASE_URL` | Non-secret Wrangler var: Paperless-ngx origin (also editable in **Vehicle & settings**). |
| `YARISU_MAX_BACKUP_BYTES` | Non-secret Wrangler var: JSON backup upload/export limit in bytes (defaults to 50 MiB). |

> [!IMPORTANT]
> Keep `YARISU_DEV_AUTH_BYPASS` unset in production. Machine traffic under `/api/*` authenticates via `Authorization: Bearer <YARISU_API_TOKEN>`, while `/ui/*` and static pages require a valid Authentik OIDC session cookie (with same-origin enforcement on `/ui/*` mutations).

### Automatic GitHub Actions deployments

`.github/workflows/deploy.yml` runs `pnpm run typecheck` and `pnpm test` on every push and pull request to `main`. Pushes to `main` automatically apply any pending remote D1 migrations (`npx wrangler d1 migrations apply yarisu --remote`) and deploy the Worker (`npx wrangler deploy`) using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets.

## Connect Gemini or a ChatGPT dot

The remote MCP endpoint is `https://yarisu.imben.co/mcp`.

- **Gemini Developer Mode**: Add a custom connected app with URL `https://yarisu.imben.co/mcp`, client ID `yarisu-mcp`, and the credential in the 1Password item `ocibox-yarisu-mcp-oauth`. Sign in with Authentik when prompted. Upload receipt or invoice photos and ask Gemini to log the readable fields — fuel and service writes are flagged `needs_review` for one-tap confirmation in the UI.
- **ChatGPT workspace**: Add the same endpoint as a custom MCP plugin with OAuth and install it. In your dot profile under **Customize → Plugins**, grant access to the Yarisu plugin if it appears.
- **Streamable HTTP Bearer client**: Set `YARISU_MCP_TOKEN` from the 1Password item `ocibox-yarisu-mcp-token` in the client's process environment and leave custom headers empty.

[Gemini Developer Mode](https://gemini.google.com/devmode) · [Connect an MCP plugin to ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Dot plugin permissions](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

## API and imports

Fetch `/api/openapi.json` with the configured Bearer token to inspect the full contract.

- **Bulk ingestion**: Use `POST /api/services/bulk`, `POST /api/fuel/bulk`, and `POST /api/documents/bulk` for idempotent batch imports. Assign each row a stable `external_id` so retries preserve existing records. For multi-service invoices, suffix the source ID per service and assign the cost to the first entry or split it across rows.
- **Review & Paperless links**: Set `needs_review: true` on bot-parsed records to surface them in the Overview review banner, and include `paperless_doc_id` to link directly to Paperless-ngx.

```json
{
  "records": [
    {
      "item_name": "Engine Oil & Filter",
      "date": "2026-12-07",
      "odometer_km": 177709,
      "cost_eur": 95.00,
      "paperless_doc_id": 412,
      "external_id": "paperless:412:oil-filter",
      "needs_review": true
    }
  ]
}
```

### Telemetry & CSV imports

Send structured OBD2 JSON snapshots to `POST /api/telemetry`, delete snapshots via `DELETE /api/telemetry/{id}`, or upload a CSV directly from the **Telemetry** page.

- Use one snapshot per row with an absolute timestamp and OpenAPI field names (include a timezone offset when available; naive timestamps are treated as UTC).
- Torque Pro track logs with a **Device Time** column are supported out of the box.
- Car Scanner exports with relative **SECONDS / PID / VALUE** columns must be converted to wide timestamped rows using the recording's start time before upload.

[Torque track log example](https://torque-bhp.com/community/main-forum/not-all-tracks-available-in-map-view/) · [Car Scanner export formats](https://obd2pid.com/apps)

### Analytics & backups

- **Blended fuel cost**: Combines GPL and petrol spend matched to odometer distance inside the selected window (`30D`, `90D`, or `ALL`). Opening fill-ups establish the starting odometer (counting toward spend totals while subsequent fills contribute to the `€/100 km` rate). Gaps over 90 days or odometer drops start a new stretch.
- **Per-fuel consumption**: Uses consecutive full-tank fills of the same fuel (including intervening partial fills) to report `L/100 km` and `km/L`. Gaps over 90 days start a new stretch. Duplicate receipts matching `(fuel_type, date, odometer_km, litres, total_eur)` to two decimals remain visible in history and count once in analytics.
- **JSON backup & restore**: Use **Vehicle & settings → Backup & restore** (or `/api/backup`) to download and restore the full vehicle journal. The default upload limit is 50 MiB (`YARISU_MAX_BACKUP_BYTES`).

## Vehicle documents

Open the **Documents** page to add, search, and review Paperless-linked paperwork. Tag each record as **Tracked Yaris**, **Reference / other vehicle**, or **Vehicle unverified**.

| Paperwork | What to capture |
| --- | --- |
| Registration, type approval, LPG, ownership & revisione | Document and approval numbers, registration and transfer dates, VIN or plate, engine and emissions data, tyre sizes, LPG installation and tank details, inspection outcome, and renewal dates |
| Insurance policy, payment receipt, quote & risk certificate | Policy or quote number, insurer, coverage and payment periods, premium and amount paid, liability limits, deductibles, instalments, bonus–malus class, and claims history |
| Warranty certificate & terms | Provider, coverage period, mileage limits, covered parts, exclusions, and conditions |
| Workshop invoice, work order, parts or tyre purchase | Workshop, issue date, odometer, tax, invoice total, and individual parts and labor lines with quantities, prices, discounts, and VAT |
| Hybrid health check, diagnostics & wheel alignment | Test date and odometer, DTCs, individual pass/fail results, tyre sizes, and before/after readings with units |

Use **Document details** for document-specific attributes. A single Paperless scan can back multiple entries (e.g., a hybrid health check plus a service invoice) with distinct types, dates, and references. Enable **Track on overview** on a deadline to surface reviewed **Tracked Yaris** reminders within 30 days or 1,000 km.

For API ingestion, use `POST /api/documents` or atomically submit up to 500 entries via `POST /api/documents/bulk` with distinct `external_id` values (e.g., `paperless:123:service_invoice:1`). Document amounts preserve their original currency and are included in JSON backups; to include a service or fuel purchase in spending/interval analytics, submit the corresponding service or fuel log referencing the same `paperless_doc_id`.

## Digitize vehicle paperwork on Benstation

Paperless-ngx acts as the scan archive. The dedicated Epson capture command creates one PDF per document and marks the filename for the Yarisu draft worker. Keep the expected page count beside each paper original until its PDF is verified.

```bash
cd ~/dev/yarisu
tools/scan-to-yarisu ADF 1               # one loose A4 sheet
tools/scan-to-yarisu ADF 3               # one three-page document in feeder order
tools/scan-to-yarisu Flatbed 2           # scan each side or page as prompted
tools/scan-to-yarisu --both-sides ADF 3  # 3 sheets, 6 pages, fronts then backs
tools/scan-to-yarisu --fine Flatbed 1    # 600 dpi for fine print or faded receipts
tools/scan-to-yarisu --archive ADF 1     # classify car paperwork without proposing a log entry
```

- **Duplex & resolution**: The Epson feeder scans one side per pass. For `--both-sides ADF`, load fronts face up, then reload backs face up with the first sheet first (pass counts must match). For `--both-sides Flatbed`, scan fronts and backs in reading order as prompted. Default resolution is 300 dpi; use `--fine` for faded receipts or small print, and use the flatbed for undersized or fragile originals.
- **Panel & launcher scans**: From the printer panel, **Scan → Computer → Paperless → PDF** sends to the general Paperless inbox without a tag (leave the feeder empty when using the glass; panel discovery still needs a live check on this WF-2750). Alternatively, launch **Scan to Paperless** from Benstation's app launcher for feeder, flatbed, or 600 dpi flatbed scans. From a phone, create one PDF per document in a scanner app and upload to Paperless (handy for mixed attachments).
- **Draft worker**: Add the private `yaris` tag in Paperless to route an existing scan to Yarisu (or pass `--paperless` to skip the draft queue). `yarisu-paperless-drafts.timer` reads dedicated scans and `yaris`-tagged documents owned by Ben via the local model on `127.0.0.1:8080`, storing private drafts under `data/paperless-drafts/` (ignored by Git) with source links, proposed records, OCR quotes, and withheld records.

```bash
python tools/paperless_yarisu.py stage 123   # optional for an existing Paperless scan
python tools/paperless_yarisu.py apply 123   # after verifying the draft and checking for duplicates
```

Verify service dates, odometer readings, fuel quantities, and totals against the scan before applying. The importer stores the `paperless_doc_id` and a stable `external_id`, saving the submission plan beforehand so retries stay idempotent.
