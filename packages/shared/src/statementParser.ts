import { isValidIsoDate } from "./date";
import { normalizeMerchant } from "./dedupe";
import { MAX_AMOUNT_CENTS } from "./schemas";

export type StatementFormat = "csv" | "tsv" | "ofx" | "qif" | "text";
export type StatementDateOrder = "dmy" | "mdy";
export type StatementDateOrderOption = "auto" | StatementDateOrder;
/**
 * How single signed amount columns map onto Budget App's convention
 * (`amountCents > 0` = expense, `amountCents < 0` = credit/refund):
 * - `"debit_negative"`: `-14.50` is an expense (most checking/debit accounts & OFX).
 * - `"debit_positive"`: `+14.50` is an expense (common on credit-card CSV exports).
 */
export type StatementSignMode = "debit_negative" | "debit_positive";
export type StatementSignModeOption = "auto" | StatementSignMode;

export interface ParsedStatementRow {
  /** Stable per-parse client ID for preview list rendering & selection. */
  id: string;
  /** Calendar date extracted directly from the bank statement (`YYYY-MM-DD`). */
  txDate: string;
  /** Cleaned merchant / description capped at 200 characters. */
  description: string;
  /** Raw unmodified statement descriptor capped at 200 characters (for dedupe). */
  merchantRaw: string;
  /** Non-zero integer minor units (`> 0` expense, `< 0` credit/refund/inflow). */
  amountCents: number;
  /** Optional masked card/account label extracted from statement metadata (e.g. OFX ACCTID). */
  cardLabel: string | null;
  /** 1-based index among rows sharing identical `(txDate, amountCents, normalized description)`. */
  occurrenceIndex: number;
}

export interface ParseStatementOptions {
  /** Original file name (used only as a format hint; never stored). */
  fileName?: string | null;
  /** Explicit format hint (`"text"` for extracted PDF positioned lines). */
  formatHint?: StatementFormat;
  /** Override numeric `XX/YY` date interpretation; defaults to `"auto"`. */
  dateOrder?: StatementDateOrderOption;
  /** Default date order when every numeric date in the file is ambiguous (`<= 12`). */
  defaultDateOrder?: StatementDateOrder;
  /** Override single-column sign polarity; defaults to `"auto"`. */
  signMode?: StatementSignModeOption;
  /** Negates every resolved transaction amount after detection (useful to flip expenses and credits). */
  invertSigns?: boolean;
  /** Reference `YYYY-MM-DD` local date used only when a PDF omits years entirely. */
  referenceDateIso?: string;
}

export interface ParseStatementResult {
  format: StatementFormat;
  rows: ParsedStatementRow[];
  detectedDateOrder: StatementDateOrder;
  dateOrderAmbiguous: boolean;
  detectedSignMode: StatementSignMode;
  signModeUsedForSingleColumn: boolean;
  detectedAccountLabel: string | null;
  skippedBoilerplateCount: number;
  skippedStatusCount: number;
  skippedUnparsedCount: number;
  warnings: string[];
}

interface ParsedAmountToken {
  absCents: number;
  sign: 1 | -1;
  hasExplicitSign: boolean;
  explicitKind: "debit" | "credit" | null;
}

interface DatePeriodHint {
  startIso: string | null;
  endIso: string | null;
  referenceYear: number;
  referenceMonth: number;
}

interface IntermediateRow {
  txDate: string;
  description: string;
  merchantRaw: string;
  /** Resolved directly when debit/credit columns, DR/CR markers, or balance deltas decide polarity. */
  resolvedAmountCents: number | null;
  /** Raw signed magnitude from a single amount column (positive or negative as printed). */
  rawSignedCents: number | null;
  /** Optional running balance in integer cents printed on the same row. */
  balanceCents: number | null;
  cardLabel: string | null;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_WORD =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const ISO_DATE_CELL = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
const COMPACT_ISO_DATE = /^(\d{4})(\d{2})(\d{2})(?:\d{4,6})?(?:\.\d+)?(?:\[[^\]]+\])?$/;
const NUMERIC_DATE_CELL = /^(\d{1,2})[/.-](\d{1,2})[/.'-](\d{2}|\d{4})(?:[T\s]\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)?$/i;
const DAY_MONTH_YEAR_CELL = new RegExp(
  `^(\\d{1,2})(?:st|nd|rd|th)?[\\s/.-]+(${MONTH_WORD})\\.?(?:[\\s/,.-]+(\\d{2}|\\d{4}))?$`,
  "i",
);
const MONTH_DAY_YEAR_CELL = new RegExp(
  `^(${MONTH_WORD})\\.?[\\s/.-]+(\\d{1,2})(?:st|nd|rd|th)?(?:[\\s,./-]+(\\d{2}|\\d{4}))?$`,
  "i",
);
const YEAR_MONTH_DAY_WORD_CELL = new RegExp(
  `^(\\d{4})[\\s/.-]+(${MONTH_WORD})\\.?[\\s/.-]+(\\d{1,2})(?:st|nd|rd|th)?$`,
  "i",
);
const SHORT_NUMERIC_DATE_CELL = /^(\d{1,2})[/.-](\d{1,2})$/;

const BOILERPLATE_DESC_PATTERN =
  /^(?:opening|closing|beginning|ending|starting|start|end|previous|prior|new|statement|current|ledger|available|running|brought\s+forward|carried\s+forward)\s+(?:account\s+)?balance\b|^balance\s+(?:brought|carried)\s+forward\b|^balance\s+[bc]\s*\/\s*f\b|^(?:brought|carried)\s+forward\b|^(?:total|sub-?total|page\s+total|statement\s+total|monthly\s+total|grand\s+total)(?:\s+(?:debits?|credits?|withdrawals?|deposits?|charges?|payments?|spend(?:ing)?|fees?|amount|transactions?))?$/i;

const SKIP_STATUS_PATTERN =
  /^(?:declined|failed|fail|cancelled|canceled|void|voided|rejected|expired|unsuccessful|error|aborted|reverted|reversed|returned|bounced|chargeback)$/i;

const CREDIT_HINT_PATTERN =
  /\b(?:salary|payroll|wages|direct\s+credit|payment\s+received|payment\s*-\s*thank\s+you|thank\s+you|bpay\s+payment\s+received|refund|reimbursement|cashback|interest\s+(?:paid|credit|earned)|dividend|deposit|credit\s+adjustment|reversal|transfer\s+from)\b/i;

const DEBIT_INDICATOR_PATTERN =
  /^(?:dr|d|debit|deb|out|outflow|wd|withdrawal|charge|expense|paid\s+out|-)$/i;
const CREDIT_INDICATOR_PATTERN =
  /^(?:cr|c|credit|cred|in|inflow|dep|deposit|refund|income|paid\s+in|\+)$/i;

const EXPLICIT_INDICATOR_HEADER_RE =
  /\b(?:dr|cr|debit|credit|direction|indicator|sign)\b|^d\/c$/i;

function balanceTokenToSignedCents(tok: ParsedAmountToken): number {
  if (tok.explicitKind === "debit") return -tok.absCents;
  if (tok.explicitKind === "credit") return tok.absCents;
  return tok.sign * tok.absCents;
}

const PDF_NOISE_LINE_PATTERN =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|continued\s+(?:from|on)\b|statement\s+(?:period|date|number|no\.?|summary)\b|account\s+(?:name|number|no\.?|summary|type|holder)\b|bsb\b|abn\b|acn\b|afsl\b|iban\b|bic\b|swift\b|important\s+information\b|please\s+check\s+(?:this|your)\s+statement\b|if\s+you\s+have\s+any\s+questions\b|transactions?\s+continued\b|date\s+(?:transaction|description|details|particulars|narrative)\b|enquiries\b|customer\s+service\b|www\.|https?:\/\/)/i;

const HEADER_SYNONYMS = {
  datePrimary: [
    "transaction date",
    "tx date",
    "trans date",
    "trans. date",
    "date of transaction",
    "purchase date",
    "date and time",
    "date/time",
    "datetime",
    "timestamp",
    "created date",
    "started date",
    "completed date",
    "date",
    "buchungstag",
    "datum",
    "fecha",
    "data",
    "time",
  ],
  dateSecondary: [
    "posting date",
    "posted date",
    "post date",
    "processed date",
    "effective date",
    "settlement date",
    "booking date",
    "booked date",
    "value date",
    "cleared date",
    "wertstellung",
    "valuta",
  ],
  description: [
    "description",
    "transaction description",
    "transaction details",
    "details",
    "narrative",
    "narration",
    "particulars",
    "merchant",
    "merchant name",
    "payee",
    "counterparty",
    "counter party",
    "name",
    "memo",
    "summary",
    "title",
    "activity",
    "reference",
    "remarks",
    "note",
    "notes",
    "transaction",
    "bezeichnung",
    "verwendungszweck",
    "buchungstext",
    "concepto",
    "libelle",
    "intitule",
    "operation",
    "descrizione",
    "descricao",
  ],
  debit: [
    "debit",
    "debits",
    "debit amount",
    "withdrawal",
    "withdrawals",
    "money out",
    "paid out",
    "outflow",
    "out",
    "charge",
    "charges",
    "spent",
    "expense",
    "expenses",
    "dr",
    "dr amount",
    "amount debited",
    "debits ($)",
    "addebiti",
    "debito",
    "ausgaben",
    "soll",
  ],
  credit: [
    "credit",
    "credits",
    "credit amount",
    "deposit",
    "deposits",
    "money in",
    "paid in",
    "inflow",
    "in",
    "refund",
    "refunds",
    "cr",
    "cr amount",
    "amount credited",
    "credits ($)",
    "accrediti",
    "credito",
    "einnahmen",
    "haben",
  ],
  amount: [
    "amount",
    "transaction amount",
    "net amount",
    "value",
    "total",
    "total amount",
    "aud",
    "usd",
    "eur",
    "gbp",
    "nzd",
    "cad",
    "betrag",
    "importe",
    "importo",
    "montant",
    "valor",
    "bedrag",
  ],
  indicator: [
    "dr/cr",
    "cr/dr",
    "debit/credit",
    "credit/debit",
    "d/c",
    "direction",
    "indicator",
    "sign",
    "type",
    "transaction type",
  ],
  balance: [
    "balance",
    "running balance",
    "closing balance",
    "available balance",
    "account balance",
    "ledger balance",
    "bal",
    "saldo",
    "solde",
  ],
  status: ["status", "state", "transaction status"],
  card: ["card", "card number", "card no", "account", "account number"],
} as const;

