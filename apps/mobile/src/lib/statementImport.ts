import {
  MAX_BANK_STATEMENT_BATCH_SIZE,
  buildStatementDedupeInput,
  type BankStatementItemInput,
  type ParsedStatementRow,
  type StatementFormat,
} from "@budget-app/shared";
import { sha256Hex } from "./id";

export const MAX_STATEMENT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_PDF_TIMEOUT_MS = 45_000;
const HASH_BATCH_SIZE = 32;
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;

const SPREADSHEET_EXT_RE = /\.(?:xlsx?|xlsm|xlsb|ods|numbers)$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|heic|heif|webp|gif|bmp|tiff?)$/i;
const UNSUPPORTED_BINARY_EXT_RE = /\.(?:zip|rar|7z|tar|gz|docx?|rtf|pages|exe|dmg|mp[34]|mov|avi)$/i;

export interface PickedStatementAsset {
  uri: string;
  name: string;
  size?: number | null;
  mimeType?: string | null;
  /** Present on Web picks when `expo-document-picker` returns a browser `File`. */
  webFile?: Blob | null;
}

export interface StatementFileIo {
  getFileSize(asset: PickedStatementAsset): Promise<number | null>;
  readHeaderBytes(asset: PickedStatementAsset, length: number): Promise<Uint8Array>;
  readUtf8Text(asset: PickedStatementAsset): Promise<string>;
  deleteTempFile(uri: string): Promise<boolean>;
}

export type PdfUploadSource =
  | { kind: "native_uri"; uri: string }
  | { kind: "web_blob"; blob: Blob };

export interface ExtractedPdfResult {
  lines: string[];
  pageCount: number;
  totalPages: number;
  truncatedPages: boolean;
}

export interface EphemeralStatementPayload {
  rawText: string;
  formatHint?: StatementFormat;
  pageCount: number | null;
  truncatedPages: boolean;
  tempFileRemoved: boolean;
  wasPdf: boolean;
}

export function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_SIGNATURE.length) return false;
  for (let i = 0; i < PDF_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PDF_SIGNATURE[i]) return false;
  }
  return true;
}

export function isPdfAssetMeta(name: string, mimeType?: string | null): boolean {
  const lowerName = name.trim().toLowerCase();
  const lowerMime = (mimeType ?? "").trim().toLowerCase();
  return lowerName.endsWith(".pdf") || lowerMime === "application/pdf";
}

export function validatePickedStatementMetadata(
  name: string,
  size?: number | null,
): string | null {
  const trimmed = name.trim();
  if (SPREADSHEET_EXT_RE.test(trimmed)) {
    return "Spreadsheet files aren't supported directly. Export your statement as CSV or PDF from your bank instead.";
  }
  if (IMAGE_EXT_RE.test(trimmed)) {
    return "Photos and screenshots aren't supported. Export a digital PDF, CSV, OFX, or QIF statement from your bank instead.";
  }
  if (UNSUPPORTED_BINARY_EXT_RE.test(trimmed)) {
    return "Unsupported file type. Choose a PDF, CSV, TSV, OFX, QFX, or QIF bank statement.";
  }
  if (typeof size === "number" && Number.isFinite(size)) {
    if (size <= 0) {
      return "This file is empty. Choose a bank statement that contains transactions.";
    }
    if (size > MAX_STATEMENT_FILE_BYTES) {
      return "Bank statements must be 10 MB or smaller. Try exporting a shorter date range or a CSV file.";
    }
  }
  return null;
}

/**
 * Reads a picked statement ephemerally (on-device for CSV/TSV/OFX/QFX/QIF/text,
 * or streamed to the stateless PDF text extractor using a generic filename) and
 * unconditionally removes the temporary picked cache copy inside `finally`.
 */
