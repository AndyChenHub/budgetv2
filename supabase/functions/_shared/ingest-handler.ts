import { sha256Hex, timingSafeEqualText } from "./crypto.ts";
import {
  buildIngestDedupeInput,
  isValidIsoDate,
  parseCurrencyToCents,
  readBodyWithLimit,
} from "./domain.ts";

const MAX_BODY_BYTES = 16_384;
const MAX_TIMESTAMP_LEN = 64;
const LEADING_DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})/;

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
    headers: { "Content-Type": "application/json" },
  });
}

function extractLocalTxDate(occurredAtRaw: string, fallbackNow: Date): string {
  const match = LEADING_DATE_PATTERN.exec(occurredAtRaw.trim());
  if (match && isValidIsoDate(match[1]!)) {
    return match[1]!;
  }
  return fallbackNow.toISOString().slice(0, 10);
}

export function createIngestHandler(deps: {
  repo: IngestRepository;
  now?: () => Date;
}) {
  const getNow = deps.now ?? (() => new Date());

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

    const merchantRaw =
      typeof parsed.merchant === "string" ? parsed.merchant.trim() : "";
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

    if (
      occurredAtRaw.length > MAX_TIMESTAMP_LEN ||
      Number.isNaN(Date.parse(occurredAtRaw))
    ) {
      return jsonResponse({ error: "Invalid occurred_at timestamp" }, 400);
    }

    let txDate: string;
    if (typeof parsed.tx_date === "string" && parsed.tx_date.trim().length > 0) {
      const candidateDate = parsed.tx_date.trim();
      if (!isValidIsoDate(candidateDate)) {
        return jsonResponse({ error: "Invalid tx_date (expected YYYY-MM-DD)" }, 400);
      }
      txDate = candidateDate;
    } else {
      txDate = extractLocalTxDate(occurredAtRaw, nowDate);
    }

    const cardLabel =
      typeof parsed.card_label === "string" && parsed.card_label.trim().length > 0
        ? parsed.card_label.trim().slice(0, 100)
        : null;

    const clientEventId =
      typeof parsed.client_event_id === "string" &&
      parsed.client_event_id.trim().length > 0
        ? parsed.client_event_id.trim().slice(0, 128)
        : null;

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
        occurredAt: new Date(Date.parse(occurredAtRaw)).toISOString(),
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