export function defaultDateOrderForCurrency(
  currencyCode?: string | null,
): StatementDateOrder {
  const code = (currencyCode ?? "AUD").trim().toUpperCase();
  if (code === "USD" || code === "PHP") return "mdy";
  return "dmy";
}

function normalizeHeaderCell(raw: string): string {
  return raw
    .replace(/\uFEFF/g, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[$£€¥]/g, " ")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandTwoDigitYear(rawYear: number): number {
  if (rawYear >= 100) return rawYear;
  return rawYear <= 69 ? 2000 + rawYear : 1900 + rawYear;
}

function formatIsoParts(year: number, month: number, day: number): string | null {
  if (
    !Number.isSafeInteger(year) ||
    !Number.isSafeInteger(month) ||
    !Number.isSafeInteger(day) ||
    year < 1970 ||
    year > 2100
  ) {
    return null;
  }
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

function resolveYearForMonthDay(
  month: number,
  day: number,
  period: DatePeriodHint,
): string | null {
  if (period.startIso && period.endIso) {
    const startYear = Number(period.startIso.slice(0, 4));
    const endYear = Number(period.endIso.slice(0, 4));
    for (let y = startYear; y <= endYear; y += 1) {
      const candidate = formatIsoParts(y, month, day);
      if (
        candidate &&
        candidate >= period.startIso &&
        candidate <= period.endIso
      ) {
        return candidate;
      }
    }
    // Allow a small settlement spillover near statement boundaries (±14 days).
    const candidates = [endYear, startYear, startYear - 1, endYear + 1]
      .map((y) => formatIsoParts(y, month, day))
      .filter((c): c is string => c !== null);
    let best: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    const endMs = Date.parse(`${period.endIso}T00:00:00Z`);
    const startMs = Date.parse(`${period.startIso}T00:00:00Z`);
    for (const c of candidates) {
      const ms = Date.parse(`${c}T00:00:00Z`);
      const dist =
        ms < startMs ? startMs - ms : ms > endMs ? ms - endMs : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    if (best) return best;
  }

  let year = period.referenceYear;
  if (month > period.referenceMonth + 2) {
    year -= 1;
  }
  return formatIsoParts(year, month, day);
}

/**
 * Parses a single date token/cell into a validated `YYYY-MM-DD` string without
 * applying local timezone offsets.
 */
export function parseStatementDateCell(
  raw: string,
  order: StatementDateOrder,
  period: DatePeriodHint,
  allowYearless = false,
): string | null {
  const cleaned = raw
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?\s+/i, "")
    .replace(/\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?$/i, "")
    .trim();
  if (cleaned.length < 4 || cleaned.length > 48) return null;

  const isoMatch = ISO_DATE_CELL.exec(cleaned);
  if (isoMatch) {
    return formatIsoParts(
      Number(isoMatch[1]),
      Number(isoMatch[2]),
      Number(isoMatch[3]),
    );
  }

  const compactMatch = COMPACT_ISO_DATE.exec(cleaned);
  if (compactMatch) {
    return formatIsoParts(
      Number(compactMatch[1]),
      Number(compactMatch[2]),
      Number(compactMatch[3]),
    );
  }

  const numMatch = NUMERIC_DATE_CELL.exec(cleaned);
  if (numMatch) {
    const a = Number(numMatch[1]);
    const b = Number(numMatch[2]);
    const year = expandTwoDigitYear(Number(numMatch[3]));
    if (a > 12 && b <= 12) return formatIsoParts(year, b, a);
    if (b > 12 && a <= 12) return formatIsoParts(year, a, b);
    return order === "mdy"
      ? formatIsoParts(year, a, b)
      : formatIsoParts(year, b, a);
  }

  const dmyWord = DAY_MONTH_YEAR_CELL.exec(cleaned);
  if (dmyWord) {
    const day = Number(dmyWord[1]);
    const month = MONTH_MAP[dmyWord[2]!.toLowerCase()];
    if (!month) return null;
    if (dmyWord[3]) {
      return formatIsoParts(expandTwoDigitYear(Number(dmyWord[3])), month, day);
    }
    return allowYearless ? resolveYearForMonthDay(month, day, period) : null;
  }

  const mdyWord = MONTH_DAY_YEAR_CELL.exec(cleaned);
  if (mdyWord) {
    const month = MONTH_MAP[mdyWord[1]!.toLowerCase()];
    const day = Number(mdyWord[2]);
    if (!month) return null;
    if (mdyWord[3]) {
      return formatIsoParts(expandTwoDigitYear(Number(mdyWord[3])), month, day);
    }
    return allowYearless ? resolveYearForMonthDay(month, day, period) : null;
  }

  const ymdWord = YEAR_MONTH_DAY_WORD_CELL.exec(cleaned);
  if (ymdWord) {
    const year = Number(ymdWord[1]);
    const month = MONTH_MAP[ymdWord[2]!.toLowerCase()];
    const day = Number(ymdWord[3]);
    if (!month) return null;
    return formatIsoParts(year, month, day);
  }

  if (allowYearless) {
    const shortNum = SHORT_NUMERIC_DATE_CELL.exec(cleaned);
    if (shortNum) {
      const a = Number(shortNum[1]);
      const b = Number(shortNum[2]);
      if (a > 12 && b <= 12) return resolveYearForMonthDay(b, a, period);
      if (b > 12 && a <= 12) return resolveYearForMonthDay(a, b, period);
      return order === "mdy"
        ? resolveYearForMonthDay(a, b, period)
        : resolveYearForMonthDay(b, a, period);
    }
  }

  return null;
}

function inferNumericDateOrder(
  samples: ReadonlyArray<string>,
  defaultOrder: StatementDateOrder,
): { order: StatementDateOrder; ambiguous: boolean } {
  let dmyVotes = 0;
  let mdyVotes = 0;
  let numericSeen = 0;

  for (const raw of samples) {
    const cleaned = raw.trim().replace(/^['"]|['"]$/g, "");
    const m = NUMERIC_DATE_CELL.exec(cleaned) ?? SHORT_NUMERIC_DATE_CELL.exec(cleaned);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a < 1 || b < 1 || a > 31 || b > 31) continue;
    numericSeen += 1;
    if (a > 12 && b <= 12) dmyVotes += 1;
    else if (b > 12 && a <= 12) mdyVotes += 1;
  }

  if (dmyVotes > mdyVotes) return { order: "dmy", ambiguous: false };
  if (mdyVotes > dmyVotes) return { order: "mdy", ambiguous: false };
  return { order: defaultOrder, ambiguous: numericSeen > 0 };
}

function buildBasePeriodHint(referenceDateIso?: string): DatePeriodHint {
  if (referenceDateIso && isValidIsoDate(referenceDateIso)) {
    return {
      startIso: null,
      endIso: null,
      referenceYear: Number(referenceDateIso.slice(0, 4)),
      referenceMonth: Number(referenceDateIso.slice(5, 7)),
    };
  }
  const now = new Date();
  return {
    startIso: null,
    endIso: null,
    referenceYear: now.getUTCFullYear(),
    referenceMonth: now.getUTCMonth() + 1,
  };
}

function extractDatePeriodFromLines(
  lines: ReadonlyArray<string>,
  order: StatementDateOrder,
  base: DatePeriodHint,
): DatePeriodHint {
  const fullDateFrag = `(?:\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_WORD}\\.?\\s*,?\\s*\\d{2,4}|${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\s*,?\\s*\\d{2,4})`;
  const shortWordFrag = `(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_WORD}\\.?|${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)`;
  const rangePattern = new RegExp(
    `(${fullDateFrag}|${shortWordFrag})\\s*(?:to|through|thru|[-–—])\\s*(${fullDateFrag})`,
    "i",
  );
  const singleDatePattern = new RegExp(fullDateFrag, "gi");

  const headerSlice = lines.slice(0, 45);
  let fallbackEnd: string | null = null;

  for (const line of headerSlice) {
    const clean = line.replace(/\t+/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const isPeriodLine =
      /(?:period|statement|from|summary|billing|cycle|dates?)/i.test(clean);

    const rangeMatch = rangePattern.exec(clean);
    if (rangeMatch) {
      const endIso = parseStatementDateCell(rangeMatch[2]!, order, base, false);
      if (endIso) {
        const endHint: DatePeriodHint = {
          startIso: null,
          endIso: null,
          referenceYear: Number(endIso.slice(0, 4)),
          referenceMonth: Number(endIso.slice(5, 7)),
        };
        const startIso = parseStatementDateCell(
          rangeMatch[1]!,
          order,
          endHint,
          true,
        );
        if (startIso && startIso <= endIso) {
          return {
            startIso,
            endIso,
            referenceYear: Number(endIso.slice(0, 4)),
            referenceMonth: Number(endIso.slice(5, 7)),
          };
        }
        if (isPeriodLine && !fallbackEnd) {
          fallbackEnd = endIso;
        }
      }
    }

    if (isPeriodLine && !fallbackEnd) {
      const matches = clean.match(singleDatePattern) ?? [];
      for (const m of matches) {
        const parsed = parseStatementDateCell(m, order, base, false);
        if (parsed) {
          fallbackEnd = parsed;
        }
      }
    }
  }

  if (fallbackEnd) {
    return {
      startIso: null,
      endIso: fallbackEnd,
      referenceYear: Number(fallbackEnd.slice(0, 4)),
      referenceMonth: Number(fallbackEnd.slice(5, 7)),
    };
  }
  return base;
}

/**
 * Parses bank statement currency strings (US/AU `1,234.56`, European `1.234,56`,
 * space grouping `1 234.56`, parentheses `(45.00)`, trailing minus `45.00-`,
 * Unicode minus `−45.00`, `DR`/`CR` suffixes) strictly into exact integer cents.
 * Returns `null` when invalid or not a monetary token. Zero values return `absCents: 0`.
 */
export function parseStatementAmountToken(
  raw: string,
  options: { requireDecimals?: boolean } = {},
): ParsedAmountToken | null {
  let working = raw
    .replace(/\uFEFF|\u00A0/g, " ")
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .trim();
  if (!working || working.length > 40) return null;
  if (/^[-—–]+$/.test(working) || /^n\/?a$/i.test(working)) return null;

  let isNegative = false;
  let isPositive = false;
  let explicitKind: "debit" | "credit" | null = null;

  // Accounting parentheses: ($42.50) or (42.50)
  if (working.startsWith("(") && working.endsWith(")")) {
    isNegative = true;
    working = working.slice(1, -1).trim();
  }

  // Leading or trailing DR / CR markers
  const trailingMarker = /\s*(dr|cr)\.?$/i.exec(working);
  if (trailingMarker) {
    explicitKind = trailingMarker[1]!.toLowerCase() === "cr" ? "credit" : "debit";
    working = working.slice(0, trailingMarker.index).trim();
  }
  const leadingMarker = /^(dr|cr)\.?\s+/i.exec(working);
  if (leadingMarker) {
    if (explicitKind) return null;
    explicitKind = leadingMarker[1]!.toLowerCase() === "cr" ? "credit" : "debit";
    working = working.slice(leadingMarker[0].length).trim();
  }

  // Leading sign before currency symbol
  if (working.startsWith("-")) {
    if (isNegative) return null;
    isNegative = true;
    working = working.slice(1).trim();
  } else if (working.startsWith("+")) {
    if (isNegative) return null;
    isPositive = true;
    working = working.slice(1).trim();
  }

  // Strip optional leading currency symbol/ISO code
  working = working
    .replace(/^(?:(?:[A-Za-z]{2,3}\s*[$£€¥]?)|(?:[A-Za-z]\$)|[$£€¥])\s*/, "")
    .trim();

  // Leading sign immediately after currency symbol (e.g. "$-14.50", "A$+20.00")
  if (working.startsWith("-")) {
    if (isNegative || isPositive) return null;
    isNegative = true;
    working = working.slice(1).trim();
  } else if (working.startsWith("+")) {
    if (isNegative || isPositive) return null;
    isPositive = true;
    working = working.slice(1).trim();
  }

  // Strip optional trailing currency code (e.g. "14.50 AUD")
  working = working.replace(/\s*(?:[A-Za-z]{3}|[$£€¥])$/, "").trim();

  // Trailing sign (e.g. "14.50-" or "14.50+")
  if (working.endsWith("-")) {
    if (isNegative || isPositive) return null;
    isNegative = true;
    working = working.slice(0, -1).trim();
  } else if (working.endsWith("+")) {
    if (isNegative || isPositive) return null;
    isPositive = true;
    working = working.slice(0, -1).trim();
  }

  // Remove internal thousands spaces only when separating 3-digit groups
  working = working.replace(/(?<=\d)\s+(?=\d{3}(?:[^\d]|$))/g, "");

  if (!/^\d[\d.,]*$/.test(working)) return null;

  let wholeStr = "";
  let fracStr = "";

  const lastDot = working.lastIndexOf(".");
  const lastComma = working.lastIndexOf(",");

  if (lastDot >= 0 && lastComma >= 0) {
    if (lastDot > lastComma) {
      // Standard 1,234.56
      wholeStr = working.slice(0, lastDot).replace(/,/g, "");
      fracStr = working.slice(lastDot + 1);
    } else {
      // European 1.234,56
      wholeStr = working.slice(0, lastComma).replace(/\./g, "");
      fracStr = working.slice(lastComma + 1);
    }
    if (!/^\d+$/.test(wholeStr) || !/^\d{1,2}$/.test(fracStr)) return null;
  } else if (lastComma >= 0) {
    const parts = working.split(",");
    if (parts.length === 2 && parts[1]!.length === 2) {
      // European decimal 14,50
      wholeStr = parts[0]!;
      fracStr = parts[1]!;
    } else if (
      parts.length >= 2 &&
      parts[0]!.length >= 1 &&
      parts[0]!.length <= 3 &&
      parts.slice(1).every((p) => p.length === 3)
    ) {
      // Whole-number thousands grouping 1,200
      if (options.requireDecimals) return null;
      wholeStr = parts.join("");
      fracStr = "00";
    } else {
      return null;
    }
  } else if (lastDot >= 0) {
    const parts = working.split(".");
    if (parts.length === 2 && (parts[1]!.length === 1 || parts[1]!.length === 2)) {
      wholeStr = parts[0]!;
      fracStr = parts[1]!;
    } else if (
      parts.length >= 2 &&
      parts[0]!.length >= 1 &&
      parts[0]!.length <= 3 &&
      parts.slice(1).every((p) => p.length === 3)
    ) {
      if (options.requireDecimals) return null;
      wholeStr = parts.join("");
      fracStr = "00";
    } else {
      return null;
    }
  } else {
    if (options.requireDecimals) return null;
    wholeStr = working;
    fracStr = "00";
  }

  if (!/^\d+$/.test(wholeStr)) return null;
  const whole = Number(wholeStr);
  const frac = Number(fracStr.padEnd(2, "0"));
  const absCents = whole * 100 + frac;
  if (!Number.isSafeInteger(absCents) || absCents > MAX_AMOUNT_CENTS) {
    return null;
  }

  return {
    absCents,
    sign: isNegative ? -1 : 1,
    hasExplicitSign: isNegative || isPositive,
    explicitKind,
  };
}

function cleanDescription(raw: string): string {
  return raw
    .replace(/\uFEFF/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function isBoilerplateDescription(desc: string): boolean {
  const clean = desc.trim();
  if (!clean) return true;
  return BOILERPLATE_DESC_PATTERN.test(clean);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return Number.isSafeInteger(n) && n >= 32 && n <= 0x10ffff
        ? String.fromCodePoint(n)
        : " ";
    });
}

function maskAccountNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4) return null;
  return `Account ••${digits.slice(-4)}`;
}

function detectFormat(
  rawText: string,
  fileName?: string | null,
  formatHint?: StatementFormat,
): StatementFormat {
  if (formatHint) return formatHint;
  const head = rawText.replace(/^\uFEFF/, "").trimStart().slice(0, 1500);
  const lowerName = (fileName ?? "").trim().toLowerCase();

  if (
    /^\s*(?:OFXHEADER:|<\?OFX\b|<OFX\b)/i.test(head) ||
    /<STMTTRN>/i.test(rawText.slice(0, 8000)) ||
    lowerName.endsWith(".ofx") ||
    lowerName.endsWith(".qfx")
  ) {
    return "ofx";
  }

  if (/^!Type:/im.test(head) || lowerName.endsWith(".qif")) {
    return "qif";
  }

  if (lowerName.endsWith(".tsv")) return "tsv";
  if (lowerName.endsWith(".csv")) return "csv";

  const sampleLines = head
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 20);
  const tabRows = sampleLines.filter((l) => l.includes("\t")).length;
  const commaRows = sampleLines.filter((l) => (l.match(/,/g)?.length ?? 0) >= 2).length;
  const semiRows = sampleLines.filter((l) => (l.match(/;/g)?.length ?? 0) >= 2).length;

  if (commaRows >= 2 || semiRows >= 2) return "csv";
  if (tabRows >= 2) {
    // Distinguish genuine TSV export (consistent header) vs tab-delimited free-form lines.
    const counts = sampleLines
      .filter((l) => l.includes("\t"))
      .map((l) => l.split("\t").length);
    const hasConsistentHeader =
      counts.length >= 2 &&
      sampleLines.some((l) =>
        /(?:^|\t)(?:date|transaction\s+date|tx\s+date)(?:\t|$)/i.test(l),
      );
    return hasConsistentHeader ? "tsv" : "text";
  }
  return "text";
}

function parseOfxStatement(
  rawText: string,
  period: DatePeriodHint,
  signOption: StatementSignModeOption,
): ParseStatementResult {
  const acctMatch = /<ACCTID>([^<\r\n]+)/i.exec(rawText);
  const detectedAccountLabel = acctMatch ? maskAccountNumber(acctMatch[1]!) : null;
  const effectiveSignMode: StatementSignMode =
    signOption === "auto" ? "debit_negative" : signOption;

  const blocks: string[] = [];
  const blockRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(rawText)) !== null) {
    blocks.push(match[1]!);
  }

  const readTag = (block: string, tag: string): string => {
    const re = new RegExp(`<${tag}>([^<\\r\\n]+)`, "i");
    const m = re.exec(block);
    return m ? decodeXmlEntities(m[1]!).trim() : "";
  };

  const intermediate: IntermediateRow[] = [];
  let skippedBoilerplateCount = 0;
  let skippedUnparsedCount = 0;

  for (const block of blocks) {
    const rawDate = readTag(block, "DTPOSTED") || readTag(block, "DTUSER");
    const txDate = parseStatementDateCell(rawDate, "dmy", period, false);
    const rawAmt = readTag(block, "TRNAMT");
    const amt = parseStatementAmountToken(rawAmt);
    const name = readTag(block, "NAME");
    const memo = readTag(block, "MEMO");

    let combined = name;
    if (memo) {
      if (!combined) {
        combined = memo;
      } else if (!combined.toLowerCase().includes(memo.toLowerCase())) {
        combined = memo.toLowerCase().includes(combined.toLowerCase())
          ? memo
          : `${combined} — ${memo}`;
      }
    }
    const desc = cleanDescription(combined);
    if (!txDate || !amt) {
      skippedUnparsedCount += 1;
      continue;
    }
    if (amt.absCents === 0 || isBoilerplateDescription(desc)) {
      skippedBoilerplateCount += 1;
      continue;
    }
    const rawSigned = amt.sign * amt.absCents;
    intermediate.push({
      txDate,
      description: desc,
      merchantRaw: desc,
      resolvedAmountCents: null,
      rawSignedCents: rawSigned,
      balanceCents: null,
      cardLabel: detectedAccountLabel,
    });
  }

  return finalizeRows({
    format: "ofx",
    intermediate,
    detectedDateOrder: "dmy",
    dateOrderAmbiguous: false,
    signOption,
    forcedSignMode: effectiveSignMode,
    detectedAccountLabel,
    skippedBoilerplateCount,
    skippedStatusCount: 0,
    skippedUnparsedCount,
    warnings: [],
  });
}

