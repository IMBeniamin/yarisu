import { Problem } from "./errors";

export const DOCUMENT_KINDS: Record<string, string> = {
  registration: "Registration / libretto",
  type_approval: "Type approval / conformity",
  lpg: "LPG installation / approval",
  ownership: "Purchase / ownership transfer",
  tax: "Vehicle tax / bollo",
  inspection: "Roadworthiness inspection / revisione",
  insurance_policy: "Insurance policy / certificate",
  insurance_receipt: "Insurance payment receipt",
  insurance_quote: "Insurance quote",
  insurance_risk: "Insurance risk certificate",
  warranty: "Warranty certificate",
  warranty_terms: "Warranty terms",
  work_order: "Work order / estimate",
  service_invoice: "Service / repair invoice",
  parts_purchase: "Parts / tyre purchase",
  fuel_receipt: "Fuel receipt",
  diagnostic: "Diagnostics / hybrid health check",
  alignment: "Wheel alignment report",
  manual: "Manual / technical reference",
  other: "Other",
};

export const DOCUMENT_SCOPES = ["tracked", "reference", "unverified"] as const;

export const DOCUMENT_FIELDS = new Set([
  "kind",
  "title",
  "vehicle_scope",
  "issuer",
  "reference",
  "date",
  "valid_from",
  "valid_until",
  "odometer_km",
  "currency",
  "subtotal",
  "tax",
  "total",
  "paid_amount",
  "details",
  "line_items",
  "deadlines",
  "notes",
  "external_id",
  "needs_review",
  "paperless_doc_id",
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function paperlessBase(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "string") {
    throw new Problem(400, "paperless_base_url must be an http(s) URL without credentials");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Problem(400, "paperless_base_url must be an http(s) URL without credentials");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !parsed.host ||
    parsed.username ||
    parsed.password
  ) {
    throw new Problem(400, "paperless_base_url must be an http(s) URL without credentials");
  }
  return value.replace(/\/+$/, "");
}

export function present(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const result: Record<string, unknown> = { ...row };
  for (const key of ["active_dtcs", "pending_dtcs"] as const) {
    if (key in result && typeof result[key] === "string") {
      try {
        result[key] = JSON.parse(result[key] as string);
      } catch {
        result[key] = [];
      }
    }
  }
  if ("raw_json" in result && typeof result.raw_json === "string") {
    try {
      result.raw_json = JSON.parse(result.raw_json as string);
    } catch {
      result.raw_json = {};
    }
  }
  if ("needs_review" in result) {
    result.needs_review = Boolean(result.needs_review);
  }
  if ("full_tank" in result) {
    result.full_tank = Boolean(result.full_tank);
  }
  for (const key of ["details", "line_items", "deadlines"] as const) {
    if (key in result && typeof result[key] === "string") {
      result[key] = JSON.parse(result[key] as string);
    }
  }
  return result;
}

export function parseDate(value: unknown, optional = false): string | null {
  if ((value === null || value === undefined || value === "") && optional) {
    return null;
  }
  if (typeof value !== "string") {
    throw new Problem(400, "date must be an ISO date string");
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new Problem(400, "date must be YYYY-MM-DD");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    throw new Problem(400, "date must be YYYY-MM-DD");
  }
  return value;
}

export function asNumber(
  value: unknown,
  name: string,
  optional = false,
  minimum: number | null = null,
): number | null {
  if ((value === null || value === undefined || value === "") && optional) {
    return null;
  }
  if (typeof value === "boolean" || typeof value === "object") {
    throw new Problem(400, `${name} must be numeric`);
  }
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n) || !Number.isFinite(n)) {
    throw new Problem(400, `${name} must be finite`);
  }
  if (minimum !== null && n < minimum) {
    throw new Problem(400, `${name} must be at least ${minimum}`);
  }
  return n;
}

export function integer(
  value: unknown,
  name: string,
  optional = false,
  minimum = 0,
): number | null {
  const v = asNumber(value, name, optional, minimum);
  if (v !== null && !Number.isInteger(v)) {
    throw new Problem(400, `${name} must be an integer`);
  }
  return v;
}

export function cleanText(
  obj: Record<string, unknown>,
  key: string,
  defaultVal = "",
  maximum = 4000,
): string {
  let value = obj[key];
  if (value === undefined || value === null) {
    value = defaultVal;
  }
  if (typeof value !== "string" || value.length > maximum) {
    throw new Problem(400, `${key} must be text of at most ${maximum} characters`);
  }
  return value;
}

