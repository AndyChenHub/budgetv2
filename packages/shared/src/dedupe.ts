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

export interface StatementDedupeInput {
  memberId: string;
  txDate: string; // YYYY-MM-DD
  amountCents: number;
  description: string;
  /** 1-based sequence among identical (txDate, amountCents, description) rows inside the same statement. */
  occurrenceIndex: number;
}

/**
 * Builds the canonical plain-text input hashed with SHA-256 into
 * `transactions.ingest_dedupe_key` for bank statement rows. The raw statement
 * file is never stored; re-uploading the exact same statement generates the
 * same occurrence-indexed keys so duplicates are skipped while genuine repeat
 * purchases (e.g. two identical coffees on the same day) stay distinct.
 */
export function buildStatementDedupeInput(input: StatementDedupeInput): string {
  const merchant = normalizeMerchant(input.description);
  const occ =
    Number.isSafeInteger(input.occurrenceIndex) && input.occurrenceIndex >= 1
      ? input.occurrenceIndex
      : 1;
  return `v1|stmt|${input.memberId}|${input.txDate}|${input.amountCents}|${merchant}|${occ}`;
}

const RAIL_PREFIX_PATTERNS = [
  /^(?:visa\s+debit\s+purchase|visa\s+purchase|visa\s+debit|visa\s+credit|visa\s+aud|visa)\b[\s:*-]*/i,
  /^(?:mastercard\s+debit|mastercard\s+purchase|mastercard|mc\s+purchase)\b[\s:*-]*/i,
  /^(?:eftpos\s+debit|eftpos\s+purchase|eftpos\s+credit|eftpos|debit\s+card\s+purchase|card\s+purchase|pos\s+purchase|pos\s+debit|contactless|tap\s+and\s+pay)\b[\s:*-]*/i,
  /^(?:direct\s+debit|direct\s+credit|osko\s+payment(?:\s+(?:to|from))?|fast\s+transfer(?:\s+(?:to|from))?|payid(?:\s+(?:to|from))?|bpay(?:\s+payment)?|pending)\b[\s:*-]*/i,
  /^(?:paypal|pp|sq|sp|ls|tst|smp|iz|zettle|stripe)\s*\*\s*/i,
];

