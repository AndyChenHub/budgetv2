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

export const SHEET_METADATA_TX_KEY = "t";
export const DEVELOPER_METADATA_SAFE_ROW_WARN = 3500;

export interface SheetTabDescriptor {
  sheetId: number;
  title: string;
  rowCount: number;
  index?: number;
}

export interface MonthlyTabTemplateSelection {
  sourceTab: SheetTabDescriptor;
  insertSheetIndex: number;
  reason: "member_template" | "member_latest_prior" | "member_earliest" | "generic_template";
}

export interface SheetConfig {
  spreadsheetId: string;
  tabRoutingMode: "monthly_member" | "fixed";
  sheetGid: number;
  tabName: string;
  headerRowCount: number;
  headerMarker: string;
  footerMarker: string;
  autoInsertAboveTotal: boolean;
  /** When true (default), automatically duplicates a template or prior month tab on a new month. */
  autoCreateMonthlyTab?: boolean;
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

export interface BoundedTableOptions {
  headerMarker?: string;
  footerMarker?: string;
  dateColOffset?: number;
  dataColOffsets?: ReadonlyArray<number>;
  fallbackHeaderRowCount?: number;
  autoInsertAboveTotal?: boolean;
}

export interface BoundedTableSlot {
  headerRowIndex: number;
  totalRowIndex: number | null;
  targetRowIndex: number;
  insertRowAt: number | null;
}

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
      if (!allowNegative) throw new Error("Amount must be a finite positive number");
      isNegative = true;
      normalized = String(Math.abs(input));
    } else {
      normalized = String(input);
    }
  } else if (typeof input === "string") {
    let working = input.trim();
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
    normalized = working.replace(/,/g, "").trim();
  } else {
    throw new Error("Unsupported amount type");
  }

  const match = DECIMAL_PATTERN.exec(normalized);
  if (!match) throw new Error("Invalid currency amount");

  const whole = Number(match[1] ?? "0");
  const frac = Number((match[2] ?? "").padEnd(2, "0"));
  const absCents = whole * 100 + frac;
  if (!Number.isSafeInteger(absCents) || absCents <= 0 || absCents > MAX_AMOUNT_CENTS) {
    throw new Error("Amount out of supported range");
  }
  return isNegative ? -absCents : absCents;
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

  const tabRoutingMode: "monthly_member" | "fixed" =
    obj.tabRoutingMode === "fixed" ? "fixed" : "monthly_member";

  const defaultHeaderCount = tabRoutingMode === "monthly_member" ? 37 : 1;
  const rawHeader =
    obj.headerRowCount === undefined
      ? defaultHeaderCount
      : Number(obj.headerRowCount);
  if (!Number.isSafeInteger(rawHeader) || rawHeader < 0 || rawHeader > 200) {
    throw new Error("sheet_config.headerRowCount must be 0..200");
  }

  const headerMarker =
    typeof obj.headerMarker === "string"
      ? obj.headerMarker.trim().slice(0, 40)
      : tabRoutingMode === "monthly_member"
        ? "DATE"
        : "";
  const footerMarker =
    typeof obj.footerMarker === "string"
      ? obj.footerMarker.trim().slice(0, 40)
      : tabRoutingMode === "monthly_member"
        ? "Total"
        : "";
  const autoInsertAboveTotal =
    typeof obj.autoInsertAboveTotal === "boolean"
      ? obj.autoInsertAboveTotal
      : true;
  const autoCreateMonthlyTab =
    typeof obj.autoCreateMonthlyTab === "boolean"
      ? obj.autoCreateMonthlyTab
      : true;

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
    tabRoutingMode,
    sheetGid,
    tabName,
    headerRowCount: rawHeader,
    headerMarker,
    footerMarker,
    autoInsertAboveTotal,
    autoCreateMonthlyTab,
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
  monthKey: string;
  year: number;
  month: number;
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

function buildValidIso(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const candidate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidIsoDate(candidate) ? candidate : null;
}

/**
 * Parses a Google Sheets date cell (`SERIAL_NUMBER`, ISO `YYYY-MM-DD`, AU
 * `D/M/YYYY` or `D/M`, or `D Mmm [YY]`). Falls back to the 1st of the tab's month.
 */
