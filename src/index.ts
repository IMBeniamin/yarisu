import openapiSpec from "../openapi.json";
import {
  checkSameOrigin,
  handleLogout,
  handleOidcCallback,
  handleOidcLogin,
  readSession,
  redirectToLogin,
  verifyApiBearer,
  verifyMcpAuth,
} from "./auth";
import type { AppEnv } from "./env";
import { emptyResponse, jsonResponse, logError, Problem } from "./errors";
import { handleMcpRequest } from "./mcp";
import { dispatchApiRoute, handleMcpTool, readJsonBody } from "./routes";

const RESOURCE_METADATA = "/.well-known/oauth-protected-resource";
const AUTH_METADATA = "/.well-known/oauth-authorization-server";
const MCP_PATHS = new Set(["/mcp", RESOURCE_METADATA, `${RESOURCE_METADATA}/mcp`, AUTH_METADATA]);
const CSP_HEADER =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

function mcpCorsHeaders(origin: string | null, env: AppEnv): Record<string, string> {
  if (!origin) return {};
  const allowed = new Set([
    "https://gemini.google.com",
    "https://chatgpt.com",
    env.YARISU_ORIGIN.replace(/\/+$/, ""),
  ]);
  if (!allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version",
    "Access-Control-Expose-Headers": "WWW-Authenticate",
    Vary: "Origin",
  };
}

async function handleMcpEndpoint(
  request: Request,
  env: AppEnv,
  path: string,
): Promise<Response> {
  const mcpOrigin = env.YARISU_ORIGIN.replace(/\/+$/, "");
  const mcpIdentity = env.YARISU_MCP_IDENTITY.replace(/\/+$/, "");
  const mcpResource = `${mcpOrigin}/mcp`;

  if (path !== "/mcp") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonResponse(
        405,
        { error: "method not allowed" },
        { Allow: "GET, HEAD" },
        request.method,
      );
    }
    if (path === AUTH_METADATA) {
      return jsonResponse(
        200,
        {
          issuer: mcpOrigin,
          authorization_endpoint: `${mcpIdentity}/application/o/authorize/`,
          token_endpoint: `${mcpIdentity}/application/o/token/`,
          revocation_endpoint: `${mcpIdentity}/application/o/revoke/`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
          scopes_supported: ["openid", "offline_access"],
        },
        {},
        request.method,
      );
    }
    return jsonResponse(
      200,
      {
        resource: mcpResource,
        authorization_servers: [mcpOrigin],
        scopes_supported: ["openid", "offline_access"],
        bearer_methods_supported: ["header"],
        resource_name: "Yarisu",
      },
      {},
      request.method,
    );
  }

  const origin = request.headers.get("Origin");
  const allowedOrigins = new Set([
    "https://gemini.google.com",
    "https://chatgpt.com",
    mcpOrigin,
  ]);
  if (origin && !allowedOrigins.has(origin)) {
    throw new Problem(403, "invalid origin");
  }
  const cors = mcpCorsHeaders(origin, env);

  if (request.method === "OPTIONS") {
    return emptyResponse(204, cors);
  }
  if (!(await verifyMcpAuth(request, env))) {
    return jsonResponse(
      401,
      { error: "OAuth access token required" },
      {
        ...cors,
        "WWW-Authenticate": `Bearer resource_metadata="${mcpOrigin}${RESOURCE_METADATA}/mcp", scope="openid"`,
      },
      request.method,
    );
  }
  if (request.method !== "POST") {
    return emptyResponse(405, { ...cors, Allow: "POST" });
  }

  let body: unknown;
  try {
    body = await readJsonBody(request, 250_000);
  } catch (err) {
    if (err instanceof Problem && err.message === "invalid JSON") {
      return jsonResponse(
        400,
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        cors,
      );
    }
    throw err;
  }

  const [status, response] = await handleMcpRequest(body, (action, args) =>
    handleMcpTool(env.DB, action, args),
  );
  if (response === null) {
    return emptyResponse(status, cors);
  }
  return jsonResponse(status, response, cors);
}

