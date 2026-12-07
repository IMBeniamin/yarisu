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

The OCibox deployment uses `docker compose -f compose.yaml -f deploy/ocibox-compose.yaml up -d --build` with the API token injected from 1Password. The ingress routes `/api/*` and `/openapi.json` to the Bearer gate and sends browser pages and `/ui/*` to the Authentik outpost.

### Automatic deployment on OCibox

The user-level `yarisu-deploy.timer` checks GitHub `main` every two minutes. It fetches into a separate Git mirror and builds that revision. The deployer runs the Python tests, verifies an online SQLite backup, and restarts only the Yarisu app service using the running container's settings. It checks container health and reads the dashboard through the production ingress. If verification fails after the switch, it restores the prior image and flags that revision for review.

OCibox already has a running Compose project and a user systemd session with lingering enabled. Install or refresh the runner and units on that host from a checkout of the desired revision:

```sh
install -Dm700 deploy/auto_deploy.py ~/.local/lib/yarisu/auto_deploy.py
install -Dm644 deploy/yarisu-deploy.service ~/.config/systemd/user/yarisu-deploy.service
install -Dm644 deploy/yarisu-deploy.timer ~/.config/systemd/user/yarisu-deploy.timer
systemctl --user daemon-reload
systemctl --user enable --now yarisu-deploy.timer
```

Check recent runs with `journalctl --user -u yarisu-deploy.service -n 50`. The timer deploys the app image. Changes to the host's Compose or ingress configuration are applied separately. The live database and its deployment backups stay in the mounted SQLite volume.

## Connect Gemini or a ChatGPT dot

The remote MCP endpoint is `https://yarisu.imben.co/mcp`. In Gemini Developer Mode, add a custom connected app with the URL, client ID `yarisu-mcp`, and the credential in the 1Password item `ocibox-yarisu-mcp-oauth`. Sign in with Authentik when prompted. Upload the photos to Gemini and ask it to log the readable records through Yarisu. Fuel and service submissions are flagged for review.

On an eligible ChatGPT workspace, add the same endpoint as a custom MCP plugin with OAuth and install it. In your dot profile under **Customize → Plugins**, grant it access to the Yarisu plugin if it appears. Workspace and plan permissions control tool availability and writes.

For a Streamable HTTP client with a **Bearer token env var** field, use `YARISU_MCP_TOKEN` with the credential from the 1Password item `ocibox-yarisu-mcp-token`. Load it into the client's process environment and leave custom headers empty. The deployment reads the same variable through the OCibox Compose override. Supply both `YARISU_API_TOKEN` and `YARISU_MCP_TOKEN` from 1Password when recreating the app container.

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
