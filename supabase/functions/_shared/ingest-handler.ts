import { sha256Hex, timingSafeEqualText } from "./crypto.ts";
import {
  buildIngestDedupeInput,
  isValidIsoDate,
  parseCurrencyToCents,
  readBodyWithLimit,
} from "./domain.ts";

const MAX_BODY_BYTES = 16_384;
const MAX_TIMESTAMP_LEN = 64;
const MAX_CLIENT_EVENT_ID_LEN = 128;
const MIN_OCCURRED_YEAR = 1970;
const MAX_OCCURRED_YEAR = 2100;
const DEFAULT_TIMEZONE = "Australia/Sydney";
const LEADING_DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})/;
const LEADING_YMD_PATTERN = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[T\s])/;
const EXPLICIT_NON_UTC_OFFSET_PATTERN = /[+-](?!00:?00)\d{2}:?\d{2}$/;

export interface IngestMemberRecord {
  id: string;
  householdId: string;
  isActive: boolean;
  ingestTokenHash: string;
}

export interface IngestTxParams {
  householdId: string;
  memberId: string;
  txDate: string;
  occurredAt: string;
  merchantRaw: string;
  description: string;
  amountCents: number;
  cardLabel: string | null;
  ingestDedupeKey: string;
}

export interface IngestRepository {
  findMemberByTokenHash(tokenHash: string): Promise<IngestMemberRecord | null>;
  ingestApplePayTx(params: IngestTxParams): Promise<{
    deduplicated: boolean;
    transaction: Record<string, unknown>;
  }>;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store, private",
    },
  });
}

function parseValidatedOccurredAt(raw: string): Date | null {
  if (raw.length > MAX_TIMESTAMP_LEN) return null;
  const leadingYmd = LEADING_YMD_PATTERN.exec(raw);
  if (leadingYmd) {
    const year = Number(leadingYmd[1]);
    const padded = `${leadingYmd[1]}-${leadingYmd[2]!.padStart(2, "0")}-${leadingYmd[3]!.padStart(2, "0")}`;
    if (
      !isValidIsoDate(padded) ||
      year < MIN_OCCURRED_YEAR ||
      year > MAX_OCCURRED_YEAR
    ) {
      return null;
    }
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  const parsedDate = new Date(ms);
  const utcYear = parsedDate.getUTCFullYear();
  if (utcYear < MIN_OCCURRED_YEAR || utcYear > MAX_OCCURRED_YEAR) {
    return null;
  }
  return parsedDate;
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone,
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value ?? "";
    const m = parts.find((p) => p.type === "month")?.value ?? "";
    const d = parts.find((p) => p.type === "day")?.value ?? "";
    const candidate = `${y}-${m}-${d}`;
    if (isValidIsoDate(candidate)) {
      return candidate;
    }
  } catch {
    // Invalid caller-supplied IANA timezone; fall through to UTC ISO date.
  }
  return date.toISOString().slice(0, 10);
}

function resolveTimeZone(
  candidate: string | null | undefined,
  fallback: string,
): string {
  const clean = candidate?.trim() ?? "";
  if (clean.length === 0 || clean.length > 64) return fallback;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: clean });
    return clean;
  } catch {
    return fallback;
  }
}

function extractLocalTxDate(
  occurredAtRaw: string,
  fallbackNow: Date,
  timeZone: string,
): string {
  const trimmed = occurredAtRaw.trim();
  // Preserve caller's local calendar date verbatim when an explicit non-UTC offset
  // (e.g. `2026-12-08T00:30:00+11:00`) or date-only string (`2026-12-08`) is supplied.
  if (
    isValidIsoDate(trimmed) ||
    EXPLICIT_NON_UTC_OFFSET_PATTERN.test(trimmed)
  ) {
    const match = LEADING_DATE_PATTERN.exec(trimmed);
    if (match && isValidIsoDate(match[1]!)) {
      return match[1]!;
    }
  }
  const ms = Date.parse(trimmed);
  return formatDateInTimeZone(
    Number.isFinite(ms) ? new Date(ms) : fallbackNow,
    timeZone,
  );
}