const INLINE_NOISE_PATTERNS = [
  /\b(?:value|val|effective|eff|trans(?:action)?|post(?:ed|ing)?)\s*date\s*:?\s*\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/gi,
  /\bcard\s*(?:ending(?:\s+in)?|no\.?|number|#)?\s*[x*•]{0,12}\d{4}\b/gi,
  /\b[x*•]{2,}\d{3,6}\b/gi,
  /\b(?:auth|ref|reference|receipt|trace|seq|terminal|term|store)(?:\s*(?:no\.?|#|id|:)\s*[a-z0-9-]{2,}|\s+(?=[a-z0-9-]*\d)[a-z0-9-]{3,})\b/gi,
  /\b(?:aud|usd|nzd|gbp|eur|cad)\s+\d+(?:[.,]\d{2})\b/gi,
];

const NOISE_STOP_WORDS = new Set([
  "au",
  "aus",
  "australia",
  "nsw",
  "vic",
  "qld",
  "wa",
  "sa",
  "tas",
  "act",
  "nt",
  "us",
  "usa",
  "uk",
  "gb",
  "gbr",
  "nz",
  "nzl",
  "ca",
  "can",
  "sg",
  "sgp",
  "pty",
  "ltd",
  "limited",
  "inc",
  "llc",
  "corp",
  "co",
  "plc",
  "gmbh",
  "the",
  "and",
  "for",
  "from",
  "to",
  "of",
  "at",
  "in",
  "on",
  "payment",
  "purchase",
  "debit",
  "credit",
  "transfer",
  "card",
  "metro",
  "online",
  "com",
  "net",
  "org",
]);

/**
 * Strips common banking/card-rail noise from merchant descriptors so
 * settled bank lines (e.g. `"VISA PURCHASE WOOLWORTHS 1234 SYDNEY NSW AU"`)
 * can match concise Apple Pay tap names (e.g. `"Woolworths"`).
 */
export function canonicalizeStatementMerchant(value: string): string {
  let working = value.normalize("NFKC").trim().toLowerCase();
  if (!working) return "";

  let prev = "";
  while (working !== prev) {
    prev = working;
    for (const pattern of RAIL_PREFIX_PATTERNS) {
      working = working.replace(pattern, "");
    }
    working = working.trim();
  }

  for (const pattern of INLINE_NOISE_PATTERNS) {
    working = working.replace(pattern, " ");
  }

  // Collapse punctuation into spaces, preserving apostrophe-joined words like "mcdonald's".
  const cleaned = working
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "";

  const tokens = cleaned.split(/\s+/);
  const filtered = tokens.filter((tok) => {
    if (NOISE_STOP_WORDS.has(tok)) return false;
    if (/^\d{3,}$/.test(tok)) return false;
    return tok.length >= 1;
  });

  if (filtered.length > 0 && filtered.some((tok) => /[a-z]/.test(tok))) {
    return filtered.join(" ");
  }
  return cleaned;
}

export interface StatementCandidateForDedupe {
  id: string;
  txDate: string; // YYYY-MM-DD
  amountCents: number;
  description: string;
  merchantRaw?: string | null;
}

export interface ExistingTransactionForDedupe {
  id: string;
  memberId: string;
  status: "inbox" | "logged" | "dismissed" | "deleted";
  budgetScope: "personal" | "together";
  txDate: string; // YYYY-MM-DD
  description: string;
  merchantRaw: string | null;
  categoryType: string | null;
  amountCents: number;
}

export type StatementDuplicateKind = "none" | "exact" | "possible";

export interface StatementDuplicateMatch {
  kind: StatementDuplicateKind;
  matchedTransactionId: string | null;
  matchedDescription: string | null;
  matchedDate: string | null;
  matchedStatus: "inbox" | "logged" | null;
  matchedCategory: string | null;
  matchedMemberId: string | null;
  matchedIsSharedPartner: boolean;
  reason: string | null;
}

const MAX_SETTLEMENT_LAG_DAYS = 3;

function isoDateToDayNumber(isoDate: string): number {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3) return Number.NaN;
  const [y, m, d] = parts;
  if (!y || !m || !d) return Number.NaN;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function getMerchantAliases(
  description: string,
  merchantRaw?: string | null,
): { rawNorms: string[]; canonicals: string[]; tokens: Set<string> } {
  const rawNorms: string[] = [];
  const canonicals: string[] = [];
  const tokens = new Set<string>();
  const inputs = merchantRaw && merchantRaw !== description
    ? [description, merchantRaw]
    : [description];

  for (const text of inputs) {
    const norm = normalizeMerchant(text);
    if (norm && !rawNorms.includes(norm)) rawNorms.push(norm);
    const canon = canonicalizeStatementMerchant(text);
    if (canon && !canonicals.includes(canon)) {
      canonicals.push(canon);
      for (const tok of canon.split(" ")) {
        if (tok.length >= 2) tokens.add(tok);
      }
    }
  }
  return { rawNorms, canonicals, tokens };
}

function isExactMerchantMatch(
  a: ReturnType<typeof getMerchantAliases>,
  b: ReturnType<typeof getMerchantAliases>,
): boolean {
  for (const r of a.rawNorms) {
    if (b.rawNorms.includes(r)) return true;
  }
  for (const c of a.canonicals) {
    if (c.length >= 2 && b.canonicals.includes(c)) return true;
  }
  return false;
}

function scoreMerchantSimilarity(
  a: ReturnType<typeof getMerchantAliases>,
  b: ReturnType<typeof getMerchantAliases>,
): number {
  if (isExactMerchantMatch(a, b)) return 1;

  for (const ca of a.canonicals) {
    for (const cb of b.canonicals) {
      const shorter = ca.length <= cb.length ? ca : cb;
      const longer = ca.length <= cb.length ? cb : ca;
      if (shorter.length >= 4 && longer.includes(shorter)) {
        return 0.85;
      }
      const compactShort = shorter.replace(/\s+/g, "");
      const compactLong = longer.replace(/\s+/g, "");
      if (compactShort.length >= 5 && compactLong.includes(compactShort)) {
        return 0.82;
      }
    }
  }

  if (a.tokens.size === 0 || b.tokens.size === 0) return 0;

  let overlap = 0;
  let longestSharedAlpha = 0;
  for (const tok of a.tokens) {
    if (b.tokens.has(tok)) {
      overlap += 1;
      if (/^[a-z]+$/.test(tok) && tok.length > longestSharedAlpha) {
        longestSharedAlpha = tok.length;
      }
    }
  }
  if (overlap === 0) return 0;

  const union = a.tokens.size + b.tokens.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  if (longestSharedAlpha >= 5) {
    return Math.max(0.7, jaccard);
  }
  if (overlap >= 2) {
    return Math.max(0.65, jaccard);
  }
  return jaccard;
}

const NO_MATCH: StatementDuplicateMatch = {
  kind: "none",
  matchedTransactionId: null,
  matchedDescription: null,
  matchedDate: null,
  matchedStatus: null,
  matchedCategory: null,
  matchedMemberId: null,
  matchedIsSharedPartner: false,
  reason: null,
};

/**
 * Classifies parsed bank statement rows against existing stored `inbox` and
 * `logged` transactions using greedy 1-to-1 multiset matching so:
 *  - Identical rows already saved for this member are locked as `"exact"`.
 *  - Genuine duplicate charges in the same statement (e.g. 2 identical coffees
 *    when only 1 is stored) only suppress the stored count.
 *  - Delayed card settlements (`±3` days, same exact integer cents, matching
 *    merchant), same-day renamed same-amount entries, and matching partner
 *    `together` transactions are surfaced as `"possible"` matches so the user
 *    avoids double-counting Apple Pay taps while staying able to opt back in.
 */
export function classifyStatementDuplicates(
  candidates: ReadonlyArray<StatementCandidateForDedupe>,
  existingTransactions: ReadonlyArray<ExistingTransactionForDedupe>,
  memberId: string,
): Record<string, StatementDuplicateMatch> {
  const results: Record<string, StatementDuplicateMatch> = {};
  for (const c of candidates) {
    results[c.id] = NO_MATCH;
  }
  if (candidates.length === 0 || existingTransactions.length === 0) {
    return results;
  }

  const eligibleExisting = existingTransactions
    .filter(
      (tx) =>
        (tx.status === "inbox" || tx.status === "logged") &&
        (tx.memberId === memberId ||
          (tx.status === "logged" && tx.budgetScope === "together")),
    )
    .map((tx) => ({
      tx,
      isOwn: tx.memberId === memberId,
      dayNum: isoDateToDayNumber(tx.txDate),
      aliases: getMerchantAliases(tx.description, tx.merchantRaw),
    }));

  const existingByAmount = new Map<number, typeof eligibleExisting>();
  for (const entry of eligibleExisting) {
    const bucket = existingByAmount.get(entry.tx.amountCents);
    if (bucket) {
      bucket.push(entry);
    } else {
      existingByAmount.set(entry.tx.amountCents, [entry]);
    }
  }

  const candidateMeta = candidates.map((c) => ({
    candidate: c,
    dayNum: isoDateToDayNumber(c.txDate),
    aliases: getMerchantAliases(c.description, c.merchantRaw),
  }));

  const usedExistingIds = new Set<string>();
  const matchedCandidateIds = new Set<string>();

  // Pass 1: exact same-day, same-amount, same-merchant matches owned by this member.
  for (const cm of candidateMeta) {
    const bucket = existingByAmount.get(cm.candidate.amountCents);
    if (!bucket) continue;
    const exactOwn = bucket.find(
      (entry) =>
        entry.isOwn &&
        !usedExistingIds.has(entry.tx.id) &&
        entry.tx.txDate === cm.candidate.txDate &&
        isExactMerchantMatch(cm.aliases, entry.aliases),
    );
    if (exactOwn) {
      usedExistingIds.add(exactOwn.tx.id);
      matchedCandidateIds.add(cm.candidate.id);
      results[cm.candidate.id] = {
        kind: "exact",
        matchedTransactionId: exactOwn.tx.id,
        matchedDescription: exactOwn.tx.description,
        matchedDate: exactOwn.tx.txDate,
        matchedStatus: exactOwn.tx.status === "inbox" ? "inbox" : "logged",
        matchedCategory: exactOwn.tx.categoryType,
        matchedMemberId: exactOwn.tx.memberId,
        matchedIsSharedPartner: false,
        reason: "Already saved",
      };
    }
  }

  // Pass 2: scored greedy matching for settlement-lag (±3 days), same-day renamed,
  // or matching partner Together rows.
  interface ScoredPair {
    candidateId: string;
    existing: (typeof eligibleExisting)[number];
    dayDiff: number;
    similarity: number;
    score: number;
    reason: string;
  }
  const pairs: ScoredPair[] = [];

  for (const cm of candidateMeta) {
    if (matchedCandidateIds.has(cm.candidate.id)) continue;
    if (!Number.isFinite(cm.dayNum)) continue;
    const bucket = existingByAmount.get(cm.candidate.amountCents);
    if (!bucket) continue;

    for (const entry of bucket) {
      if (usedExistingIds.has(entry.tx.id)) continue;
      if (!Number.isFinite(entry.dayNum)) continue;
      const dayDiff = Math.abs(cm.dayNum - entry.dayNum);
      if (dayDiff > MAX_SETTLEMENT_LAG_DAYS) continue;

      const similarity = scoreMerchantSimilarity(cm.aliases, entry.aliases);
      if (entry.isOwn) {
        if (similarity >= 0.5) {
          const reason =
            dayDiff === 0
              ? "Similar entry on same day"
              : `${dayDiff}d apart · likely card settlement`;
          pairs.push({
            candidateId: cm.candidate.id,
            existing: entry,
            dayDiff,
            similarity,
            score: 100 + similarity * 20 - dayDiff * 5,
            reason,
          });
        } else if (dayDiff === 0) {
          pairs.push({
            candidateId: cm.candidate.id,
            existing: entry,
            dayDiff,
            similarity,
            score: 50,
            reason: "Same date and amount",
          });
        }
      } else if (similarity >= 0.5) {
        pairs.push({
          candidateId: cm.candidate.id,
          existing: entry,
          dayDiff,
          similarity,
          score: 80 + similarity * 20 - dayDiff * 5,
          reason:
            dayDiff === 0
              ? "Shared Together entry on same day"
              : `Shared Together entry · ${dayDiff}d apart`,
        });
      }
    }
  }

  pairs.sort((a, b) => b.score - a.score || a.dayDiff - b.dayDiff);
  for (const pair of pairs) {
    if (
      matchedCandidateIds.has(pair.candidateId) ||
      usedExistingIds.has(pair.existing.tx.id)
    ) {
      continue;
    }
    matchedCandidateIds.add(pair.candidateId);
    usedExistingIds.add(pair.existing.tx.id);
    results[pair.candidateId] = {
      kind: "possible",
      matchedTransactionId: pair.existing.tx.id,
      matchedDescription: pair.existing.tx.description,
      matchedDate: pair.existing.tx.txDate,
      matchedStatus: pair.existing.tx.status === "inbox" ? "inbox" : "logged",
      matchedCategory: pair.existing.tx.categoryType,
      matchedMemberId: pair.existing.tx.memberId,
      matchedIsSharedPartner: !pair.existing.isOwn,
      reason: pair.reason,
    };
  }

  return results;
}
