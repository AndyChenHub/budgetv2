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

/** Converts a Google Sheets epoch serial day number to an ISO `YYYY-MM-DD` string. */
export function sheetsSerialToDate(serial: number): string {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) {
    throw new Error(`Invalid Google Sheets date serial: ${serial}`);
  }
  const days = Math.floor(serial);
  const dt = new Date(SHEETS_EPOCH_UTC_MS + days * MS_PER_DAY);
  const yyyy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export interface ParsedMonthlyTab {
  monthKey: string; // YYYY-MM
  year: number;
  month: number; // 1..12
  sheetCodeNorm: string;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MONTHLY_TAB_PATTERN =
  /^(jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec)(\d{4}|\d{2})([a-z0-9]+)$/;

/**
 * Parses a monthly per-member tab title like `"Jan26 AQ"`, `"Dec26AC"`, or
 * `"Sep2026 AC"` into its canonical year/month and normalized member sheet code.
 * Returns `null` for non-monthly tabs (`SUMMARY`, `template AQ`, dividers, etc.).
 */
export function parseMonthlyTabTitle(title: string): ParsedMonthlyTab | null {
  const norm = normalizeTabTitle(title);
  const match = MONTHLY_TAB_PATTERN.exec(norm);
  if (!match) return null;
  const month = MONTH_NAME_MAP[match[1]!];
  if (!month) return null;
  const rawYear = match[2]!;
  const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
  if (year < 2000 || year > 2099) return null;
  return {
    monthKey: `${year}-${String(month).padStart(2, "0")}`,
    year,
    month,
    sheetCodeNorm: match[3]!,
  };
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

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface SheetTabDescriptor {
  sheetId: number;
  title: string;
  rowCount: number;
}

/** Normalizes a spreadsheet tab title by removing all whitespace and lowercasing. */
export function normalizeTabTitle(title: string): string {
  return title.replace(/\s+/g, "").toLowerCase();
}

/** Formats canonical monthly member tab name, e.g. `("2026-12-08", "AQ") -> "Dec26 AQ"`. */
export function formatCanonicalMonthTab(
  txDate: string,
  memberSheetCode: string,
): string {
  if (!isValidIsoDate(txDate)) {
    throw new Error(`Invalid ISO calendar date: "${txDate}"`);
  }
  const code = memberSheetCode.trim();
  if (code.length === 0) {
    throw new Error("memberSheetCode is required for monthly tab routing");
  }
  const match = ISO_DATE_PATTERN.exec(txDate)!;
  const yy = match[1]!.slice(-2);
  const monthIdx = Number(match[2]) - 1;
  return `${SHORT_MONTHS[monthIdx]!}${yy} ${code}`;
}

/**
 * Resolves a member's monthly tab with whitespace- and case-insensitive matching
 * so both `"Jul26 AC"` and `"Dec26AC"` match `"AC"` automatically.
 */
export function resolveMonthlySheetTab(
  tabs: ReadonlyArray<SheetTabDescriptor>,
  txDate: string,
  memberSheetCode: string,
): SheetTabDescriptor | null {
  const canonical = formatCanonicalMonthTab(txDate, memberSheetCode);
  const targetNorm = normalizeTabTitle(canonical);
  return tabs.find((t) => normalizeTabTitle(t.title) === targetNorm) ?? null;
}

export interface BoundedTableOptions {
  headerMarker?: string;
  footerMarker?: string;
  /** Column index of Date inside each sliced row (default 0). */
  dateColOffset?: number;
  /** Column indices inspected to determine whether a row is occupied. */
  dataColOffsets?: ReadonlyArray<number>;
  /** Fallback 1-based header row count when headerMarker is omitted. */
  fallbackHeaderRowCount?: number;
  /** Keep a 1-row blank buffer above footerMarker so SUM ranges expand safely. */
  autoInsertAboveTotal?: boolean;
}

export interface BoundedTableSlot {
  headerRowIndex: number;
  totalRowIndex: number | null;
  targetRowIndex: number;
  /** 0-based row index where `insertDimension` (length 1) should run before writing, or null. */
  insertRowAt: number | null;
}

/**
 * Dynamically locates the transaction table header (`DATE`) and optional footer
 * (`Total`) inside a monthly sheet's column slice (`J:M`), returning the next
 * append row strictly above `Total` and whether a row should be inserted inside
 * the `SUM` range first.
 */
export function locateBoundedTableSlot(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: BoundedTableOptions = {},
): BoundedTableSlot {
  const dateOffset = options.dateColOffset ?? 0;
  const headerMarker = options.headerMarker?.trim().toLowerCase() ?? "";
  const footerMarker = options.footerMarker?.trim().toLowerCase() ?? "";
  const autoInsert = options.autoInsertAboveTotal !== false;

  let headerRowIndex = (options.fallbackHeaderRowCount ?? 1) - 1;
  if (headerMarker.length > 0) {
    let foundHeader = -1;
    for (let i = 0; i < rows.length; i += 1) {
      const cell = String(rows[i]?.[dateOffset] ?? "").trim().toLowerCase();
      if (cell === headerMarker) {
        foundHeader = i;
        break;
      }
    }
    if (foundHeader === -1) {
      throw new Error(
        `Header marker "${options.headerMarker}" not found in mapped Date column`,
      );
    }
    headerRowIndex = foundHeader;
  }

  let totalRowIndex: number | null = null;
  if (footerMarker.length > 0) {
    for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
      const cell = String(rows[i]?.[dateOffset] ?? "").trim().toLowerCase();
      if (cell === footerMarker) {
        totalRowIndex = i;
        break;
      }
    }
  }

  const scanEnd = totalRowIndex !== null ? totalRowIndex : rows.length;
  let lastOccupied = headerRowIndex;
  for (let i = headerRowIndex + 1; i < scanEnd; i += 1) {
    const row = rows[i] ?? [];
    const cells = options.dataColOffsets
      ? options.dataColOffsets.map((offset) => row[offset])
      : row;
    const hasValue = cells.some(
      (cell) => cell !== undefined && cell !== null && String(cell).trim() !== "",
    );
    if (hasValue) {
      lastOccupied = i;
    }
  }

  const targetRowIndex = lastOccupied + 1;
  let insertRowAt: number | null = null;

  if (totalRowIndex !== null) {
    if (targetRowIndex >= totalRowIndex) {
      if (!autoInsert) {
        throw new Error(
          `Transaction table above "${options.footerMarker}" row is full`,
        );
      }
      insertRowAt = totalRowIndex;
    } else if (
      autoInsert &&
      targetRowIndex === totalRowIndex - 1 &&
      totalRowIndex - headerRowIndex >= 3
    ) {
      // Keep a 1-row blank buffer inside SUM(...) range so Google Sheets always expands formulas.
      insertRowAt = targetRowIndex;
    }
  }

  return {
    headerRowIndex,
    totalRowIndex,
    targetRowIndex,
    insertRowAt,
  };
}
