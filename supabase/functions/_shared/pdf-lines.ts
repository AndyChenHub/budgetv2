export interface PositionedPdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfLineRow {
  y: number;
  maxHeight: number;
  items: PositionedPdfTextItem[];
}

interface ColumnAnchors {
  debitX: number;
  creditX: number;
  balanceX: number | null;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // "%PDF-"
export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_PAGES = 60;
export const MAX_ITEMS_PER_PAGE = 5_000;
export const MAX_TOTAL_LINES = 15_000;
export const MAX_LINE_CHARS = 1_000;
export const MAX_TOTAL_CHARS = 2_000_000;
const MIN_TEXT_CHARS_PER_DOCUMENT = 20;

const DEBIT_HEADER_RE =
  /^(?:debit|debits|withdrawal|withdrawals|money\s+out|paid\s+out|outflow|out|charges?|spent|dr)$/i;
const CREDIT_HEADER_RE =
  /^(?:credit|credits|deposit|deposits|money\s+in|paid\s+in|inflow|in|refunds?|cr)$/i;
const BALANCE_HEADER_RE =
  /^(?:balance|running\s+balance|closing\s+balance|available\s+balance|bal)$/i;

const UNSIGNED_AMOUNT_RE =
  /^(?:(?:[A-Za-z]{2,3}\s*[$£€¥]?)|(?:[A-Za-z]\$)|[$£€¥])?\s*(?:\d{1,3}(?:[,\s]\d{3})+|\d+)(?:\.\d{2}|,\d{2})$/;

/** Returns true when `bytes` begins with the ASCII `%PDF-` signature. */
export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false;
  for (let i = 0; i < PDF_MAGIC.length; i += 1) {
    if (bytes[i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

/**
 * Counts visible non-whitespace alphanumeric characters extracted across all
 * pages so scanned image-only PDFs are reliably flagged with a clear message.
 */
export function countMeaningfulPdfChars(lines: ReadonlyArray<string>): number {
  let total = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 1) {
      const ch = line.charCodeAt(i);
      const isDigit = ch >= 48 && ch <= 57;
      const isUpper = ch >= 65 && ch <= 90;
      const isLower = ch >= 97 && ch <= 122;
      if (isDigit || isUpper || isLower) {
        total += 1;
        if (total >= MIN_TEXT_CHARS_PER_DOCUMENT) return total;
      }
    }
  }
  return total;
}

export function isLikelyScannedPdf(lines: ReadonlyArray<string>): boolean {
  return countMeaningfulPdfChars(lines) < MIN_TEXT_CHARS_PER_DOCUMENT;
}

function itemCenterX(item: PositionedPdfTextItem): number {
  return item.x + Math.max(0, item.width) / 2;
}

function mergeAdjacentTokens(items: PositionedPdfTextItem[]): PositionedPdfTextItem[] {
  const merged: PositionedPdfTextItem[] = [];
  for (const raw of items) {
    const str = raw.str.replace(/\u00A0/g, " ");
    if (!str.trim()) continue;
    const prev = merged[merged.length - 1];
    if (prev) {
      const avgChar =
        prev.str.length > 0 && prev.width > 0
          ? prev.width / prev.str.length
          : Math.max(4, prev.height * 0.5);
      const gap = raw.x - (prev.x + prev.width);
      // Merge glyphs/fragments inside the same cell or phrase (small space gap).
      if (gap >= -avgChar * 0.6 && gap <= Math.max(8, avgChar * 1.65)) {
        const needsSpace =
          gap > avgChar * 0.24 &&
          !prev.str.endsWith(" ") &&
          !str.startsWith(" ");
        if (prev.str.length < MAX_LINE_CHARS) {
          prev.str = `${prev.str}${needsSpace ? " " : ""}${str}`.slice(0, MAX_LINE_CHARS);
        }
        prev.width = Math.max(prev.x + prev.width, raw.x + raw.width) - prev.x;
        prev.height = Math.max(prev.height, raw.height);
        continue;
      }
    }
    merged.push({
      str: str.trim().slice(0, MAX_LINE_CHARS),
      x: raw.x,
      y: raw.y,
      width: Math.max(0, raw.width),
      height: Math.max(1, raw.height),
    });
  }
  return merged.map((m) => ({ ...m, str: m.str.replace(/\s+/g, " ").trim() }));
}

function detectColumnAnchors(cells: ReadonlyArray<PositionedPdfTextItem>): ColumnAnchors | null {
  let debitX: number | null = null;
  let creditX: number | null = null;
  let balanceX: number | null = null;

  for (const cell of cells) {
    const norm = cell.str
      .replace(/\([^)]*\)/g, " ")
      .replace(/[$£€¥]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!norm) continue;
    const rightEdge = cell.x + Math.max(0, cell.width);
    const center = itemCenterX(cell);
    // Right-aligned monetary headers align cleanly near the midpoint between center and right edge.
    const anchor = (center + rightEdge) / 2;
    if (debitX === null && DEBIT_HEADER_RE.test(norm)) {
      debitX = anchor;
    } else if (creditX === null && CREDIT_HEADER_RE.test(norm)) {
      creditX = anchor;
    } else if (balanceX === null && BALANCE_HEADER_RE.test(norm)) {
      balanceX = anchor;
    }
  }

  if (debitX !== null && creditX !== null && Math.abs(debitX - creditX) >= 24) {
    return { debitX, creditX, balanceX };
  }
  return null;
}

function annotateSplitColumnToken(
  cell: PositionedPdfTextItem,
  anchors: ColumnAnchors | null,
): string {
  if (!anchors || cell.str.length > 40) return cell.str;
  if (!UNSIGNED_AMOUNT_RE.test(cell.str)) return cell.str;

  const anchor = (itemCenterX(cell) + cell.x + Math.max(0, cell.width)) / 2;
  const distDebit = Math.abs(anchor - anchors.debitX);
  const distCredit = Math.abs(anchor - anchors.creditX);
  const distBalance =
    anchors.balanceX !== null
      ? Math.abs(anchor - anchors.balanceX)
      : Number.POSITIVE_INFINITY;
  const colSpacing = Math.abs(anchors.debitX - anchors.creditX);
  const maxSnapDist = Math.max(36, colSpacing * 0.62);

  if (distBalance < distDebit && distBalance < distCredit) {
    return cell.str;
  }
  if (distDebit < distCredit && distDebit <= maxSnapDist) {
    return `${cell.str} DR`;
  }
  if (distCredit < distDebit && distCredit <= maxSnapDist) {
    return `${cell.str} CR`;
  }
  return cell.str;
}

/**
 * Groups positioned PDF.js text fragments from a single page into visually
 * ordered lines (top-to-bottom, left-to-right), preserving column breaks as
 * tabs (`\t`) and tagging unsigned amounts with `DR` / `CR` whenever distinct
 * Debit and Credit header column X coordinates appear on the page.
 */
export function groupPdfTextItemsToLines(
  rawItems: ReadonlyArray<PositionedPdfTextItem>,
  inheritedAnchors: ColumnAnchors | null = null,
): { lines: string[]; anchors: ColumnAnchors | null } {
  const usable = rawItems
    .filter(
      (it) =>
        typeof it.str === "string" &&
        it.str.trim().length > 0 &&
        Number.isFinite(it.x) &&
        Number.isFinite(it.y),
    )
    .slice(0, MAX_ITEMS_PER_PAGE);
  if (usable.length === 0) {
    return { lines: [], anchors: inheritedAnchors };
  }

  // Sort top-to-bottom (PDF y increases upward), then left-to-right.
  const sorted = [...usable].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfLineRow[] = [];

  for (const item of sorted) {
    const height = Math.max(6, Math.min(36, Math.abs(item.height) || 10));
    let matched: PdfLineRow | null = null;
    let bestDy = Number.POSITIVE_INFINITY;
    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 6); i -= 1) {
      const row = rows[i]!;
      const tolerance = Math.max(2.5, Math.min(row.maxHeight, height) * 0.45);
      const dy = Math.abs(row.y - item.y);
      if (dy <= tolerance && dy < bestDy) {
        bestDy = dy;
        matched = row;
      }
    }
    if (matched) {
      matched.items.push(item);
      matched.maxHeight = Math.max(matched.maxHeight, height);
    } else {
      rows.push({ y: item.y, maxHeight: height, items: [item] });
    }
  }

  rows.sort((a, b) => b.y - a.y);

  let anchors = inheritedAnchors;
  const lines: string[] = [];

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    const cells = mergeAdjacentTokens(row.items);
    if (cells.length === 0) continue;

    const detected = detectColumnAnchors(cells);
    if (detected) {
      anchors = detected;
      lines.push(cells.map((c) => c.str).join("\t"));
      continue;
    }

    const rendered = cells.map((c, idx) => {
      // Never tag a date/description token in the first column.
      if (idx === 0) return c.str;
      return annotateSplitColumnToken(c, anchors);
    });
    const line = rendered.join("\t").trim().slice(0, MAX_LINE_CHARS);
    if (line.length > 0) {
      lines.push(line);
      if (lines.length >= MAX_TOTAL_LINES) break;
    }
  }

  return { lines, anchors };
}

/** Classifies PDF.js load failures without echoing raw PDF metadata or user content. */
export function classifyPdfError(err: unknown): {
  status: number;
  code: "PASSWORD_REQUIRED" | "INVALID_PDF" | "PARSE_FAILED";
  message: string;
} {
  const name =
    err && typeof err === "object" && "name" in err
      ? String((err as { name?: unknown }).name ?? "")
      : "";
  const msg =
    err && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : "";
  if (
    /PasswordException/i.test(name) ||
    /password|encrypted/i.test(msg)
  ) {
    return {
      status: 422,
      code: "PASSWORD_REQUIRED",
      message:
        "This PDF is password-protected. Export an unlocked PDF or a CSV statement from your bank instead.",
    };
  }
  if (/InvalidPDFException|FormatError|MissingPDFException/i.test(name)) {
    return {
      status: 400,
      code: "INVALID_PDF",
      message:
        "This file could not be read as a valid PDF bank statement. Try re-downloading it or exporting a CSV file.",
    };
  }
  return {
    status: 500,
    code: "PARSE_FAILED",
    message:
      "We could not extract text from this PDF. Try exporting a CSV, OFX, or QIF file from your bank.",
  };
}
