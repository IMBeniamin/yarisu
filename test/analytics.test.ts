import { describe, expect, it } from "vitest";
import {
  analyticsPayload,
  blendedCost,
  fuelMetrics,
  maintenanceStatus,
} from "../src/analytics";

function fill(
  id: number,
  day: string,
  km: number,
  litres: number,
  total: number,
  fuel = "GPL",
  full = true,
) {
  return {
    id,
    date: day,
    odometer_km: km,
    litres,
    total_eur: total,
    fuel_type: fuel,
    full_tank: full,
  };
}

describe("FuelAnalyticsTests", () => {
  it("handles duplicates and year gap from fuel log", () => {
    const rows = [
      fill(1, "2025-12-11", 149_035, 25, 20),
      fill(2, "2025-12-17", 149_451, 29, 23),
      fill(3, "2025-12-17", 149_451, 29, 23),
      fill(4, "2026-12-07", 177_742, 27.47, 24.09),
      fill(5, "2026-12-07", 177_742, 10.72, 20.01, "PETROL"),
    ];
    const data = analyticsPayload([...rows].reverse(), [], "2026-12-07");
    expect(data.duplicate_fuel_ids).toEqual([3]);
    expect(data.spend.monthly[0]?.fuel_eur).toBe(43);
    expect(data.series.monthly_spend_by_window["90d"]?.[0]?.fuel_eur).toBe(44.1);
    expect(data.series.monthly_spend_by_window["90d"]).toHaveLength(1);
    expect(data.consumption.gpl.latest?.end_record_id).toBe(2);
    expect(data.blended_cost["90d"]?.eur_per_100km).toBeNull();
    expect(data.blended_cost.all_time?.distance_km).toBe(416);
  });

  it("handles partial fills and weighted consumption", () => {
    const rows = [
      fill(1, "2026-11-01", 1000, 25, 20),
      fill(2, "2026-11-04", 1200, 10, 8, "GPL", false),
      fill(3, "2026-11-06", 1300, 15, 12),
      fill(4, "2026-11-14", 1800, 30, 24),
    ];
    const gpl = fuelMetrics(rows, null, "2026-11-14").gpl;
    expect(gpl.intervals[0]?.litres).toBe(25);
    expect(gpl.average_l_per_100km).toBeCloseTo((55 / 800) * 100, 6);
    expect(fuelMetrics(rows, 5, "2026-11-14").gpl.latest?.end_record_id).toBe(4);
  });

  it("handles same odometer two fuels and opening spend", () => {
    const rows = [
      fill(1, "2026-11-01", 1000, 25, 20),
      fill(2, "2026-11-01", 1000, 10, 18, "PETROL"),
      fill(3, "2026-11-05", 1400, 30, 24),
      fill(4, "2026-11-05", 1400, 5, 9, "PETROL"),
    ];
    const result = blendedCost(rows, 30, "2026-11-06");
    expect(result).toEqual({ spend_eur: 71, distance_km: 400, eur_per_100km: 8.25 });
  });

  it("breaks interval on odometer drop in partial fill", () => {
    const rows = [
      fill(1, "2026-11-01", 1000, 25, 20),
      fill(2, "2026-11-02", 500, 10, 8, "GPL", false),
      fill(3, "2026-11-05", 1400, 30, 24),
    ];
    expect(fuelMetrics(rows, null, "2026-11-05").gpl.latest).toBeNull();
  });
});

describe("MaintenanceAnalyticsTests", () => {
  it("reports the odometer baseline separately from the latest date", () => {
    const item = { id: 1, interval_km: 15000, interval_months: 12 };
    const services = [
      { id: 1, item_id: 1, date: null, odometer_km: 161209 },
      { id: 2, item_id: 1, date: "2026-05-21", odometer_km: 160000 },
    ];
    const result = maintenanceStatus(item, services, { odometer_km: 177742 }, "2026-12-07");
    expect((result.last_service as Record<string, unknown>).date).toBe("2026-05-21");
    expect(result.last_service_odometer_km).toBe(161209);
    expect(result.last_service_odometer_date).toBeNull();
    expect(result.age_km).toBe(16533);
    expect(result.status).toBe("overdue");
  });

  it("uses valid_from and valid_until for exact legal renewal deadlines", () => {
    const item = { id: 14, name: "Bollo Auto", category: "LEGAL", interval_km: null, interval_months: 12 };
    const services = [
      {
        id: 1,
        item_id: 14,
        date: "2026-06-01",
        valid_from: "2026-05-01",
        valid_until: "2027-04-30",
        odometer_km: null,
        cost_eur: 193.12,
      },
    ];
    const ok = maintenanceStatus(item, services, { odometer_km: 177742 }, "2026-12-08");
    expect(ok.due_date).toBe("2027-04-30");
    expect(ok.remaining_days).toBe(143);
    expect(ok.status).toBe("ok");

    const soon = maintenanceStatus(item, services, { odometer_km: 177742 }, "2027-03-15");
    expect(soon.status).toBe("soon");
    expect(soon.remaining_days).toBe(46);

    const overdue = maintenanceStatus(item, services, { odometer_km: 177742 }, "2027-05-01");
    expect(overdue.status).toBe("overdue");
    expect(overdue.remaining_days).toBe(-1);

    const revItem = { id: 11, name: "Revisione Auto", category: "LEGAL", interval_km: null, interval_months: 24 };
    const revSvcs = [
      { id: 2, item_id: 11, date: "2025-04-28", valid_from: "2025-04-28", valid_until: "2027-04-30" },
    ];
    const farOut = maintenanceStatus(revItem, revSvcs, { odometer_km: 177742 }, "2026-12-08");
    expect(farOut.remaining_days).toBe(143);
    expect(farOut.status).toBe("ok");
    const within60 = maintenanceStatus(revItem, revSvcs, { odometer_km: 177742 }, "2027-03-10");
    expect(within60.remaining_days).toBe(51);
    expect(within60.status).toBe("soon");
  });
});
