import { formatCents, parseCurrencyToCents } from "@budget-app/shared";

const LEADING_CURRENCY_PREFIX_RE =
  /^(?:[A-Za-z]{1,3}(?=\s*[$£€¥]|\s+[0-9.]))?\s*[$£€¥]?\s*/;
const ZERO_DRAFT_RE = /^0*(?:\.0{1,2})?$/;

/**
 * Converts a positive integer-cent amount into an editable decimal text draft
 * (e.g. `12000` -> `"120"`, `1250` -> `"12.50"`, `0` -> `""`) without floats.
 */
export function centsToDraft(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) return "";
  const whole = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0 ? String(whole) : `${whole}.${String(rem).padStart(2, "0")}`;
}

/**
 * Parses a user-entered non-negative currency draft into exact integer cents,
 * stripping leading ISO currency prefixes, `$£€¥` symbols, commas, and whitespace.
 * Empty or explicit zero drafts return `0`; negative or malformed text returns `null`.
 */
export function parseNonNegativeCents(raw: string): number | null {
  const trimmed = raw.trim();
  const stripped = trimmed
    .replace(LEADING_CURRENCY_PREFIX_RE, "")
    .replace(/[,\s]/g, "");
  if (stripped === ".") return null;
  if (stripped === "" || ZERO_DRAFT_RE.test(stripped)) {
    return 0;
  }
  try {
    return parseCurrencyToCents(stripped);
  } catch {
    return null;
  }
}

/** Formats integer cents cleanly, dropping trailing `.00` for whole-dollar amounts. */
export function formatWholeOrExact(
  cents: number,
  currencyCode = "AUD",
  locale = "en-AU",
): string {
  return formatCents(cents, currencyCode, locale).replace(/\.00$/, "");
}
