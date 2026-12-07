export interface IngestDedupeInput {
  memberId: string;
  cardLabel?: string | null;
  amountCents: number;
  merchant: string;
  occurredAt: string;
  clientEventId?: string | null;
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

/**
 * Builds the canonical plain-text input hashed with SHA-256 to derive
 * `transactions.ingest_dedupe_key`. Identical Shortcut retries hash to
 * the exact same digest even if formatted with different timezone offsets.
 */
export function buildIngestDedupeInput(input: IngestDedupeInput): string {
  const explicit = input.clientEventId?.trim();
  if (explicit) {
    return `v1|evt|${input.memberId}|${explicit}`;
  }

  const card = normalizeMerchant(input.cardLabel ?? "");
  const merchant = normalizeMerchant(input.merchant);
  const ts = truncateIsoToSeconds(input.occurredAt);
  return `v1|tap|${input.memberId}|${card}|${input.amountCents}|${merchant}|${ts}`;
}