export async function processPickedStatementAsset(
  asset: PickedStatementAsset,
  io: StatementFileIo,
  extractPdf: (source: PdfUploadSource) => Promise<ExtractedPdfResult>,
  onStageChange?: (stage: "reading" | "parsing_pdf" | "cleaning") => void,
): Promise<EphemeralStatementPayload> {
  let payload: EphemeralStatementPayload | null = null;
  try {
    onStageChange?.("reading");
    const metaErr = validatePickedStatementMetadata(asset.name, asset.size);
    if (metaErr) {
      throw new Error(metaErr);
    }

    const actualSize = await io.getFileSize(asset);
    const sizeErr = validatePickedStatementMetadata(asset.name, actualSize);
    if (sizeErr) {
      throw new Error(sizeErr);
    }

    const header = await io.readHeaderBytes(asset, 5);
    const pdf = isPdfAssetMeta(asset.name, asset.mimeType) || hasPdfSignature(header);

    if (pdf) {
      if (header.byteLength > 0 && !hasPdfSignature(header)) {
        throw new Error(
          "This file does not look like a valid PDF. Try re-downloading it or exporting a CSV statement.",
        );
      }
      onStageChange?.("parsing_pdf");
      const source: PdfUploadSource = asset.webFile
        ? { kind: "web_blob", blob: asset.webFile }
        : { kind: "native_uri", uri: asset.uri };
      const extracted = await extractPdf(source);
      payload = {
        rawText: extracted.lines.join("\n"),
        formatHint: "text",
        pageCount: extracted.pageCount,
        truncatedPages: extracted.truncatedPages,
        tempFileRemoved: false,
        wasPdf: true,
      };
      return payload;
    }

    // Reject obviously binary non-PDF files (NUL bytes inside header).
    if (header.includes(0)) {
      throw new Error(
        "Unsupported binary file. Choose a PDF, CSV, TSV, OFX, QFX, or QIF bank statement.",
      );
    }

    const rawText = await io.readUtf8Text(asset);
    if (rawText.length > MAX_STATEMENT_FILE_BYTES) {
      throw new Error(
        "Bank statements must be 10 MB or smaller. Try exporting a shorter date range.",
      );
    }
    if (!rawText.trim()) {
      throw new Error("This file is empty.");
    }

    payload = {
      rawText,
      pageCount: null,
      truncatedPages: false,
      tempFileRemoved: false,
      wasPdf: false,
    };
    return payload;
  } finally {
    onStageChange?.("cleaning");
    const removed = await io.deleteTempFile(asset.uri).catch(() => false);
    if (payload) {
      payload.tempFileRemoved = removed;
    }
  }
}

export interface ExtractPdfRequestOptions {
  functionUrl: string;
  anonKey: string;
  accessToken: string;
  source: PdfUploadSource;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Streams a PDF to the stateless `parse-bank-statement` Edge Function under the
 * generic filename `"statement.pdf"` (avoiding sending personal filenames) and
 * returns reconstructed text lines without caching.
 */
export async function uploadPdfForLineExtraction(
  options: ExtractPdfRequestOptions,
): Promise<ExtractedPdfResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PDF_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const form = new FormData();
  if (options.source.kind === "web_blob") {
    form.append("file", options.source.blob, "statement.pdf");
  } else {
    form.append("file", {
      uri: options.source.uri,
      name: "statement.pdf",
      type: "application/pdf",
    } as unknown as Blob);
  }

  let response: Response;
  try {
    response = await fetchFn(options.functionUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        apikey: options.anonKey,
        "Cache-Control": "no-store",
      },
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        "Processing this PDF timed out. Try a shorter statement or export a CSV file from your bank.",
      );
    }
    throw new Error(
      "Could not reach the statement parser right now. Check your connection and try again, or import a CSV file.",
    );
  } finally {
    clearTimeout(timer);
  }

  const parsedBody = (await response.json().catch(() => null)) as {
    error?: unknown;
    lines?: unknown;
    pageCount?: unknown;
    totalPages?: unknown;
    truncatedPages?: unknown;
  } | null;

  if (!response.ok) {
    const serverMsg =
      typeof parsedBody?.error === "string" && parsedBody.error.trim().length > 0
        ? parsedBody.error.trim()
        : null;
    if (response.status === 401) {
      throw new Error("Your session expired. Sign in again and try importing.");
    }
    if (response.status === 403) {
      throw new Error("Your account is not linked to an active household profile.");
    }
    if (response.status === 413) {
      throw new Error(
        serverMsg ?? "Bank statements must be 10 MB or smaller.",
      );
    }
    throw new Error(
      serverMsg ??
        "Could not read this PDF. Try exporting a CSV, OFX, or QIF statement from your bank.",
    );
  }

  if (
    !parsedBody ||
    !Array.isArray(parsedBody.lines) ||
    !parsedBody.lines.every((l) => typeof l === "string")
  ) {
    throw new Error("Received an unexpected response while reading the PDF.");
  }

  return {
    lines: parsedBody.lines,
    pageCount:
      typeof parsedBody.pageCount === "number" ? parsedBody.pageCount : 1,
    totalPages:
      typeof parsedBody.totalPages === "number" ? parsedBody.totalPages : 1,
    truncatedPages: parsedBody.truncatedPages === true,
  };
}

