export type RecordMap = Record<string, unknown>;

const MS_PER_DAY = 86_400_000;
const MAX_FUEL_GAP_DAYS = 90;

interface UtcDay {
  year: number;
  month: number;
  day: number;
  iso: string;
  epochDays: number;
}

const MIN_DAY: UtcDay = {
  year: 1,
  month: 1,
  day: 1,
  iso: "0001-01-01",
  epochDays: Math.floor(Date.UTC(1, 0, 1) / MS_PER_DAY),
};

function parseDay(value: unknown): UtcDay | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getUTCFullYear();
    const m = value.getUTCMonth() + 1;
    const d = value.getUTCDate();
    return makeDay(y, m, d);
  }
  if (!value) return null;
  const raw = String(value).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() + 1 !== month ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return makeDay(year, month, day);
}

function makeDay(year: number, month: number, day: number): UtcDay {
  const utc = Date.UTC(year, month - 1, day);
  return {
    year,
    month,
    day,
    iso: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    epochDays: Math.floor(utc / MS_PER_DAY),
  };
}

function todayUtc(): UtcDay {
  const now = new Date();
  return makeDay(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
}

function addDays(d: UtcDay, delta: number): UtcDay {
  const dt = new Date((d.epochDays + delta) * MS_PER_DAY);
  return makeDay(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function num(row: RecordMap | null | undefined, ...keys: string[]): number | null {
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (value !== null && value !== undefined && value !== "" && typeof value !== "boolean") {
      const n = Number(value);
      if (Number.isFinite(n)) {
        return n;
      }
    }
  }
  return null;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  const r = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

export function fractionalMonths(start: UtcDay, end: UtcDay): number {
  if (end.epochDays <= start.epochDays) return 0;
  let whole = (end.year - start.year) * 12 + end.month - start.month;
  const anniversary = (offset: number): UtcDay => {
    const index = start.year * 12 + start.month - 1 + offset;
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    const day = Math.min(start.day, daysInMonth(year, month));
    return makeDay(year, month, day);
  };
  while (whole > 0 && anniversary(whole).epochDays > end.epochDays) {
    whole -= 1;
  }
  const low = anniversary(whole);
  const high = anniversary(whole + 1);
  return whole + (end.epochDays - low.epochDays) / Math.max(1, high.epochDays - low.epochDays);
}

export function serviceAge(
  item: RecordMap,
  service: RecordMap | null = null,
  odometerKm: number | null = null,
  today: string | Date | null = null,
) {
  const todayDate = parseDay(today) ?? todayUtc();
  const intervalKm = num(item, "interval_km", "km_interval");
  const intervalMonths = num(item, "interval_months", "months_interval");
  const lastKm = num(service, "odometer_km", "km", "service_odometer_km");
  const lastDate = parseDay(service?.date ?? service?.service_date);
  const validFrom = parseDay(service?.valid_from);
  const validUntil = parseDay(service?.valid_until);

  const dimensions: Record<string, number> = {};
  if (intervalKm && intervalKm > 0 && lastKm !== null && odometerKm !== null) {
    dimensions.km = Math.max(0, ((odometerKm - lastKm) / intervalKm) * 100);
  }
  let monthsElapsed: number | null = null;
  let remainingDays: number | null = null;
  let dueDate: string | null = null;

  if (validUntil) {
    remainingDays = validUntil.epochDays - todayDate.epochDays;
    dueDate = validUntil.iso;
    const fallbackStart =
      lastDate && lastDate.epochDays < validUntil.epochDays
        ? lastDate
        : addDays(validUntil, -Math.max(1, Math.round((intervalMonths || 12) * 30.44)));
    const periodStart = validFrom ?? fallbackStart;
    const totalDays = Math.max(1, validUntil.epochDays - periodStart.epochDays);
    const elapsedDays = Math.max(0, todayDate.epochDays - periodStart.epochDays);
    monthsElapsed = fractionalMonths(periodStart, todayDate);
    dimensions.months = (elapsedDays / totalDays) * 100;
  } else {
    const startDate = validFrom ?? lastDate;
    if (intervalMonths && intervalMonths > 0 && startDate) {
      monthsElapsed = fractionalMonths(startDate, todayDate);
      dimensions.months = Math.max(0, (monthsElapsed / intervalMonths) * 100);
    }
  }

  const values = Object.values(dimensions);
  const progress = values.length ? Math.max(...values) : null;
  const remainingKm =
    intervalKm && intervalKm > 0 && lastKm !== null && odometerKm !== null
      ? intervalKm - Math.max(0, odometerKm - lastKm)
      : null;
  const effectiveRemainingDays =
    remainingDays !== null
      ? remainingDays
      : intervalMonths && intervalMonths > 0 && monthsElapsed !== null
        ? Math.round((intervalMonths - monthsElapsed) * 30.44)
        : null;
  const kmSoon =
    dimensions.km !== undefined &&
    dimensions.km >= 80 &&
    remainingKm !== null &&
    remainingKm <= 3000;
  const timeSoon =
    dimensions.months !== undefined &&
    dimensions.months >= 80 &&
    effectiveRemainingDays !== null &&
    effectiveRemainingDays <= 60;
  const status =
    progress === null
      ? "unknown"
      : progress >= 100
        ? "overdue"
        : kmSoon || timeSoon
          ? "soon"
          : "ok";

  const dimensionsPct: Record<string, number> = {};
  for (const [k, v] of Object.entries(dimensions)) {
    dimensionsPct[k] = round(v, 1);
  }

  return {
    progress_pct: progress !== null ? round(progress, 1) : null,
    status,
    dimensions_pct: dimensionsPct,
    age_km: odometerKm !== null && lastKm !== null ? Math.max(0, odometerKm - lastKm) : null,
    age_months: monthsElapsed,
    remaining_days: remainingDays,
    due_date: dueDate,
  };
}

function fuelType(row: RecordMap): string {
  return String(row.fuel_type ?? row.fuel ?? "").trim().toLowerCase();
}

function fuelOdometer(row: RecordMap): number | null {
  return num(row, "odometer_km", "odometer");
}

function compareFuelOrder(a: RecordMap, b: RecordMap): number {
  const aDay = (parseDay(a.date) ?? MIN_DAY).epochDays;
  const bDay = (parseDay(b.date) ?? MIN_DAY).epochDays;
  if (aDay !== bDay) return aDay - bDay;
  const aOdo = fuelOdometer(a) ?? -1;
  const bOdo = fuelOdometer(b) ?? -1;
  if (aOdo !== bOdo) return aOdo - bOdo;
  const aId = num(a, "id") ?? 0;
  const bId = num(b, "id") ?? 0;
  return aId - bId;
}

function uniqueFuel(rows: Iterable<RecordMap>): { unique: RecordMap[]; duplicates: number[] } {
  const sorted = [...rows].sort(compareFuelOrder);
  const unique: RecordMap[] = [];
  const duplicates: number[] = [];
  const seen = new Set<string>();
  for (const row of sorted) {
    const day = parseDay(row.date) ?? MIN_DAY;
    const odometer = fuelOdometer(row) ?? -1;
    const litres = num(row, "litres", "liters");
    const total = num(row, "total_eur", "total", "cost_eur");
    if (day.epochDays !== MIN_DAY.epochDays && odometer >= 0 && litres !== null && total !== null) {
      const receipt = `${fuelType(row)}|${day.iso}|${odometer}|${round(litres, 2)}|${round(total, 2)}`;
      if (seen.has(receipt)) {
        const id = num(row, "id");
        if (id !== null) duplicates.push(id);
        continue;
      }
      seen.add(receipt);
    }
    unique.push(row);
  }
  return { unique, duplicates };
}

interface FuelInterval {
  start_date: unknown;
  end_date: unknown;
  end_record_id: unknown;
  start_odometer_km: number;
  end_odometer_km: number;
  distance_km: number;
  litres: number;
  cost_eur: number;
  l_per_100km: number;
  km_per_litre: number;
}

type ChainEntry = [UtcDay, number, RecordMap];

function computeFuelMetrics(rows: RecordMap[], cutoff: UtcDay, current: UtcDay) {
  const intervals: Record<"gpl" | "petrol", FuelInterval[]> = { gpl: [], petrol: [] };
  const previous: Partial<Record<"gpl" | "petrol", ChainEntry>> = {};
  const pending: Record<"gpl" | "petrol", ChainEntry[]> = { gpl: [], petrol: [] };

  for (const row of rows) {
    const day = parseDay(row.date);
    const fuel = fuelType(row);
    if (!day || day.epochDays > current.epochDays || (fuel !== "gpl" && fuel !== "petrol")) {
      continue;
    }
    const odometer = fuelOdometer(row);
    const litres = num(row, "litres", "liters");
    const rawFull = row.is_full ?? row.full_tank ?? false;
    const full =
      typeof rawFull === "string"
        ? ["1", "true", "yes", "on"].includes(rawFull.trim().toLowerCase())
        : Boolean(rawFull);

    const chain = pending[fuel];
    if (chain.length > 0) {
      const [lastDay, lastKm] = chain[chain.length - 1]!;
      if (day.epochDays - lastDay.epochDays > MAX_FUEL_GAP_DAYS || odometer === null || odometer < lastKm) {
        delete previous[fuel];
        chain.length = 0;
      }
    }
    if (odometer === null || litres === null || litres <= 0) {
      delete previous[fuel];
      chain.length = 0;
      continue;
    }
    const entry: ChainEntry = [day, odometer, row];
    chain.push(entry);
    if (!full) continue;

    const start = previous[fuel];
    if (start && odometer > start[1] && day.epochDays >= cutoff.epochDays) {
      const segment = chain.slice(1).map(([, , e]) => e);
      const sumL = segment.reduce((acc, e) => acc + (num(e, "litres", "liters") ?? 0), 0);
      const sumEur = segment.reduce(
        (acc, e) => acc + (num(e, "total_eur", "total", "cost_eur") ?? 0),
        0,
      );
      const dist = odometer - start[1];
      intervals[fuel].push({
        start_date: start[2].date ?? null,
        end_date: row.date ?? null,
        end_record_id: row.id ?? null,
        start_odometer_km: start[1],
        end_odometer_km: odometer,
        distance_km: dist,
        litres: sumL,
        cost_eur: sumEur,
        l_per_100km: (sumL / dist) * 100,
        km_per_litre: dist / sumL,
      });
    }
    previous[fuel] = entry;
    pending[fuel] = [entry];
  }

  const result: Record<
    "gpl" | "petrol",
    {
      intervals: FuelInterval[];
      latest: FuelInterval | null;
      average_l_per_100km: number | null;
      average_km_per_litre: number | null;
    }
  > = {
    gpl: { intervals: [], latest: null, average_l_per_100km: null, average_km_per_litre: null },
    petrol: { intervals: [], latest: null, average_l_per_100km: null, average_km_per_litre: null },
  };
  for (const fuel of ["gpl", "petrol"] as const) {
    const runs = intervals[fuel];
    const distance = runs.reduce((acc, r) => acc + r.distance_km, 0);
    const litres = runs.reduce((acc, r) => acc + r.litres, 0);
    result[fuel] = {
      intervals: runs,
      latest: runs.length ? runs[runs.length - 1]! : null,
      average_l_per_100km: distance ? (litres / distance) * 100 : null,
      average_km_per_litre: litres ? distance / litres : null,
    };
  }
  return result;
}

export function fuelMetrics(
  records: Iterable<RecordMap>,
  windowDays: number | null = null,
  today: string | Date | null = null,
) {
  const current = parseDay(today) ?? todayUtc();
  const cutoff = windowDays !== null ? addDays(current, -windowDays) : MIN_DAY;
  const { unique } = uniqueFuel(records);
  return computeFuelMetrics(unique, cutoff, current);
}

export function spendSeries(
  fuelRecords: Iterable<RecordMap>,
  serviceRecords: Iterable<RecordMap> = [],
) {
  const monthly = new Map<string, { fuel_eur: number; maintenance_eur: number }>();
  const ensure = (period: string) => {
    let bucket = monthly.get(period);
    if (!bucket) {
      bucket = { fuel_eur: 0, maintenance_eur: 0 };
      monthly.set(period, bucket);
    }
    return bucket;
  };
  for (const row of fuelRecords) {
    const d = parseDay(row.date);
    const amount = num(row, "total_eur", "total", "cost_eur");
    if (d && amount !== null) {
      ensure(d.iso.slice(0, 7)).fuel_eur += amount;
    }
  }
  for (const row of serviceRecords) {
    const d = parseDay(row.date ?? row.service_date);
    const amount = num(row, "total_eur", "cost_eur", "cost");
    if (d && amount !== null) {
      ensure(d.iso.slice(0, 7)).maintenance_eur += amount;
    }
  }
  const years = new Map<string, { fuel_eur: number; maintenance_eur: number }>();
  const sortedMonths = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [month, values] of sortedMonths) {
    const year = month.slice(0, 4);
    let yBucket = years.get(year);
    if (!yBucket) {
      yBucket = { fuel_eur: 0, maintenance_eur: 0 };
      years.set(year, yBucket);
    }
    yBucket.fuel_eur += values.fuel_eur;
    yBucket.maintenance_eur += values.maintenance_eur;
  }
  const sortedYears = [...years.entries()].sort(([a], [b]) => a.localeCompare(b));
  return {
    monthly: sortedMonths.map(([period, vals]) => ({
      period,
      fuel_eur: round(vals.fuel_eur, 2),
      maintenance_eur: round(vals.maintenance_eur, 2),
    })),
    yearly: sortedYears.map(([period, vals]) => ({
      period,
      fuel_eur: round(vals.fuel_eur, 2),
      maintenance_eur: round(vals.maintenance_eur, 2),
    })),
  };
}

function computeBlendedCost(rows: RecordMap[], days: number | null, today: UtcDay) {
  const cutoff = days !== null ? addDays(today, -days) : MIN_DAY;
  let spend = 0;
  let matchedSpend = 0;
  let distance = 0;
  let lastDay: UtcDay | null = null;
  let lastKm: number | null = null;
  let openingKm: number | null = null;

  for (const row of rows) {
    const day = parseDay(row.date);
    if (!day || day.epochDays < cutoff.epochDays || day.epochDays > today.epochDays) {
      continue;
    }
    const amount = num(row, "total_eur", "total", "cost_eur") ?? 0;
    spend += amount;
    const km = fuelOdometer(row);
    if (km === null) continue;
    if (
      lastDay === null ||
      lastKm === null ||
      day.epochDays - lastDay.epochDays > MAX_FUEL_GAP_DAYS ||
      km < lastKm
    ) {
      openingKm = km;
    } else if (openingKm !== null && km > openingKm) {
      distance += km - lastKm;
      matchedSpend += amount;
    }
    lastDay = day;
    lastKm = km;
  }
  return {
    spend_eur: round(spend, 2),
    distance_km: distance,
    eur_per_100km: distance ? round((matchedSpend / distance) * 100, 2) : null,
  };
}

export function blendedCost(
  fuelRecords: Iterable<RecordMap>,
  days: number | null = null,
  today: string | Date | null = null,
) {
  const { unique } = uniqueFuel(fuelRecords);
  return computeBlendedCost(unique, days, parseDay(today) ?? todayUtc());
}

export function analyticsPayload(
  fuelRecords: Iterable<RecordMap>,
  serviceRecords: Iterable<RecordMap> = [],
  today: string | Date | null = null,
) {
  const current = parseDay(today) ?? todayUtc();
  const { unique, duplicates } = uniqueFuel(fuelRecords);
  const fuels = unique.filter((r) => {
    const d = parseDay(r.date);
    return d !== null && d.epochDays <= current.epochDays;
  });
  const services = [...serviceRecords];
  const chart = spendSeries(fuels, services);
  const consumption = computeFuelMetrics(fuels, MIN_DAY, current);
  const windows: Array<[string, number | null]> = [
    ["30d", 30],
    ["90d", 90],
    ["all_time", null],
  ];
  const blended: Record<string, ReturnType<typeof computeBlendedCost>> = {};
  for (const [key, days] of windows) {
    blended[key] = computeBlendedCost(fuels, days, current);
  }
  const trendMap = new Map<string, UtcDay>();
  for (const r of fuels) {
    const d = parseDay(r.date);
    if (d) trendMap.set(d.iso, d);
  }
  const trendDates = [...trendMap.values()].sort((a, b) => a.epochDays - b.epochDays);
  const blendedTrend = trendDates.map((d) => ({
    date: d.iso,
    ...computeBlendedCost(fuels, 30, d),
  }));
  const monthlyByWindow: Record<string, ReturnType<typeof spendSeries>["monthly"]> = {};
  for (const [key, days] of windows) {
    const cutoff = days !== null ? addDays(current, -days) : MIN_DAY;
    monthlyByWindow[key] = spendSeries(
      fuels.filter((r) => {
        const d = parseDay(r.date);
        return d !== null && d.epochDays >= cutoff.epochDays;
      }),
      services.filter((r) => {
        const d = parseDay(r.date ?? r.service_date);
        return d !== null && d.epochDays >= cutoff.epochDays && d.epochDays <= current.epochDays;
      }),
    ).monthly;
  }
  return {
    as_of_date: current.iso,
    duplicate_fuel_ids: duplicates,
    consumption,
    spend: chart,
    blended_cost: blended,
    series: {
      monthly_spend: chart.monthly,
      monthly_spend_by_window: monthlyByWindow,
      yearly_spend: chart.yearly,
      blended_cost: blendedTrend,
      gpl_consumption: consumption.gpl.intervals,
    },
  };
}

export function maintenanceStatus(
  item: RecordMap,
  services: Iterable<RecordMap>,
  vehicle: RecordMap,
  today: string | Date | null = null,
) {
  const itemId = item.id;
  const serviceList = [...services];
  let matching = serviceList.filter(
    (s) => (s.maintenance_item_id ?? s.item_id) === itemId,
  );
  if (matching.length === 0 && item.name) {
    matching = serviceList.filter((s) => s.item_name === item.name);
  }

  let dated: RecordMap | null = null;
  const effectiveDay = (s: RecordMap) => parseDay(s.valid_until) ?? parseDay(s.date) ?? parseDay(s.valid_from);
  for (const s of matching) {
    const d = effectiveDay(s);
    if (!d) continue;
    if (!dated) {
      dated = s;
      continue;
    }
    const prevD = effectiveDay(dated)!;
    const sId = num(s, "id") ?? 0;
    const prevId = num(dated, "id") ?? 0;
    if (d.epochDays > prevD.epochDays || (d.epochDays === prevD.epochDays && sId > prevId)) {
      dated = s;
    }
  }

  let distance: RecordMap | null = null;
  for (const s of matching) {
    const km = num(s, "odometer_km");
    if (km === null) continue;
    if (!distance) {
      distance = s;
      continue;
    }
    const prevKm = num(distance, "odometer_km")!;
    const sD = (parseDay(s.date) ?? MIN_DAY).epochDays;
    const prevD = (parseDay(distance.date) ?? MIN_DAY).epochDays;
    const sId = num(s, "id") ?? 0;
    const prevId = num(distance, "id") ?? 0;
    if (
      km > prevKm ||
      (km === prevKm && (sD > prevD || (sD === prevD && sId > prevId)))
    ) {
      distance = s;
    }
  }

  const baseline: RecordMap = {};
  if (dated) {
    if (dated.date) baseline.date = dated.date;
    if (dated.valid_from) baseline.valid_from = dated.valid_from;
    if (dated.valid_until) baseline.valid_until = dated.valid_until;
  }
  if (distance) baseline.odometer_km = distance.odometer_km;
  const latest = dated ?? distance;

  const age = serviceAge(
    item,
    Object.keys(baseline).length ? baseline : null,
    num(vehicle, "odometer_km", "odometer"),
    today,
  );

  return {
    ...item,
    ...age,
    last_service: latest ? { ...latest } : null,
    last_service_odometer_km: baseline.odometer_km ?? null,
    last_service_odometer_date: distance ? (distance.date ?? null) : null,
  };
}

const STATUS_RANK: Record<string, number> = {
  overdue: 0,
  soon: 1,
  unknown: 2,
  ok: 3,
};

export function dashboardAnalytics(
  fuelRecords: Iterable<RecordMap>,
  services: Iterable<RecordMap>,
  maintenanceItems: Iterable<RecordMap>,
  vehicle: RecordMap,
  today: string | Date | null = null,
) {
  const fuels = [...fuelRecords];
  const serviceRows = [...services];
  const items = [...maintenanceItems];
  const result = analyticsPayload(fuels, serviceRows, today);
  const maintenance = items.map((i) => maintenanceStatus(i, serviceRows, vehicle, today));
  maintenance.sort((a, b) => {
    const rankDiff = (STATUS_RANK[a.status] ?? 4) - (STATUS_RANK[b.status] ?? 4);
    if (rankDiff !== 0) return rankDiff;
    const prioDiff = (num(a, "priority") ?? 100) - (num(b, "priority") ?? 100);
    if (prioDiff !== 0) return prioDiff;
    return -(a.progress_pct ?? 0) - -(b.progress_pct ?? 0);
  });
  return {
    ...result,
    maintenance,
  };
}
