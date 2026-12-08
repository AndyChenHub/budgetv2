import { sha256Hex, timingSafeEqualText } from "./crypto.ts";
import {
  columnLetterToIndex,
  extractBoundedTableRows,
  isValidUuid,
  normalizeMerchant,
  parseMonthlyTabTitle,
  parseSheetConfig,
  quoteSheetTabName,
  readBodyWithLimit,
  type SheetConfig,
} from "./domain.ts";
import type { SheetsReadGateway } from "./sheets-client.ts";

const MAX_BODY_BYTES = 4_096;
const MAX_SYNC_SECRET_LEN = 256;
const MAX_TABS_PER_PULL = 48;
const MAX_ROWS_PER_TAB = 2_000;
const MAX_SCAN_SHEET_ROW = 2_500;
const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface PullHouseholdRecord {
  id: string;
  categories: string[];
  sheetConfig: SheetConfig;
}

export interface PullMemberRecord {
  id: string;
  sheetCode: string;
  isActive: boolean;
}

export interface ReconcileRowPayload {
  dedupe_key: string;
  tx_date: string;
  description: string;
  category_type: string;
  amount_cents: number;
  row_index: number;
}

export interface ReconcileTabResult {
  inserted: number;
  restored: number;
  removed: number;
  active: number;
}

export interface PullRepository {
  getHousehold(householdId: string): Promise<PullHouseholdRecord | null>;
  listActiveMembers(householdId: string): Promise<PullMemberRecord[]>;
  reconcileTab(params: {
    householdId: string;
    memberId: string;
    sheetGid: number;
    tabTitle: string;
    rows: ReconcileRowPayload[];
  }): Promise<ReconcileTabResult>;
}

export interface PullSheetsSummary {
  tabsScanned: number;
  tabsSkipped: number;
  months: string[];
  inserted: number;
  restored: number;
  removed: number;
  activeImported: number;
  skippedAppTagged: number;
  warnings: string[];
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS_HEADERS },
  });
}

/**
 * Pure, injectable Edge Function handler for read-only pulling of historical
 * monthly Google Sheets tabs (`{Mmm}{YY} {sheetCode}`) into Supabase Postgres.
 *
 * Security invariants:
 * - Requires EITHER a verified Supabase Auth JWT linked to an active member
 *   (householdId derived strictly from membership, never trusted from body)
 *   OR the server-side `X-Sync-Secret` worker token.
 * - Never writes to Google Sheets (100% read-only against the spreadsheet).
 * - Skips rows already carrying `"t"` Developer Metadata (app-owned rows).
 * - Returns only aggregate counts; never echoes personal transaction text/amounts.
 */
