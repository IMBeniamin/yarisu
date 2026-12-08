export const ALIASES: Record<string, readonly string[]> = {
  timestamp: ["timestamp", "time", "datetime", "date", "recorded_at", "utc"],
  ltft_pct: [
    "ltft",
    "long term fuel trim",
    "long term fuel trim bank 1",
    "ltft_pct",
    "fuel trim long term",
    "long term fuel trim bank 1(%)",
  ],
  stft_pct: [
    "stft",
    "short term fuel trim",
    "short term fuel trim bank 1",
    "stft_pct",
    "fuel trim short term",
    "short term fuel trim bank 1(%)",
  ],
  aux_battery_v: [
    "aux battery voltage",
    "battery voltage",
    "control module voltage",
    "control module voltage(v)",
    "voltage",
    "aux_battery_voltage_v",
    "aux_battery_v",
    "12v voltage",
  ],
  coolant_temp_c: [
    "coolant temperature",
    "coolant temperature(c)",
    "engine coolant temperature",
    "engine coolant temperature(°c)",
    "coolant",
    "coolant_temp_c",
    "engine coolant temp",
    "engine coolant temperature(°f)",
  ],
  hv_soc_pct: [
    "hv battery soc",
    "hybrid battery soc",
    "traction battery soc",
    "hv_battery_soc_pct",
    "hv_soc_pct",
    "battery state of charge",
  ],
  hv_temp_c: [
    "hv battery temperature",
    "hybrid battery temperature",
    "hv_battery_temp_c",
    "hv_temp_c",
  ],
  hv_soh_pct: [
    "hv battery soh",
    "hybrid battery soh",
    "hv_battery_soh_pct",
    "hv_soh_pct",
    "battery state of health",
  ],
  odometer_km: ["odometer", "odometer km", "odometer (km)", "odometer_km"],
  trip_distance_km: ["trip distance", "trip distance km", "trip_distance_km"],
  rpm: ["rpm", "engine rpm", "engine speed", "engine rpm(rpm)"],
  speed_kmh: [
    "speed",
    "vehicle speed",
    "speed km/h",
    "speed_kmh",
    "speed (obd)(km/h)",
  ],
};

function keyNorm(value: unknown): string {
  return String(value).trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const LOOKUP: Record<string, string> = {};
for (const [field, names] of Object.entries(ALIASES)) {
  for (const alias of names) {
    LOOKUP[keyNorm(alias)] = field;
  }
}

const NUMERIC_FIELDS = new Set(Object.keys(ALIASES).filter((k) => k !== "timestamp"));

const SAFE_UNIT_SUFFIXES = [
  "°c",
  "°f",
  "c",
  "f",
  "km/h",
  "meters/second",
  "m/s",
  "km",
  "v",
  "%",
  "rpm",
  "g/s",
  "bar",
  "s",
  "sec",
  "seconds",
  "cc/min",
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fieldForHeader(value: unknown): string | null {
  const label = String(value).trim();
  const normalized = keyNorm(label);
  if (normalized in LOOKUP) return LOOKUP[normalized]!;
  for (const suffix of SAFE_UNIT_SUFFIXES) {
    const pattern = new RegExp(`\\s*\\(${escapeRegex(suffix)}\\)\\s*$`, "i");
    const shortened = label.replace(pattern, "").trim();
    if (shortened !== label) {
      const k = keyNorm(shortened);
      if (k in LOOKUP) return LOOKUP[k]!;
    }
  }
  return null;
}

function parseFieldValue(field: string, value: unknown): unknown {
  if (value === null || value === undefined || value === "") return null;
  if (NUMERIC_FIELDS.has(field)) {
    const text = String(value).trim().replace(",", ".");
    const match = /[-+]?(?:\d+(?:\.\d*)?|\.\d+)/.exec(text);
    if (!match) return null;
    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return String(value).trim();
}

function parseCodes(value: unknown): string[] {
  let values: unknown[];
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("[")) {
      try {
        const decoded = JSON.parse(trimmed);
        if (Array.isArray(decoded)) {
          values = decoded;
        } else {
          values = trimmed.split(/[,;\s]+/);
        }
      } catch {
        values = trimmed.split(/[,;\s]+/);
      }
    } else {
      values = trimmed.split(/[,;\s]+/);
    }
  } else if (Array.isArray(value)) {
    values = value;
  } else {
    return [];
  }
  return values
    .map((v) => String(v).trim().toUpperCase())
    .filter((v) => v.length > 0);
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

function parseTimestampString(raw: string): string {
  const isoCandidate = raw.includes(" ") && !raw.includes("T") ? raw.replace(" ", "T") : raw;
  if (
    /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(
      raw.trim(),
    )
  ) {
    const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw.trim());
    const d = new Date(hasOffset ? isoCandidate : `${isoCandidate}Z`);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  const torqueMatch = /^(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(
    raw.trim(),
  );
  if (torqueMatch) {
    const monthIdx = MONTHS[torqueMatch[2]!.toLowerCase()];
    if (monthIdx !== undefined) {
      const ms = torqueMatch[7] ? Number(torqueMatch[7].slice(0, 3).padEnd(3, "0")) : 0;
      const d = new Date(
        Date.UTC(
          Number(torqueMatch[3]),
          monthIdx,
          Number(torqueMatch[1]),
          Number(torqueMatch[4]),
          Number(torqueMatch[5]),
          Number(torqueMatch[6]),
          ms,
        ),
      );
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString();
      }
    }
  }
  return raw;
}

export function normalizeSnapshot(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const dtcs: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    const normalized = keyNorm(key);
    const field = fieldForHeader(key);
    if (field) {
      const parsed = parseFieldValue(field, value);
      if (parsed !== null) {
        out[field] = parsed;
      }
    } else if (
      ["activecode", "activecodes", "activedtc", "activedtcs", "activefaultcodes"].includes(
        normalized,
      )
    ) {
      out.active_dtcs = parseCodes(value);
    } else if (
      ["pendingcode", "pendingcodes", "pendingdtc", "pendingdtcs", "pendingfaultcodes"].includes(
        normalized,
      )
    ) {
      out.pending_dtcs = parseCodes(value);
    } else if (["dtcs", "troublecodes", "faultcodes"].includes(normalized)) {
      dtcs.push(...parseCodes(value));
    }
  }
  if (dtcs.length > 0) {
    const existing = Array.isArray(out.active_dtcs) ? (out.active_dtcs as string[]) : [];
    out.active_dtcs = [...new Set([...existing, ...dtcs])].sort();
  }
  if (typeof out.timestamp === "string") {
    out.timestamp = parseTimestampString(out.timestamp);
  }
  return out;
}

export function parseJsonSnapshot(payload: string | Record<string, unknown>): Record<string, unknown> {
  const data = typeof payload === "string" ? (JSON.parse(payload) as unknown) : payload;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("telemetry JSON must be an object");
  }
  return normalizeSnapshot(data as Record<string, unknown>);
}

function sniffDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/)[0] ?? "";
  const candidates = [",", ";", "\t"];
  let best = ",";
  let bestCount = 0;
  for (const delim of candidates) {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < firstLine.length; i += 1) {
      const ch = firstLine[i]!;
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes && ch === delim) {
        count += 1;
      }
    }
    if (count > bestCount) {
      bestCount = count;
      best = delim;
    }
  }
  return best;
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseCsv(content: string | Uint8Array | ArrayBuffer): Record<string, unknown>[] {
  let text: string;
  if (typeof content === "string") {
    text = content;
  } else {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(content);
  }
  text = text.replace(/^\ufeff/, "");
  const nonEmptyLines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length === 0) {
    throw new Error("CSV must include a header row");
  }
  const sample = nonEmptyLines.join("\n").slice(0, 4096);
  const delimiter = sniffDelimiter(sample);
  const parsed = parseCsvRows(text, delimiter).filter(
    (r) => r.length > 1 || (r.length === 1 && r[0] !== ""),
  );
  const headers = parsed[0];
  if (!headers || headers.length === 0) {
    throw new Error("CSV must include a header row");
  }
  const normalizedHeader = new Set(headers.map((h) => keyNorm(h)));
  if (
    ["seconds", "pid", "value", "units"].every((col) => normalizedHeader.has(col))
  ) {
    throw new Error(
      "relative SECONDS;PID;VALUE;UNITS logs need conversion to wide CSV with absolute timestamps before import",
    );
  }

  const result: Record<string, unknown>[] = [];
  for (const cells of parsed.slice(1)) {
    const row: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i += 1) {
      row[headers[i]!] = cells[i] ?? "";
    }
    const deviceKey = Object.keys(row).find((k) => keyNorm(k) === "devicetime");
    const gpsKey = Object.keys(row).find((k) => keyNorm(k) === "gpstime");
    const dateKey = Object.keys(row).find((k) => keyNorm(k) === "date");
    const timeKey = Object.keys(row).find((k) => keyNorm(k) === "time");

    if (deviceKey && row[deviceKey] && row[deviceKey] !== "-") {
      row.timestamp = row[deviceKey];
    } else if (gpsKey && row[gpsKey] && row[gpsKey] !== "-") {
      row.timestamp = row[gpsKey];
    }
    if (dateKey && timeKey && row[dateKey] && row[timeKey]) {
      row.timestamp = `${row[dateKey]} ${row[timeKey]}`;
      delete row[dateKey];
      delete row[timeKey];
    }
    if (deviceKey) delete row[deviceKey];
    if (gpsKey) delete row[gpsKey];

    const snapshot = normalizeSnapshot(row);
    for (const header of Object.keys(row)) {
      const k = keyNorm(header);
      if (
        k.includes("coolant") &&
        (header.toLowerCase().includes("°f") || k.endsWith("f")) &&
        typeof snapshot.coolant_temp_c === "number"
      ) {
        snapshot.coolant_temp_c =
          Math.round((((snapshot.coolant_temp_c - 32) * 5) / 9) * 100) / 100;
      }
    }
    if (Object.keys(snapshot).length > 0) {
      result.push(snapshot);
    }
  }
  return result;
}