export function createIngestHandler(deps: {
  repo: IngestRepository;
  now?: () => Date;
  defaultTimeZone?: string;
}) {
  const getNow = deps.now ?? (() => new Date());
  const defaultTz = resolveTimeZone(deps.defaultTimeZone, DEFAULT_TIMEZONE);

  return async function handleIngest(req: Request): Promise<Response> {
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const token = req.headers.get("X-Ingest-Token")?.trim() ?? "";
    if (token.length === 0 || token.length > 256) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const tokenHash = await sha256Hex(token);
    let member: IngestMemberRecord | null;
    try {
      member = await deps.repo.findMemberByTokenHash(tokenHash);
    } catch {
      return jsonResponse({ error: "Internal server error" }, 500);
    }
    if (
      !member ||
      !member.isActive ||
      !(await timingSafeEqualText(member.ingestTokenHash, tokenHash))
    ) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const bodyRead = await readBodyWithLimit(req, MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      return jsonResponse({ error: "Payload too large" }, 413);
    }
    const rawBody = bodyRead.text;

    let parsed: Record<string, unknown>;
    try {
      const candidate: unknown = JSON.parse(rawBody);
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        return jsonResponse({ error: "JSON object body required" }, 400);
      }
      parsed = candidate as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    const primaryMerchant =
      typeof parsed.merchant === "string" ? parsed.merchant.trim() : "";
    const fallbackName =
      typeof parsed.name === "string" ? parsed.name.trim() : "";
    const merchantRaw = primaryMerchant || fallbackName;
    if (merchantRaw.length === 0 || merchantRaw.length > 200) {
      return jsonResponse({ error: "merchant must be 1..200 characters" }, 400);
    }

    const rawAmount = parsed.amount;
    if (typeof rawAmount !== "string" && typeof rawAmount !== "number") {
      return jsonResponse({ error: "amount is required" }, 400);
    }

    let amountCents: number;
    try {
      amountCents = parseCurrencyToCents(rawAmount);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : "Invalid amount" },
        400,
      );
    }

    const nowDate = getNow();
    const occurredAtRaw =
      typeof parsed.occurred_at === "string" && parsed.occurred_at.trim().length > 0
        ? parsed.occurred_at.trim()
        : nowDate.toISOString();

    const occurredAtDate = parseValidatedOccurredAt(occurredAtRaw);
    if (!occurredAtDate) {
      return jsonResponse({ error: "Invalid occurred_at timestamp" }, 400);
    }

    const requestedTz =
      typeof parsed.timezone === "string"
        ? parsed.timezone
        : req.headers.get("X-Timezone");
    const effectiveTz = resolveTimeZone(requestedTz, defaultTz);

    let txDate: string;
    if (typeof parsed.tx_date === "string" && parsed.tx_date.trim().length > 0) {
      const candidateDate = parsed.tx_date.trim();
      if (!isValidIsoDate(candidateDate)) {
        return jsonResponse({ error: "Invalid tx_date (expected YYYY-MM-DD)" }, 400);
      }
      txDate = candidateDate;
    } else {
      txDate = extractLocalTxDate(occurredAtRaw, nowDate, effectiveTz);
    }

    const rawCard =
      typeof parsed.card_label === "string" && parsed.card_label.trim().length > 0
        ? parsed.card_label
        : typeof parsed.card === "string"
          ? parsed.card
          : "";
    const cardLabel =
      rawCard.trim().length > 0 ? rawCard.trim().slice(0, 100) : null;

    const rawClientEventId =
      typeof parsed.client_event_id === "string"
        ? parsed.client_event_id.trim()
        : "";
    if (rawClientEventId.length > MAX_CLIENT_EVENT_ID_LEN) {
      return jsonResponse(
        { error: "client_event_id must be 128 characters or fewer" },
        400,
      );
    }
    const clientEventId = rawClientEventId.length > 0 ? rawClientEventId : null;

    const canonicalInput = buildIngestDedupeInput({
      memberId: member.id,
      cardLabel,
      amountCents,
      merchant: merchantRaw,
      occurredAt: occurredAtRaw,
      clientEventId,
    });
    const ingestDedupeKey = await sha256Hex(canonicalInput);

    let result: { deduplicated: boolean; transaction: Record<string, unknown> };
    try {
      result = await deps.repo.ingestApplePayTx({
        householdId: member.householdId,
        memberId: member.id,
        txDate,
        occurredAt: occurredAtDate.toISOString(),
        merchantRaw,
        description: merchantRaw,
        amountCents,
        cardLabel,
        ingestDedupeKey,
      });
    } catch {
      return jsonResponse({ error: "Internal server error" }, 500);
    }

    return jsonResponse(
      {
        deduplicated: result.deduplicated,
        transaction: result.transaction,
      },
      result.deduplicated ? 200 : 201,
    );
  };
}