function parseQifStatement(
  rawText: string,
  dateOption: StatementDateOrderOption,
  defaultOrder: StatementDateOrder,
  basePeriod: DatePeriodHint,
  signOption: StatementSignModeOption,
): ParseStatementResult {
  const records = rawText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .split(/^\^\s*$/m)
    .map((r) => r.trim())
    .filter((r) => r.length > 0);

  const rawEntries: Array<{
    dateRaw: string;
    amtRaw: string;
    payee: string;
    memo: string;
  }> = [];

  for (const record of records) {
    let dateRaw = "";
    let amtRaw = "";
    let payee = "";
    let memo = "";
    for (const rawLine of record.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("!")) continue;
      const prefix = line[0]!;
      const body = line.slice(1).trim();
      if (prefix === "D") dateRaw = body.replace(/'/g, "/");
      else if (prefix === "T") amtRaw = body;
      else if (prefix === "U" && !amtRaw) amtRaw = body;
      else if (prefix === "P") payee = body;
      else if (prefix === "M") memo = body;
    }
    if (dateRaw || amtRaw || payee || memo) {
      rawEntries.push({ dateRaw, amtRaw, payee, memo });
    }
  }

  const inferred = inferNumericDateOrder(
    rawEntries.map((e) => e.dateRaw),
    defaultOrder,
  );
  const order = dateOption === "auto" ? inferred.order : dateOption;

  const intermediate: IntermediateRow[] = [];
  let skippedBoilerplateCount = 0;
  let skippedUnparsedCount = 0;

  for (const entry of rawEntries) {
    const txDate = parseStatementDateCell(entry.dateRaw, order, basePeriod, false);
    const amt = parseStatementAmountToken(entry.amtRaw);
    const combined =
      entry.payee &&
      entry.memo &&
      !entry.payee.toLowerCase().includes(entry.memo.toLowerCase())
        ? `${entry.payee} — ${entry.memo}`
        : entry.payee || entry.memo;
    const desc = cleanDescription(combined);
    if (!txDate || !amt) {
      skippedUnparsedCount += 1;
      continue;
    }
    if (amt.absCents === 0 || isBoilerplateDescription(desc)) {
      skippedBoilerplateCount += 1;
      continue;
    }
    intermediate.push({
      txDate,
      description: desc,
      merchantRaw: desc,
      resolvedAmountCents: null,
      rawSignedCents: amt.sign * amt.absCents,
      balanceCents: null,
      cardLabel: null,
    });
  }

  return finalizeRows({
    format: "qif",
    intermediate,
    detectedDateOrder: order,
    dateOrderAmbiguous: inferred.ambiguous,
    signOption,
    detectedAccountLabel: null,
    skippedBoilerplateCount,
    skippedStatusCount: 0,
    skippedUnparsedCount,
    warnings: [],
  });
}

