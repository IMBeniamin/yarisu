import { dashboardAnalytics } from "./analytics";
import type { AppEnv } from "./env";
import { Problem } from "./errors";
import { parseCsv, parseJsonSnapshot } from "./telemetry";
import {
  asNumber,
  cleanText,
  DOCUMENT_FIELDS,
  DOCUMENT_KINDS,
  documentValues,
  fuelValues,
  integer,
  isPlainObject,
  paperlessBase,
  present,
  serviceValues,
  telemetryValues,
} from "./validators";

const MAX_JSON_BYTES = 2_000_000;
const MAX_CSV_BYTES = 5_000_000;

export function maxBackupBytes(env: AppEnv): number {
  const n = Number(env.YARISU_MAX_BACKUP_BYTES ?? String(50 * 1024 * 1024));
  return Number.isFinite(n) && n > 0 ? n : 50 * 1024 * 1024;
}

export async function readJsonBody(request: Request, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const cl = request.headers.get("Content-Length");
  if (cl !== null) {
    if (!/^\d+$/.test(cl.trim())) {
      throw new Problem(400, "invalid Content-Length");
    }
    const len = Number(cl.trim());
    if (len < 0 || len > maxBytes) {
      throw new Problem(413, "request body too large");
    }
  }
  const ct = (request.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (ct !== "application/json") {
    throw new Problem(415, "Content-Type must be application/json");
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    throw new Problem(413, "request body too large");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(buf);
  } catch {
    throw new Problem(400, "invalid JSON");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Problem(400, "invalid JSON");
  }
}

function dbValue(val: unknown): string | number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === "boolean") return val ? 1 : 0;
  return val as string | number;
}

function mapSqliteError(err: unknown): never {
  if (err instanceof Problem) throw err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/SQLITE_CONSTRAINT|UNIQUE constraint failed|CHECK constraint failed|FOREIGN KEY constraint failed/i.test(msg)) {
    throw new Problem(409, "record conflicts with existing data or constraints");
  }
  throw err;
}

async function listRows(
  db: D1Database,
  table: string,
  order: string,
  limit: number | null = 500,
): Promise<Record<string, unknown>[]> {
  const sql =
    limit !== null
      ? `SELECT * FROM ${table} ORDER BY ${order} LIMIT ?`
      : `SELECT * FROM ${table} ORDER BY ${order}`;
  const stmt = limit !== null ? db.prepare(sql).bind(limit) : db.prepare(sql);
  const res = await stmt.all<Record<string, unknown>>();
  return (res.results ?? []).map((r) => present(r)!);
}

function buildInsertBatch(
  db: D1Database,
  table: string,
  rows: Record<string, unknown>[],
): { stmts: D1PreparedStatement[]; modes: Array<"idempotent" | "direct"> } {
  const stmts: D1PreparedStatement[] = [];
  const modes: Array<"idempotent" | "direct"> = [];
  for (const data of rows) {
    const cols = Object.keys(data);
    const vals = cols.map((k) => dbValue(data[k]));
    const marks = cols.map(() => "?").join(",");
    const ext = data.external_id;
    if (typeof ext === "string" && ext.length > 0) {
      stmts.push(
        db
          .prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${marks}) ON CONFLICT(external_id) DO NOTHING`)
          .bind(...vals),
      );
      stmts.push(db.prepare(`SELECT * FROM ${table} WHERE external_id=?`).bind(ext));
      modes.push("idempotent");
    } else {
      stmts.push(
        db
          .prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${marks}) RETURNING *`)
          .bind(...vals),
      );
      modes.push("direct");
    }
  }
  return { stmts, modes };
}

function extractBatchRows(
  results: D1Result<Record<string, unknown>>[],
  modes: Array<"idempotent" | "direct">,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let idx = 0;
  for (const mode of modes) {
    if (mode === "idempotent") {
      // results[idx] is INSERT ON CONFLICT DO NOTHING, results[idx + 1] is SELECT *
      const selectRes = results[idx + 1];
      const row = selectRes?.results?.[0] ?? null;
      if (row) out.push(present(row)!);
      idx += 2;
    } else {
      const insertRes = results[idx];
      const row = insertRes?.results?.[0] ?? null;
      if (row) out.push(present(row)!);
      idx += 1;
    }
  }
  return out;
}

export async function raiseOdometer(db: D1Database, km: number | null | undefined): Promise<void> {
  if (km !== null && km !== undefined) {
    await db
      .prepare(
        "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
      )
      .bind(km)
      .run();
  }
}

export async function effectiveSettings(db: D1Database, env: AppEnv): Promise<Record<string, unknown>> {
  const res = await db.prepare("SELECT key,value FROM settings").all<{ key: string; value: string }>();
  const values: Record<string, unknown> = {};
  for (const r of res.results ?? []) {
    values[r.key] = JSON.parse(r.value);
  }
  values.paperless_base_url = values.paperless_base_url || (env.PAPERLESS_BASE_URL ?? "").replace(/\/+$/, "");
  return values;
}