export function parseSheetDateCell(
  raw: unknown,
  fallbackYear: number,
  fallbackMonth: number,
): string {
  const fallback = `${fallbackYear}-${String(fallbackMonth).padStart(2, "0")}-01`;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 36526 && raw <= 73050) {
      return sheetsSerialToDate(raw);
    }
    return fallback;
  }
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fallback;

  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (num >= 36526 && num <= 73050) {
      return sheetsSerialToDate(num);
    }
  }

  const isoLead = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoLead) {
    const valid = buildValidIso(Number(isoLead[1]), Number(isoLead[2]), Number(isoLead[3]));
    if (valid) return valid;
  }

  const slashFull = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(trimmed);
  if (slashFull) {
    const a = Number(slashFull[1]);
    const b = Number(slashFull[2]);
    const yrRaw = slashFull[3]!;
    const yr = yrRaw.length === 2 ? 2000 + Number(yrRaw) : Number(yrRaw);
    // Prefer AU D/M/YYYY; swap if user typed US M/D/YYYY (b > 12).
    const iso = b > 12 && a <= 12 ? buildValidIso(yr, a, b) : buildValidIso(yr, b, a);
    if (iso) return iso;
  }

  const slashShort = /^(\d{1,2})[/-](\d{1,2})$/.exec(trimmed);
  if (slashShort) {
    const a = Number(slashShort[1]);
    const b = Number(slashShort[2]);
    const iso =
      b > 12 && a <= 12
        ? buildValidIso(fallbackYear, a, b)
        : buildValidIso(fallbackYear, b, a);
    if (iso) return iso;
  }

  const dayMon =
    /^(\d{1,2})[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec)[a-z]*(?:[\s,-]+(\d{2}|\d{4}))?$/i.exec(
      trimmed,
    );
  if (dayMon) {
    const day = Number(dayMon[1]);
    const mon = MONTH_NAME_MAP[dayMon[2]!.toLowerCase()] ?? 0;
    const yrRaw = dayMon[3];
    const yr = yrRaw
      ? yrRaw.length === 2
        ? 2000 + Number(yrRaw)
        : Number(yrRaw)
      : fallbackYear;
    const iso = buildValidIso(yr, mon, day);
    if (iso) return iso;
  }

  return fallback;
}