export function recordCommon(obj: Record<string, unknown>) {
  let externalId = obj.external_id ?? null;
  if (externalId !== null && (typeof externalId !== "string" || externalId.length > 200)) {
    throw new Problem(400, "external_id must be at most 200 characters");
  }
  if (externalId === "") externalId = null;

  const needsReview = obj.needs_review === undefined ? false : obj.needs_review;
  if (typeof needsReview !== "boolean") {
    throw new Problem(400, "needs_review must be boolean");
  }

  let docStr: string | null = null;
  const doc = obj.paperless_doc_id;
  if (doc !== null && doc !== undefined) {
    if (typeof doc === "boolean" || typeof doc === "object") {
      throw new Problem(400, "paperless_doc_id must be a positive integer");
    }
    if (typeof doc === "string") {
      if (!/^[1-9][0-9]{0,18}$/.test(doc)) {
        throw new Problem(400, "paperless_doc_id must be a positive integer");
      }
      docStr = doc;
    } else if (typeof doc === "number") {
      if (!Number.isInteger(doc) || doc < 1) {
        throw new Problem(400, "paperless_doc_id must be a positive integer");
      }
      docStr = String(doc);
    } else {
      throw new Problem(400, "paperless_doc_id must be a positive integer");
    }
  }

  return {
    external_id: externalId as string | null,
    needs_review: needsReview ? 1 : 0,
    paperless_doc_id: docStr,
  };
}

function documentEntries(
  obj: Record<string, unknown>,
  key: string,
  fields: Set<string>,
): Record<string, unknown>[] {
  const rows = obj[key] === undefined ? [] : obj[key];
  if (!Array.isArray(rows) || rows.length > 200) {
    throw new Problem(400, `${key} must be an array of up to 200 entries`);
  }
  for (const row of rows) {
    if (!isPlainObject(row) || Object.keys(row).some((k) => !fields.has(k))) {
      throw new Problem(400, `invalid ${key} entry fields`);
    }
  }
  return rows as Record<string, unknown>[];
}

