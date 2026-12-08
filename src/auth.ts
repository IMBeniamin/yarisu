import { createRemoteJWKSet, jwtVerify } from "jose";
import { generatePkce, randomBase64Url, seal, timingSafeEqualString, unseal } from "./crypto";
import type { AppEnv } from "./env";
import { emptyResponse, logError, Problem } from "./errors";

const SESSION_COOKIE_BASE = "yarisu_session";
const STATE_COOKIE_BASE = "yarisu_oidc";
const SESSION_PURPOSE = "session";
const STATE_PURPOSE = "oidc_state";
const STATE_MAX_AGE_SECONDS = 600;
const SESSION_MAX_AGE_SECONDS = 30 * 86_400;
const SESSION_RENEW_AFTER_SECONDS = 86_400;
const ASYMMETRIC_ALGS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
];

interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

interface PendingState {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}

export interface SessionData {
  sub: string;
  username: string;
  email?: string;
  name?: string;
}

export interface ActiveSession {
  data: SessionData;
  iat: number;
  renewedCookie?: string;
}

const discoveryCache = new Map<string, { value: OidcDiscovery; fetchedAt: number }>();
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function isSecureRequest(request: Request): boolean {
  const url = new URL(request.url);
  if (url.protocol === "https:") return true;
  return request.headers.get("X-Forwarded-Proto") === "https";
}

function cookieName(secure: boolean, base: string): string {
  return secure ? `__Host-${base}` : base;
}

function parseCookies(request: Request): Record<string, string> {
  const raw = request.headers.get("Cookie");
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

function formatCookie(
  name: string,
  value: string,
  opts: { secure: boolean; maxAge: number },
): string {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${opts.maxAge}`];
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

export function safeNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return "/";
  }
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 32) return "/";
  }
  try {
    const parsed = new URL(value, "https://yarisu.local");
    if (parsed.origin !== "https://yarisu.local") return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

async function getOidcDiscovery(issuer: string): Promise<OidcDiscovery> {
  const normalized = issuer.replace(/\/+$/, "") + "/";
  const cached = discoveryCache.get(normalized);
  if (cached && Date.now() - cached.fetchedAt < 300_000) {
    return cached.value;
  }
  const res = await fetch(`${normalized}.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Problem(503, "identity provider unavailable");
  }
  const metadata = (await res.json()) as OidcDiscovery;
  discoveryCache.set(normalized, { value: metadata, fetchedAt: Date.now() });
  return metadata;
}

function getJwks(jwksUri: string) {
  let jwks = jwksCache.get(jwksUri);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUri));
    jwksCache.set(jwksUri, jwks);
  }
  return jwks;
}

function externalOrigin(request: Request, env: AppEnv): string {
  const url = new URL(request.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname.endsWith(".workers.dev")) {
    return url.origin;
  }
  return env.YARISU_ORIGIN.replace(/\/+$/, "");
}

function requireOidcConfig(env: AppEnv) {
  if (!env.OIDC_CLIENT_ID || !env.OIDC_CLIENT_SECRET || !env.SESSION_SECRET || !env.AUTHENTIK_ISSUER) {
    throw new Problem(503, "OIDC authentication is not configured");
  }
  return {
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    sessionSecret: env.SESSION_SECRET,
    issuer: env.AUTHENTIK_ISSUER,
  };
}

export async function handleOidcLogin(request: Request, env: AppEnv): Promise<Response> {
  const cfg = requireOidcConfig(env);
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const state = randomBase64Url(24);
  const nonce = randomBase64Url(24);
  const pkce = await generatePkce();
  const discovery = await getOidcDiscovery(cfg.issuer);

  const sealedState = await seal<PendingState>(
    cfg.sessionSecret,
    STATE_PURPOSE,
    { state, nonce, verifier: pkce.verifier, next },
    STATE_MAX_AGE_SECONDS,
  );

  const origin = externalOrigin(request, env);
  const redirectUri = `${origin}/auth/oidc/callback`;
  const authUrl = new URL(discovery.authorization_endpoint);
  authUrl.searchParams.set("client_id", cfg.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", nonce);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const secure = isSecureRequest(request);
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": formatCookie(cookieName(secure, STATE_COOKIE_BASE), sealedState, {
        secure,
        maxAge: STATE_MAX_AGE_SECONDS,
      }),
    },
  });
}

