import { exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const AUTH_HEADERS = {
  Authorization: "Bearer test-api-token",
  "Content-Type": "application/json",
};

async function api(method: string, route: string, payload?: unknown) {
  const res = await exports.default.fetch(`https://yarisu.imben.co/api${route}`, {
    method,
    headers: AUTH_HEADERS,
    body: payload !== undefined ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

describe("ServerRouteTests", () => {
  let seedBackup: Record<string, unknown>;

  beforeAll(async () => {
    seedBackup = (await api("GET", "/backup")).data;
  });

  beforeEach(async () => {
    await api("POST", "/backup", seedBackup);
  });

  it("handles items PATCH empty notes, trimming, and priority 0", async () => {
    const created = await api("POST", "/items", {
      name: "Cabin Air Filter",
      category: "CONSUMABLE",
      interval_km: 15000,
      notes: "Initial note",
      priority: 10,
    });
    expect(created.status).toBe(201);

    const updated = await api("PATCH", `/items/${created.data.id}`, {
      name: "  Cabin Filter Updated  ",
      category: null,
      interval_km: null,
      interval_months: 12,
      notes: null,
      priority: 0,
    });
    expect(updated.status).toBe(200);
    expect(updated.data.name).toBe("Cabin Filter Updated");
    expect(updated.data.category).toBe("OTHER");
    expect(updated.data.interval_km).toBeNull();
    expect(updated.data.interval_months).toBe(12);
    expect(updated.data.notes).toBe("");
    expect(updated.data.priority).toBe(0);

    const tooLong = await api("POST", "/items", { name: "x".repeat(201) });
    expect(tooLong.status).toBe(400);
  });

  it("handles telemetry create, list, delete, CSV import, and invalid Content-Length", async () => {
    const snap = await api("POST", "/telemetry", {
      timestamp: "2026-12-08T10:15:00Z",
      odometer_km: 177800,
      aux_battery_v: 12.6,
      ltft_pct: 0.0,
      coolant_temp_c: 88.5,
      active_dtcs: ["P0420"],
      pending_dtcs: [],
    });
    expect(snap.status).toBe(201);
    expect(snap.data.ltft_pct).toBe(0);

    const listed = await api("GET", "/telemetry");
    expect(listed.status).toBe(200);
    const rows = listed.data as unknown as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(snap.data.id);

    const del = await api("DELETE", `/telemetry/${snap.data.id}`);
    expect(del.status).toBe(200);
    expect(del.data.deleted).toBe(true);

    const delMissing = await api("DELETE", `/telemetry/${snap.data.id}`);
    expect(delMissing.status).toBe(404);

    const csvBody =
      "timestamp,aux_battery_v,ltft_pct,coolant_temp_c\n2026-12-08T11:00:00Z,12.4,-1.5,85\n";
    const csvRes = await exports.default.fetch("https://yarisu.imben.co/api/telemetry/csv", {
      method: "POST",
      headers: { Authorization: "Bearer test-api-token", "Content-Type": "text/csv" },
      body: csvBody,
    });
    expect(csvRes.status).toBe(201);
    const imported = (await csvRes.json()) as {
      count: number;
      records: Array<Record<string, unknown>>;
    };
    expect(imported.count).toBe(1);

    const delCsv = await api("DELETE", `/telemetry/${imported.records[0]!.id}`);
    expect(delCsv.status).toBe(200);
    expect(delCsv.data.deleted).toBe(true);

    const badLenRes = await exports.default.fetch("https://yarisu.imben.co/api/telemetry/csv", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-api-token",
        "Content-Length": "not-a-number",
      },
    });
    expect(badLenRes.status).toBe(400);
  });

  it("supports 4000-char vehicle notes and needs_review toggles", async () => {
    const longNotes = "A".repeat(4000);
    const vehicle = await api("PATCH", "/vehicle", {
      odometer_km: 178000,
      notes: longNotes,
    });
    expect(vehicle.status).toBe(200);
    expect(vehicle.data.odometer_km).toBe(178000);
    expect((vehicle.data.notes as string).length).toBe(4000);

    const fuel = await api("POST", "/fuel", {
      fuel_type: "GPL",
      date: "2026-12-08",
      odometer_km: 178000,
      litres: 28.5,
      total_eur: 20.0,
      full_tank: true,
      needs_review: true,
    });
    expect(fuel.data.needs_review).toBe(true);
    const fuelConfirmed = await api("PATCH", `/fuel/${fuel.data.id}`, { needs_review: false });
    expect(fuelConfirmed.data.needs_review).toBe(false);
    const fuelReopened = await api("PATCH", `/fuel/${fuel.data.id}`, { needs_review: true });
    expect(fuelReopened.data.needs_review).toBe(true);

    const svc = await api("POST", "/services", {
      item_name: "Engine Oil & Filter",
      date: "2026-12-08",
      odometer_km: 178000,
      cost_eur: 95.0,
      needs_review: true,
    });
    expect(svc.data.needs_review).toBe(true);
    const svcConfirmed = await api("PATCH", `/services/${svc.data.id}`, { needs_review: false });
    expect(svcConfirmed.data.needs_review).toBe(false);
    const svcReopened = await api("PATCH", `/services/${svc.data.id}`, { needs_review: true });
    expect(svcReopened.data.needs_review).toBe(true);
  });

  it("supports full backup and restore round trip", async () => {
    await api("PATCH", "/settings", { paperless_base_url: "https://docs.example.com" });
    await api("POST", "/fuel", {
      fuel_type: "PETROL",
      date: "2026-12-08",
      odometer_km: 178050,
      litres: 12.0,
      total_eur: 21.0,
      full_tank: true,
    });
    await api("POST", "/telemetry", {
      timestamp: "2026-12-08T12:00:00Z",
      aux_battery_v: 12.5,
    });
    await api("POST", "/documents", {
      title: "Policy",
      kind: "insurance_policy",
      vehicle_scope: "tracked",
    });

    const backupRes = await api("GET", "/backup");
    expect(backupRes.status).toBe(200);
    const backup = backupRes.data;
    expect(backup.fuel as unknown[]).toHaveLength(1);
    expect(backup.telemetry as unknown[]).toHaveLength(1);
    expect(backup.documents as unknown[]).toHaveLength(1);

    await api("DELETE", `/fuel/${(backup.fuel as Array<{ id: number }>)[0]!.id}`);
    await api("DELETE", `/telemetry/${(backup.telemetry as Array<{ id: number }>)[0]!.id}`);
    await api("DELETE", `/documents/${(backup.documents as Array<{ id: number }>)[0]!.id}`);
    await api("PATCH", "/vehicle", { odometer_km: 199999 });

    const restored = await api("POST", "/backup", backup);
    expect(restored.status).toBe(200);
    expect(restored.data.restored).toBe(true);

    const backupAfter = await api("GET", "/backup");
    expect(backupAfter.data).toEqual(backup);
  });

  it("rolls back bulk fuel insert on validation error and raises odometer on valid bulk", async () => {
    const bad = await api("POST", "/fuel/bulk", {
      records: [
        {
          fuel_type: "GPL",
          date: "2026-12-08",
          odometer_km: 185000,
          litres: 20,
          total_eur: 15,
        },
        {
          fuel_type: "INVALID",
          date: "2026-12-08",
          odometer_km: 185100,
          litres: 20,
          total_eur: 15,
        },
      ],
    });
    expect(bad.status).toBe(400);
    expect(await api("GET", "/fuel").then((r) => r.data as unknown)).toEqual([]);

    const ok = await api("POST", "/fuel/bulk", {
      records: [
        {
          fuel_type: "GPL",
          date: "2026-12-08",
          odometer_km: 185000,
          litres: 20,
          total_eur: 15,
          external_id: "bulk-1",
        },
      ],
    });
    expect(ok.status).toBe(201);
    const vehicle = await api("GET", "/vehicle");
    expect(vehicle.data.odometer_km).toBe(185000);
  });

  it("stores, validates, patches, and backs up service validity periods", async () => {
    const invalid = await api("POST", "/services", {
      item_name: "Bollo Auto",
      date: "2026-06-01",
      valid_from: "2027-05-01",
      valid_until: "2026-04-30",
      cost_eur: 193.12,
    });
    expect(invalid.status).toBe(400);

    const created = await api("POST", "/services", {
      item_name: "Bollo Auto",
      date: "2026-06-01",
      valid_from: "2026-05-01",
      valid_until: "2027-04-30",
      cost_eur: 193.12,
    });
    expect(created.status).toBe(201);
    expect(created.data.valid_from).toBe("2026-05-01");
    expect(created.data.valid_until).toBe("2027-04-30");

    const patched = await api("PATCH", `/services/${created.data.id}`, {
      valid_until: "2027-05-31",
    });
    expect(patched.status).toBe(200);
    expect(patched.data.valid_until).toBe("2027-05-31");

    const backup = await api("GET", "/backup");
    expect(backup.status).toBe(200);
    const restored = await api("POST", "/backup", backup.data);
    expect(restored.status).toBe(200);
    const services = await api("GET", "/services");
    const row = (services.data as unknown as Array<Record<string, unknown>>).find(
      (r) => r.item_name === "Bollo Auto",
    );
    expect(row?.valid_from).toBe("2026-05-01");
    expect(row?.valid_until).toBe("2027-05-31");
  });
});