export function documentValues(obj: unknown): Record<string, unknown> {
  if (!isPlainObject(obj) || Object.keys(obj).some((k) => !DOCUMENT_FIELDS.has(k))) {
    throw new Problem(400, "invalid document fields");
  }
  const title = cleanText(obj, "title", "", 200).trim();
  if (!title) {
    throw new Problem(400, "title is required");
  }
  const kind = obj.kind;
  const scope = obj.vehicle_scope === undefined ? "unverified" : obj.vehicle_scope;
  if (
    typeof kind !== "string" ||
    !(kind in DOCUMENT_KINDS) ||
    typeof scope !== "string" ||
    !(DOCUMENT_SCOPES as readonly string[]).includes(scope)
  ) {
    throw new Problem(400, "invalid document kind or vehicle scope");
  }
  const docId = obj.paperless_doc_id;
  if (docId !== null && docId !== undefined) {
    const validInt = typeof docId === "number" && Number.isInteger(docId) && docId > 0;
    const validStr = typeof docId === "string" && /^[1-9][0-9]{0,18}$/.test(docId);
    if (!validInt && !validStr) {
      throw new Problem(400, "paperless_doc_id must be a positive integer of up to 19 digits");
    }
  }

  const data: Record<string, unknown> = {
    title,
    kind,
    vehicle_scope: scope,
    ...recordCommon(obj),
  };
  for (const key of ["issuer", "reference", "notes"] as const) {
    data[key] = cleanText(obj, key, "", key === "notes" ? 4000 : 200);
  }
  for (const key of ["date", "valid_from", "valid_until"] as const) {
    data[key] = parseDate(obj[key], true);
  }
  if (data.valid_from && data.valid_until && String(data.valid_from) > String(data.valid_until)) {
    throw new Problem(400, "valid_until must be on or after valid_from");
  }
  data.odometer_km = integer(obj.odometer_km, "odometer_km", true);
  const currency = cleanText(obj, "currency", "", 3).toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) {
    throw new Problem(400, "currency must be a three-letter currency code");
  }
  data.currency = currency || null;
  const amounts = ["subtotal", "tax", "total", "paid_amount"] as const;
  for (const key of amounts) {
    data[key] = asNumber(obj[key], key, true);
  }

  const details: Array<{ label: string; value: string }> = [];
  for (const row of documentEntries(obj, "details", new Set(["label", "value"]))) {
    const label = cleanText(row, "label", "", 120).trim();
    const value = cleanText(row, "value").trim();
    if (!label || !value) {
      throw new Problem(400, "each detail needs a label and value");
    }
    details.push({ label, value });
  }

  const lineItems: Record<string, unknown>[] = [];
  const lineNumbers = ["quantity", "unit_price", "discount_pct", "vat_pct", "amount"] as const;
  for (const row of documentEntries(
    obj,
    "line_items",
    new Set(["description", "code", "unit", ...lineNumbers]),
  )) {
    const description = cleanText(row, "description", "", 500).trim();
    if (!description) {
      throw new Problem(400, "each line item needs a description");
    }
    const line: Record<string, unknown> = { description };
    for (const key of ["code", "unit"] as const) {
      line[key] = cleanText(row, key, "", 100);
    }
    for (const key of lineNumbers) {
      line[key] = asNumber(row[key], key, true);
    }
    lineItems.push(line);
  }

  if (
    !currency &&
    (amounts.some((key) => data[key] !== null) ||
      lineItems.some((row) => row.unit_price !== null || row.amount !== null))
  ) {
    throw new Problem(400, "currency is required for monetary amounts");
  }

  const deadlines: Array<{
    label: string;
    date: string | null;
    odometer_km: number | null;
    tracked: boolean;
  }> = [];
  for (const row of documentEntries(
    obj,
    "deadlines",
    new Set(["label", "date", "odometer_km", "tracked"]),
  )) {
    const label = cleanText(row, "label", "", 120).trim();
    const day = parseDate(row.date, true);
    const km = integer(row.odometer_km, "deadline odometer_km", true);
    const tracked = row.tracked === undefined ? false : row.tracked;
    if (!label || (day === null && km === null) || typeof tracked !== "boolean") {
      throw new Problem(
        400,
        "each deadline needs a label, a date or odometer, and a boolean tracked flag",
      );
    }
    deadlines.push({ label, date: day, odometer_km: km, tracked });
  }

  data.details = JSON.stringify(details);
  data.line_items = JSON.stringify(lineItems);
  data.deadlines = JSON.stringify(deadlines);
  return data;
}

export function fuelValues(obj: Record<string, unknown>, partial = false): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (!partial || "fuel_type" in obj) {
    const fuelType = String(obj.fuel_type ?? "").toUpperCase();
    if (fuelType !== "GPL" && fuelType !== "PETROL") {
      throw new Problem(400, "fuel_type must be GPL or PETROL");
    }
    data.fuel_type = fuelType;
  }
  if (!partial || "date" in obj) {
    data.date = parseDate(obj.date);
  }
  if (!partial || "odometer_km" in obj) {
    data.odometer_km = integer(obj.odometer_km, "odometer_km");
  }
  if (partial && !["litres", "total_eur", "unit_price_eur"].some((k) => k in obj)) {
    // unchanged
  } else {
    let lit = asNumber(obj.litres, "litres", true, 0.000001);
    let total = asNumber(obj.total_eur, "total_eur", true, 0);
    let price = asNumber(obj.unit_price_eur, "unit_price_eur", true, 0);
    if (lit === null && total !== null && price !== null && price > 0) {
      lit = total / price;
    } else if (total === null && lit !== null && price !== null) {
      total = lit * price;
    } else if (price === null && lit !== null && total !== null) {
      price = total / lit;
    } else if (lit === null || total === null || price === null) {
      throw new Problem(400, "provide any two of litres, total_eur and unit_price_eur");
    }
    if (lit === null || total === null || price === null) {
      throw new Problem(400, "litres, total_eur and unit_price_eur must determine one another");
    }
    data.litres = lit;
    data.total_eur = total;
    data.unit_price_eur = price;
  }
  if (!partial || "full_tank" in obj) {
    const full = obj.full_tank === undefined ? true : obj.full_tank;
    if (typeof full !== "boolean") {
      throw new Problem(400, "full_tank must be boolean");
    }
    data.full_tank = full ? 1 : 0;
  }
  if (!partial || "notes" in obj) {
    data.notes = cleanText(obj, "notes");
  }
  const common = recordCommon(obj);
  if (!partial) {
    Object.assign(data, common);
  } else {
    for (const [k, v] of Object.entries(common)) {
      if (k in obj) data[k] = v;
    }
  }
  return data;
}