export function createPullHandler(deps: {
  syncSecret: string;
  resolveMemberHouseholdByJwt: (jwt: string) => Promise<string | null>;
  repo: PullRepository;
  sheets: SheetsReadGateway;
  cooldownMs?: number;
  nowMs?: () => number;
}) {
  const cooldownMs = deps.cooldownMs ?? 0;
  const nowMs = deps.nowMs ?? (() => Date.now());
  const lastPullByHousehold = new Map<string, number>();

  return async function handlePull(req: Request): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response("ok", { status: 200, headers: CORS_HEADERS });
    }
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    // 1. Authenticate caller BEFORE reading or parsing request body (fail fast).
    const providedSecret = req.headers.get("X-Sync-Secret")?.trim() ?? "";
    const hasSecretAuth =
      deps.syncSecret.length > 0 &&
      providedSecret.length > 0 &&
      providedSecret.length <= MAX_SYNC_SECRET_LEN &&
      (await timingSafeEqualText(providedSecret, deps.syncSecret));

    let verifiedMemberHouseholdId: string | null = null;
    if (!hasSecretAuth) {
      const authHeader = req.headers.get("Authorization") ?? "";
      const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
      const jwt = bearerMatch?.[1]?.trim() ?? "";
      if (jwt.length === 0) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }
      verifiedMemberHouseholdId = await deps
        .resolveMemberHouseholdByJwt(jwt)
        .catch(() => null);
      if (!verifiedMemberHouseholdId) {
        return jsonResponse(
          { error: "Forbidden: account not linked to an active household member" },
          403,
        );
      }
    }

    // 2. Read & validate bounded JSON body after auth succeeds.
    const bodyRead = await readBodyWithLimit(req, MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      return jsonResponse({ error: "Payload too large" }, 413);
    }

    let requestedHouseholdId: string | undefined;
    let monthFilter: Set<string> | null = null;
    try {
      if (bodyRead.text.trim().length > 0) {
        const parsed = JSON.parse(bodyRead.text) as {
          householdId?: unknown;
          months?: unknown;
        };
        if (parsed.householdId !== undefined) {
          if (typeof parsed.householdId !== "string" || !isValidUuid(parsed.householdId)) {
            return jsonResponse({ error: "Invalid householdId" }, 400);
          }
          requestedHouseholdId = parsed.householdId.trim();
        }
        if (parsed.months !== undefined) {
          if (!Array.isArray(parsed.months) || parsed.months.length > 36) {
            return jsonResponse({ error: "Invalid months filter" }, 400);
          }
          const validMonths = new Set<string>();
          for (const item of parsed.months) {
            if (typeof item !== "string" || !MONTH_KEY_PATTERN.test(item.trim())) {
              return jsonResponse({ error: "Invalid month key (expected YYYY-MM)" }, 400);
            }
            validMonths.add(item.trim());
          }
          if (validMonths.size > 0) {
            monthFilter = validMonths;
          }
        }
      }
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    let householdId: string;
    if (hasSecretAuth) {
      if (!requestedHouseholdId) {
        return jsonResponse({ error: "householdId is required with X-Sync-Secret" }, 400);
      }
      householdId = requestedHouseholdId;
    } else {
      if (requestedHouseholdId && requestedHouseholdId !== verifiedMemberHouseholdId) {
        return jsonResponse({ error: "Forbidden: household mismatch" }, 403);
      }
      householdId = verifiedMemberHouseholdId!;
      if (cooldownMs > 0) {
        const now = nowMs();
        const prev = lastPullByHousehold.get(householdId) ?? 0;
        if (now - prev < cooldownMs) {
          return jsonResponse(
            { error: "Please wait a few seconds before pulling from Google Sheets again." },
            429,
          );
        }
        lastPullByHousehold.set(householdId, now);
      }
    }

    let household: PullHouseholdRecord | null;
    let members: PullMemberRecord[];
    try {
      [household, members] = await Promise.all([
        deps.repo.getHousehold(householdId),
        deps.repo.listActiveMembers(householdId),
      ]);
    } catch {
      return jsonResponse({ error: "Failed to load household configuration" }, 500);
    }

    if (!household) {
      return jsonResponse({ error: "Household not found" }, 404);
    }

    let cfg: SheetConfig;
    try {
      cfg = parseSheetConfig(household.sheetConfig);
    } catch {
      return jsonResponse({ error: "Invalid sheet_config" }, 400);
    }
    if (!cfg.verifiedLayout) {
      return jsonResponse({ error: "Sheet layout is not verified" }, 409);
    }

    const memberByCode = new Map<string, PullMemberRecord>();
    for (const m of members) {
      if (!m.isActive) continue;
      const codeNorm = m.sheetCode.trim().toLowerCase();
      if (codeNorm.length > 0) {
        memberByCode.set(codeNorm, m);
      }
    }

    if (memberByCode.size === 0) {
      return jsonResponse({
        tabsScanned: 0,
        tabsSkipped: 0,
        months: [],
        inserted: 0,
        restored: 0,
        removed: 0,
        activeImported: 0,
        skippedAppTagged: 0,
        warnings: ["No active members with sheet_code configured."],
      } satisfies PullSheetsSummary, 200);
    }

    const colLetters = [
      cfg.columns.date,
      cfg.columns.transaction,
      cfg.columns.type,
      cfg.columns.amount,
    ];
    const sortedCols = colLetters
      .map((letter) => ({ letter, idx: columnLetterToIndex(letter) }))
      .sort((a, b) => a.idx - b.idx);
    const minCol = sortedCols[0]!;
    const maxCol = sortedCols[sortedCols.length - 1]!;
    const dateOffset = columnLetterToIndex(cfg.columns.date) - minCol.idx;
    const txOffset = columnLetterToIndex(cfg.columns.transaction) - minCol.idx;
    const typeOffset = columnLetterToIndex(cfg.columns.type) - minCol.idx;
    const amountOffset = columnLetterToIndex(cfg.columns.amount) - minCol.idx;

    try {
      const allTabs = await deps.sheets.listTabs(cfg.spreadsheetId);
      const targets = allTabs
        .map((tab) => {
          const parsed = parseMonthlyTabTitle(tab.title);
          if (!parsed) return null;
          const member = memberByCode.get(parsed.sheetCodeNorm);
          if (!member) return null;
          if (monthFilter && !monthFilter.has(parsed.monthKey)) return null;
          return { tab, parsed, member };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        // Most recent months first so any >48-tab workbook still prioritizes latest history.
        .sort((a, b) => b.parsed.monthKey.localeCompare(a.parsed.monthKey));

      const warnings: string[] = [];
      const cappedTargets = targets.slice(0, MAX_TABS_PER_PULL);
      if (targets.length > MAX_TABS_PER_PULL) {
        warnings.push(
          `Workbook has ${targets.length} matching tabs; synced the ${MAX_TABS_PER_PULL} most recent.`,
        );
      }

      if (cappedTargets.length === 0) {
        return jsonResponse({
          tabsScanned: 0,
          tabsSkipped: 0,
          months: [],
          inserted: 0,
          restored: 0,
          removed: 0,
          activeImported: 0,
          skippedAppTagged: 0,
          warnings: ["No matching monthly tabs found."],
        } satisfies PullSheetsSummary, 200);
      }

      const [taggedMap, sliceMap] = await Promise.all([
        deps.sheets.listAllAppTaggedRows(
          cfg,
          cappedTargets.map((t) => t.tab),
        ),
        deps.sheets.batchGetColumnSlices(
          cfg.spreadsheetId,
          cappedTargets.map((t) => ({
            sheetId: t.tab.sheetId,
            title: t.tab.title,
            rangeA1: `${quoteSheetTabName(t.tab.title)}!${minCol.letter}1:${maxCol.letter}${MAX_SCAN_SHEET_ROW}`,
          })),
        ),
      ]);

      let tabsScanned = 0;
      let tabsSkipped = 0;
      let inserted = 0;
      let restored = 0;
      let removed = 0;
      let activeImported = 0;
      let skippedAppTagged = 0;
      const monthSet = new Set<string>();

      for (const target of cappedTargets) {
        const rawRows = sliceMap.get(target.tab.sheetId) ?? [];
        const skipRowIndices = taggedMap.get(target.tab.sheetId);

        const extracted = extractBoundedTableRows(rawRows, {
          headerMarker: cfg.headerMarker,
          footerMarker: cfg.footerMarker,
          dateOffset,
          txOffset,
          typeOffset,
          amountOffset,
          fallbackHeaderRowCount: cfg.headerRowCount,
          fallbackYear: target.parsed.year,
          fallbackMonth: target.parsed.month,
          amountSign: cfg.amountSign,
          categories: household.categories,
          skipRowIndices,
        });

        if (!extracted.foundHeader) {
          tabsSkipped += 1;
          warnings.push(
            `Skipped tab "${target.tab.title}" (missing "${cfg.headerMarker}" header).`,
          );
          continue;
        }

        if (extracted.rows.length > MAX_ROWS_PER_TAB) {
          tabsSkipped += 1;
          warnings.push(
            `Skipped tab "${target.tab.title}" (exceeds ${MAX_ROWS_PER_TAB} rows).`,
          );
          continue;
        }

        // Compute deterministic content + occurrence-index dedupe keys so identical
        // same-day purchases (e.g. two coffees) both import, while row shifts above
        // them never create duplicates on subsequent pulls.
        const occurrenceCounts = new Map<string, number>();
        const payloadRows: ReconcileRowPayload[] = [];
        for (const r of extracted.rows) {
          const sig = `${r.txDate}|${normalizeMerchant(r.description)}|${r.categoryType.trim().toLowerCase()}|${r.amountCents}`;
          const occ = occurrenceCounts.get(sig) ?? 0;
          occurrenceCounts.set(sig, occ + 1);
          const digest = await sha256Hex(
            `sheet_v1|${cfg.spreadsheetId}|${target.tab.sheetId}|${target.member.id}|${sig}|${occ}`,
          );
          payloadRows.push({
            dedupe_key: `sheet:${target.tab.sheetId}:${digest.slice(0, 48)}`,
            tx_date: r.txDate,
            description: r.description,
            category_type: r.categoryType,
            amount_cents: r.amountCents,
            row_index: r.rowIndex,
          });
        }

        const reconciled = await deps.repo.reconcileTab({
          householdId: household.id,
          memberId: target.member.id,
          sheetGid: target.tab.sheetId,
          tabTitle: target.tab.title,
          rows: payloadRows,
        });

        tabsScanned += 1;
        inserted += reconciled.inserted;
        restored += reconciled.restored;
        removed += reconciled.removed;
        activeImported += reconciled.active;
        skippedAppTagged += extracted.skippedAppTagged;
        if (reconciled.active > 0 || extracted.skippedAppTagged > 0) {
          monthSet.add(target.parsed.monthKey);
        }
      }

      const summary: PullSheetsSummary = {
        tabsScanned,
        tabsSkipped,
        months: Array.from(monthSet).sort((a, b) => b.localeCompare(a)),
        inserted,
        restored,
        removed,
        activeImported,
        skippedAppTagged,
        warnings: warnings.slice(0, 10),
      };

      return jsonResponse(summary, 200);
    } catch (err) {
      const tag = err instanceof Error ? err.name : "Error";
      console.error("pull-sheets failed:", tag);
      return jsonResponse({ error: "Could not pull Google Sheets data right now." }, 502);
    }
  };
}
