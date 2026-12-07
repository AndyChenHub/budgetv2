const DANGEROUS_FORMULA_PREFIX = /^[=+\-@\t\r\n]/;
const COLUMN_LETTER_PATTERN = /^[A-Za-z]{1,3}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const BASE36_PATTERN = /^[0-9a-z]+$/;

const SHEETS_EPOCH_UTC_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

/** Compact Google Sheets Developer Metadata key (1 char to preserve 30k-char/sheet quota). */
export const SHEET_METADATA_TX_KEY = "t";

/** Approximate safe ceiling before recommending `hidden_column` mode on a single tab. */
export const DEVELOPER_METADATA_SAFE_ROW_WARN = 3500;

/**
 * Neutralizes spreadsheet formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * so text remains safe in Sheets and downstream CSV/Excel exports.
 */
export function sanitizeSheetText(raw: string): string {
  const trimmedSpaces = raw.replace(/^ +| +$/g, "");
  if (trimmedSpaces.length === 0) {
    return "";
  }
  if (
    DANGEROUS_FORMULA_PREFIX.test(trimmedSpaces) ||
    DANGEROUS_FORMULA_PREFIX.test(trimmedSpaces.trimStart())
  ) {
    return `'${trimmedSpaces}`;
  }
  return trimmedSpaces;
}

/** Converts an A1 column letter ("A", "D", "AA") into a 0-based index. */
export function columnLetterToIndex(letter: string): number {
  const trimmed = letter.trim();
  if (!COLUMN_LETTER_PATTERN.test(trimmed)) {
    throw new Error(`Invalid sheet column letter: "${letter}"`);
  }
  const upper = trimmed.toUpperCase();
  let index = 0;
  for (let i = 0; i < upper.length; i += 1) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

/** Validates an ISO `YYYY-MM-DD` calendar date string. */
export function isValidIsoDate(dateStr: string): boolean {
  const match = ISO_DATE_PATTERN.exec(dateStr);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/** Converts an ISO `YYYY-MM-DD` date string to Google Sheets epoch serial day number. */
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

/** Encodes a positive monotonic sequence integer into a compact base36 metadata tag. */
export function encodeSyncTag(seq: number): string {
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    throw new Error(`sheet_seq must be a positive safe integer, got ${seq}`);
  }
  return seq.toString(36);
}

/** Decodes a base36 metadata tag back to its positive integer sequence value. */
export function decodeSyncTag(tag: string): number {
  const normalized = tag.trim().toLowerCase();
  if (!BASE36_PATTERN.test(normalized)) {
    throw new Error(`Invalid sync tag: "${tag}"`);
  }
  const value = Number.parseInt(normalized, 36);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid sync tag numeric value: "${tag}"`);
  }
  return value;
}

/** Safely wraps a Google Sheet tab name in single quotes for A1 range notation. */
export function quoteSheetTabName(tabName: string): string {
  const escaped = tabName.replace(/'/g, "''");
  return `'${escaped}'`;
}