export function serviceValues(obj: Record<string, unknown>, partial = false): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const key of [
    "item_id",
    "item_name",
    "date",
    "valid_from",
    "valid_until",
    "odometer_km",
    "cost_eur",
    "notes",
  ] as const) {
    if (partial && !(key in obj)) continue;
    if (key === "item_id") {
      data[key] = integer(obj[key], key, true, 1);
    } else if (key === "item_name") {
      const value = obj[key];
      if (typeof value !== "string" || !value.trim() || value.length > 200) {
        throw new Problem(400, "item_name is required (max 200 characters)");
      }
      data[key] = value.trim();
    } else if (key === "date" || key === "valid_from" || key === "valid_until") {
      data[key] = parseDate(obj[key], true);
    } else if (key === "odometer_km") {
      data[key] = integer(obj[key], key, true);
    } else if (key === "cost_eur") {
      data[key] = asNumber(obj[key], key, true, 0);
    } else {
      data[key] = cleanText(obj, key);
    }
  }
  if (data.valid_from && data.valid_until && String(data.valid_from) > String(data.valid_until)) {
    throw new Problem(400, "valid_until must be on or after valid_from");
  }
  const common = recordCommon(obj);
  if (!partial) {
    Object.assign(data, common);
  } else {
    for (const [k, v] of Object.entries(common)) {
      if (k in obj) data[k] = v;
    }
  }
  return data;
}

function parseIsoTimestampUtc(raw: string): string {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      raw,
    );
  if (!match) {
    throw new Problem(400, "timestamp must be ISO 8601");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? "0");
  const minute = Number(match[5] ?? "0");
  const second = Number(match[6] ?? "0");
  const ms = match[7] ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0;
  const tz = match[8];

  // Validate calendar components strictly
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    throw new Problem(400, "timestamp must be ISO 8601");
  }

  let utcMs = check.getTime();
  if (tz && tz !== "Z") {
    const sign = tz[0] === "-" ? -1 : 1;
    const digits = tz.slice(1).replace(":", "");
    const tzH = Number(digits.slice(0, 2));
    const tzM = Number(digits.slice(2, 4));
    if (tzH > 23 || tzM > 59) {
      throw new Problem(400, "timestamp must be ISO 8601");
    }
    utcMs -= sign * (tzH * 60 + tzM) * 60_000;
  }
  return new Date(utcMs).toISOString();
}

export function telemetryValues(obj: unknown): Record<string, unknown> {
  if (!isPlainObject(obj)) {
    throw new Problem(400, "snapshot must be an object");
  }
  const rawTs = obj.timestamp ?? obj.date;
  if (typeof rawTs !== "string" || !rawTs || rawTs.length > 40) {
    throw new Problem(400, "timestamp is required");
  }
  const timestamp = parseIsoTimestampUtc(rawTs);
  const active = obj.active_dtcs ?? [];
  const pending = obj.pending_dtcs ?? [];
  if (
    !Array.isArray(active) ||
    !Array.isArray(pending) ||
    active.some((x) => typeof x !== "string") ||
    pending.some((x) => typeof x !== "string")
  ) {
    throw new Problem(400, "active_dtcs and pending_dtcs must be arrays of strings");
  }

  const data: Record<string, unknown> = {
    timestamp,
    odometer_km: integer(obj.odometer_km, "odometer_km", true),
    trip_distance_km: asNumber(obj.trip_distance_km, "trip_distance_km", true, 0),
    active_dtcs: JSON.stringify(active),
    pending_dtcs: JSON.stringify(pending),
    source: cleanText(obj, "source", "api", 100),
    raw_json: JSON.stringify(obj),
  };
  for (const key of [
    "ltft_pct",
    "stft_pct",
    "aux_battery_v",
    "coolant_temp_c",
    "hv_soc_pct",
    "hv_temp_c",
    "hv_soh_pct",
  ] as const) {
    data[key] = asNumber(obj[key], key, true);
  }
  const ext = obj.external_id ?? null;
  if (ext !== null && typeof ext !== "string") {
    throw new Problem(400, "external_id must be text");
  }
  data.external_id = ext;
  return data;
}
