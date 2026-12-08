# yarisu

**A self-hosted car journal for a Toyota Yaris Hybrid running on GPL and petrol.**

Track what you spend at the pump, see what the car is due for, and keep the receipts and diagnostic readings that explain its history. Yarisu runs on Python and SQLite, with a browser interface and a token-authenticated API.

- **Fuel log** — Record full and partial fill-ups, compare GPL consumption in L/100 km, and track combined fuel cost in €/100 km.
- **Maintenance** — Keep service history and prioritize work by mileage or elapsed time.
- **Receipts and telemetry** — Link Paperless-ngx invoices and import OBD2 readings.
- **Data ownership** — Keep the journal in your own SQLite volume and export it as a JSON backup.

The hosted instance at [yarisu.imben.co](https://yarisu.imben.co) requires Authentik sign-in. The GitHub repository contains the app and its starter data. The hosted database and backups stay on the server.

## Screenshots

Both screenshots use a disposable demo database with sample fill-ups.

| Overview | Fuel log |
| --- | --- |
| [![Yarisu overview showing maintenance priorities and monthly spending](docs/screenshots/overview.png)](docs/screenshots/overview.png) | [![Yarisu fuel log showing blended cost and GPL consumption charts](docs/screenshots/fuel-log.png)](docs/screenshots/fuel-log.png) |

## Run locally

```sh
YARISU_DEV_AUTH_BYPASS=1 python3 server.py
```

Open [localhost:8080](http://127.0.0.1:8080). The default server listens on loopback. A fresh database loads the December 2026 vehicle baseline and maintenance items from `seed.json`. Set `YARISU_DB_PATH` to use another database. Set `YARISU_API_TOKEN` to test the Bearer API locally.

The charts use the vendored Chart.js 4.6.3 browser bundle and MIT license in `public/vendor`. The app serves the library from the same origin.

## Deploy behind Authentik

Build and start the container with `docker compose up -d --build` on an isolated proxy network. The Compose service reaches the reverse proxy on the external Docker network `apps`. Set `YARISU_PROXY_NETWORK` for another network. The backend has no host-published port. The `data` volume holds the SQLite database.

Supply configuration through the runtime environment:

| Variable | Purpose |
| --- | --- |
| `YARISU_API_TOKEN` | Bearer key for machine requests. Keep it in the deployment secret store. |
| `YARISU_AUTH_HEADER` | Trusted identity header from Authentik. Defaults to `X-authentik-username`. |
| `PAPERLESS_BASE_URL` | Optional Paperless web origin or base URL, also editable in Settings. |

Create an Authentik proxy application pointing to `http://yarisu:8080`, assign it to your outpost, and restrict it to the intended users. Configure the reverse proxy to strip client-supplied identity headers and let the Authentik outpost set them for authenticated users. Preserve the external host and scheme in the forwarded headers. Keep network access to the backend restricted to trusted services.

Route machine traffic under `/api/` to the backend while retaining the `Authorization` header and HTTPS. If using the Authentik provider's Unauthenticated Paths to route machine traffic, use an outpost patched for GHSA-j3px-vjgh-6p6f before adding a path-prefix rule. The app checks the Bearer key independently. Protect the rest of the site through the outpost and leave `YARISU_DEV_AUTH_BYPASS` unset.

[Authentik Proxy provider setup](https://docs.goauthentik.io/add-secure-apps/providers/proxy/create-proxy-provider/) · [Authentik path matching advisory](https://docs.goauthentik.io/security/cves/GHSA-j3px-vjgh-6p6f/)

### OCibox Git deployments

Portainer manages the `yarisu-app` stack from this repository's `main` branch using [deploy/portainer.compose.yaml](deploy/portainer.compose.yaml). The `yarisu` GitOps source polls every minute. When `main` changes, Portainer rebuilds the app and runs its regression tests as part of the image build. The stack attaches to the existing proxy network and private `yarisu_data` volume. The existing ingress continues to handle Authentik and API routing.

Set `YARISU_API_TOKEN` and `YARISU_MCP_TOKEN` in the Portainer stack environment. The Git repository contains the Compose configuration and application code. SQLite data and backups stay on the host.

## Connect Gemini or a ChatGPT dot

The remote MCP endpoint is `https://yarisu.imben.co/mcp`. In Gemini Developer Mode, add a custom connected app with the URL, client ID `yarisu-mcp`, and the credential in the 1Password item `ocibox-yarisu-mcp-oauth`. Sign in with Authentik when prompted. Upload the photos to Gemini and ask it to log the readable records through Yarisu. Fuel and service submissions are flagged for review.

On an eligible ChatGPT workspace, add the same endpoint as a custom MCP plugin with OAuth and install it. In your dot profile under **Customize → Plugins**, grant it access to the Yarisu plugin if it appears. Workspace and plan permissions control tool availability and writes.

For a Streamable HTTP client with a **Bearer token env var** field, use `YARISU_MCP_TOKEN` with the credential from the 1Password item `ocibox-yarisu-mcp-token`. Load it into the client's process environment and leave custom headers empty. The OCibox deployment reads both `YARISU_API_TOKEN` and `YARISU_MCP_TOKEN` from the Portainer stack environment.

[Gemini Developer Mode](https://gemini.google.com/devmode) · [Connect an MCP plugin to ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server) · [Dot plugin permissions](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

## Import records

Fetch `/api/openapi.json` with the configured Bearer token to get the request schema. Use `POST /api/services/bulk` and `POST /api/fuel/bulk` for batches. Give each independent row a stable `external_id` so retries preserve the existing record. For one invoice covering several services, suffix the source ID with a stable service identifier and assign the cost to the first service or split it across services.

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

Paperless-ngx can send the document ID from a workflow on documents tagged `yaris`. An external agent fetches the extracted text via Paperless's API and sends normalized records containing that ID to yarisu. Records can be marked `needs_review` and confirmed in the browser. The stored document ID opens the invoice directly in Paperless.

Send structured OBD2 data to `POST /api/telemetry`, or upload a CSV from the **Telemetry** tab. Use one snapshot per row with an absolute timestamp and the OpenAPI field names. Include a timezone offset when available. The importer interprets timestamps without an offset as UTC. Torque Pro track logs with a **Device Time** column are supported. Convert Car Scanner exports with relative **SECONDS / PID / VALUE** columns to timestamped rows using the recording's start time. Preserve the units in the OpenAPI contract when mapping custom Toyota PIDs. [Torque track log example](https://torque-bhp.com/community/main-forum/not-all-tracks-available-in-map-view/) · [Car Scanner export formats](https://obd2pid.com/apps)

The blended fuel cost uses GPL and petrol purchases matched to odometer distance inside the selected window. The opening fill-ups establish the starting odometer. Their cost counts toward spending totals, while later fill-ups contribute to the rate. A gap of more than 90 days between fill-ups or a drop in the odometer starts a new stretch.

Per-fuel consumption uses full-to-full fills of the same fuel, including partial fills, and reports litres per 100 km of vehicle travel. A gap of more than 90 days between records for that fuel starts a new stretch. Fill-ups with the same fuel, date, odometer, litres and total paid (to two decimals) count once in analytics and remain visible in the history.

Use **Settings** to download a full JSON backup and restore it into another instance. Restore replaces the saved vehicle records. Store the file somewhere private. Runtime credentials are supplied separately. The default backup size limit is 50 MiB. For larger databases, set `YARISU_MAX_BACKUP_BYTES` and configure the reverse proxy to accept the resulting upload size.

## Vehicle documents

Open **Items & history → Documents** to add and search Paperless-linked records.
Use **Tracked Yaris**, **Reference / other vehicle**, or **Vehicle unverified**
to identify which paperwork applies to the car.

| Paperwork | What to capture |
| --- | --- |
| Registration, type approval, LPG, ownership and revisione | Document and approval numbers, registration and transfer dates, VIN or plate, engine and emissions data, tyre sizes, LPG installation and tank details, inspection outcome, and renewal dates |
| Insurance policy, payment receipt, quote and risk certificate | Policy or quote number, insurer, coverage and payment periods, premium and amount paid, liability limits, deductibles, instalments, bonus–malus class, and claims history |
| Warranty certificate and terms | Provider, coverage period, mileage limits, covered parts, exclusions, and conditions |
| Workshop invoice, work order, parts or tyre purchase | Workshop, issue date, odometer, tax, invoice total, and individual parts and labor lines with quantities, prices, discounts and VAT |
| Hybrid health check, diagnostics and wheel alignment | Test date and odometer, DTCs, individual pass/fail results, tyre sizes, and before/after readings with their units |

Use labeled **Document details** for information specific to an individual
document. A single scan can back multiple entries, such as a hybrid health
check and a service invoice. Each entry can keep its own document type, date
and reference. For renewal reminders, add a deadline and enable **Track on
overview**. A reviewed record for the tracked Yaris appears on the overview
within 30 days or 1,000 km of an enabled deadline.

For manual ingestion, use `POST /api/documents` or atomically submit up to
500 entries with `POST /api/documents/bulk`. Supply a distinct stable
`external_id` per entry, such as `paperless:123:service_invoice:1`. Reuse the
same `paperless_doc_id` across entries from the same scan. Use the date and
odometer stated in the document and leave unknown fields empty.

Document amounts store the original currency and are included in JSON
backups. To include a completed service in maintenance history or its cost
in service spending, submit the corresponding service log using the same
Paperless ID. Record the actual service cost once across the relevant log
entries. Fuel purchases follow the same approach through the fuel log.
The existing draft worker below can prepare fuel and service log entries.
Use the document API or Documents form for the accompanying paperwork.

## Digitize vehicle paperwork on Benstation

Keep Paperless as the scan archive. The dedicated Epson capture command creates a
single PDF per document and marks the filename for the Yarisu draft worker. Keep
the expected page count beside each paper original until its PDF is verified.

```bash
cd ~/dev/yarisu
tools/scan-to-yarisu ADF 1       # one loose A4 sheet
tools/scan-to-yarisu ADF 3       # one three-page document in feeder order
tools/scan-to-yarisu Flatbed 2   # scan each side or page as prompted
tools/scan-to-yarisu --both-sides ADF 3   # 3 sheets, 6 pages, fronts then backs
tools/scan-to-yarisu --fine Flatbed 1     # 600 dpi for fine print or faded receipts
tools/scan-to-yarisu --archive ADF 1   # classify car paperwork without proposing a log entry
```

The Epson feeder scans one side per pass. For `--both-sides ADF`, load the
fronts face up, then reload the backs face up with the first sheet first.
The command interleaves front and back pages and requires both pass counts to
match before it queues the PDF. For `--both-sides Flatbed`, scan each front
and back in reading order as prompted. The default resolution is 300 dpi.
Use `--fine` for faded receipts or especially small print. The flatbed also
handles undersized or fragile originals and books.

For a panel scan, open **Scan → Computer → Paperless → PDF** and press **Start**
when the receiver appears in the list. Benstation needs to be awake on the
printer network. The panel sends a scan to the general Paperless inbox without
a command or a tag. Use the feeder for loose pages from one document. Leave
the feeder empty when placing an original on the glass. Panel discovery and
the first physical Start event still need a live check on this WF-2750.

If the older Epson panel cannot reach the receiver, open **Scan to Paperless**
from Benstation's app launcher. Choose feeder, flatbed, or 600 dpi flatbed.
This uses the Epson's independently verified network scan interface. The
desktop launcher also archives to Paperless by default. From a phone, use a
document scanner app to create one PDF per document and upload it in the
Paperless dashboard. This is especially handy for mixed material where an
attached receipt needs one close-up and the underlying sheet needs a second
capture.

Yarisu remains optional. Add the private `yaris` tag in Paperless when you
specifically want a Yarisu draft. The dedicated command above routes directly
to that draft queue unless started with `--paperless`.

Benstation's existing scan forwarder sends the finished PDF to Homebox and
Paperless OCR. The `yarisu-paperless-drafts.timer` reads dedicated scans and documents tagged `yaris` that are owned
by Ben and uses the local model on `127.0.0.1:8080`. It also accepts explicit
Paperless document IDs for existing scans. Drafts are private JSON under
`data/paperless-drafts/`, ignored by Git. Each draft includes a Paperless source
link, a classification, proposed records with OCR quotes, and any withheld
records. A slow Paperless import can take several minutes before a draft appears.
Review archive-only documents in Paperless. Use a manual draft for missing or
unreadable fields that cannot be confirmed from the scan.

```bash
python tools/paperless_yarisu.py stage 123   # optional for an existing Paperless scan
python tools/paperless_yarisu.py apply 123   # after reviewing the draft and checking Yarisu for duplicates
```

Replace `123` with the Paperless ID. Verify service dates, odometer readings,
fuel quantities and totals against the actual scan. For invoices covering
multiple services, verify that the sum of proposed entries matches the invoice.
Yarisu review entries can affect analytics, so make corrections in the draft
before submitting. The importer sets the Paperless link and a stable external ID,
and an identical retry reuses existing records. It saves the exact submission
plan before writing to Yarisu so edits after a partial submission require
reconciliation. The flow uses existing OCibox SSH access and the Yarisu API
token inside the deployed container. Capture requires the Epson and Benstation. The forwarder retries when Homebox is
unreachable, and Paperless imports after the link to OCibox returns. AI draft
preparation needs the workstation's user session, the local model and OCibox.
