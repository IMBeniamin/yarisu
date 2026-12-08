const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return new Uint8Array(digest);
}

export async function timingSafeEqualString(provided: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function deriveAesKey(secret: string, purpose: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("yarisu-cookie-v1"),
      info: encoder.encode(purpose),
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export interface SealedEnvelope<T> {
  v: 1;
  iat: number;
  exp: number | null;
  data: T;
}

export async function seal<T>(
  secret: string,
  purpose: string,
  data: T,
  maxAgeSeconds: number | null = null,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const envelope: SealedEnvelope<T> = {
    v: 1,
    iat: now,
    exp: maxAgeSeconds !== null ? now + maxAgeSeconds : null,
    data,
  };
  const key = await deriveAesKey(secret, purpose);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = encoder.encode(JSON.stringify(envelope));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
      key,
      plaintext,
    ),
  );
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return toBase64Url(combined);
}

export async function unseal<T>(
  secret: string,
  purpose: string,
  token: string | undefined | null,
): Promise<{ data: T; iat: number; exp: number | null } | null> {
  if (!secret || !token) return null;
  try {
    const combined = fromBase64Url(token);
    if (combined.length <= 12) return null;
    const iv = combined.subarray(0, 12);
    const ciphertext = combined.subarray(12);
    const key = await deriveAesKey(secret, purpose);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(purpose) },
      key,
      ciphertext,
    );
    const parsed = JSON.parse(decoder.decode(plaintext)) as Partial<SealedEnvelope<T>>;
    if (!parsed || parsed.v !== 1 || typeof parsed.iat !== "number" || !("data" in parsed)) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp === "number" && parsed.exp < now) {
      return null;
    }
    return {
      data: parsed.data as T,
      iat: parsed.iat,
      exp: parsed.exp ?? null,
    };
  } catch {
    return null;
  }
}

export async function generatePkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = randomBase64Url(48);
  const digest = await sha256Bytes(verifier);
  return { verifier, challenge: toBase64Url(digest) };
}