async function serveStaticAsset(
  request: Request,
  env: AppEnv,
  renewedCookie?: string,
): Promise<Response> {
  let assetRes = await env.ASSETS.fetch(request);
  if (assetRes.status === 404) {
    const fallbackUrl = new URL("/index.html", request.url);
    assetRes = await env.ASSETS.fetch(new Request(fallbackUrl, { method: request.method }));
  }
  if (assetRes.status === 404) {
    throw new Problem(404, "not found");
  }
  const headers = new Headers(assetRes.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", CSP_HEADER);
  if (renewedCookie) {
    headers.append("Set-Cookie", renewedCookie);
  }
  return new Response(request.method === "HEAD" ? null : assetRes.body, {
    status: assetRes.status,
    statusText: assetRes.statusText,
    headers,
  });
}

function attachSessionCookie(response: Response, renewedCookie?: string): Response {
  if (!renewedCookie) return response;
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", renewedCookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.hostname.toLowerCase() === "yarus.imben.co") {
        const target = `${env.YARISU_ORIGIN.replace(/\/+$/, "")}${url.pathname}${url.search}`;
        return emptyResponse(308, { Location: target });
      }

      const path = url.pathname.replace(/\/+$/, "") || "/";

      if (MCP_PATHS.has(path)) {
        if (request.method === "OPTIONS" && path !== "/mcp") {
          return emptyResponse(405);
        }
        return await handleMcpEndpoint(request, env, path);
      }

      if (request.method === "OPTIONS") {
        return emptyResponse(405);
      }
      if (request.method === "HEAD" && path !== "/" && !path.startsWith("/auth/")) {
        return emptyResponse(405);
      }

      if (path === "/healthz") {
        if (request.method !== "GET") {
          return jsonResponse(405, { error: "method not allowed" }, { Allow: "GET" });
        }
        return jsonResponse(200, { status: "ok" });
      }

      if (path === "/auth/oidc/login") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          throw new Problem(405, "method not allowed");
        }
        return await handleOidcLogin(request, env);
      }

      if (path === "/auth/oidc/callback") {
        if (request.method !== "GET") {
          throw new Problem(405, "method not allowed");
        }
        return await handleOidcCallback(request, env);
      }

      if (path === "/auth/logout") {
        if (request.method !== "GET" && request.method !== "POST") {
          throw new Problem(405, "method not allowed");
        }
        return await handleLogout(request, env);
      }

      if (path === "/openapi.json" || path === "/api/openapi.json") {
        await verifyApiBearer(request, env);
        return jsonResponse(200, openapiSpec);
      }

      if (path === "/api/docs") {
        await verifyApiBearer(request, env);
        const html =
          '<!doctype html><meta charset="utf-8"><title>Yarisu API</title><h1>Yarisu API</h1><p><a href="/openapi.json">OpenAPI specification</a></p>';
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }

      if (path === "/ui/openapi.json" && request.method === "GET") {
        const session = await readSession(request, env);
        if (!session) throw new Problem(401, "authentication required");
        return attachSessionCookie(jsonResponse(200, openapiSpec), session.renewedCookie);
      }

      const isApi = path.startsWith("/api/");
      const isUi = path.startsWith("/ui/");

      if (isApi) {
        await verifyApiBearer(request, env);
        const route = path.slice(4);
        const [result, status] = await dispatchApiRoute(env.DB, env, request.method, route, request);
        return jsonResponse(status, result);
      }

      if (isUi) {
        const session = await readSession(request, env);
        if (!session) {
          throw new Problem(401, "authentication required");
        }
        if (request.method === "POST" || request.method === "PATCH" || request.method === "DELETE") {
          checkSameOrigin(request);
        }
        const route = path.slice(3);
        const [result, status] = await dispatchApiRoute(env.DB, env, request.method, route, request);
        return attachSessionCookie(jsonResponse(status, result), session.renewedCookie);
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        throw new Problem(405, "method not allowed");
      }

      const session = await readSession(request, env);
      if (!session) {
        return redirectToLogin(request);
      }

      return await serveStaticAsset(request, env, session.renewedCookie);
    } catch (err) {
      if (err instanceof Problem) {
        return jsonResponse(err.status, { error: err.message });
      }
      logError("request failed", {
        path: url.pathname,
        method: request.method,
        error: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse(500, { error: "internal server error" });
    }
  },
} satisfies ExportedHandler<AppEnv>;