async function handleData(db: D1Database, env: AppEnv): Promise<[unknown, number]> {
  const results = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT * FROM vehicle WHERE id=1"),
    db.prepare("SELECT * FROM maintenance_items ORDER BY priority,name"),
    db.prepare("SELECT * FROM services ORDER BY date DESC,id DESC"),
    db.prepare("SELECT * FROM fuel ORDER BY date DESC,id DESC"),
    db.prepare("SELECT * FROM documents ORDER BY date DESC,id DESC"),
    db.prepare("SELECT * FROM telemetry ORDER BY timestamp DESC,id DESC LIMIT 100"),
    db.prepare("SELECT key,value FROM settings"),
  ]);

  const vehicle = present(results[0]?.results?.[0] ?? null);
  const maintenanceItems = (results[1]?.results ?? []).map((r) => present(r)!);
  const services = (results[2]?.results ?? []).map((r) => present(r)!);
  const fuel = (results[3]?.results ?? []).map((r) => present(r)!);
  const documents = (results[4]?.results ?? []).map((r) => present(r)!);
  const telemetry = (results[5]?.results ?? []).map((r) => present(r)!);
  const settingsRows = (results[6]?.results ?? []) as Array<{ key: string; value: string }>;
  const settings: Record<string, unknown> = {};
  for (const r of settingsRows) {
    settings[r.key] = JSON.parse(r.value);
  }
  settings.paperless_base_url =
    settings.paperless_base_url || (env.PAPERLESS_BASE_URL ?? "").replace(/\/+$/, "");

  const latest = telemetry[0] ?? null;
  const detail = dashboardAnalytics(fuel, services, maintenanceItems, vehicle ?? {});
  const activeDtcs = latest?.active_dtcs as unknown[] | undefined;
  const pendingDtcs = latest?.pending_dtcs as unknown[] | undefined;
  const dashboard = {
    ...detail,
    odometer_km: vehicle?.odometer_km ?? 0,
    latest_telemetry: latest,
    dtc_alert: Boolean(
      latest && ((activeDtcs && activeDtcs.length > 0) || (pendingDtcs && pendingDtcs.length > 0)),
    ),
    fuel_count: fuel.length,
    service_count: services.length,
    maintenance_item_count: maintenanceItems.length,
  };

  return [
    {
      vehicle,
      maintenance_items: maintenanceItems,
      services,
      fuel,
      documents,
      document_kinds: DOCUMENT_KINDS,
      telemetry,
      settings,
      dashboard,
    },
    200,
  ];
}

async function handleVehicle(
  db: D1Database,
  method: string,
  request: Request,
): Promise<[unknown, number]> {
  if (method === "GET") {
    const row = await db.prepare("SELECT * FROM vehicle WHERE id=1").first<Record<string, unknown>>();
    return [present(row), 200];
  }
  if (method === "PATCH") {
    const obj = await readJsonBody(request);
    const allowed = new Set([
      "name",
      "model",
      "notes",
      "odometer_km",
      "gpl_tank_litres",
      "petrol_tank_litres",
    ]);
    if (!isPlainObject(obj) || Object.keys(obj).some((k) => !allowed.has(k))) {
      throw new Problem(400, "invalid vehicle fields");
    }
    const data: Record<string, unknown> = {};
    for (const key of allowed) {
      if (!(key in obj)) continue;
      if (key === "name" || key === "model" || key === "notes") {
        data[key] = cleanText(obj, key, "", key === "notes" ? 4000 : 200);
      } else if (key === "odometer_km") {
        data[key] = integer(obj[key], key, false, 0);
      } else {
        data[key] = asNumber(obj[key], key, false, 0.1);
      }
    }
    const keys = Object.keys(data);
    if (keys.length > 0) {
      await db
        .prepare(
          `UPDATE vehicle SET ${keys.map((k) => `${k}=?`).join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=1`,
        )
        .bind(...keys.map((k) => dbValue(data[k])))
        .run();
    }
    const row = await db.prepare("SELECT * FROM vehicle WHERE id=1").first<Record<string, unknown>>();
    return [present(row), 200];
  }
  throw new Problem(405, "method not allowed");
}

async function handleItems(
  db: D1Database,
  method: string,
  route: string,
  request: Request,
): Promise<[unknown, number]> {
  const tail = route.slice("/items".length);
  if (!tail) {
    if (method === "GET") {
      return [await listRows(db, "maintenance_items", "priority,name", null), 200];
    }
    if (method === "POST") {
      const obj = await readJsonBody(request);
      const allowed = new Set([
        "name",
        "category",
        "interval_km",
        "interval_months",
        "notes",
        "priority",
        "estimated_cost_eur",
      ]);
      if (!isPlainObject(obj) || Object.keys(obj).some((k) => !allowed.has(k))) {
        throw new Problem(400, "invalid maintenance item fields");
      }
      const name = obj.name;
      if (typeof name !== "string" || !name.trim()) {
        throw new Problem(400, "name is required");
      }
      if (name.trim().length > 200) {
        throw new Problem(400, "name must be text of at most 200 characters");
      }
      const fields = {
        name: name.trim(),
        category: cleanText(obj, "category", "OTHER", 100),
        interval_km: integer(obj.interval_km, "interval_km", true, 1),
        interval_months: integer(obj.interval_months, "interval_months", true, 1),
        notes: cleanText(obj, "notes"),
        priority: integer(obj.priority === undefined ? 100 : obj.priority, "priority", false, 0),
        estimated_cost_eur: asNumber(obj.estimated_cost_eur, "estimated_cost_eur", true, 0),
      };
      const res = await db
        .prepare(
          "INSERT INTO maintenance_items(name,category,interval_km,interval_months,notes,priority,estimated_cost_eur) VALUES(?,?,?,?,?,?,?) RETURNING *",
        )
        .bind(
          fields.name,
          fields.category,
          fields.interval_km,
          fields.interval_months,
          fields.notes,
          fields.priority,
          fields.estimated_cost_eur,
        )
        .first<Record<string, unknown>>();
      return [present(res), 201];
    }
    throw new Problem(405, "method not allowed");
  }

  const match = /^\/(\d+)$/.exec(tail);
  if (!match) throw new Problem(404, "route not found");
  const itemId = Number(match[1]);

  if (method === "DELETE") {
    const res = await db.prepare("DELETE FROM maintenance_items WHERE id=?").bind(itemId).run();
    if (!res.meta.changes) throw new Problem(404, "item not found");
    return [{ deleted: true }, 200];
  }
  if (method === "PATCH") {
    const obj = await readJsonBody(request);
    const allowed = new Set([
      "name",
      "category",
      "interval_km",
      "interval_months",
      "notes",
      "priority",
      "estimated_cost_eur",
    ]);
    if (!isPlainObject(obj) || Object.keys(obj).some((k) => !allowed.has(k))) {
      throw new Problem(400, "invalid maintenance item fields");
    }
    const data: Record<string, unknown> = {};
    for (const k of allowed) {
      if (k in obj) data[k] = obj[k];
    }
    if ("name" in data) {
      if (typeof data.name !== "string" || !data.name.trim()) {
        throw new Problem(400, "name is required");
      }
      data.name = data.name.trim();
      if ((data.name as string).length > 200) {
        throw new Problem(400, "name must be text of at most 200 characters");
      }
    }
    if ("category" in data) {
      data.category = cleanText(data, "category", "OTHER", 100);
    }
    if ("notes" in data) {
      data.notes = cleanText(data, "notes");
    }
    for (const k of ["interval_km", "interval_months", "priority"] as const) {
      if (k in data) {
        data[k] = integer(data[k], k, k !== "priority", k === "priority" ? 0 : 1);
      }
    }
    if ("estimated_cost_eur" in data) {
      data.estimated_cost_eur = asNumber(data.estimated_cost_eur, "estimated_cost_eur", true, 0);
    }
    const keys = Object.keys(data);
    if (keys.length > 0) {
      await db
        .prepare(
          `UPDATE maintenance_items SET ${keys.map((k) => `${k}=?`).join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=?`,
        )
        .bind(...keys.map((k) => dbValue(data[k])), itemId)
        .run();
    }
    const row = await db
      .prepare("SELECT * FROM maintenance_items WHERE id=?")
      .bind(itemId)
      .first<Record<string, unknown>>();
    if (!row) throw new Problem(404, "item not found");
    return [present(row), 200];
  }
  throw new Problem(405, "method not allowed");
}