function parseDelimitedGrid(rawText: string, delimiter: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function chooseDelimiter(rawText: string, preferTab: boolean): string {
  if (preferTab) return "\t";
  const sample = rawText.replace(/^\uFEFF/, "").slice(0, 16_000);
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestScore = -1;

  for (const delim of candidates) {
    const grid = parseDelimitedGrid(sample, delim).slice(0, 30);
    const freq = new Map<number, number>();
    for (const r of grid) {
      if (r.length < 3) continue;
      freq.set(r.length, (freq.get(r.length) ?? 0) + 1);
    }
    let modeCount = 0;
    let modeWidth = 0;
    for (const [width, count] of freq.entries()) {
      if (count > modeCount || (count === modeCount && width > modeWidth)) {
        modeCount = count;
        modeWidth = width;
      }
    }
    const score = modeCount * Math.min(modeWidth, 12);
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

interface ColumnMap {
  headerRowIndex: number; // -1 if headerless
  dateIdx: number;
  descIndices: number[];
  debitIdx: number;
  creditIdx: number;
  amountIdx: number;
  indicatorIdx: number;
  balanceIdx: number;
  statusIdx: number;
  cardIdx: number;
}

function matchesSynonym(
  normCell: string,
  list: ReadonlyArray<string>,
): number {
  if (!normCell) return 0;
  for (let i = 0; i < list.length; i += 1) {
    const syn = list[i]!;
    if (normCell === syn) return 100 - i;
  }
  for (let i = 0; i < list.length; i += 1) {
    const syn = list[i]!;
    if (syn.length >= 4 && normCell.includes(syn)) return 60 - i;
  }
  return 0;
}

function detectHeaderColumns(grid: ReadonlyArray<ReadonlyArray<string>>): ColumnMap | null {
  const limit = Math.min(grid.length, 25);
  let bestMap: ColumnMap | null = null;
  let bestScore = 0;

  for (let r = 0; r < limit; r += 1) {
    const row = grid[r]!;
    if (row.length < 3) continue;
    const used = new Set<number>();
    const norm = row.map(normalizeHeaderCell);

    const pickBest = (
      syns: ReadonlyArray<string>,
      exclude?: ReadonlySet<number>,
    ): { idx: number; score: number } => {
      let bestIdx = -1;
      let top = 0;
      for (let c = 0; c < norm.length; c += 1) {
        if (used.has(c) || exclude?.has(c)) continue;
        const s = matchesSynonym(norm[c]!, syns);
        if (s > top) {
          top = s;
          bestIdx = c;
        }
      }
      return { idx: bestIdx, score: top };
    };

    const primaryDate = pickBest(HEADER_SYNONYMS.datePrimary);
    let datePick = primaryDate;
    if (datePick.idx >= 0 && norm[datePick.idx] === "time") {
      // Only treat a bare "Time" header as the date column when cells hold full dates (e.g. Up Bank ISO timestamps).
      const preview = grid.slice(r + 1, r + 6).map((dr) => (dr[datePick.idx] ?? "").trim());
      const hasFullDate = preview.some((v) => /\d{4}[/.-]\d{1,2}[/.-]\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(v));
      if (!hasFullDate) {
        datePick = pickBest(HEADER_SYNONYMS.dateSecondary);
      }
    }
    if (datePick.idx < 0) {
      datePick = pickBest(HEADER_SYNONYMS.dateSecondary);
    }
    if (datePick.idx < 0) continue;
    used.add(datePick.idx);

    const balancePick = pickBest(HEADER_SYNONYMS.balance);
    if (balancePick.idx >= 0) used.add(balancePick.idx);

    const debitPick = pickBest(HEADER_SYNONYMS.debit);
    if (debitPick.idx >= 0) used.add(debitPick.idx);

    const creditPick = pickBest(HEADER_SYNONYMS.credit);
    if (creditPick.idx >= 0) used.add(creditPick.idx);

    const amountPick = pickBest(HEADER_SYNONYMS.amount);
    if (amountPick.idx >= 0) used.add(amountPick.idx);

    if (debitPick.idx < 0 && creditPick.idx < 0 && amountPick.idx < 0) {
      continue;
    }

    const statusPick = pickBest(HEADER_SYNONYMS.status);
    if (statusPick.idx >= 0) used.add(statusPick.idx);

    const indicatorPick = pickBest(HEADER_SYNONYMS.indicator);
    if (indicatorPick.idx >= 0) used.add(indicatorPick.idx);

    const cardPick = pickBest(HEADER_SYNONYMS.card);
    if (cardPick.idx >= 0) used.add(cardPick.idx);

    const descIndices: number[] = [];
    const descScores: Array<{ idx: number; score: number }> = [];
    for (let c = 0; c < norm.length; c += 1) {
      if (used.has(c)) continue;
      const s = matchesSynonym(norm[c]!, HEADER_SYNONYMS.description);
      if (s > 0) descScores.push({ idx: c, score: s });
    }
    descScores.sort((a, b) => b.score - a.score);
    for (const d of descScores.slice(0, 2)) {
      descIndices.push(d.idx);
    }

    const score =
      datePick.score +
      (descScores[0]?.score ?? 0) +
      Math.max(amountPick.score, (debitPick.score + creditPick.score) / 1.5) +
      (balancePick.idx >= 0 ? 25 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestMap = {
        headerRowIndex: r,
        dateIdx: datePick.idx,
        descIndices,
        debitIdx: debitPick.idx,
        creditIdx: creditPick.idx,
        amountIdx: amountPick.idx,
        indicatorIdx: indicatorPick.idx,
        balanceIdx: balancePick.idx,
        statusIdx: statusPick.idx,
        cardIdx: cardPick.idx,
      };
    }
  }

  return bestMap;
}

function checkBalanceRelation(
  amounts: ReadonlyArray<number | null>,
  balances: ReadonlyArray<number | null>,
): { matches: number; total: number; mode: StatementSignMode | null } {
  let ascAdd = 0;
  let ascSub = 0;
  let descAdd = 0;
  let descSub = 0;
  let total = 0;

  for (let i = 1; i < amounts.length; i += 1) {
    const prevBal = balances[i - 1] ?? null;
    const currBal = balances[i] ?? null;
    const currAmt = amounts[i] ?? null;
    const prevAmt = amounts[i - 1] ?? null;
    if (prevBal === null || currBal === null) continue;
    if (currAmt !== null && currAmt !== 0) {
      total += 1;
      if (prevBal + currAmt === currBal) ascAdd += 1;
      if (prevBal - currAmt === currBal) ascSub += 1;
    }
    if (prevAmt !== null && prevAmt !== 0) {
      if (currBal + prevAmt === prevBal) descAdd += 1;
      if (currBal - prevAmt === prevBal) descSub += 1;
    }
  }

  const addBest = Math.max(ascAdd, descAdd);
  const subBest = Math.max(ascSub, descSub);
  const best = Math.max(addBest, subBest);
  if (best >= 2 && total > 0 && best / total >= 0.55) {
    return {
      matches: best,
      total,
      mode: addBest >= subBest ? "debit_negative" : "debit_positive",
    };
  }
  return { matches: best, total, mode: null };
}

function inferHeaderlessColumns(
  grid: ReadonlyArray<ReadonlyArray<string>>,
  period: DatePeriodHint,
): ColumnMap | null {
  const sample = grid.filter((r) => r.length >= 3).slice(0, 30);
  if (sample.length === 0) return null;
  const maxCols = Math.max(...sample.map((r) => r.length));

  let dateIdx = -1;
  let bestDateHits = 0;
  const amountCols: Array<{ idx: number; hits: number; nonEmpty: number; hasSigned: boolean }> = [];
  const textCols: Array<{ idx: number; alphaScore: number }> = [];

  for (let c = 0; c < maxCols; c += 1) {
    let dateHits = 0;
    let amtHits = 0;
    let nonEmpty = 0;
    let hasSigned = false;
    let alphaLen = 0;

    for (const row of sample) {
      const cell = (row[c] ?? "").trim();
      if (!cell) continue;
      nonEmpty += 1;
      if (
        parseStatementDateCell(cell, "dmy", period, false) ||
        parseStatementDateCell(cell, "mdy", period, false)
      ) {
        dateHits += 1;
        continue;
      }
      const amt = parseStatementAmountToken(cell);
      if (amt !== null) {
        amtHits += 1;
        if (amt.sign < 0) hasSigned = true;
        continue;
      }
      const letters = cell.replace(/[^A-Za-z]/g, "").length;
      if (letters >= 2) alphaLen += Math.min(letters, 60);
    }

    if (dateHits > bestDateHits && dateHits >= Math.max(1, sample.length * 0.5)) {
      bestDateHits = dateHits;
      dateIdx = c;
    } else if (amtHits >= Math.max(1, sample.length * 0.25) && amtHits >= nonEmpty * 0.65) {
      amountCols.push({ idx: c, hits: amtHits, nonEmpty, hasSigned });
    } else if (alphaLen > 0) {
      textCols.push({ idx: c, alphaScore: alphaLen });
    }
  }

  if (dateIdx < 0 || amountCols.length === 0) return null;
  textCols.sort((a, b) => b.alphaScore - a.alphaScore);
  const descIndices = textCols.length > 0 ? [textCols[0]!.idx] : [];

  let amountIdx = -1;
  let debitIdx = -1;
  let creditIdx = -1;
  let balanceIdx = -1;

  if (amountCols.length === 1) {
    amountIdx = amountCols[0]!.idx;
  } else if (amountCols.length >= 2) {
    // Check if the last numeric column behaves like a running balance of an earlier column.
    const last = amountCols[amountCols.length - 1]!;
    const earlier = amountCols.slice(0, -1);
    const balSeries = sample.map((r) => {
      const t = parseStatementAmountToken(r[last.idx] ?? "");
      return t ? t.sign * t.absCents : null;
    });

    if (earlier.length === 1) {
      const amtSeries = sample.map((r) => {
        const t = parseStatementAmountToken(r[earlier[0]!.idx] ?? "");
        return t ? t.sign * t.absCents : null;
      });
      const rel = checkBalanceRelation(amtSeries, balSeries);
      if (rel.mode !== null || earlier[0]!.hasSigned) {
        amountIdx = earlier[0]!.idx;
        balanceIdx = last.idx;
      } else {
        // Mutual exclusion check -> split debit/credit columns
        const overlap = sample.filter(
          (r) =>
            parseStatementAmountToken(r[earlier[0]!.idx] ?? "") !== null &&
            parseStatementAmountToken(r[last.idx] ?? "") !== null,
        ).length;
        if (overlap <= sample.length * 0.1) {
          debitIdx = earlier[0]!.idx;
          creditIdx = last.idx;
        } else {
          amountIdx = earlier[0]!.idx;
          balanceIdx = last.idx;
        }
      }
    } else {
      debitIdx = earlier[0]!.idx;
      creditIdx = earlier[1]!.idx;
      balanceIdx = last.idx;
    }
  }

  return {
    headerRowIndex: -1,
    dateIdx,
    descIndices,
    debitIdx,
    creditIdx,
    amountIdx,
    indicatorIdx: -1,
    balanceIdx,
    statusIdx: -1,
    cardIdx: -1,
  };
}

function parseDelimitedStatement(
  rawText: string,
  preferTab: boolean,
  dateOption: StatementDateOrderOption,
  defaultOrder: StatementDateOrder,
  basePeriod: DatePeriodHint,
  signOption: StatementSignModeOption,
): ParseStatementResult {
  const delimiter = chooseDelimiter(rawText, preferTab);
  const grid = parseDelimitedGrid(rawText, delimiter);
  const format: StatementFormat = delimiter === "\t" ? "tsv" : "csv";

  const colMap = detectHeaderColumns(grid) ?? inferHeaderlessColumns(grid, basePeriod);
  if (!colMap) {
    // Fall back to line-based parser in case the file contains commas in prose.
    return parseFreeTextStatement(
      rawText,
      dateOption,
      defaultOrder,
      basePeriod,
      signOption,
    );
  }

  const dataRows = grid.slice(colMap.headerRowIndex + 1);
  const inferred = inferNumericDateOrder(
    dataRows.map((r) => r[colMap.dateIdx] ?? ""),
    defaultOrder,
  );
  const order = dateOption === "auto" ? inferred.order : dateOption;
  const period = extractDatePeriodFromLines(
    grid.slice(0, Math.max(10, colMap.headerRowIndex + 1)).map((r) => r.join(" ")),
    order,
    basePeriod,
  );

  // If header had no named description column, pick the widest text column from data rows.
  let descIndices = colMap.descIndices;
  if (descIndices.length === 0) {
    const reserved = new Set(
      [
        colMap.dateIdx,
        colMap.debitIdx,
        colMap.creditIdx,
        colMap.amountIdx,
        colMap.indicatorIdx,
        colMap.balanceIdx,
        colMap.statusIdx,
        colMap.cardIdx,
      ].filter((idx) => idx >= 0),
    );
    let bestIdx = -1;
    let bestScore = 0;
    const width = Math.max(0, ...dataRows.slice(0, 30).map((r) => r.length));
    for (let c = 0; c < width; c += 1) {
      if (reserved.has(c)) continue;
      const letters = dataRows
        .slice(0, 30)
        .reduce((sum, r) => sum + (r[c] ?? "").replace(/[^A-Za-z]/g, "").length, 0);
      if (letters > bestScore) {
        bestScore = letters;
        bestIdx = c;
      }
    }
    if (bestIdx >= 0) descIndices = [bestIdx];
  }

  let sawNegAmt = false;
  let sawPosAmt = false;
  if (colMap.amountIdx >= 0) {
    for (const r of dataRows) {
      const t = parseStatementAmountToken(r[colMap.amountIdx] ?? "");
      if (!t || t.absCents === 0) continue;
      if (t.sign < 0) sawNegAmt = true;
      else sawPosAmt = true;
      if (sawNegAmt && sawPosAmt) break;
    }
  }
  const amountColHasMixedSigns = sawNegAmt && sawPosAmt;

  const intermediate: IntermediateRow[] = [];
  let skippedBoilerplateCount = 0;
  let skippedStatusCount = 0;
  let skippedUnparsedCount = 0;

  for (const row of dataRows) {
    if (row.every((c) => !c)) continue;

    if (colMap.statusIdx >= 0) {
      const statusVal = (row[colMap.statusIdx] ?? "").trim();
      if (statusVal && SKIP_STATUS_PATTERN.test(statusVal)) {
        skippedStatusCount += 1;
        continue;
      }
    }

    const rawDate = row[colMap.dateIdx] ?? "";
    const txDate = parseStatementDateCell(rawDate, order, period, true);
    const descParts = descIndices
      .map((i) => cleanDescription(row[i] ?? ""))
      .filter((p) => p.length > 0);
    let description = descParts[0] ?? "";
    if (descParts.length > 1) {
      const second = descParts[1]!;
      if (!description.toLowerCase().includes(second.toLowerCase())) {
        description = cleanDescription(
          second.toLowerCase().includes(description.toLowerCase())
            ? second
            : `${description} — ${second}`,
        );
      }
    }

    if (!txDate) {
      if (isBoilerplateDescription(row.join(" "))) {
        skippedBoilerplateCount += 1;
      } else {
        skippedUnparsedCount += 1;
      }
      continue;
    }

    if (isBoilerplateDescription(description)) {
      skippedBoilerplateCount += 1;
      continue;
    }

    const balTok =
      colMap.balanceIdx >= 0
        ? parseStatementAmountToken(row[colMap.balanceIdx] ?? "")
        : null;
    const balanceCents = balTok ? balanceTokenToSignedCents(balTok) : null;

    const rawCard = colMap.cardIdx >= 0 ? cleanDescription(row[colMap.cardIdx] ?? "") : "";
    const cardLabel = rawCard
      ? rawCard
          .replace(/(?:\d[\s-]?){5,}\d/g, (m) => {
            const digits = m.replace(/\D/g, "");
            return digits.length >= 6 ? `••${digits.slice(-4)}` : m;
          })
          .slice(0, 100)
      : null;

    let resolvedAmountCents: number | null = null;
    let rawSignedCents: number | null = null;

    if (colMap.debitIdx >= 0 || colMap.creditIdx >= 0) {
      const debitTok =
        colMap.debitIdx >= 0
          ? parseStatementAmountToken(row[colMap.debitIdx] ?? "")
          : null;
      const creditTok =
        colMap.creditIdx >= 0
          ? parseStatementAmountToken(row[colMap.creditIdx] ?? "")
          : null;

      if (debitTok && debitTok.absCents > 0) {
        resolvedAmountCents = debitTok.absCents;
      } else if (creditTok && creditTok.absCents > 0) {
        resolvedAmountCents = -creditTok.absCents;
      } else if (colMap.amountIdx < 0) {
        if ((debitTok && debitTok.absCents === 0) || (creditTok && creditTok.absCents === 0)) {
          skippedBoilerplateCount += 1;
        } else {
          skippedUnparsedCount += 1;
        }
        continue;
      }
    }

    if (resolvedAmountCents === null && colMap.amountIdx >= 0) {
      const amtTok = parseStatementAmountToken(row[colMap.amountIdx] ?? "");
      if (!amtTok) {
        skippedUnparsedCount += 1;
        continue;
      }
      if (amtTok.absCents === 0) {
        skippedBoilerplateCount += 1;
        continue;
      }

      const indicatorHeader =
        colMap.headerRowIndex >= 0 && colMap.indicatorIdx >= 0
          ? normalizeHeaderCell(grid[colMap.headerRowIndex]?.[colMap.indicatorIdx] ?? "")
          : "";
      const trustIndicatorCol =
        colMap.indicatorIdx >= 0 &&
        (!amountColHasMixedSigns || EXPLICIT_INDICATOR_HEADER_RE.test(indicatorHeader));
      const indicatorRaw = trustIndicatorCol
        ? (row[colMap.indicatorIdx] ?? "").trim()
        : "";
      if (amtTok.explicitKind === "debit" || DEBIT_INDICATOR_PATTERN.test(indicatorRaw)) {
        resolvedAmountCents = amtTok.absCents;
      } else if (
        amtTok.explicitKind === "credit" ||
        CREDIT_INDICATOR_PATTERN.test(indicatorRaw)
      ) {
        resolvedAmountCents = -amtTok.absCents;
      } else {
        rawSignedCents = amtTok.sign * amtTok.absCents;
      }
    }

    if (resolvedAmountCents === null && rawSignedCents === null) {
      skippedUnparsedCount += 1;
      continue;
    }

    intermediate.push({
      txDate,
      description,
      merchantRaw: description,
      resolvedAmountCents,
      rawSignedCents,
      balanceCents,
      cardLabel,
    });
  }

  return finalizeRows({
    format,
    intermediate,
    detectedDateOrder: order,
    dateOrderAmbiguous: inferred.ambiguous,
    signOption,
    detectedAccountLabel: null,
    skippedBoilerplateCount,
    skippedStatusCount,
    skippedUnparsedCount,
    warnings: [],
  });
}

const LEADING_LINE_DATE_REGEX = new RegExp(
  `^(\\d{4}[/.-]\\d{1,2}[/.-]\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?[ /.-]+${MONTH_WORD}\\.?(?:[ ,./-]+(?:\\d{4}|\\d{2}(?!\\s+${MONTH_WORD}\\b)))?|${MONTH_WORD}\\.?[ /.-]+\\d{1,2}(?:st|nd|rd|th)?(?:[ ,./-]+(?:\\d{4}|\\d{2}(?!\\s+${MONTH_WORD}\\b)))?|\\d{1,2}[/.-]\\d{1,2})(?=\\t|\\s{1,})`,
  "i",
);

const MAX_STATEMENT_LINE_SCAN_CHARS = 2_000;

function normalizeLineForScan(raw: string): string {
  return raw.replace(/[^\S\t]+/g, " ").trimEnd().slice(0, MAX_STATEMENT_LINE_SCAN_CHARS);
}

const MONETARY_TOKEN_SCAN =
  /(?:^|[ \t])((?:\( ?)?(?:(?:dr|cr)\.? )?(?:[+\-\u2212\u2013] ?)?(?:(?:(?:[A-Za-z]{2,3} ?[$£€¥]?)|(?:[A-Za-z]\$)|[$£€¥]) ?)?(?:[+\-\u2212\u2013] ?)?(?:\d{1,3}(?:[ ,]\d{3})+|\d+)(?:\.\d{2}|,\d{2})(?: ?(?:[A-Za-z]{3}|[$£€¥]))?[+\-\u2212\u2013]?(?: ?(?:dr|cr)\.?)?(?: ?\))?)(?=$|[ \t])/gi;

interface TextHeaderLayout {
  hasDebit: boolean;
  hasCredit: boolean;
  hasBalance: boolean;
  debitBeforeCredit: boolean;
}

function detectTextHeaderLayout(line: string): TextHeaderLayout | null {
  const lower = line.replace(/\t+/g, " ").toLowerCase();
  if (!/\bdate\b/.test(lower)) return null;
  const debitMatch = /\b(?:debit|debits|withdrawal|withdrawals|money\s+out|paid\s+out|charges?|outflow)\b/.exec(lower);
  const creditMatch = /\b(?:credit|credits|deposit|deposits|money\s+in|paid\s+in|refunds?|inflow)\b/.exec(lower);
  const amountMatch = /\b(?:amount|value|aud|usd|gbp|eur|nzd)\b/.exec(lower);
  if (!debitMatch && !creditMatch && !amountMatch) return null;
  const hasBalance = /\bbalance\b/.test(lower);
  return {
    hasDebit: Boolean(debitMatch),
    hasCredit: Boolean(creditMatch),
    hasBalance,
    debitBeforeCredit:
      debitMatch && creditMatch ? debitMatch.index < creditMatch.index : true,
  };
}

interface RawTextRecord {
  dateRaw: string;
  bodyParts: string[];
  amountTokens: ParsedAmountToken[];
  hadTrailingBalanceCandidate: boolean;
  explicitColumnKind: "debit" | "credit" | null;
}

function extractTrailingAmountsFromSegment(rawSegment: string): {
  textBefore: string;
  amounts: ParsedAmountToken[];
} {
  const segment = normalizeLineForScan(rawSegment);
  const matches: Array<{ start: number; end: number; token: ParsedAmountToken }> = [];
  MONETARY_TOKEN_SCAN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MONETARY_TOKEN_SCAN.exec(segment)) !== null) {
    const rawCandidate = m[1]!;
    const tokStart = m.index + m[0].indexOf(rawCandidate);
    const tokEnd = tokStart + rawCandidate.length;
    const parsed = parseStatementAmountToken(rawCandidate, {
      requireDecimals: true,
    });
    if (!parsed) continue;
    matches.push({ start: tokStart, end: tokEnd, token: parsed });
  }

  if (matches.length === 0) {
    return { textBefore: segment.trim(), amounts: [] };
  }

  // Keep only contiguous trailing monetary tokens (so "AUD 12.00" embedded inside a merchant narration is preserved).
  const trailing: typeof matches = [];
  let cursorEnd = segment.trimEnd().length;
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const item = matches[i]!;
    const gap = segment.slice(item.end, cursorEnd).trim();
    if (gap === "" || gap === "-" || gap === "—") {
      trailing.unshift(item);
      cursorEnd = item.start;
      if (trailing.length >= 3) break;
    } else {
      break;
    }
  }

  if (trailing.length === 0) {
    return { textBefore: segment.trim(), amounts: [] };
  }

  const textBefore = segment.slice(0, trailing[0]!.start).trim();
  return {
    textBefore,
    amounts: trailing.map((t) => t.token),
  };
}

