/**
 * Self-contained pure domain helpers for Supabase Edge Functions (Deno deploy
 * uploads only `supabase/functions/`). Behavioral parity with `@budget-app/shared`
 * is verified by automated tests in `tests/edge-functions/`.
 */

const MAX_AMOUNT_CENTS = 99_999_999_99;
const DECIMAL_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;
const DANGEROUS_FORMULA_PREFIX = /^[=+\-@\t\r]/;
const COLUMN_LETTER_PATTERN = /^[A-Za-z]{1,3}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHEETS_EPOCH_UTC_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

export const SHEET_METADATA_TX_KEY = "t";
export const DEVELOPER_METADATA_SAFE_ROW_WARN = 3500;

export interface SheetConfig {
  spreadsheetId: string;
  sheetGid: number;
  tabName: string;
  headerRowCount: number;
  columns: {
    date: string;
    transaction: string;
    type: string;
    amount: string;
  };
  dateMode: "serial" | "iso_string";
  amountSign: "positive" | "negative";
  trackingMode: "developer_metadata" | "hidden_column";
  trackingColumn?: string;
  deleteMode: "clear_mapped_cells" | "delete_row";
  verifiedLayout: boolean;
}

export function parseCurrencyToCents(input: string | number): number {
  let normalized: string;
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input <= 0) {
      throw new Error("Amount must be a finite positive number");
    }
    normalized = String(input);
  } else if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.length === 0) throw new Error("Amount cannot be empty");
    if (trimmed.includes("-")) throw new Error("Amount must be positive");
    normalized = trimmed
      .replace(/^(?:[A-Za-z]{1,3}\s*)?[$£€¥]?\s*/, "")
      .replace(/,/g, "")
      .trim();
  } else {
    throw new Error("Unsupported amount type");
  }

  const match = DECIMAL_PATTERN.exec(normalized);
  if (!match) throw new Error(`Invalid currency amount: "${String(input)}"`);

  const whole = Number(match[1] ?? "0");
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
    throw new Error("Amount out of supported range");
  }
  return cents;
}

export function centsToDecimalNumber(
  amountCents: number,
  sign: "positive" | "negative" = "positive",
): number {
  if (!Number.isSafeInteger(amountCents)) {
    throw new Error("amountCents must be a safe integer");
  }
  const absCents = Math.abs(amountCents);
  const whole = Math.floor(absCents / 100);
  const frac = String(absCents % 100).padStart(2, "0");
  const numeric = Number(`${whole}.${frac}`);
  const neg = sign === "negative" ? amountCents > 0 : amountCents < 0;
  return neg ? -numeric : numeric;
}

export function sanitizeSheetText(raw: string): string {
  const trimmedSpaces = raw.replace(/^ +| +$/g, "");
  if (trimmedSpaces.length === 0) return "";
  return DANGEROUS_FORMULA_PREFIX.test(trimmedSpaces)
    ? `'${trimmedSpaces}`
    : trimmedSpaces;
}

export function columnLetterToIndex(letter: string): number {
  const trimmed = letter.trim();
  if (!COLUMN_LETTER_PATTERN.test(trimmed)) {
    throw new Error(`Invalid column letter: "${letter}"`);
  }
  const upper = trimmed.toUpperCase();
  let index = 0;
  for (let i = 0; i < upper.length; i += 1) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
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

export function dateToSheetsSerial(dateStr: string): number {
  if (!isValidIsoDate(dateStr)) {
    throw new Error(`Invalid ISO calendar date: "${dateStr}"`);
  }
  const match = ISO_DATE_PATTERN.exec(dateStr)!;
  const utcMs = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return Math.round((utcMs - SHEETS_EPOCH_UTC_MS) / MS_PER_DAY);
}

export function encodeSyncTag(seq: number): string {
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new Error(`sheet_seq must be a positive safe integer, got ${seq}`);
  }
  return seq.toString(36);
}

export function quoteSheetTabName(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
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