/**
 * Computes deterministic occurrence-indexed SHA-256 `ingestDedupeKey` values
 * for selected statement rows before calling the atomic import RPC.
 */
export async function buildStatementImportItems(
  rows: ReadonlyArray<ParsedStatementRow>,
  memberId: string,
  cardLabelOverride?: string | null,
  exactSkippedRows: ReadonlyArray<ParsedStatementRow> = [],
): Promise<BankStatementItemInput[]> {
  const overrideClean = cardLabelOverride?.trim().slice(0, 100) || null;
  const encodeRow = async (
    row: ParsedStatementRow,
    skipInsert: boolean,
  ): Promise<BankStatementItemInput> => {
    const preimage = buildStatementDedupeInput({
      memberId,
      txDate: row.txDate,
      amountCents: row.amountCents,
      description: row.description,
      occurrenceIndex: row.occurrenceIndex,
    });
    const ingestDedupeKey = await sha256Hex(preimage);
    return {
      txDate: row.txDate,
      description: row.description.trim().slice(0, 200),
      merchantRaw: row.merchantRaw.trim().slice(0, 200) || null,
      amountCents: row.amountCents,
      cardLabel: overrideClean ?? row.cardLabel ?? null,
      ingestDedupeKey,
      ...(skipInsert ? { skipInsert: true } : {}),
    };
  };

  // Emit client-excluded exact duplicates first so multiset deduplication
  // reserves their matched DB rows before evaluating repeat same-day charges.
  const work: Array<{ row: ParsedStatementRow; skipInsert: boolean }> = [
    ...exactSkippedRows.map((row) => ({ row, skipInsert: true })),
    ...rows.map((row) => ({ row, skipInsert: false })),
  ];
  const out = new Array<BankStatementItemInput>(work.length);
  for (let start = 0; start < work.length; start += HASH_BATCH_SIZE) {
    const slice = work.slice(start, start + HASH_BATCH_SIZE);
    const encoded = await Promise.all(
      slice.map((entry) => encodeRow(entry.row, entry.skipInsert)),
    );
    for (let i = 0; i < encoded.length; i += 1) {
      out[start + i] = encoded[i]!;
    }
  }
  return out;
}

/**
 * Splits large statements into RPC-sized batches while sorting by date and
 * keeping identical calendar dates together whenever possible so server-side
 * 1-to-1 multiset duplicate matching evaluates same-day rows atomically.
 */
export function chunkStatementImportItems<T extends { txDate: string }>(
  items: ReadonlyArray<T>,
  maxBatchSize = MAX_BANK_STATEMENT_BATCH_SIZE,
): T[][] {
  if (items.length === 0) return [];
  const cap = Math.max(1, maxBatchSize);
  const sorted = [...items].sort((a, b) => a.txDate.localeCompare(b.txDate));
  const batches: T[][] = [];
  let cursor = 0;

  while (cursor < sorted.length) {
    let end = Math.min(cursor + cap, sorted.length);
    if (end < sorted.length) {
      const boundaryDate = sorted[end]!.txDate;
      let backtrack = end;
      while (backtrack > cursor && sorted[backtrack - 1]!.txDate === boundaryDate) {
        backtrack -= 1;
      }
      if (backtrack > cursor) {
        end = backtrack;
      }
    }
    batches.push(sorted.slice(cursor, end));
    cursor = end;
  }
  return batches;
}