function parseFreeTextStatement(
  rawText: string,
  dateOption: StatementDateOrderOption,
  defaultOrder: StatementDateOrder,
  basePeriod: DatePeriodHint,
  signOption: StatementSignModeOption,
): ParseStatementResult {
  const lines = rawText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map(normalizeLineForScan)
    .filter((l) => l.trim().length > 0);

  let headerLayout: TextHeaderLayout | null = null;
  let openingBalanceCents: number | null = null;
  const rawDateSamples: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const layout = detectTextHeaderLayout(trimmed);
    if (layout) {
      headerLayout = layout;
      continue;
    }
    const lead = LEADING_LINE_DATE_REGEX.exec(trimmed);
    if (lead) {
      rawDateSamples.push(lead[1]!);
    }
  }

  const inferred = inferNumericDateOrder(rawDateSamples, defaultOrder);
  const order = dateOption === "auto" ? inferred.order : dateOption;
  const period = extractDatePeriodFromLines(lines, order, basePeriod);

  const records: RawTextRecord[] = [];
  let skippedBoilerplateCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const maybeLayout = detectTextHeaderLayout(trimmed);
    if (maybeLayout) {
      headerLayout = maybeLayout;
      continue;
    }
    if (PDF_NOISE_LINE_PATTERN.test(trimmed)) {
      continue;
    }

    const lead = LEADING_LINE_DATE_REGEX.exec(trimmed);
    const leadCandidate = lead ? lead[1]! : null;
    const leadRest = lead ? trimmed.slice(lead[0].length).trimStart() : "";
    const looksLikeWrappedDotAmount =
      leadCandidate !== null &&
      /^\d{1,2}\.\d{2}$/.test(leadCandidate) &&
      !/[A-Za-z]/.test(leadRest);
    if (
      lead &&
      leadCandidate &&
      !looksLikeWrappedDotAmount &&
      parseStatementDateCell(leadCandidate, order, period, true) !== null
    ) {
      const dateRaw = leadCandidate;
      let rest = leadRest;

      // If there's a second leading date (e.g. Post Date + Transaction Date), prefer the second
      // when it parses cleanly as a date.
      const secondLead = LEADING_LINE_DATE_REGEX.exec(rest);
      let chosenDateRaw = dateRaw;
      if (
        secondLead &&
        parseStatementDateCell(secondLead[1]!, order, period, true)
      ) {
        chosenDateRaw = secondLead[1]!;
        rest = rest.slice(secondLead[0].length).trimStart();
      }

      const { textBefore, amounts } = extractTrailingAmountsFromSegment(rest);

      if (isBoilerplateDescription(textBefore)) {
        if (
          /opening|brought\s+forward|beginning|previous|starting/i.test(textBefore) &&
          amounts.length > 0 &&
          openingBalanceCents === null
        ) {
          const bal = amounts[amounts.length - 1]!;
          openingBalanceCents = balanceTokenToSignedCents(bal);
        }
        skippedBoilerplateCount += 1;
        continue;
      }

      const explicitColumnKind: "debit" | "credit" | null = null;
      records.push({
        dateRaw: chosenDateRaw,
        bodyParts: textBefore ? [textBefore] : [],
        amountTokens: amounts,
        hadTrailingBalanceCandidate:
          amounts.length >= 2 && (headerLayout?.hasBalance !== false),
        explicitColumnKind,
      });
      continue;
    }

    // Check un-dated opening/closing balance lines for anchor balance.
    if (BOILERPLATE_DESC_PATTERN.test(trimmed)) {
      const { amounts } = extractTrailingAmountsFromSegment(trimmed);
      if (
        /opening|brought\s+forward|beginning|previous|starting/i.test(trimmed) &&
        amounts.length > 0 &&
        openingBalanceCents === null
      ) {
        const bal = amounts[amounts.length - 1]!;
        openingBalanceCents = balanceTokenToSignedCents(bal);
      }
      skippedBoilerplateCount += 1;
      continue;
    }

    // Continuation line belonging to the immediately preceding transaction record.
    const current = records[records.length - 1];
    if (!current) continue;

    if (current.amountTokens.length === 0) {
      const { textBefore, amounts } = extractTrailingAmountsFromSegment(trimmed);
      if (amounts.length > 0) {
        if (textBefore && !isBoilerplateDescription(textBefore)) {
          current.bodyParts.push(textBefore);
        }
        current.amountTokens = amounts;
        current.hadTrailingBalanceCandidate =
          amounts.length >= 2 && (headerLayout?.hasBalance !== false);
        continue;
      }
    }

    // Append concise wrapped merchant details (max 2 extra lines, skipping trailing numbers/footers).
    if (
      current.bodyParts.length < 3 &&
      trimmed.length <= 100 &&
      /[A-Za-z]{2,}/.test(trimmed) &&
      !extractTrailingAmountsFromSegment(trimmed).amounts.length
    ) {
      current.bodyParts.push(trimmed);
    }
  }

  const intermediate: IntermediateRow[] = [];
  let skippedUnparsedCount = 0;

  for (const rec of records) {
    const txDate = parseStatementDateCell(rec.dateRaw, order, period, true);
    const description = cleanDescription(rec.bodyParts.join(" "));
    if (!txDate || rec.amountTokens.length === 0) {
      skippedUnparsedCount += 1;
      continue;
    }
    if (isBoilerplateDescription(description)) {
      skippedBoilerplateCount += 1;
      continue;
    }

    let txTok: ParsedAmountToken;
    let balanceTok: ParsedAmountToken | null = null;
    if (rec.amountTokens.length >= 2 && rec.hadTrailingBalanceCandidate) {
      txTok = rec.amountTokens[0]!;
      balanceTok = rec.amountTokens[rec.amountTokens.length - 1]!;
    } else {
      txTok = rec.amountTokens[0]!;
    }

    if (txTok.absCents === 0) {
      skippedBoilerplateCount += 1;
      continue;
    }

    const balanceCents = balanceTok ? balanceTokenToSignedCents(balanceTok) : null;
    let resolvedAmountCents: number | null = null;
    let rawSignedCents: number | null = null;

    if (rec.explicitColumnKind === "debit" || txTok.explicitKind === "debit") {
      resolvedAmountCents = txTok.absCents;
    } else if (
      rec.explicitColumnKind === "credit" ||
      txTok.explicitKind === "credit"
    ) {
      resolvedAmountCents = -txTok.absCents;
    } else if (txTok.hasExplicitSign) {
      rawSignedCents = txTok.sign * txTok.absCents;
    } else {
      rawSignedCents = txTok.absCents;
    }

    intermediate.push({
      txDate,
      description,
      merchantRaw: description,
      resolvedAmountCents,
      rawSignedCents,
      balanceCents,
      cardLabel: null,
    });
  }

  // On unsigned PDF statements that print a running balance column, exact integer-cent
  // deltas between consecutive balances determine debit vs credit for every single row.
  resolveUnsignedRowsFromBalances(intermediate, openingBalanceCents);

  const warnings: string[] = [];
  const allUnresolvedUnsigned =
    intermediate.length > 0 &&
    intermediate.every(
      (r) =>
        r.resolvedAmountCents === null &&
        r.rawSignedCents !== null &&
        r.rawSignedCents > 0,
    );
  if (allUnresolvedUnsigned && headerLayout?.hasDebit && headerLayout?.hasCredit) {
    warnings.push(
      "This statement did not print +/- signs or matching balances, so rows default to expenses. Review credits before importing.",
    );
  }

  return finalizeRows({
    format: "text",
    intermediate,
    detectedDateOrder: order,
    dateOrderAmbiguous: inferred.ambiguous,
    signOption,
    forcedSignMode:
      signOption === "auto" && allUnresolvedUnsigned ? "debit_positive" : undefined,
    detectedAccountLabel: null,
    skippedBoilerplateCount,
    skippedStatusCount: 0,
    skippedUnparsedCount,
    warnings,
  });
}

