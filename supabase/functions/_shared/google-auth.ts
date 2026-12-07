import { importPKCS8, SignJWT } from "jose";

const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

let cachedToken: { token: string; expiresAtMs: number } | null = null;

export interface GoogleServiceAccountCredentials {
  clientEmail: string;
  privateKeyPem: string;
}

export async function getGoogleAccessToken(
  creds: GoogleServiceAccountCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const nowMs = Date.now();
  if (cachedToken && cachedToken.expiresAtMs - 60_000 > nowMs) {
    return cachedToken.token;
  }

  const normalizedKey = creds.privateKeyPem.replace(/\\n/g, "\n");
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
    const body = (await res.text()).slice(0, 300);
    throw new Error(`Google OAuth token exchange failed (${res.status}): ${body}`);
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