export async function createRecords(
  db: D1Database,
  table: "fuel" | "services",
  obj: unknown,
  bulk: boolean,
): Promise<unknown> {
  if (!bulk && !isPlainObject(obj)) {
    throw new Problem(400, "record must be an object");
  }
  if (bulk && !isPlainObject(obj) && !Array.isArray(obj)) {
    throw new Problem(400, "bulk body must be an object or array");
  }
  const objects = bulk
    ? Array.isArray(obj)
      ? obj
      : (obj as Record<string, unknown>).records
    : [obj];
  if (!Array.isArray(objects) || objects.length > 500) {
    throw new Problem(400, "bulk body must contain up to 500 records");
  }
  if (objects.length === 0) {
    return bulk ? { records: [], count: 0 } : null;
  }

  let itemsById = new Map<number, string>();
  let itemsByName = new Map<string, number>();
  if (table === "services") {
    const itemsRes = await db
      .prepare("SELECT id, name FROM maintenance_items")
      .all<{ id: number; name: string }>();
    for (const it of itemsRes.results ?? []) {
      itemsById.set(it.id, it.name);
      itemsByName.set(it.name, it.id);
    }
  }

  const fuelAllowed = new Set([
    "fuel_type",
    "date",
    "odometer_km",
    "litres",
    "total_eur",
    "unit_price_eur",
    "full_tank",
    "notes",
    "external_id",
    "needs_review",
    "paperless_doc_id",
  ]);
  const serviceAllowed = new Set([
    "item_id",
    "item_name",
    "date",
    "valid_from",
    "valid_until",
    "odometer_km",
    "cost_eur",
    "notes",
    "external_id",
    "needs_review",
    "paperless_doc_id",
  ]);

  const preparedRows: Record<string, unknown>[] = [];
  for (const one of objects) {
    if (!isPlainObject(one)) {
      throw new Problem(400, "each record must be an object");
    }
    if (table === "fuel") {
      if (Object.keys(one).some((k) => !fuelAllowed.has(k))) {
        throw new Problem(400, "unsupported fuel record field");
      }
      preparedRows.push(fuelValues(one));
    } else {
      if (Object.keys(one).some((k) => !serviceAllowed.has(k))) {
        throw new Problem(400, "unsupported service record field");
      }
      const enriched: Record<string, unknown> = { ...one };
      if (
        enriched.item_id !== undefined &&
        enriched.item_id !== null &&
        !enriched.item_name
      ) {
        const parsedId = integer(enriched.item_id, "item_id", true, 1);
        const foundName = parsedId !== null ? itemsById.get(parsedId) : undefined;
        if (!foundName) {
          throw new Problem(400, "item_id does not identify a maintenance item");
        }
        enriched.item_name = foundName;
      }
      if (
        typeof enriched.item_name === "string" &&
        enriched.item_name &&
        (enriched.item_id === undefined || enriched.item_id === null)
      ) {
        const foundId = itemsByName.get(enriched.item_name);
        if (foundId !== undefined) enriched.item_id = foundId;
      }
      preparedRows.push(serviceValues(enriched));
    }
  }

  const { stmts, modes } = buildInsertBatch(db, table, preparedRows);
  let maxOdo: number | null = null;
  for (const row of preparedRows) {
    if (typeof row.odometer_km === "number") {
      maxOdo = maxOdo === null ? row.odometer_km : Math.max(maxOdo, row.odometer_km);
    }
  }
  if (maxOdo !== null) {
    stmts.push(
      db
        .prepare(
          "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
        )
        .bind(maxOdo),
    );
  }

  const results = await db.batch<Record<string, unknown>>(stmts);
  const out = extractBatchRows(results, modes);
  return bulk ? { records: out, count: out.length } : out[0];
}