function resolveUnsignedRowsFromBalances(
  rows: IntermediateRow[],
  openingBalanceCents: number | null,
): void {
  if (rows.length === 0) return;

  // Determine chronological direction (ascending vs descending) using running balances.
  let ascHits = 0;
  let descHits = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const curr = rows[i]!;
    const absAmt = Math.abs(curr.resolvedAmountCents ?? curr.rawSignedCents ?? 0);
    if (absAmt === 0 || curr.balanceCents === null) continue;
    const prevBal = i === 0 ? openingBalanceCents : rows[i - 1]!.balanceCents;
    if (prevBal !== null && Math.abs(curr.balanceCents - prevBal) === absAmt) {
      ascHits += 1;
    }
    const nextBal = i + 1 < rows.length ? rows[i + 1]!.balanceCents : null;
    if (nextBal !== null && Math.abs(curr.balanceCents - nextBal) === absAmt) {
      descHits += 1;
    }
  }

  if (ascHits === 0 && descHits === 0) return;
  const ascending = ascHits >= descHits;

  // For asset/checking accounts, balance drops on expense (delta < 0).
  // Use keyword hints to detect liability/credit-card running balances where balance rises on expense.
  let debitDropsBalanceVotes = 0;
  let debitRisesBalanceVotes = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const curr = rows[i]!;
    const absAmt = Math.abs(curr.resolvedAmountCents ?? curr.rawSignedCents ?? 0);
    if (absAmt === 0 || curr.balanceCents === null) continue;
    const priorBal = ascending
      ? i === 0
        ? openingBalanceCents
        : rows[i - 1]!.balanceCents
      : i + 1 < rows.length
        ? rows[i + 1]!.balanceCents
        : null;
    if (priorBal === null) continue;
    const delta = curr.balanceCents - priorBal;
    if (Math.abs(delta) !== absAmt) continue;
    if (CREDIT_HINT_PATTERN.test(curr.description)) {
      if (delta > 0) debitDropsBalanceVotes += 2;
      else debitRisesBalanceVotes += 2;
    } else if (delta < 0) {
      debitDropsBalanceVotes += 0.25;
    }
  }
  const debitDropsBalance = debitDropsBalanceVotes >= debitRisesBalanceVotes;

  for (let i = 0; i < rows.length; i += 1) {
    const curr = rows[i]!;
    if (curr.resolvedAmountCents !== null || curr.rawSignedCents === null) continue;
    if (curr.balanceCents === null) continue;
    const priorBal = ascending
      ? i === 0
        ? openingBalanceCents
        : rows[i - 1]!.balanceCents
      : i + 1 < rows.length
        ? rows[i + 1]!.balanceCents
        : null;
    if (priorBal === null) continue;
    const absAmt = Math.abs(curr.rawSignedCents);
    const delta = curr.balanceCents - priorBal;
    if (Math.abs(delta) !== absAmt) continue;
    const isExpense = debitDropsBalance ? delta < 0 : delta > 0;
    curr.resolvedAmountCents = isExpense ? absAmt : -absAmt;
  }
}

