const MAX_AMOUNT_CENTS = 99_999_999_99; // $999,999,999.99 safety cap

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

export interface ParseCurrencyOptions {
  /** Permit negative amounts (e.g. refunds / credit vouchers like "-$15.99"). */
  allowNegative?: boolean;
}

/**
 * Parses localized currency strings (e.g. "$14.50", "A$1,234.56", "AUD 42.90",
 * or "-$15.99" when `allowNegative` is true) or finite numbers into exact
 * integer minor units (cents) without binary floating-point rounding drift.
 */
export function parseCurrencyToCents(
  input: string | number,
  options: ParseCurrencyOptions = {},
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
    if (working.length === 0) {
      throw new Error("Amount cannot be empty");
    }
    // Accept leading "-" before currency symbol ("-$15.99", "-A$15.99") or immediately after ("$-15.99").
    if (working.startsWith("-")) {
      if (!allowNegative) throw new Error("Amount must be positive");
      isNegative = true;
      working = working.slice(1).trim();
    }
    // Strip leading currency codes / symbols (e.g. "AUD", "US$", "A$", "$", "£", "€") and grouping commas/spaces.
    working = working.replace(/^(?:[A-Za-z]{1,3}\s*)?[$£€¥]?\s*/, "").trim();
    if (working.startsWith("-")) {
      if (isNegative) throw new Error("Invalid currency amount");
      if (!allowNegative) throw new Error("Amount must be positive");
      isNegative = true;
      working = working.slice(1).trim();
    }
    if (working.includes("-")) {
      throw new Error("Invalid currency amount");
    }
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
  if (!match) {
    throw new Error("Invalid currency amount");
  }

  const wholeStr = match[1] ?? "0";
  const fracStr = (match[2] ?? "").padEnd(2, "0");

  const whole = Number(wholeStr);
  const frac = Number(fracStr);
  const absCents = whole * 100 + frac;

  if (!Number.isSafeInteger(absCents) || absCents <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  if (absCents > MAX_AMOUNT_CENTS) {
    throw new Error("Amount exceeds maximum supported limit");
  }

  return isNegative ? -absCents : absCents;
}

export type AmountSignConvention = "positive" | "negative";

export function centsToDecimalNumber(
  amountCents: number,
  sign: AmountSignConvention = "positive",
): number {
  if (!Number.isSafeInteger(amountCents)) {
    throw new Error("amountCents must be a safe integer");
  }
  const absCents = Math.abs(amountCents);
  const whole = Math.floor(absCents / 100);
  const frac = String(absCents % 100).padStart(2, "0");
  const numeric = Number(`${whole}.${frac}`);
  const effectiveNegative =
    sign === "negative" ? amountCents > 0 : amountCents < 0;
  return effectiveNegative ? -numeric : numeric;
}

const MAX_CURRENCY_FORMATTER_CACHE = 32;
const currencyFormatterCache = new Map<string, Intl.NumberFormat>();

function getCurrencyFormatter(
  locale: string,
  currencyCode: string,
): Intl.NumberFormat {
  const key = `${locale}\0${currencyCode}`;
  const cached = currencyFormatterCache.get(key);
  if (cached) return cached;
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (currencyFormatterCache.size >= MAX_CURRENCY_FORMATTER_CACHE) {
    const oldestKey = currencyFormatterCache.keys().next().value;
    if (oldestKey !== undefined) {
      currencyFormatterCache.delete(oldestKey);
    }
  }
  currencyFormatterCache.set(key, formatter);
  return formatter;
}

export function formatCents(
  amountCents: number,
  currencyCode = "AUD",
  locale = "en-AU",
): string {
  const value = centsToDecimalNumber(amountCents, "positive");
  return getCurrencyFormatter(locale, currencyCode).format(value);
}
