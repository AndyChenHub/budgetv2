const MAX_AMOUNT_CENTS = 99_999_999_99; // $999,999,999.99 safety cap

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parses localized currency strings (e.g. "$14.50", "A$1,234.56", "AUD 42.90")
 * or finite positive numbers into exact integer minor units (cents) without
 * binary floating-point rounding drift.
 */
export function parseCurrencyToCents(input: string | number): number {
  let normalized: string;

  if (typeof input === "number") {
    if (!Number.isFinite(input) || input <= 0) {
      throw new Error("Amount must be a finite positive number");
    }
    normalized = String(input);
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new Error("Amount cannot be empty");
    }
    if (trimmed.includes("-")) {
      throw new Error("Amount must be positive");
    }
    // Strip leading currency codes / symbols (e.g. "AUD", "US$", "A$", "$", "£", "€") and grouping commas/spaces.
    normalized = trimmed
      .replace(/^(?:[A-Za-z]{1,3}\s*)?[$£€¥]?\s*/, "")
      .replace(/,/g, "")
      .trim();
  } else {
    throw new Error("Unsupported amount type");
  }

  const match = DECIMAL_PATTERN.exec(normalized);
  if (!match) {
    throw new Error(`Invalid currency amount: "${String(input)}"`);
  }

  const wholeStr = match[1] ?? "0";
  const fracStr = (match[2] ?? "").padEnd(2, "0");

  const whole = Number(wholeStr);
  const frac = Number(fracStr);
  const cents = whole * 100 + frac;

  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new Error("Amount must be greater than zero");
  }
  if (cents > MAX_AMOUNT_CENTS) {
    throw new Error("Amount exceeds maximum supported limit");
  }

  return cents;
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

export function formatCents(
  amountCents: number,
  currencyCode = "AUD",
  locale = "en-AU",
): string {
  const value = centsToDecimalNumber(amountCents, "positive");
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}