async function handleRecords(
  db: D1Database,
  method: string,
  route: string,
  table: "fuel" | "services",
  request: Request,
): Promise<[unknown, number]> {
  const singular = table === "fuel" ? "fuel" : "service";
  const bulk = route.endsWith("/bulk");
  if (route === `/${table}` || bulk) {
    if (method === "GET") {
      return [await listRows(db, table, "date DESC,id DESC", null), 200];
    }
    if (method !== "POST") throw new Problem(405, "method not allowed");
    const obj = await readJsonBody(request);
    return [await createRecords(db, table, obj, bulk), 201];
  }

  const match = new RegExp(`^/${table}/(\\d+)$`).exec(route);
  if (!match) throw new Problem(404, "route not found");
  const rowId = Number(match[1]);

  if (method === "DELETE") {
    const res = await db.prepare(`DELETE FROM ${table} WHERE id=?`).bind(rowId).run();
    if (!res.meta.changes) throw new Problem(404, `${singular} record not found`);
    return [{ deleted: true }, 200];
  }
  if (method === "PATCH") {
    const obj = await readJsonBody(request);
    if (!isPlainObject(obj)) {
      throw new Problem(400, "record must be an object");
    }
    const old = await db
      .prepare(`SELECT * FROM ${table} WHERE id=?`)
      .bind(rowId)
      .first<Record<string, unknown>>();
    if (!old) throw new Problem(404, `${singular} record not found`);

    let data: Record<string, unknown>;
    if (table === "fuel") {
      const allowed = new Set([
        "fuel_type",
        "date",
        "odometer_km",
        "litres",
        "total_eur",
        "unit_price_eur",
        "full_tank",
        "notes",
        "external_id",
        "needs_review",
        "paperless_doc_id",
      ]);
      if (Object.keys(obj).some((k) => !allowed.has(k))) {
        throw new Problem(400, "unsupported fuel record field");
      }
      const merged: Record<string, unknown> = {
        ...old,
        ...obj,
        full_tank: Boolean(obj.full_tank ?? old.full_tank),
        needs_review: Boolean(obj.needs_review ?? old.needs_review),
      };
      const touched = ["litres", "total_eur", "unit_price_eur"].filter((k) => k in obj);
      if (touched.length === 0) {
        for (const k of ["litres", "total_eur", "unit_price_eur"]) merged[k] = old[k];
      } else if (touched.length < 2) {
        for (const k of ["litres", "total_eur", "unit_price_eur"]) {
          if (!(k in obj)) merged[k] = old[k];
        }
      }
      data = fuelValues(merged);
    } else {
      const allowed = new Set([
        "item_id",
        "item_name",
        "date",
        "valid_from",
        "valid_until",
        "odometer_km",
        "cost_eur",
        "notes",
        "external_id",
        "needs_review",
        "paperless_doc_id",
      ]);
      if (Object.keys(obj).some((k) => !allowed.has(k))) {
        throw new Problem(400, "unsupported service record field");
      }
      const merged: Record<string, unknown> = {
        ...old,
        ...obj,
        needs_review: Boolean(obj.needs_review ?? old.needs_review),
      };
      if ("item_id" in obj && !("item_name" in obj)) {
        const parsedId = integer(obj.item_id, "item_id", true, 1);
        const item =
          parsedId !== null
            ? await db
                .prepare("SELECT name FROM maintenance_items WHERE id=?")
                .bind(parsedId)
                .first<{ name: string }>()
            : null;
        if (!item) {
          throw new Problem(400, "item_id does not identify a maintenance item");
        }
        merged.item_name = item.name;
      } else if ("item_name" in obj && !("item_id" in obj)) {
        const item =
          typeof obj.item_name === "string"
            ? await db
                .prepare("SELECT id FROM maintenance_items WHERE name=?")
                .bind(obj.item_name)
                .first<{ id: number }>()
            : null;
        merged.item_id = item ? item.id : null;
      }
      data = serviceValues(merged);
    }

    const keys = Object.keys(data);
    if (keys.length === 0) {
      throw new Problem(400, "no recognized fields to update");
    }
    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=?`,
        )
        .bind(...keys.map((k) => dbValue(data[k])), rowId),
    ];
    if (typeof data.odometer_km === "number") {
      stmts.push(
        db
          .prepare(
            "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
          )
          .bind(data.odometer_km),
      );
    }
    stmts.push(db.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(rowId));
    const batchRes = await db.batch<Record<string, unknown>>(stmts);
    const updated = batchRes[batchRes.length - 1]?.results?.[0] ?? null;
    if (!updated) throw new Problem(404, `${singular} record not found`);
    return [present(updated), 200];
  }
  throw new Problem(405, "method not allowed");
}

async function handleDocuments(
  db: D1Database,
  method: string,
  route: string,
  request: Request,
): Promise<[unknown, number]> {
  if (route === "/documents" && method === "GET") {
    return [await listRows(db, "documents", "date DESC,id DESC", null), 200];
  }
  if (route === "/documents" || route === "/documents/bulk") {
    if (method !== "POST") throw new Problem(405, "method not allowed");
    const obj = await readJsonBody(request);
    if (route === "/documents") {
      const prepared = documentValues(obj);
      const { stmts, modes } = buildInsertBatch(db, "documents", [prepared]);
      const res = await db.batch<Record<string, unknown>>(stmts);
      return [extractBatchRows(res, modes)[0], 201];
    }
    const rows = isPlainObject(obj) ? obj.records : obj;
    if (!Array.isArray(rows) || rows.length > 500) {
      throw new Problem(400, "bulk body must contain up to 500 records");
    }
    if (rows.length === 0) {
      return [{ records: [], count: 0 }, 201];
    }
    const prepared = rows.map((row) => documentValues(row));
    const { stmts, modes } = buildInsertBatch(db, "documents", prepared);
    const res = await db.batch<Record<string, unknown>>(stmts);
    const records = extractBatchRows(res, modes);
    return [{ records, count: records.length }, 201];
  }

  const match = /^\/documents\/(\d+)$/.exec(route);
  if (!match) throw new Problem(404, "route not found");
  const ident = Number(match[1]);

  let patchObj: Record<string, unknown> | null = null;
  if (method === "PATCH") {
    const body = await readJsonBody(request);
    if (
      !isPlainObject(body) ||
      Object.keys(body).length === 0 ||
      Object.keys(body).some((k) => !DOCUMENT_FIELDS.has(k))
    ) {
      throw new Problem(400, "invalid document fields");
    }
    patchObj = body;
  }

  const existing = await db
    .prepare("SELECT * FROM documents WHERE id=?")
    .bind(ident)
    .first<Record<string, unknown>>();
  const row = present(existing);
  if (!row) throw new Problem(404, "document not found");

  if (method === "GET") return [row, 200];
  if (method === "DELETE") {
    await db.prepare("DELETE FROM documents WHERE id=?").bind(ident).run();
    return [{ deleted: true }, 200];
  }
  if (method === "PATCH" && patchObj) {
    const merged: Record<string, unknown> = {};
    for (const k of DOCUMENT_FIELDS) {
      merged[k] = row[k];
    }
    Object.assign(merged, patchObj);
    const data = documentValues(merged);
    const keys = Object.keys(data);
    const res = await db.batch<Record<string, unknown>>([
      db
        .prepare(
          `UPDATE documents SET ${keys.map((k) => `${k}=?`).join(",")},updated_at=CURRENT_TIMESTAMP WHERE id=?`,
        )
        .bind(...keys.map((k) => dbValue(data[k])), ident),
      db.prepare("SELECT * FROM documents WHERE id=?").bind(ident),
    ]);
    return [present(res[1]?.results?.[0] ?? null), 200];
  }
  throw new Problem(405, "method not allowed");
}

async function handleTelemetry(
  db: D1Database,
  method: string,
  route: string,
  request: Request,
): Promise<[unknown, number]> {
  if (route === "/telemetry/csv") {
    if (method !== "POST") throw new Problem(405, "method not allowed");
    const cl = request.headers.get("Content-Length");
    if (cl !== null) {
      if (!/^\d+$/.test(cl.trim())) {
        throw new Problem(400, "invalid Content-Length");
      }
      const len = Number(cl.trim());
      if (len < 0) throw new Problem(400, "invalid Content-Length");
      if (len > MAX_CSV_BYTES) throw new Problem(413, "CSV upload exceeds 5 MB");
    }
    const buf = await request.arrayBuffer();
    if (buf.byteLength > MAX_CSV_BYTES) {
      throw new Problem(413, "CSV upload exceeds 5 MB");
    }
    let snapshots: Record<string, unknown>[];
    try {
      snapshots = parseCsv(buf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "invalid telemetry CSV";
      throw new Problem(400, msg || "invalid telemetry CSV");
    }
    if (snapshots.length === 0) {
      return [{ records: [], count: 0 }, 201];
    }
    const prepared: Record<string, unknown>[] = [];
    let maxOdo: number | null = null;
    for (const snap of snapshots) {
      if (snap.source === undefined) snap.source = "csv";
      try {
        const data = telemetryValues(snap);
        prepared.push(data);
        if (typeof data.odometer_km === "number") {
          maxOdo = maxOdo === null ? data.odometer_km : Math.max(maxOdo, data.odometer_km);
        }
      } catch (err) {
        if (err instanceof Problem) {
          throw new Problem(400, `invalid telemetry CSV row: ${err.message}`);
        }
        throw err;
      }
    }
    const { stmts, modes } = buildInsertBatch(db, "telemetry", prepared);
    if (maxOdo !== null) {
      stmts.push(
        db
          .prepare(
            "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
          )
          .bind(maxOdo),
      );
    }
    const batchRes = await db.batch<Record<string, unknown>>(stmts);
    const out = extractBatchRows(batchRes, modes);
    return [{ records: out, count: out.length }, 201];
  }

  if (route !== "/telemetry") {
    const match = /^\/telemetry\/(\d+)$/.exec(route);
    if (!match) throw new Problem(404, "route not found");
    if (method !== "DELETE") throw new Problem(405, "method not allowed");
    const res = await db
      .prepare("DELETE FROM telemetry WHERE id=?")
      .bind(Number(match[1]))
      .run();
    if (!res.meta.changes) throw new Problem(404, "telemetry snapshot not found");
    return [{ deleted: true }, 200];
  }

  if (method === "GET") {
    return [await listRows(db, "telemetry", "timestamp DESC,id DESC", 1000), 200];
  }
  if (method === "POST") {
    const obj = await readJsonBody(request);
    if (!isPlainObject(obj)) {
      throw new Problem(400, "snapshot must be an object");
    }
    const normalized = parseJsonSnapshot(obj);
    normalized.source = obj.source ?? "api";
    if ("external_id" in obj) normalized.external_id = obj.external_id;
    const data = telemetryValues(normalized);
    data.raw_json = JSON.stringify(obj);
    const { stmts, modes } = buildInsertBatch(db, "telemetry", [data]);
    if (typeof data.odometer_km === "number") {
      stmts.push(
        db
          .prepare(
            "UPDATE vehicle SET odometer_km=MAX(odometer_km,?),updated_at=CURRENT_TIMESTAMP WHERE id=1",
          )
          .bind(data.odometer_km),
      );
    }
    const res = await db.batch<Record<string, unknown>>(stmts);
    return [extractBatchRows(res, modes)[0], 201];
  }
  throw new Problem(405, "method not allowed");
}

async function handleSettings(
  db: D1Database,
  env: AppEnv,
  method: string,
  request: Request,
): Promise<[unknown, number]> {
  if (method === "GET") {
    return [await effectiveSettings(db, env), 200];
  }
  if (method === "PATCH") {
    const obj = await readJsonBody(request);
    if (
      !isPlainObject(obj) ||
      Object.keys(obj).some((k) => k.length > 100 || k !== "paperless_base_url")
    ) {
      throw new Problem(400, "unsupported settings fields");
    }
    if ("paperless_base_url" in obj) {
      const value = paperlessBase(obj.paperless_base_url);
      await db
        .prepare("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)")
        .bind("paperless_base_url", JSON.stringify(value))
        .run();
    }
    return [await effectiveSettings(db, env), 200];
  }
  throw new Problem(405, "method not allowed");
}

async function handleBackup(
  db: D1Database,
  env: AppEnv,
  method: string,
  request: Request,
): Promise<[unknown, number]> {
  const limit = maxBackupBytes(env);
  if (method === "GET") {
    const results = await db.batch<Record<string, unknown>>([
      db.prepare("SELECT * FROM vehicle WHERE id=1"),
      db.prepare("SELECT * FROM maintenance_items ORDER BY id"),
      db.prepare("SELECT * FROM services ORDER BY id"),
      db.prepare("SELECT * FROM fuel ORDER BY id"),
      db.prepare("SELECT * FROM telemetry ORDER BY id"),
      db.prepare("SELECT * FROM documents ORDER BY id"),
      db.prepare("SELECT key,value FROM settings"),
    ]);
    const settingsObj: Record<string, unknown> = {};
    for (const r of (results[6]?.results ?? []) as Array<{ key: string; value: string }>) {
      settingsObj[r.key] = JSON.parse(r.value);
    }
    const data = {
      version: 1,
      vehicle: present(results[0]?.results?.[0] ?? null),
      maintenance_items: (results[1]?.results ?? []).map((r) => present(r)!),
      services: (results[2]?.results ?? []).map((r) => present(r)!),
      fuel: (results[3]?.results ?? []).map((r) => present(r)!),
      telemetry: (results[4]?.results ?? []).map((r) => present(r)!),
      documents: (results[5]?.results ?? []).map((r) => present(r)!),
      settings: settingsObj,
    };
    const byteLen = new TextEncoder().encode(JSON.stringify(data)).byteLength;
    if (byteLen > limit) {
      throw new Problem(413, "backup exceeds configured export limit");
    }
    return [data, 200];
  }

  if (method === "POST") {
    const obj = await readJsonBody(request, limit);
    const required = new Set([
      "version",
      "vehicle",
      "maintenance_items",
      "services",
      "fuel",
      "telemetry",
      "settings",
    ]);
    if (!isPlainObject(obj) || obj.version !== 1) {
      throw new Problem(400, "invalid or incomplete backup format");
    }
    const objKeys = new Set(Object.keys(obj));
    for (const reqKey of required) {
      if (!objKeys.has(reqKey)) {
        throw new Problem(400, "invalid or incomplete backup format");
      }
    }
    for (const k of objKeys) {
      if (!required.has(k) && k !== "documents") {
        throw new Problem(400, "invalid or incomplete backup format");
      }
    }
    if (!isPlainObject(obj.vehicle) || !isPlainObject(obj.settings)) {
      throw new Problem(400, "backup vehicle and settings must be objects");
    }
    for (const k of ["maintenance_items", "services", "fuel", "telemetry"] as const) {
      if (!Array.isArray(obj[k])) {
        throw new Problem(400, "backup record collections must be arrays");
      }
    }
    if (Object.keys(obj.settings).some((k) => k.length > 100)) {
      throw new Problem(400, "backup contains invalid settings");
    }

    const vehicle = obj.vehicle;
    integer(vehicle.odometer_km, "odometer_km");
    asNumber(vehicle.gpl_tank_litres, "gpl_tank_litres", false, 0.1);
    asNumber(vehicle.petrol_tank_litres, "petrol_tank_litres", false, 0.1);
    const allowedVehicle = [
      "id",
      "name",
      "model",
      "notes",
      "odometer_km",
      "gpl_tank_litres",
      "petrol_tank_litres",
      "updated_at",
    ];
    if (
      Object.keys(vehicle).length !== allowedVehicle.length ||
      allowedVehicle.some((k) => !(k in vehicle)) ||
      vehicle.id !== 1 ||
      ["name", "model", "notes", "updated_at"].some((k) => typeof vehicle[k] !== "string")
    ) {
      throw new Problem(400, "backup vehicle fields are invalid");
    }

    const itemIds = new Set<number>();
    const itemReq = [
      "id",
      "name",
      "category",
      "interval_km",
      "interval_months",
      "notes",
      "priority",
      "created_at",
      "updated_at",
    ];
    const itemAllowedBackup = new Set([...itemReq, "estimated_cost_eur"]);
    const items = obj.maintenance_items as unknown[];
    for (const it of items) {
      if (!isPlainObject(it) || itemReq.some((k) => !(k in it))) {
        throw new Problem(400, "backup contains an incomplete maintenance item");
      }
      if (Object.keys(it).some((k) => !itemAllowedBackup.has(k))) {
        throw new Problem(400, "backup maintenance item has unknown fields");
      }
      const ident = integer(it.id, "maintenance item id", false, 1)!;
      if (itemIds.has(ident)) {
        throw new Problem(400, "backup has duplicate maintenance item ids");
      }
      itemIds.add(ident);
      if (typeof it.name !== "string" || !it.name) {
        throw new Problem(400, "backup maintenance item name is invalid");
      }
      if (
        typeof it.category !== "string" ||
        typeof it.notes !== "string" ||
        typeof it.created_at !== "string" ||
        typeof it.updated_at !== "string"
      ) {
        throw new Problem(400, "backup maintenance item fields are invalid");
      }
      integer(it.interval_km, "interval_km", true, 1);
      integer(it.interval_months, "interval_months", true, 1);
      integer(it.priority, "priority", false, 0);
      asNumber(it.estimated_cost_eur, "estimated_cost_eur", true, 0);
    }

    const serviceIds = new Set<number>();
    const serviceReq = [
      "id",
      "item_id",
      "item_name",
      "date",
      "odometer_km",
      "cost_eur",
      "notes",
      "external_id",
      "needs_review",
      "paperless_doc_id",
      "created_at",
      "updated_at",
    ];
    const serviceAllowedBackup = new Set([...serviceReq, "valid_from", "valid_until"]);
    const services = obj.services as unknown[];
    const serviceVals: Array<{ id: number; vals: Record<string, unknown>; created_at: string; updated_at: string }> = [];
    for (const svc of services) {
      if (!isPlainObject(svc) || Object.keys(svc).some((k) => !serviceAllowedBackup.has(k))) {
        throw new Problem(400, "backup service fields are invalid");
      }
      if (serviceReq.some((k) => !(k in svc))) {
        throw new Problem(400, "backup service is incomplete");
      }
      const sid = integer(svc.id, "service id", false, 1)!;
      if (serviceIds.has(sid)) {
        throw new Problem(400, "backup contains duplicate record ids");
      }
      serviceIds.add(sid);
      if (typeof svc.created_at !== "string" || typeof svc.updated_at !== "string") {
        throw new Problem(400, "backup service timestamps are invalid");
      }
      const vals = serviceValues(svc);
      if (svc.item_id !== null && svc.item_id !== undefined && !itemIds.has(svc.item_id as number)) {
        throw new Problem(400, "backup service references an unknown item");
      }
      serviceVals.push({ id: sid, vals, created_at: svc.created_at, updated_at: svc.updated_at });
    }

    const fuelIds = new Set<number>();
    const fuelReq = [
      "id",
      "fuel_type",
      "date",
      "odometer_km",
      "litres",
      "total_eur",
      "unit_price_eur",
      "full_tank",
      "notes",
      "external_id",
      "needs_review",
      "paperless_doc_id",
      "created_at",
      "updated_at",
    ];
    const fuels = obj.fuel as unknown[];
    const fuelVals: Array<{ id: number; vals: Record<string, unknown>; created_at: string; updated_at: string }> = [];
    for (const f of fuels) {
      if (!isPlainObject(f) || Object.keys(f).some((k) => !fuelReq.includes(k))) {
        throw new Problem(400, "backup fuel fields are invalid");
      }
      if (fuelReq.some((k) => !(k in f))) {
        throw new Problem(400, "backup fuel is incomplete");
      }
      const fid = integer(f.id, "fuel id", false, 1)!;
      if (fuelIds.has(fid)) {
        throw new Problem(400, "backup contains duplicate record ids");
      }
      fuelIds.add(fid);
      if (typeof f.created_at !== "string" || typeof f.updated_at !== "string") {
        throw new Problem(400, "backup fuel timestamps are invalid");
      }
      fuelVals.push({ id: fid, vals: fuelValues(f), created_at: f.created_at, updated_at: f.updated_at });
    }

    const telemetryIds = new Set<number>();
    const telReq = [
      "id",
      "timestamp",
      "odometer_km",
      "trip_distance_km",
      "ltft_pct",
      "stft_pct",
      "aux_battery_v",
      "coolant_temp_c",
      "hv_soc_pct",
      "hv_temp_c",
      "hv_soh_pct",
      "active_dtcs",
      "pending_dtcs",
      "source",
      "external_id",
      "raw_json",
      "created_at",
    ];
    const telemetryList = obj.telemetry as unknown[];
    const telVals: Array<{ id: number; vals: Record<string, unknown>; created_at: string }> = [];
    for (const snap of telemetryList) {
      if (
        !isPlainObject(snap) ||
        Object.keys(snap).some((k) => !telReq.includes(k)) ||
        telReq.some((k) => !(k in snap))
      ) {
        throw new Problem(400, "backup telemetry fields are invalid or incomplete");
      }
      const tid = integer(snap.id, "telemetry id", false, 1)!;
      if (telemetryIds.has(tid)) {
        throw new Problem(400, "backup contains duplicate record ids");
      }
      telemetryIds.add(tid);
      if (typeof snap.created_at !== "string" || !isPlainObject(snap.raw_json)) {
        throw new Problem(400, "backup telemetry fields are invalid");
      }
      const vals = telemetryValues(snap);
      vals.raw_json = JSON.stringify(snap.raw_json);
      telVals.push({ id: tid, vals, created_at: snap.created_at });
    }

    const documents = obj.documents === undefined ? [] : obj.documents;
    if (!Array.isArray(documents)) {
      throw new Problem(400, "backup documents must be an array");
    }
    const documentRows = new Map<number, Record<string, unknown>>();
    for (const entry of documents) {
      if (
        !isPlainObject(entry) ||
        typeof entry.created_at !== "string" ||
        typeof entry.updated_at !== "string"
      ) {
        throw new Problem(400, "backup document fields are invalid");
      }
      const ident = integer(entry.id, "document id", false, 1)!;
      if (documentRows.has(ident)) {
        throw new Problem(400, "backup contains duplicate document ids");
      }
      const stripped: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry)) {
        if (k !== "id" && k !== "created_at" && k !== "updated_at") stripped[k] = v;
      }
      documentRows.set(ident, {
        ...documentValues(stripped),
        created_at: entry.created_at,
        updated_at: entry.updated_at,
      });
    }

    if ("paperless_base_url" in obj.settings) {
      paperlessBase(obj.settings.paperless_base_url);
    }

    const stmts: D1PreparedStatement[] = [
      db.prepare("DELETE FROM telemetry"),
      db.prepare("DELETE FROM documents"),
      db.prepare("DELETE FROM fuel"),
      db.prepare("DELETE FROM services"),
      db.prepare("DELETE FROM maintenance_items"),
      db.prepare("DELETE FROM settings"),
      db.prepare("DELETE FROM vehicle"),
      db
        .prepare(
          "INSERT INTO vehicle(id,name,model,notes,odometer_km,gpl_tank_litres,petrol_tank_litres,updated_at) VALUES(1,?,?,?,?,?,?,?)",
        )
        .bind(
          vehicle.name,
          vehicle.model,
          vehicle.notes,
          vehicle.odometer_km,
          vehicle.gpl_tank_litres,
          vehicle.petrol_tank_litres,
          vehicle.updated_at,
        ),
    ];

    for (const rawIt of items) {
      const it = rawIt as Record<string, unknown>;
      stmts.push(
        db
          .prepare(
            "INSERT INTO maintenance_items(id,name,category,interval_km,interval_months,notes,priority,estimated_cost_eur,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            dbValue(it.id),
            dbValue(it.name),
            dbValue(it.category),
            dbValue(it.interval_km),
            dbValue(it.interval_months),
            dbValue(it.notes),
            dbValue(it.priority),
            dbValue(it.estimated_cost_eur ?? null),
            dbValue(it.created_at),
            dbValue(it.updated_at),
          ),
      );
    }

    for (const { id, vals, created_at, updated_at } of serviceVals) {
      stmts.push(
        db
          .prepare(
            "INSERT INTO services(id,item_id,item_name,date,valid_from,valid_until,odometer_km,cost_eur,notes,external_id,needs_review,paperless_doc_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            dbValue(vals.item_id),
            dbValue(vals.item_name),
            dbValue(vals.date),
            dbValue(vals.valid_from),
            dbValue(vals.valid_until),
            dbValue(vals.odometer_km),
            dbValue(vals.cost_eur),
            dbValue(vals.notes),
            dbValue(vals.external_id),
            dbValue(vals.needs_review),
            dbValue(vals.paperless_doc_id),
            created_at,
            updated_at,
          ),
      );
    }

    for (const { id, vals, created_at, updated_at } of fuelVals) {
      stmts.push(
        db
          .prepare(
            "INSERT INTO fuel(id,fuel_type,date,odometer_km,litres,total_eur,unit_price_eur,full_tank,notes,external_id,needs_review,paperless_doc_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            dbValue(vals.fuel_type),
            dbValue(vals.date),
            dbValue(vals.odometer_km),
            dbValue(vals.litres),
            dbValue(vals.total_eur),
            dbValue(vals.unit_price_eur),
            dbValue(vals.full_tank),
            dbValue(vals.notes),
            dbValue(vals.external_id),
            dbValue(vals.needs_review),
            dbValue(vals.paperless_doc_id),
            created_at,
            updated_at,
          ),
      );
    }

    for (const { id, vals, created_at } of telVals) {
      stmts.push(
        db
          .prepare(
            "INSERT INTO telemetry(id,timestamp,odometer_km,trip_distance_km,ltft_pct,stft_pct,aux_battery_v,coolant_temp_c,hv_soc_pct,hv_temp_c,hv_soh_pct,active_dtcs,pending_dtcs,source,external_id,raw_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            dbValue(vals.timestamp),
            dbValue(vals.odometer_km),
            dbValue(vals.trip_distance_km),
            dbValue(vals.ltft_pct),
            dbValue(vals.stft_pct),
            dbValue(vals.aux_battery_v),
            dbValue(vals.coolant_temp_c),
            dbValue(vals.hv_soc_pct),
            dbValue(vals.hv_temp_c),
            dbValue(vals.hv_soh_pct),
            dbValue(vals.active_dtcs),
            dbValue(vals.pending_dtcs),
            dbValue(vals.source),
            dbValue(vals.external_id),
            dbValue(vals.raw_json),
            created_at,
          ),
      );
    }

    for (const [k, v] of Object.entries(obj.settings)) {
      stmts.push(
        db
          .prepare("INSERT INTO settings(key,value) VALUES(?,?)")
          .bind(k, JSON.stringify(v)),
      );
    }

    for (const [ident, values] of documentRows.entries()) {
      const cols = Object.keys(values);
      stmts.push(
        db
          .prepare(
            `INSERT INTO documents(id,${cols.join(",")}) VALUES(?,${cols.map(() => "?").join(",")})`,
          )
          .bind(ident, ...cols.map((k) => dbValue(values[k]))),
      );
    }

    await db.batch(stmts);
    return [{ restored: true }, 200];
  }
  throw new Problem(405, "method not allowed");
}

export async function dispatchApiRoute(
  db: D1Database,
  env: AppEnv,
  method: string,
  route: string,
  request: Request,
): Promise<[unknown, number]> {
  try {
    if (route === "/data" && method === "GET") {
      return await handleData(db, env);
    }
    if (route === "/vehicle") {
      return await handleVehicle(db, method, request);
    }
    if (route === "/items" || route.startsWith("/items/")) {
      return await handleItems(db, method, route, request);
    }
    if (route === "/fuel" || route === "/fuel/bulk" || route.startsWith("/fuel/")) {
      return await handleRecords(db, method, route, "fuel", request);
    }
    if (route === "/services" || route === "/services/bulk" || route.startsWith("/services/")) {
      return await handleRecords(db, method, route, "services", request);
    }
    if (route === "/documents" || route.startsWith("/documents/")) {
      return await handleDocuments(db, method, route, request);
    }
    if (route === "/telemetry" || route.startsWith("/telemetry/")) {
      return await handleTelemetry(db, method, route, request);
    }
    if (route === "/settings") {
      return await handleSettings(db, env, method, request);
    }
    if (route === "/backup") {
      return await handleBackup(db, env, method, request);
    }
    throw new Problem(404, "route not found");
  } catch (err) {
    return mapSqliteError(err);
  }
}

export async function handleMcpTool(
  db: D1Database,
  action: string,
  args: unknown,
): Promise<unknown> {
  try {
    if (action === "get_vehicle") {
      const row = await db
        .prepare(
          "SELECT name, model, odometer_km, gpl_tank_litres, petrol_tank_litres FROM vehicle WHERE id=1",
        )
        .first<Record<string, unknown>>();
      return present(row);
    }
    if (action === "list_items") {
      return await listRows(db, "maintenance_items", "name", null);
    }
    if (action === "list_fuel_records" || action === "list_service_records") {
      const table = action === "list_fuel_records" ? "fuel" : "services";
      const obj = isPlainObject(args) ? args : {};
      const limit = Math.min(50, integer(obj.limit ?? 10, "limit", false, 1)!);
      return await listRows(db, table, "date DESC,id DESC", limit);
    }
    if (action === "submit_services" || action === "submit_fuel") {
      const table = action === "submit_fuel" ? "fuel" : "services";
      const rows = Array.isArray(args) ? args : [args];
      return await createRecords(db, table, rows, true);
    }
    if (action === "record_odometer") {
      const obj = isPlainObject(args) ? args : {};
      const km = integer(obj.odometer_km, "odometer_km");
      await raiseOdometer(db, km);
      const row = await db
        .prepare("SELECT odometer_km FROM vehicle WHERE id=1")
        .first<{ odometer_km: number }>();
      return { odometer_km: row ? row.odometer_km : 0 };
    }
    throw new Problem(400, "unknown tool");
  } catch (err) {
    return mapSqliteError(err);
  }
}
