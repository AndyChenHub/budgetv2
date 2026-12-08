import { importPKCS8, SignJWT } from "jose";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

let cachedToken: { token: string; expiresAtMs: number } | null = null;

export interface GoogleServiceAccountCredentials {
  clientEmail: string;
  privateKeyPem: string;
}

const PEM_BEGIN = "-----BEGIN PRIVATE KEY-----";
const PEM_END = "-----END PRIVATE KEY-----";

/**
 * Normalizes a PKCS#8 private key copied from a Google Service Account JSON
 * file (handles outer quotes, trailing comma, escaped `\n` / `\\n`, CRLF, and
 * stray whitespace inside the base64 body).
 */
export function normalizePrivateKeyPem(raw: string): string {
  let key = raw.trim();
  if (key.endsWith(",")) {
    key = key.slice(0, -1).trim();
  }
  if (
    (key.startsWith('"') && key.endsWith('"')) ||
    (key.startsWith("'") && key.endsWith("'"))
  ) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/\\+[rn]/g, "\n").replace(/\r/g, "").trim();

  const beginIdx = key.indexOf(PEM_BEGIN);
  const endIdx = key.indexOf(PEM_END);
  if (beginIdx !== -1 && endIdx !== -1 && endIdx > beginIdx) {
    const body = key
      .slice(beginIdx + PEM_BEGIN.length, endIdx)
      .replace(/\s+/g, "");
    const wrapped = body.match(/.{1,64}/g)?.join("\n") ?? body;
    return `${PEM_BEGIN}\n${wrapped}\n${PEM_END}\n`;
  }
  return key;
}

export async function getGoogleAccessToken(
  creds: GoogleServiceAccountCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const nowMs = Date.now();
  if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
    return cachedToken.token;
  }

  const normalizedKey = normalizePrivateKeyPem(creds.privateKeyPem);
  const privateKey = await importPKCS8(normalizedKey, "RS256");

  const assertion = await new SignJWT({ scope: SHEETS_SCOPE })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(creds.clientEmail)
    .setAudience(GOOGLE_TOKEN_URL)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(privateKey);

  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Google OAuth token exchange failed (HTTP ${res.status})`);
  }

  const payload = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token) {
    throw new Error("Google OAuth response missing access_token");
  }

  const ttlMs = Math.max(60, payload.expires_in ?? 3600) * 1000;
  cachedToken = { token: payload.access_token, expiresAtMs: nowMs + ttlMs };
  return payload.access_token;
}
