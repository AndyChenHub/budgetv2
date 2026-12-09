import { createClient } from "@supabase/supabase-js";
import { getDocumentProxy } from "unpdf";
import {
  MAX_ITEMS_PER_PAGE,
  MAX_LINE_CHARS,
  MAX_PDF_PAGES,
  MAX_PDF_UPLOAD_BYTES,
  MAX_TOTAL_CHARS,
  MAX_TOTAL_LINES,
  classifyPdfError,
  groupPdfTextItemsToLines,
  hasPdfMagicHeader,
  isLikelyScannedPdf,
  type PositionedPdfTextItem,
} from "../_shared/pdf-lines.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PDF_EXTRACT_TIMEOUT_MS = 20_000;

const allowedOriginsRaw = (Deno.env.get("ALLOWED_ORIGINS") ?? "").trim();
const allowedOrigins: Set<string> | null =
  allowedOriginsRaw.length > 0
    ? new Set(
        allowedOriginsRaw
          .split(",")
          .map((o) => o.trim())
          .filter((o) => o.length > 0),
      )
    : null;

function buildResponseHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, cache-control",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (allowedOrigins) {
    const origin = req.headers.get("origin")?.trim() ?? "";
    if (origin.length > 0 && allowedOrigins.has(origin)) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Vary"] = "Origin";
    }
  } else {
    headers["Access-Control-Allow-Origin"] = "*";
  }
  return headers;
}

class PdfExtractionError extends Error {
  readonly code: "PDF_TOO_COMPLEX" | "PARSE_TIMEOUT";
  readonly status: number;

  constructor(
    code: "PDF_TOO_COMPLEX" | "PARSE_TIMEOUT",
    status: number,
    message: string,
  ) {
    super(message);
    this.name = "PdfExtractionError";
    this.code = code;
    this.status = status;
  }
}

function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers,
  });
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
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
  return merged;
}