export async function handleOidcCallback(request: Request, env: AppEnv): Promise<Response> {
  const cfg = requireOidcConfig(env);
  const url = new URL(request.url);
  const errorParam = url.searchParams.get("error");
  if (errorParam) {
    throw new Problem(403, url.searchParams.get("error_description") || errorParam);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    throw new Problem(400, "missing authorization code or state");
  }

  const secure = isSecureRequest(request);
  const cookies = parseCookies(request);
  const stateCookieName = cookieName(secure, STATE_COOKIE_BASE);
  const pending = await unseal<PendingState>(cfg.sessionSecret, STATE_PURPOSE, cookies[stateCookieName]);
  if (!pending || !(await timingSafeEqualString(state, pending.data.state))) {
    throw new Problem(400, "invalid or expired OIDC state");
  }

  const discovery = await getOidcDiscovery(cfg.issuer);
  const origin = externalOrigin(request, env);
  const redirectUri = `${origin}/auth/oidc/callback`;

  const tokenRes = await fetch(discovery.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: pending.data.verifier,
    }),
  });
  if (!tokenRes.ok) {
    const detail = await tokenRes.text().catch(() => "");
    logError("OIDC token exchange failed", { status: tokenRes.status, detail: detail.slice(0, 300) });
    throw new Problem(401, "failed to exchange authorization code");
  }

  const tokenJson = (await tokenRes.json()) as { id_token?: string };
  if (!tokenJson.id_token) {
    throw new Problem(401, "identity provider did not return an ID token");
  }

  const jwks = getJwks(discovery.jwks_uri);
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(tokenJson.id_token, jwks, {
      issuer: discovery.issuer,
      audience: cfg.clientId,
      algorithms: ASYMMETRIC_ALGS,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch (err) {
    logError("ID token verification failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Problem(401, "invalid ID token");
  }

  if (typeof payload.nonce !== "string" || !(await timingSafeEqualString(payload.nonce, pending.data.nonce))) {
    throw new Problem(401, "invalid ID token nonce");
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Problem(401, "missing subject claim");
  }

  const username = String(payload.preferred_username ?? payload.email ?? payload.sub).slice(0, 64);
  const sessionPayload: SessionData = {
    sub: payload.sub,
    username,
    email: typeof payload.email === "string" ? payload.email.slice(0, 254) : undefined,
    name: typeof payload.name === "string" ? payload.name.slice(0, 128) : undefined,
  };

  const sessionToken = await seal(
    cfg.sessionSecret,
    SESSION_PURPOSE,
    sessionPayload,
    SESSION_MAX_AGE_SECONDS,
  );

  const headers = new Headers({
    Location: safeNext(pending.data.next),
    "Cache-Control": "no-store",
  });
  headers.append(
    "Set-Cookie",
    formatCookie(stateCookieName, "", { secure, maxAge: 0 }),
  );
  headers.append(
    "Set-Cookie",
    formatCookie(cookieName(secure, SESSION_COOKIE_BASE), sessionToken, {
      secure,
      maxAge: SESSION_MAX_AGE_SECONDS,
    }),
  );
  return new Response(null, { status: 303, headers });
}

export async function handleLogout(request: Request, env: AppEnv): Promise<Response> {
  const secure = isSecureRequest(request);
  let target = "/";
  if (env.AUTHENTIK_ISSUER) {
    try {
      const discovery = await getOidcDiscovery(env.AUTHENTIK_ISSUER);
      if (discovery.end_session_endpoint) {
        target = discovery.end_session_endpoint;
      }
    } catch {
      // fall back to "/"
    }
  }
  const headers = new Headers({
    Location: target,
    "Cache-Control": "no-store",
  });
  headers.append(
    "Set-Cookie",
    formatCookie(cookieName(secure, SESSION_COOKIE_BASE), "", { secure, maxAge: 0 }),
  );
  headers.append(
    "Set-Cookie",
    formatCookie(cookieName(secure, STATE_COOKIE_BASE), "", { secure, maxAge: 0 }),
  );
  return new Response(null, { status: 303, headers });
}

export async function readSession(request: Request, env: AppEnv): Promise<ActiveSession | null> {
  if (env.YARISU_DEV_AUTH_BYPASS === "1") {
    return {
      data: { sub: "dev", username: "dev" },
      iat: Math.floor(Date.now() / 1000),
    };
  }
  if (!env.SESSION_SECRET) return null;
  const secure = isSecureRequest(request);
  const cookies = parseCookies(request);
  const name = cookieName(secure, SESSION_COOKIE_BASE);
  const unsealed = await unseal<SessionData>(env.SESSION_SECRET, SESSION_PURPOSE, cookies[name]);
  if (!unsealed || !unsealed.data?.sub) return null;

  const now = Math.floor(Date.now() / 1000);
  let renewedCookie: string | undefined;
  if (now - unsealed.iat >= SESSION_RENEW_AFTER_SECONDS) {
    const fresh = await seal(
      env.SESSION_SECRET,
      SESSION_PURPOSE,
      unsealed.data,
      SESSION_MAX_AGE_SECONDS,
    );
    renewedCookie = formatCookie(name, fresh, { secure, maxAge: SESSION_MAX_AGE_SECONDS });
  }
  return {
    data: unsealed.data,
    iat: unsealed.iat,
    renewedCookie,
  };
}

export async function verifyApiBearer(request: Request, env: AppEnv): Promise<void> {
  if (!env.YARISU_API_TOKEN) {
    throw new Problem(503, "API bearer token is not configured");
  }
  const header = request.headers.get("Authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7) : "";
  if (!(await timingSafeEqualString(token, env.YARISU_API_TOKEN))) {
    throw new Problem(401, "valid bearer token required");
  }
}

export function checkSameOrigin(request: Request): void {
  const origin = request.headers.get("Origin");
  const reqOrigin = new URL(request.url).origin.toLowerCase();
  if (origin) {
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(origin).origin.toLowerCase();
    } catch {
      throw new Problem(403, "cross-origin mutation rejected");
    }
    if (parsedOrigin !== reqOrigin) {
      throw new Problem(403, "cross-origin mutation rejected");
    }
    return;
  }
  const secFetchSite = request.headers.get("Sec-Fetch-Site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    throw new Problem(403, "cross-origin mutation rejected");
  }
}

export function redirectToLogin(request: Request): Response {
  const url = new URL(request.url);
  const next = `${url.pathname}${url.search}`;
  return emptyResponse(303, {
    Location: `/auth/oidc/login?${new URLSearchParams({ next }).toString()}`,
  });
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function verifyMcpAuth(request: Request, env: AppEnv): Promise<boolean> {
  const auth = request.headers.get("Authorization") ?? "";
  const space = auth.indexOf(" ");
  if (space <= 0) return false;
  const scheme = auth.slice(0, space).toLowerCase();
  const token = auth.slice(space + 1);
  if (scheme !== "bearer") return false;

  if (env.YARISU_MCP_TOKEN && (await timingSafeEqualString(token, env.YARISU_MCP_TOKEN))) {
    return true;
  }

  if (
    token.length > 8192 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
  ) {
    return false;
  }
  const payload = decodeJwtPayload(token);
  const identity = env.YARISU_MCP_IDENTITY.replace(/\/+$/, "");
  if (!payload || payload.iss !== `${identity}/application/o/yarisu-mcp/`) {
    return false;
  }

  let res: Response;
  try {
    res = await fetch(`${identity}/application/o/userinfo/`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
  } catch {
    throw new Problem(503, "identity provider unavailable");
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    return false;
  }
  if (res.status !== 200) {
    throw new Problem(503, "identity provider unavailable");
  }
  const claims = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const mcpResource = `${env.YARISU_ORIGIN.replace(/\/+$/, "")}/mcp`;
  return Boolean(
    claims &&
      typeof claims === "object" &&
      claims.sub &&
      claims.yarisu_mcp_resource === mcpResource,
  );
}
