/**
 * Self-contained pure domain helpers for Supabase Edge Functions (Deno deploy
 * uploads only `supabase/functions/`). Behavioral parity with `@budget-app/shared`
 * is verified by automated tests in `tests/edge-functions/`.
 */

const MAX_AMOUNT_CENTS = 99_999_999_99;
const DECIMAL_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;
const DANGEROUS_FORMULA_PREFIX = /^[=+\-@\t\r\n]/;
const COLUMN_LETTER_PATTERN = /^[A-Za-z]{1,3}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
  if (!match) throw new Error("Invalid currency amount");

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
  return DANGEROUS_FORMULA_PREFIX.test(trimmedSpaces) ||
    DANGEROUS_FORMULA_PREFIX.test(trimmedSpaces.trimStart())
    ? `'${trimmedSpaces}`
    : trimmedSpaces;
}

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

/** Validates and normalizes `households.sheet_config` JSONB at runtime. */
export function parseSheetConfig(raw: unknown): SheetConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid sheet_config object");
  }
  const obj = raw as Record<string, unknown>;
  const spreadsheetId =
    typeof obj.spreadsheetId === "string" ? obj.spreadsheetId.trim() : "";
  const tabName = typeof obj.tabName === "string" ? obj.tabName.trim() : "";
  const sheetGid = Number(obj.sheetGid);
  if (!spreadsheetId || spreadsheetId.length > 128) {
    throw new Error("sheet_config.spreadsheetId is invalid");
  }
  if (!tabName || tabName.length > 100) {
    throw new Error("sheet_config.tabName is invalid");
  }
  if (!Number.isSafeInteger(sheetGid) || sheetGid < 0) {
    throw new Error("sheet_config.sheetGid must be a non-negative integer");
  }

  const rawHeader = obj.headerRowCount === undefined ? 1 : Number(obj.headerRowCount);
  if (!Number.isSafeInteger(rawHeader) || rawHeader < 0 || rawHeader > 50) {
    throw new Error("sheet_config.headerRowCount must be 0..50");
  }

  const colsRaw = obj.columns;
  if (!colsRaw || typeof colsRaw !== "object" || Array.isArray(colsRaw)) {
    throw new Error("sheet_config.columns is required");
  }
  const cols = colsRaw as Record<string, unknown>;
  const normCol = (v: unknown, name: string): string => {
    if (typeof v !== "string" || !COLUMN_LETTER_PATTERN.test(v.trim())) {
      throw new Error(`sheet_config.columns.${name} is invalid`);
    }
    return v.trim().toUpperCase();
  };

  const columns = {
    date: normCol(cols.date, "date"),
    transaction: normCol(cols.transaction, "transaction"),
    type: normCol(cols.type, "type"),
    amount: normCol(cols.amount, "amount"),
  };

  const trackingMode =
    obj.trackingMode === "hidden_column" ? "hidden_column" : "developer_metadata";
  const trackingColumn =
    trackingMode === "hidden_column"
      ? normCol(obj.trackingColumn, "trackingColumn")
      : undefined;

  const used = new Set<string>([
    columns.date,
    columns.transaction,
    columns.type,
    columns.amount,
    ...(trackingColumn ? [trackingColumn] : []),
  ]);
  const expectedCount = trackingColumn ? 5 : 4;
  if (used.size !== expectedCount) {
    throw new Error("sheet_config contains duplicate column letters");
  }

  return {
    spreadsheetId,
    sheetGid,
    tabName,
    headerRowCount: rawHeader,
    columns,
    dateMode: obj.dateMode === "iso_string" ? "iso_string" : "serial",
    amountSign: obj.amountSign === "negative" ? "negative" : "positive",
    trackingMode,
    ...(trackingColumn ? { trackingColumn } : {}),
    deleteMode:
      obj.deleteMode === "delete_row" ? "delete_row" : "clear_mapped_cells",
    verifiedLayout: obj.verifiedLayout === true,
  };
}

/** Reads a Request body while enforcing a hard streaming byte ceiling. */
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