async function extractPdfBytesFromRequest(
  req: Request,
  headers: Record<string, string>,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: Response }> {
  const declaredLen = Number(req.headers.get("content-length") ?? "");
  if (
    Number.isFinite(declaredLen) &&
    declaredLen > MAX_PDF_UPLOAD_BYTES + 262_144
  ) {
    return {
      ok: false,
      response: jsonResponse(
        {
          code: "FILE_TOO_LARGE",
          error: "Bank statements must be 10 MB or smaller.",
        },
        413,
        headers,
      ),
    };
  }

  const rawContentType = req.headers.get("content-type") ?? "";
  const contentType = rawContentType.toLowerCase();
  if (contentType.includes("multipart/form-data")) {
    if (!req.body) {
      return {
        ok: false,
        response: jsonResponse(
          { code: "INVALID_PDF", error: "Empty request body." },
          400,
          headers,
        ),
      };
    }
    // Stream through byte limit first so chunked uploads without Content-Length cannot bypass the 10 MB cap.
    const rawMultipart = await readStreamWithLimit(
      req.body,
      MAX_PDF_UPLOAD_BYTES + 262_144,
    );
    if (!rawMultipart) {
      return {
        ok: false,
        response: jsonResponse(
          {
            code: "FILE_TOO_LARGE",
            error: "Bank statements must be 10 MB or smaller.",
          },
          413,
          headers,
        ),
      };
    }
    let form: FormData;
    try {
      const boundedReq = new Request("http://localhost/upload", {
        method: "POST",
        headers: { "content-type": rawContentType },
        body: rawMultipart,
      });
      form = await boundedReq.formData();
    } catch {
      return {
        ok: false,
        response: jsonResponse(
          { code: "INVALID_PDF", error: "Could not read uploaded statement." },
          400,
          headers,
        ),
      };
    } finally {
      try {
        rawMultipart.fill(0);
      } catch {
        // Already detached.
      }
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size <= 0) {
      return {
        ok: false,
        response: jsonResponse(
          { code: "INVALID_PDF", error: "Missing or empty PDF file upload." },
          400,
          headers,
        ),
      };
    }
    if (file.size > MAX_PDF_UPLOAD_BYTES) {
      return {
        ok: false,
        response: jsonResponse(
          {
            code: "FILE_TOO_LARGE",
            error: "Bank statements must be 10 MB or smaller.",
          },
          413,
          headers,
        ),
      };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { ok: true, bytes };
  }

  if (!req.body) {
    return {
      ok: false,
      response: jsonResponse(
        { code: "INVALID_PDF", error: "Empty request body." },
        400,
        headers,
      ),
    };
  }

  const bytes = await readStreamWithLimit(req.body, MAX_PDF_UPLOAD_BYTES);
  if (!bytes) {
    return {
      ok: false,
      response: jsonResponse(
        {
          code: "FILE_TOO_LARGE",
          error: "Bank statements must be 10 MB or smaller.",
        },
        413,
        headers,
      ),
    };
  }
  return { ok: true, bytes };
}

/**
 * Stateless PDF text extractor: reads the uploaded statement strictly in RAM,
 * reconstructs column-aware text lines for client-side transaction parsing,
 * zeroes the buffer, and never writes to Storage, disk, Postgres, or logs.
 */
Deno.serve(async (req: Request): Promise<Response> => {
  const headers = buildResponseHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, headers);
  }

  const authHeader = req.headers.get("authorization") ?? "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return jsonResponse({ error: "Sign in required." }, 401, headers);
  }

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(
      { error: "Statement parser service is not configured." },
      500,
      headers,
    );
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) {
    return jsonResponse({ error: "Invalid or expired session." }, 401, headers);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });
  const { data: memberRow, error: memberErr } = await adminClient
    .from("members")
    .select("id")
    .eq("auth_user_id", userData.user.id)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (memberErr || !memberRow) {
    return jsonResponse(
      { error: "Forbidden: active household membership required." },
      403,
      headers,
    );
  }

  const payload = await extractPdfBytesFromRequest(req, headers);
  if (!payload.ok) {
    return payload.response;
  }

  const pdfBytes = payload.bytes;
  if (!hasPdfMagicHeader(pdfBytes)) {
    pdfBytes.fill(0);
    return jsonResponse(
      {
        code: "INVALID_PDF",
        error: "Please choose a valid PDF bank statement (or CSV, OFX, or QIF).",
      },
      400,
      headers,
    );
  }

  let doc: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const extractAllLines = async () => {
    const loadedDoc = await getDocumentProxy(pdfBytes, {
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      disableAutoFetch: true,
      disableStream: true,
      useWorkerFetch: false,
    });
    if (timedOut) {
      await loadedDoc.destroy().catch(() => undefined);
      return { allLines: [] as string[], pagesToRead: 0, totalPages: 0 };
    }
    doc = loadedDoc;

    const totalPages = loadedDoc.numPages;
    const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES);
    const allLines: string[] = [];
    let totalChars = 0;
    let anchors: ReturnType<typeof groupPdfTextItemsToLines>["anchors"] = null;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum += 1) {
      if (timedOut) break;
      const page = await loadedDoc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        if (timedOut) break;
        const positioned: PositionedPdfTextItem[] = [];
        for (const raw of textContent.items) {
          if (!raw || typeof raw !== "object" || !("str" in raw)) continue;
          if (positioned.length >= MAX_ITEMS_PER_PAGE) {
            throw new PdfExtractionError(
              "PDF_TOO_COMPLEX",
              422,
              "This PDF contains too much text to process safely. Try a shorter statement or export a CSV file from your bank.",
            );
          }
          const item = raw as {
            str: string;
            transform?: number[];
            width?: number;
            height?: number;
          };
          const tx = Array.isArray(item.transform) ? item.transform : [];
          const x = typeof tx[4] === "number" ? tx[4] : 0;
          const y = typeof tx[5] === "number" ? tx[5] : 0;
          const height =
            typeof item.height === "number" && item.height > 0
              ? item.height
              : Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || 10;
          const width = typeof item.width === "number" ? item.width : 0;
          positioned.push({
            str: item.str.slice(0, MAX_LINE_CHARS),
            x,
            y,
            width,
            height,
          });
        }
        const grouped = groupPdfTextItemsToLines(positioned, anchors);
        anchors = grouped.anchors;
        for (const rawLine of grouped.lines) {
          const line =
            rawLine.length > MAX_LINE_CHARS
              ? rawLine.slice(0, MAX_LINE_CHARS)
              : rawLine;
          totalChars += line.length;
          if (allLines.length >= MAX_TOTAL_LINES || totalChars > MAX_TOTAL_CHARS) {
            throw new PdfExtractionError(
              "PDF_TOO_COMPLEX",
              422,
              "This PDF contains too much text to process safely. Try a shorter statement or export a CSV file from your bank.",
            );
          }
          allLines.push(line);
        }
      } finally {
        page.cleanup();
      }
    }

    return { allLines, pagesToRead, totalPages };
  };

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        reject(
          new PdfExtractionError(
            "PARSE_TIMEOUT",
            504,
            "Processing this PDF timed out. Try a shorter statement or export a CSV file from your bank.",
          ),
        );
      }, PDF_EXTRACT_TIMEOUT_MS);
    });

    const { allLines, pagesToRead, totalPages } = await Promise.race([
      extractAllLines(),
      timeoutPromise,
    ]);

    if (isLikelyScannedPdf(allLines)) {
      return jsonResponse(
        {
          code: "SCANNED_PDF",
          error:
            "This PDF looks like a scanned image without selectable text. Download the digital PDF, CSV, or OFX export from your bank instead.",
        },
        422,
        headers,
      );
    }

    return jsonResponse(
      {
        lines: allLines,
        pageCount: pagesToRead,
        totalPages,
        truncatedPages: totalPages > MAX_PDF_PAGES,
      },
      200,
      headers,
    );
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      console.error(`parse-bank-statement error: ${err.code}`);
      return jsonResponse({ code: err.code, error: err.message }, err.status, headers);
    }
    const classified = classifyPdfError(err);
    // Log strictly the classified code — never PDF contents, names, or amounts.
    console.error(`parse-bank-statement error: ${classified.code}`);
    return jsonResponse(
      { code: classified.code, error: classified.message },
      classified.status,
      headers,
    );
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (doc) {
      await doc.destroy().catch(() => undefined);
    }
    try {
      pdfBytes.fill(0);
    } catch {
      // Buffer already detached/released by PDF runtime.
    }
  }
});
