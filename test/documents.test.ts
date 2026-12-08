import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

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

describe("DocumentTests", () => {
  it("handles multiple documents per scan round trip without log side effects", async () => {
    const before = (await api("GET", "/data")).data;
    const invoice = {
      title: "Synthetic invoice",
      kind: "service_invoice",
      vehicle_scope: "tracked",
      paperless_doc_id: 123,
      external_id: "paperless:123:invoice",
      odometer_km: 210000,
      currency: "RON",
      total: 42.5,
      line_items: [{ description: "Labor", amount: 42.5, quantity: 0.5 }],
    };
    const diagnostic = {
      title: "Synthetic hybrid check",
      kind: "diagnostic",
      paperless_doc_id: "123",
      external_id: "paperless:123:check",
      details: [{ label: "Isolation", value: "Pass" }],
      deadlines: [{ label: "Next check", date: "2027-01-02", tracked: true }],
      needs_review: true,
    };
    const payload = { records: [invoice, diagnostic] };
    const addedRes = await api("POST", "/documents/bulk", payload);
    expect(addedRes.status).toBe(201);
    const addedRetry = await api("POST", "/documents/bulk", payload);
    expect(addedRetry.data).toEqual(addedRes.data);

    const records = addedRes.data.records as Array<Record<string, unknown>>;
    const invoiceRow = records[0]!;
    const result = records[1]!;
    expect(new Set(records.map((r) => r.paperless_doc_id))).toEqual(new Set(["123"]));
    expect(invoiceRow.id).not.toBe(result.id);

    const changed = (
      await api("PATCH", `/documents/${result.id}`, { needs_review: false })
    ).data;
    expect(changed.details).toEqual(diagnostic.details);
    expect((changed.deadlines as Array<Record<string, unknown>>)[0]?.date).toBe("2027-01-02");
    expect(changed.needs_review).toBe(false);

    const after = (await api("GET", "/data")).data;
    for (const key of ["services", "fuel", "vehicle", "dashboard"] as const) {
      expect(after[key]).toEqual(before[key]);
    }

    const backup = (await api("GET", "/backup")).data;
    await api("DELETE", `/documents/${invoiceRow.id}`);
    await api("POST", "/backup", backup);
    expect((await api("GET", "/backup")).data).toEqual(backup);

    const backupWithoutDocs = { ...backup };
    delete backupWithoutDocs.documents;
    await api("POST", "/backup", backupWithoutDocs);
    const docsAfter = (await api("GET", "/documents")).data as unknown;
    expect(docsAfter).toEqual([]);
  });

  it("rolls back invalid bulk document submission", async () => {
    const res = await api("POST", "/documents/bulk", [
      { title: "Valid", kind: "work_order" },
      { title: "Invalid", kind: "inspection", deadlines: [{ label: "No target" }] },
    ]);
    expect(res.status).toBe(400);
    const docs = (await api("GET", "/documents")).data as unknown;
    expect(docs).toEqual([]);
  });
});