/** Parses an unformatted or formatted Google Sheets currency cell into signed integer cents (or null if empty/zero/invalid). */
export function parseSheetAmountToCents(
  raw: unknown,
  amountSign: "positive" | "negative" = "positive",
): number | null {
  let cents: number | null = null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const rounded = Math.round(raw * 100);
    if (!Number.isSafeInteger(rounded) || rounded === 0 || Math.abs(rounded) > MAX_AMOUNT_CENTS) {
      return null;
    }
    cents = rounded;
  } else if (typeof raw === "string") {
    let working = raw.trim();
    if (working.length === 0 || working === "-" || working === "$-" || working === "$0" || working === "$0.00") {
      return null;
    }
    // Support accounting negatives like "($15.00)" or "(15.00)".
    const acctMatch = /^\((.+)\)$/.exec(working);
    let acctNeg = false;
    if (acctMatch) {
      acctNeg = true;
      working = acctMatch[1]!.trim();
    }
    try {
      const parsed = parseCurrencyToCents(working, { allowNegative: true });
      cents = acctNeg ? -Math.abs(parsed) : parsed;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  return amountSign === "negative" ? -cents : cents;
}

export interface ExtractedSheetRow {
  rowIndex: number; // 0-based
  txDate: string; // YYYY-MM-DD
  description: string;
  categoryType: string;
  amountCents: number;
}

export interface ExtractBoundedRowsOptions {
  headerMarker?: string;
  footerMarker?: string;
  dateOffset: number;
  txOffset: number;
  typeOffset: number;
  amountOffset: number;
  fallbackHeaderRowCount?: number;
  fallbackYear: number;
  fallbackMonth: number;
  amountSign?: "positive" | "negative";
  categories?: ReadonlyArray<string>;
  skipRowIndices?: ReadonlySet<number>;
}

export interface ExtractBoundedRowsResult {
  foundHeader: boolean;
  headerRowIndex: number;
  totalRowIndex: number | null;
  rows: ExtractedSheetRow[];
  skippedAppTagged: number;
}

/**
 * Extracts non-empty, non-zero transaction rows strictly between `headerMarker`
 * (`DATE`) and `footerMarker` (`Total`), skipping app-tagged rows owned by Postgres.
 */
export function extractBoundedTableRows(
  rawRows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: ExtractBoundedRowsOptions,
): ExtractBoundedRowsResult {
  const headerMarker = options.headerMarker?.trim().toLowerCase() ?? "";
  const footerMarker = options.footerMarker?.trim().toLowerCase() ?? "";

  let headerRowIndex = (options.fallbackHeaderRowCount ?? 1) - 1;
  if (headerMarker.length > 0) {
    let found = -1;
    for (let i = 0; i < rawRows.length; i += 1) {
      const cell = String(rawRows[i]?.[options.dateOffset] ?? "").trim().toLowerCase();
      if (cell === headerMarker) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      return {
        foundHeader: false,
        headerRowIndex: -1,
        totalRowIndex: null,
        rows: [],
        skippedAppTagged: 0,
      };
    }
    headerRowIndex = found;
  }

  let totalRowIndex: number | null = null;
  if (footerMarker.length > 0) {
    for (let i = headerRowIndex + 1; i < rawRows.length; i += 1) {
      const cell = String(rawRows[i]?.[options.dateOffset] ?? "").trim().toLowerCase();
      if (cell === footerMarker) {
        totalRowIndex = i;
        break;
      }
    }
  }

  const catLookup = new Map<string, string>();
  for (const cat of options.categories ?? []) {
    const clean = cat.trim();
    if (clean.length > 0) {
      catLookup.set(clean.toLowerCase(), clean);
    }
  }

  const scanEnd = totalRowIndex !== null ? totalRowIndex : rawRows.length;
  const extracted: ExtractedSheetRow[] = [];
  let skippedAppTagged = 0;

  for (let i = headerRowIndex + 1; i < scanEnd; i += 1) {
    if (options.skipRowIndices?.has(i)) {
      skippedAppTagged += 1;
      continue;
    }
    const row = rawRows[i];
    if (!row || row.length === 0) continue;

    const amountCents = parseSheetAmountToCents(
      row[options.amountOffset],
      options.amountSign ?? "positive",
    );
    if (amountCents === null) continue;

    const rawCat = String(row[options.typeOffset] ?? "")
      .replace(/[\r\n]+/g, " ")
      .trim();
    const categoryType =
      rawCat.length === 0
        ? "UNCATEGORISED"
        : (catLookup.get(rawCat.toLowerCase()) ?? rawCat.toUpperCase()).slice(0, 80);

    const rawDesc = String(row[options.txOffset] ?? "")
      .replace(/[\r\n]+/g, " ")
      .trim();
    const description = (rawDesc.length > 0 ? rawDesc : categoryType).slice(0, 200);

    const txDate = parseSheetDateCell(
      row[options.dateOffset],
      options.fallbackYear,
      options.fallbackMonth,
    );

    extracted.push({
      rowIndex: i,
      txDate,
      description,
      categoryType,
      amountCents,
    });
  }

  return {
    foundHeader: true,
    headerRowIndex,
    totalRowIndex,
    rows: extracted,
    skippedAppTagged,
  };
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

export function normalizeTabTitle(title: string): string {
  return title.replace(/\s+/g, "").toLowerCase();
}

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

export function resolveMonthlySheetTab(
  tabs: ReadonlyArray<SheetTabDescriptor>,
  txDate: string,
  memberSheetCode: string,
): SheetTabDescriptor | null {
  const canonical = formatCanonicalMonthTab(txDate, memberSheetCode);
  const targetNorm = normalizeTabTitle(canonical);
  return tabs.find((t) => normalizeTabTitle(t.title) === targetNorm) ?? null;
}

export function selectMonthlyTabTemplate(
  tabs: ReadonlyArray<SheetTabDescriptor>,
  txDate: string,
  memberSheetCode: string,
): MonthlyTabTemplateSelection | null {
  if (!isValidIsoDate(txDate)) {
    throw new Error(`Invalid ISO calendar date: "${txDate}"`);
  }
  const codeNorm = normalizeTabTitle(memberSheetCode);
  if (codeNorm.length === 0) {
    throw new Error("memberSheetCode is required for monthly tab routing");
  }
  const targetMonthKey = txDate.slice(0, 7);

  const tabPos = (tab: SheetTabDescriptor, fallbackIdx: number): number =>
    typeof tab.index === "number" && Number.isSafeInteger(tab.index) && tab.index >= 0
      ? tab.index
      : fallbackIdx;

  const memberMonthly: Array<{ tab: SheetTabDescriptor; pos: number; monthKey: string }> = [];
  let memberTemplate: { tab: SheetTabDescriptor; pos: number } | null = null;
  let genericTemplate: { tab: SheetTabDescriptor; pos: number } | null = null;

  for (let i = 0; i < tabs.length; i += 1) {
    const tab = tabs[i]!;
    const pos = tabPos(tab, i);
    const norm = normalizeTabTitle(tab.title);

    if (
      !memberTemplate &&
      (norm === `template${codeNorm}` ||
        norm === `${codeNorm}template` ||
        norm === `monthlytemplate${codeNorm}`)
    ) {
      memberTemplate = { tab, pos };
      continue;
    }

    if (!genericTemplate && (norm === "monthlytemplate" || norm === "template")) {
      genericTemplate = { tab, pos };
      continue;
    }

    const parsed = parseMonthlyTabTitle(tab.title);
    if (parsed && parsed.sheetCodeNorm === codeNorm) {
      memberMonthly.push({ tab, pos, monthKey: parsed.monthKey });
    }
  }

  memberMonthly.sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  const prior = memberMonthly.filter((m) => m.monthKey < targetMonthKey);
  const later = memberMonthly.filter((m) => m.monthKey > targetMonthKey);
  const latestPrior = prior.length > 0 ? prior[prior.length - 1]! : null;
  const earliestLater = later.length > 0 ? later[0]! : null;

  let insertSheetIndex: number;
  if (latestPrior) {
    insertSheetIndex = latestPrior.pos + 1;
  } else if (earliestLater) {
    insertSheetIndex = earliestLater.pos;
  } else if (memberTemplate) {
    insertSheetIndex = memberTemplate.pos;
  } else if (genericTemplate) {
    insertSheetIndex = genericTemplate.pos;
  } else {
    insertSheetIndex = tabs.length;
  }

  if (memberTemplate) {
    return { sourceTab: memberTemplate.tab, insertSheetIndex, reason: "member_template" };
  }
  if (latestPrior) {
    return { sourceTab: latestPrior.tab, insertSheetIndex, reason: "member_latest_prior" };
  }
  if (earliestLater) {
    return { sourceTab: earliestLater.tab, insertSheetIndex, reason: "member_earliest" };
  }
  if (genericTemplate) {
    return { sourceTab: genericTemplate.tab, insertSheetIndex, reason: "generic_template" };
  }
  return null;
}

export function findOccupiedBoundedTableRows(
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: BoundedTableOptions = {},
): number[] {
  const dateOffset = options.dateColOffset ?? 0;
  const headerMarker = options.headerMarker?.trim().toLowerCase() ?? "";
  const footerMarker = options.footerMarker?.trim().toLowerCase() ?? "";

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
        `Header marker "${options.headerMarker}" not found in duplicated tab`,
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
  const occupied: number[] = [];
  for (let i = headerRowIndex + 1; i < scanEnd; i += 1) {
    const row = rows[i] ?? [];
    const cells = options.dataColOffsets
      ? options.dataColOffsets.map((offset) => row[offset])
      : row;
    const hasValue = cells.some(
      (cell) => cell !== undefined && cell !== null && String(cell).trim() !== "",
    );
    if (hasValue) {
      occupied.push(i);
    }
  }
  return occupied;
}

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
      insertRowAt = targetRowIndex;
    }
  }

  return { headerRowIndex, totalRowIndex, targetRowIndex, insertRowAt };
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