function inferSignMode(rows: ReadonlyArray<IntermediateRow>): StatementSignMode {
  const rel = checkBalanceRelation(
    rows.map((r) => r.rawSignedCents),
    rows.map((r) => r.balanceCents),
  );
  if (rel.mode !== null) return rel.mode;

  let negCount = 0;
  let posCount = 0;
  let creditHintNeg = 0;
  let creditHintPos = 0;

  for (const r of rows) {
    if (r.rawSignedCents === null || r.resolvedAmountCents !== null) continue;
    if (r.rawSignedCents < 0) {
      negCount += 1;
      if (CREDIT_HINT_PATTERN.test(r.description)) creditHintNeg += 1;
    } else {
      posCount += 1;
      if (CREDIT_HINT_PATTERN.test(r.description)) creditHintPos += 1;
    }
  }

  if (creditHintNeg > creditHintPos) return "debit_positive";
  if (creditHintPos > creditHintNeg) return "debit_negative";
  if (negCount === 0 && posCount > 0) return "debit_positive";
  return "debit_negative";
}

function finalizeRows(params: {
  format: StatementFormat;
  intermediate: ReadonlyArray<IntermediateRow>;
  detectedDateOrder: StatementDateOrder;
  dateOrderAmbiguous: boolean;
  signOption: StatementSignModeOption;
  forcedSignMode?: StatementSignMode;
  detectedAccountLabel: string | null;
  skippedBoilerplateCount: number;
  skippedStatusCount: number;
  skippedUnparsedCount: number;
  warnings: string[];
}): ParseStatementResult {
  const signModeUsedForSingleColumn = params.intermediate.some(
    (r) => r.resolvedAmountCents === null && r.rawSignedCents !== null,
  );
  const autoMode = params.forcedSignMode ?? inferSignMode(params.intermediate);
  const effectiveSignMode: StatementSignMode =
    params.signOption === "auto" ? autoMode : params.signOption;
  const flipAllResolved =
    !signModeUsedForSingleColumn && params.signOption === "debit_positive";

  const occurrenceCounts = new Map<string, number>();
  const rows: ParsedStatementRow[] = [];

  for (let i = 0; i < params.intermediate.length; i += 1) {
    const item = params.intermediate[i]!;
    let amountCents: number;
    if (item.resolvedAmountCents !== null) {
      amountCents = flipAllResolved
        ? -item.resolvedAmountCents
        : item.resolvedAmountCents;
    } else {
      const raw = item.rawSignedCents ?? 0;
      amountCents = effectiveSignMode === "debit_negative" ? -raw : raw;
    }
    if (!Number.isSafeInteger(amountCents) || amountCents === 0) continue;

    const occKey = `${item.txDate}|${amountCents}|${normalizeMerchant(item.description)}`;
    const occurrenceIndex = (occurrenceCounts.get(occKey) ?? 0) + 1;
    occurrenceCounts.set(occKey, occurrenceIndex);

    rows.push({
      id: `stmt-${i}`,
      txDate: item.txDate,
      description: item.description,
      merchantRaw: item.merchantRaw,
      amountCents,
      cardLabel: item.cardLabel ?? params.detectedAccountLabel,
      occurrenceIndex,
    });
  }

  return {
    format: params.format,
    rows,
    detectedDateOrder: params.detectedDateOrder,
    dateOrderAmbiguous: params.dateOrderAmbiguous,
    detectedSignMode: effectiveSignMode,
    signModeUsedForSingleColumn,
    detectedAccountLabel: params.detectedAccountLabel,
    skippedBoilerplateCount: params.skippedBoilerplateCount,
    skippedStatusCount: params.skippedStatusCount,
    skippedUnparsedCount: params.skippedUnparsedCount,
    warnings: params.warnings,
  };
}

