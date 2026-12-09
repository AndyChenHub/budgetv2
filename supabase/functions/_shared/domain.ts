/**
 * Self-contained pure domain helpers for Supabase Edge Functions (Deno deploy
 * uploads only `supabase/functions/`).
 */

const MAX_AMOUNT_CENTS = 99_999_999_99;
const DECIMAL_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseCurrencyToCents(
  input: string | number,
  options: { allowNegative?: boolean } = {},
): number {
  const allowNegative = options.allowNegative === true;
  let isNegative = false;
  let normalized: string;

  if (typeof input === "number") {
    if (!Number.isFinite(input) || input === 0) {
      throw new Error("Amount must be a finite non-zero number");
    }
    if (input < 0) {
      if (!allowNegative) {
        throw new Error("Amount must be a finite positive number");
      }
      isNegative = true;
      normalized = String(Math.abs(input));
    } else {
      normalized = String(input);
    }
  } else if (typeof input === "string") {
    let working = input
      .replace(/[\u00A0\u202F]/g, " ")
      .replace(/\u2212/g, "-")
      .trim();
    if (working.length === 0) throw new Error("Amount cannot be empty");
    if (working.startsWith("-")) {
      if (!allowNegative) throw new Error("Amount must be positive");
      isNegative = true;
      working = working.slice(1).trim();
    }
    working = working.replace(/^(?:[A-Za-z]{1,3}\s*)?[$£€¥]?\s*/, "").trim();
    if (working.startsWith("-")) {
      if (isNegative) throw new Error("Invalid currency amount");
      if (!allowNegative) throw new Error("Amount must be positive");
      isNegative = true;
      working = working.slice(1).trim();
    }
    if (working.includes("-")) throw new Error("Invalid currency amount");
    normalized = working
      .replace(/,/g, "")
      .replace(/(?<=\d) (?=\d{3}(?:[^\d]|$))/g, "")
      .trim();
    if (normalized.startsWith(".")) {
      normalized = `0${normalized}`;
    }
  } else {
    throw new Error("Unsupported amount type");
  }

  const match = DECIMAL_PATTERN.exec(normalized);
  if (!match) throw new Error("Invalid currency amount");

  const whole = Number(match[1] ?? "0");
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const absCents = whole * 100 + frac;
  if (
    !Number.isSafeInteger(absCents) ||
    absCents <= 0 ||
    absCents > MAX_AMOUNT_CENTS
  ) {
    throw new Error("Amount out of supported range");
  }
  return isNegative ? -absCents : absCents;
}

export async function readBodyWithLimit(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false };
  }
  if (!req.body) {
    return { ok: true, text: "" };
  }
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

export function isValidIsoDate(dateStr: string): boolean {
  const match = ISO_DATE_PATTERN.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function normalizeMerchant(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function truncateIsoToSeconds(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) {
    throw new Error(`Invalid ISO timestamp: "${isoTimestamp}"`);
  }
  const secondsMs = Math.floor(parsed / 1000) * 1000;
  return new Date(secondsMs).toISOString().replace(".000Z", "Z");
}

export function buildIngestDedupeInput(input: {
  memberId: string;
  cardLabel?: string | null;
  amountCents: number;
  merchant: string;
  occurredAt: string;
  clientEventId?: string | null;
}): string {
  const explicit = input.clientEventId?.trim();
  if (explicit) {
    return `v1|evt|${input.memberId}|${explicit}`;
  }
  return `v1|tap|${input.memberId}|${normalizeMerchant(input.cardLabel ?? "")}|${input.amountCents}|${normalizeMerchant(input.merchant)}|${truncateIsoToSeconds(input.occurredAt)}`;
}
