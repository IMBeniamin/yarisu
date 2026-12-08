import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { seal, unseal } from "../src/crypto";

describe("AuthAndMcpTests", () => {
  it("enforces Bearer auth on /api/* and serves /healthz publicly", async () => {
    const health = await exports.default.fetch("https://yarisu.imben.co/healthz");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok" });

    const noAuth = await exports.default.fetch("https://yarisu.imben.co/api/vehicle");
    expect(noAuth.status).toBe(401);

    const badAuth = await exports.default.fetch("https://yarisu.imben.co/api/vehicle", {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(badAuth.status).toBe(401);

    const okAuth = await exports.default.fetch("https://yarisu.imben.co/api/vehicle", {
      headers: { Authorization: "Bearer test-api-token" },
    });
    expect(okAuth.status).toBe(200);
  });

  it("redirects yarus.imben.co to yarisu.imben.co with 308", async () => {
    const res = await exports.default.fetch("https://yarus.imben.co/fuel?view=all", {
      redirect: "manual",
    });
    expect(res.status).toBe(308);
    expect(res.headers.get("Location")).toBe("https://yarisu.imben.co/fuel?view=all");
  });

  it("redirects unauthenticated browser requests to /auth/oidc/login and blocks unauthenticated /ui/*", async () => {
    const page = await exports.default.fetch("https://yarisu.imben.co/", { redirect: "manual" });
    expect(page.status).toBe(303);
    expect(page.headers.get("Location")).toBe("/auth/oidc/login?next=%2F");

    const uiData = await exports.default.fetch("https://yarisu.imben.co/ui/data");
    expect(uiData.status).toBe(401);
  });

  it("seals and unseals session cookies, serves authenticated UI/assets, and enforces same-origin on mutations", async () => {
    const secret = env.SESSION_SECRET!;
    const token = await seal(
      secret,
      "session",
      { sub: "user-1", username: "ben" },
      3600,
    );
    const decoded = await unseal<{ sub: string; username: string }>(secret, "session", token);
    expect(decoded?.data).toEqual({ sub: "user-1", username: "ben" });

    // Purpose separation: oidc_state cookie cannot be used as a session
    const stateToken = await seal(secret, "oidc_state", { sub: "user-1" }, 600);
    const wrongPurpose = await unseal(secret, "session", stateToken);
    expect(wrongPurpose).toBeNull();

    const cookieHeader = `__Host-yarisu_session=${token}`;
    const indexRes = await exports.default.fetch("https://yarisu.imben.co/", {
      headers: { Cookie: cookieHeader },
    });
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(indexRes.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    const html = await indexRes.text();
    expect(html).toContain("Yarisu");

    const uiData = await exports.default.fetch("https://yarisu.imben.co/ui/data", {
      headers: { Cookie: cookieHeader },
    });
    expect(uiData.status).toBe(200);

    const crossOrigin = await exports.default.fetch("https://yarisu.imben.co/ui/vehicle", {
      method: "PATCH",
      headers: {
        Cookie: cookieHeader,
        Origin: "https://evil.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ odometer_km: 179000 }),
    });
    expect(crossOrigin.status).toBe(403);

    const sameOrigin = await exports.default.fetch("https://yarisu.imben.co/ui/vehicle", {
      method: "PATCH",
      headers: {
        Cookie: cookieHeader,
        Origin: "https://yarisu.imben.co",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ odometer_km: 179000 }),
    });
    expect(sameOrigin.status).toBe(200);
    expect(((await sameOrigin.json()) as { odometer_km: number }).odometer_km).toBe(179000);
  });

  it("handles MCP discovery, CORS, Bearer auth, and JSON-RPC tools", async () => {
    const prm = await exports.default.fetch(
      "https://yarisu.imben.co/.well-known/oauth-protected-resource/mcp",
    );
    expect(prm.status).toBe(200);
    expect(((await prm.json()) as { resource: string }).resource).toBe(
      "https://yarisu.imben.co/mcp",
    );

    const authMeta = await exports.default.fetch(
      "https://yarisu.imben.co/.well-known/oauth-authorization-server",
    );
    expect(authMeta.status).toBe(200);
    expect(((await authMeta.json()) as { issuer: string }).issuer).toBe(
      "https://yarisu.imben.co",
    );

    const preflight = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "OPTIONS",
      headers: { Origin: "https://chatgpt.com" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://chatgpt.com");

    const badOrigin = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(badOrigin.status).toBe(403);

    const unauthMcp = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(unauthMcp.status).toBe(401);
    expect(unauthMcp.headers.get("WWW-Authenticate")).toContain("resource_metadata=");

    const init = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-mcp-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25" },
      }),
    });
    expect(init.status).toBe(200);

    const listTools = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-mcp-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(listTools.status).toBe(200);
    const listJson = (await listTools.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listJson.result.tools.map((t) => t.name)).toContain("get_vehicle");

    const submitFuel = await exports.default.fetch("https://yarisu.imben.co/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-mcp-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "submit_fuel_record",
          arguments: {
            fuel_type: "GPL",
            date: "2026-12-08",
            odometer_km: 179100,
            litres: 28,
            total_eur: 20,
            full_tank: true,
            external_id: "mcp-fuel-1",
          },
        },
      }),
    });
    expect(submitFuel.status).toBe(200);
    const callJson = (await submitFuel.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(callJson.result.isError).toBe(false);
    const payload = JSON.parse(callJson.result.content[0]!.text) as {
      count: number;
      records: Array<{ needs_review: boolean }>;
    };
    expect(payload.count).toBe(1);
    expect(payload.records[0]?.needs_review).toBe(true);
  });
});