/**
 * Parses a bank statement exported as CSV, TSV, semicolon-delimited text,
 * OFX/QFX, QIF, or extracted PDF / pasted text lines into normalized
 * integer-cent transaction candidates preserving each statement date.
 */
export function parseBankStatementText(
  rawText: string,
  options: ParseStatementOptions = {},
): ParseStatementResult {
  const defaultOrder = options.defaultDateOrder ?? "dmy";
  const dateOption = options.dateOrder ?? "auto";
  const signOption = options.signMode ?? "auto";
  const basePeriod = buildBasePeriodHint(options.referenceDateIso);

  if (!rawText || !rawText.trim()) {
    return {
      format: options.formatHint ?? "text",
      rows: [],
      detectedDateOrder: dateOption === "auto" ? defaultOrder : dateOption,
      dateOrderAmbiguous: false,
      detectedSignMode: signOption === "auto" ? "debit_negative" : signOption,
      signModeUsedForSingleColumn: false,
      detectedAccountLabel: null,
      skippedBoilerplateCount: 0,
      skippedStatusCount: 0,
      skippedUnparsedCount: 0,
      warnings: [],
    };
  }

  const format = detectFormat(rawText, options.fileName, options.formatHint);
  let result: ParseStatementResult;
  if (format === "ofx") {
    result = parseOfxStatement(rawText, basePeriod, signOption);
  } else if (format === "qif") {
    result = parseQifStatement(
      rawText,
      dateOption,
      defaultOrder,
      basePeriod,
      signOption,
    );
  } else if (format === "csv" || format === "tsv") {
    result = parseDelimitedStatement(
      rawText,
      format === "tsv",
      dateOption,
      defaultOrder,
      basePeriod,
      signOption,
    );
  } else {
    result = parseFreeTextStatement(
      rawText,
      dateOption,
      defaultOrder,
      basePeriod,
      signOption,
    );
  }

  if (!options.invertSigns || result.rows.length === 0) {
    return result;
  }

  const occurrenceCounts = new Map<string, number>();
  const flippedRows = result.rows.map((row) => {
    const amountCents = -row.amountCents;
    const occKey = `${row.txDate}|${amountCents}|${normalizeMerchant(row.description)}`;
    const occurrenceIndex = (occurrenceCounts.get(occKey) ?? 0) + 1;
    occurrenceCounts.set(occKey, occurrenceIndex);
    return { ...row, amountCents, occurrenceIndex };
  });
  return {
    ...result,
    detectedSignMode:
      result.detectedSignMode === "debit_negative"
        ? "debit_positive"
        : "debit_negative",
    rows: flippedRows,
  };
}
