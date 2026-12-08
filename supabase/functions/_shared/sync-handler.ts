import { timingSafeEqualText } from "./crypto.ts";
import {
  DEVELOPER_METADATA_SAFE_ROW_WARN,
  encodeSyncTag,
  formatCanonicalMonthTab,
  isValidUuid,
  parseSheetConfig,
  readBodyWithLimit,
  resolveMonthlySheetTab,
  selectMonthlyTabTemplate,
  type SheetConfig,
  type SheetTabDescriptor,
} from "./domain.ts";
import type {
  FoundSheetRow,
  SheetImportOrigin,
  SheetsGateway,
} from "./sheets-client.ts";

const MAX_SYNC_SECRET_LEN = 256;
const MAX_SYNC_BODY_BYTES = 4_096;

export interface SyncHouseholdRecord {
  id: string;
  categories?: string[];
  sheetConfig: SheetConfig;
}

export interface OutboxJob {
  jobId: string;
  householdId: string;
  transactionId: string;
  op: "insert" | "update" | "delete";
  targetVersion: number;
  attemptCount: number;
  maxAttempts: number;
  sheetSeq: number;
  memberSheetCode?: string | null;
  txDate: string;
  description: string;
  categoryType: string | null;
  amountCents: number;
  txStatus: "inbox" | "logged" | "dismissed" | "deleted";
  txVersion: number;
  /** Pre-edit snapshot for rows originally pulled via `pull-sheets` (untagged in Sheets). */
  sheetImportOrigin?: SheetImportOrigin | null;
}

export interface CompleteOutboxJobParams {
  jobId: string;
  spreadsheetId: string;
  sheetGid: number;
  syncTag: string;
  sheetRowNumber: number | null;
  syncedVersion: number;
  removeMapping?: boolean;
  clearImportOrigin?: boolean;
}

export interface SyncRepository {
  listHouseholds(householdId?: string): Promise<SyncHouseholdRecord[]>;
  acquireLock(
    spreadsheetId: string,
    ownerToken: string,
    ttlSeconds: number,
  ): Promise<boolean>;
  releaseLock(spreadsheetId: string, ownerToken: string): Promise<void>;
  claimOutboxBatch(householdId: string, limit: number): Promise<OutboxJob[]>;
  completeOutboxJob(params: CompleteOutboxJobParams): Promise<void>;
  failOutboxJob(jobId: string, error: string): Promise<void>;
}

export interface HouseholdSyncSummary {
  householdId: string;
  processed: number;
  failed: number;
  skippedReason?: string;
  metadataQuotaWarning?: boolean;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function resolveOrCreateJobTargetTab(
  config: SheetConfig,
  job: OutboxJob,
  tabs: SheetTabDescriptor[],
  sheets: SheetsGateway,
): Promise<SheetTabDescriptor> {
  if (config.tabRoutingMode === "fixed") {
    const matched = tabs.find((t) => t.sheetId === config.sheetGid);
    if (!matched) {
      throw new Error(`Sheet gid=${config.sheetGid} not found in spreadsheet`);
    }
    return matched;
  }

  const code = job.memberSheetCode?.trim() ?? "";
  if (code.length === 0) {
    throw new Error("Member sheet_code is missing for monthly tab routing");
  }
  const resolved = resolveMonthlySheetTab(tabs, job.txDate, code);
  if (resolved) {
    return resolved;
  }

  const expected = formatCanonicalMonthTab(job.txDate, code);
  if (config.autoCreateMonthlyTab === false || !sheets.duplicateMonthlyTab) {
    throw new Error(
      `Monthly tab "${expected}" not found in spreadsheet — create it from your template tab first`,
    );
  }

  const plan = selectMonthlyTabTemplate(tabs, job.txDate, code);
  if (!plan) {
    throw new Error(
      `Monthly tab "${expected}" not found and no template or prior month tab exists to copy`,
    );
  }

  try {
    const created = await sheets.duplicateMonthlyTab({
      config,
      sourceTab: plan.sourceTab,
      newTitle: expected,
      insertSheetIndex: plan.insertSheetIndex,
    });
    const insertedAt = created.index ?? plan.insertSheetIndex;
    for (const existing of tabs) {
      if (typeof existing.index === "number" && existing.index >= insertedAt) {
        existing.index += 1;
      }
    }
    tabs.push(created);
    return created;
  } catch (err) {
    // Handle race where a user manually added the tab seconds before duplicateSheet ran.
    if (err instanceof Error && err.message.includes("HTTP 400")) {
      const refreshed = await sheets.listTabs(config.spreadsheetId);
      tabs.splice(0, tabs.length, ...refreshed);
      const concurrent = resolveMonthlySheetTab(tabs, job.txDate, code);
      if (concurrent) {
        return concurrent;
      }
    }
    throw err;
  }
}

async function cleanupStaleRows(
  config: SheetConfig,
  sheets: SheetsGateway,
  rows: ReadonlyArray<FoundSheetRow>,
): Promise<void> {
  // Delete in descending row order per sheet in case deleteMode === "delete_row".
  const ordered = [...rows].sort((a, b) => b.rowIndex - a.rowIndex);
  for (const row of ordered) {
    await sheets.deleteRow(config, row.sheetId, row.rowIndex, row.metadataId);
  }
}

function resolveOriginTab(
  config: SheetConfig,
  job: OutboxJob,
  origin: SheetImportOrigin,
  tabs: ReadonlyArray<SheetTabDescriptor>,
): SheetTabDescriptor | null {
  if (origin.sheetGid !== null && Number.isSafeInteger(origin.sheetGid)) {
    const byGid = tabs.find((t) => t.sheetId === origin.sheetGid);
    if (byGid) return byGid;
  }
  if (config.tabRoutingMode === "fixed") {
    return tabs.find((t) => t.sheetId === config.sheetGid) ?? null;
  }
  const code = job.memberSheetCode?.trim() ?? "";
  if (code.length === 0) return null;
  return resolveMonthlySheetTab(tabs, origin.txDate, code);
}

async function locateUntaggedOriginRow(
  config: SheetConfig,
  job: OutboxJob,
  origin: SheetImportOrigin,
  tabs: ReadonlyArray<SheetTabDescriptor>,
  categories: ReadonlyArray<string> | undefined,
  sheets: SheetsGateway,
): Promise<FoundSheetRow | null> {
  if (!sheets.findUntaggedImportRow) return null;
  const originTab = resolveOriginTab(config, job, origin, tabs);
  if (!originTab) return null;
  return await sheets.findUntaggedImportRow({
    config,
    tab: originTab,
    categories,
    origin,
  });
}

async function processSingleJob(
  job: OutboxJob,
  config: SheetConfig,
  tabs: SheetTabDescriptor[],
  sheets: SheetsGateway,
  repo: SyncRepository,
  categories?: ReadonlyArray<string>,
): Promise<void> {
  const syncTag = encodeSyncTag(job.sheetSeq);
  const matches = await sheets.findRowsBySyncTag(config, syncTag, tabs);
  const origin = job.sheetImportOrigin ?? null;

  if (job.op === "delete") {
    let clearedSheetId = matches[0]?.sheetId ?? config.sheetGid;
    if (matches.length > 0) {
      await cleanupStaleRows(config, sheets, matches);
    } else if (origin) {
      const legacyRow = await locateUntaggedOriginRow(
        config,
        job,
        origin,
        tabs,
        categories,
        sheets,
      );
      if (legacyRow) {
        clearedSheetId = legacyRow.sheetId;
        await cleanupStaleRows(config, sheets, [legacyRow]);
      } else if (origin.sheetGid !== null) {
        clearedSheetId = origin.sheetGid;
      }
    }
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: clearedSheetId,
      syncTag,
      sheetRowNumber: null,
      syncedVersion: job.targetVersion,
      removeMapping: true,
      ...(origin ? { clearImportOrigin: true } : {}),
    });
    return;
  }

  // If the transaction was soft-deleted before this earlier insert/update ran, no-op cleanly.
  // Intentionally do NOT clear `sheet_import_origin` here so the subsequent `delete` job can still find it.
  if (job.txStatus === "deleted") {
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: matches[0]?.sheetId ?? config.sheetGid,
      syncTag,
      sheetRowNumber: matches[0] ? matches[0].rowIndex + 1 : null,
      syncedVersion: job.targetVersion,
    });
    return;
  }

  const target = await resolveOrCreateJobTargetTab(config, job, tabs, sheets);
  const onTarget = matches.find((m) => m.sheetId === target.sheetId) ?? null;
  const staleElsewhere = matches.filter((m) => m !== onTarget);
  const categoryType = job.categoryType?.trim() || "UNCATEGORISED";

  if (job.op === "insert") {
    if (onTarget) {
      // Previous attempt succeeded inside Google Sheets right before timeout — reconcile only!
      if (staleElsewhere.length > 0) {
        await cleanupStaleRows(config, sheets, staleElsewhere);
      }
      await repo.completeOutboxJob({
        jobId: job.jobId,
        spreadsheetId: config.spreadsheetId,
        sheetGid: target.sheetId,
        syncTag,
        sheetRowNumber: onTarget.rowIndex + 1,
        syncedVersion: job.targetVersion,
      });
      return;
    }

    const slot = await sheets.getInsertSlot(config, target);
    await sheets.insertRowAtomic({
      config,
      sheetId: target.sheetId,
      targetRowIndex: slot.targetRowIndex,
      gridRowCount: slot.gridRowCount,
      insertRowAt: slot.insertRowAt,
      syncTag,
      txDate: job.txDate,
      description: job.description,
      categoryType,
      amountCents: job.amountCents,
    });
    if (slot.insertRowAt !== null) {
      target.rowCount += 1;
    }
    if (staleElsewhere.length > 0) {
      await cleanupStaleRows(config, sheets, staleElsewhere);
    }
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: target.sheetId,
      syncTag,
      sheetRowNumber: slot.targetRowIndex + 1,
      syncedVersion: job.targetVersion,
    });
    return;
  }

  // job.op === "update" (handles in-place edit, legacy `sheet_import` promotion, and cross-month moves)
  if (onTarget) {
    await sheets.updateRow({
      config,
      sheetId: target.sheetId,
      rowIndex: onTarget.rowIndex,
      txDate: job.txDate,
      description: job.description,
      categoryType,
      amountCents: job.amountCents,
    });
    if (staleElsewhere.length > 0) {
      await cleanupStaleRows(config, sheets, staleElsewhere);
    }
    // Retry safety: if a prior cross-month move inserted into target & crashed before clearing
    // the original untagged row on a different tab, clean up that leftover row now.
    if (origin) {
      const originTab = resolveOriginTab(config, job, origin, tabs);
      if (originTab && originTab.sheetId !== target.sheetId) {
        const leftover = await locateUntaggedOriginRow(
          config,
          job,
          origin,
          tabs,
          categories,
          sheets,
        );
        if (leftover) {
          await cleanupStaleRows(config, sheets, [leftover]);
        }
      }
    }
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: target.sheetId,
      syncTag,
      sheetRowNumber: onTarget.rowIndex + 1,
      syncedVersion: job.targetVersion,
      ...(origin ? { clearImportOrigin: true } : {}),
    });
    return;
  }

  // First-time edit of an untagged historical `sheet_import` row: find exact row before writing
  // so we update in place (or move safely) and NEVER create a silent duplicate.
  if (matches.length === 0 && origin) {
    const legacyRow = await locateUntaggedOriginRow(
      config,
      job,
      origin,
      tabs,
      categories,
      sheets,
    );
    if (!legacyRow) {
      throw new Error(
        "Original imported row was edited or removed in Google Sheets — pull Sheets to refresh before retrying",
      );
    }
    if (legacyRow.sheetId === target.sheetId) {
      await sheets.updateRow({
        config,
        sheetId: target.sheetId,
        rowIndex: legacyRow.rowIndex,
        txDate: job.txDate,
        description: job.description,
        categoryType,
        amountCents: job.amountCents,
        attachSyncTag: syncTag,
      });
      await repo.completeOutboxJob({
        jobId: job.jobId,
        spreadsheetId: config.spreadsheetId,
        sheetGid: target.sheetId,
        syncTag,
        sheetRowNumber: legacyRow.rowIndex + 1,
        syncedVersion: job.targetVersion,
        clearImportOrigin: true,
      });
      return;
    }

    // Cross-month move of an imported row: insert tagged copy into destination tab FIRST,
    // then clear only J:M cells on the original untagged row.
    const moveSlot = await sheets.getInsertSlot(config, target);
    await sheets.insertRowAtomic({
      config,
      sheetId: target.sheetId,
      targetRowIndex: moveSlot.targetRowIndex,
      gridRowCount: moveSlot.gridRowCount,
      insertRowAt: moveSlot.insertRowAt,
      syncTag,
      txDate: job.txDate,
      description: job.description,
      categoryType,
      amountCents: job.amountCents,
    });
    if (moveSlot.insertRowAt !== null) {
      target.rowCount += 1;
    }
    await cleanupStaleRows(config, sheets, [legacyRow]);
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: target.sheetId,
      syncTag,
      sheetRowNumber: moveSlot.targetRowIndex + 1,
      syncedVersion: job.targetVersion,
      clearImportOrigin: true,
    });
    return;
  }

  // Insert into destination monthly tab FIRST, then remove stale row from previous tab.
  const slot = await sheets.getInsertSlot(config, target);
  await sheets.insertRowAtomic({
    config,
    sheetId: target.sheetId,
    targetRowIndex: slot.targetRowIndex,
    gridRowCount: slot.gridRowCount,
    insertRowAt: slot.insertRowAt,
    syncTag,
    txDate: job.txDate,
    description: job.description,
    categoryType,
    amountCents: job.amountCents,
  });
  if (slot.insertRowAt !== null) {
    target.rowCount += 1;
  }
  if (staleElsewhere.length > 0) {
    await cleanupStaleRows(config, sheets, staleElsewhere);
  }
  await repo.completeOutboxJob({
    jobId: job.jobId,
    spreadsheetId: config.spreadsheetId,
    sheetGid: target.sheetId,
    syncTag,
    sheetRowNumber: slot.targetRowIndex + 1,
    syncedVersion: job.targetVersion,
    ...(origin ? { clearImportOrigin: true } : {}),
  });
}

export function createSyncHandler(deps: {
  syncSecret: string;
  repo: SyncRepository;
  sheets: SheetsGateway;
  batchLimit?: number;
  leaseTtlSeconds?: number;
}) {
  const batchLimit = deps.batchLimit ?? 25;
  const leaseTtlSeconds = deps.leaseTtlSeconds ?? 60;

  return async function handleSync(req: Request): Promise<Response> {
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const providedSecret = req.headers.get("X-Sync-Secret")?.trim() ?? "";
    if (
      deps.syncSecret.length === 0 ||
      providedSecret.length === 0 ||
      providedSecret.length > MAX_SYNC_SECRET_LEN ||
      !(await timingSafeEqualText(providedSecret, deps.syncSecret))
    ) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const bodyRead = await readBodyWithLimit(req, MAX_SYNC_BODY_BYTES);
    if (!bodyRead.ok) {
      return jsonResponse({ error: "Payload too large" }, 413);
    }

    let householdId: string | undefined;
    try {
      if (bodyRead.text.trim().length > 0) {
        const parsed = JSON.parse(bodyRead.text) as { householdId?: unknown };
        if (parsed.householdId !== undefined) {
          if (typeof parsed.householdId !== "string" || !isValidUuid(parsed.householdId)) {
            return jsonResponse({ error: "Invalid householdId (expected UUID)" }, 400);
          }
          householdId = parsed.householdId.trim();
        }
      }
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    let households: SyncHouseholdRecord[];
    try {
      households = await deps.repo.listHouseholds(householdId);
    } catch {
      return jsonResponse({ error: "Internal server error" }, 500);
    }
    const results: HouseholdSyncSummary[] = [];

    for (const hh of households) {
      let cfg: SheetConfig;
      try {
        cfg = parseSheetConfig(hh.sheetConfig);
      } catch {
        results.push({
          householdId: hh.id,
          processed: 0,
          failed: 0,
          skippedReason: "invalid_sheet_config",
        });
        continue;
      }

      if (!cfg.verifiedLayout) {
        results.push({
          householdId: hh.id,
          processed: 0,
          failed: 0,
          skippedReason: "unverified_sheet_layout",
        });
        continue;
      }

      const ownerToken = crypto.randomUUID();
      let acquired: boolean;
      try {
        acquired = await deps.repo.acquireLock(
          cfg.spreadsheetId,
          ownerToken,
          leaseTtlSeconds,
        );
      } catch {
        return jsonResponse({ error: "Internal server error" }, 500);
      }
      if (!acquired) {
        results.push({
          householdId: hh.id,
          processed: 0,
          failed: 0,
          skippedReason: "lock_held",
        });
        continue;
      }

      let processed = 0;
      let failed = 0;
      let metadataQuotaWarning = false;
      let leaseLost = false;
      const failedTxIds = new Set<string>();

      try {
        const jobs = await deps.repo.claimOutboxBatch(hh.id, batchLimit);
        let cachedTabs: SheetTabDescriptor[] | null = null;

        for (let idx = 0; idx < jobs.length; idx += 1) {
          const job = jobs[idx]!;
          if (idx > 0) {
            const renewed = await deps.repo.acquireLock(
              cfg.spreadsheetId,
              ownerToken,
              leaseTtlSeconds,
            );
            if (!renewed) {
              leaseLost = true;
              break;
            }
          }

          if (failedTxIds.has(job.transactionId)) {
            await deps.repo.failOutboxJob(
              job.jobId,
              "Deferred: earlier outbox job for this transaction failed",
            );
            failed += 1;
            continue;
          }

          if (
            cfg.tabRoutingMode === "fixed" &&
            cfg.trackingMode === "developer_metadata" &&
            job.sheetSeq >= DEVELOPER_METADATA_SAFE_ROW_WARN
          ) {
            metadataQuotaWarning = true;
          }

          try {
            if (cachedTabs === null) {
              cachedTabs = await deps.sheets.listTabs(cfg.spreadsheetId);
            }
            await processSingleJob(job, cfg, cachedTabs, deps.sheets, deps.repo, hh.categories);
            processed += 1;
          } catch (err) {
            failedTxIds.add(job.transactionId);
            failed += 1;
            const message =
              err instanceof Error ? err.message : "Unknown sync worker error";
            await deps.repo.failOutboxJob(job.jobId, message.slice(0, 300));
          }
        }
      } catch {
        return jsonResponse({ error: "Internal server error" }, 500);
      } finally {
        await deps.repo.releaseLock(cfg.spreadsheetId, ownerToken).catch(() => undefined);
      }

      results.push({
        householdId: hh.id,
        processed,
        failed,
        ...(leaseLost ? { skippedReason: "lease_lost" } : {}),
        ...(metadataQuotaWarning ? { metadataQuotaWarning: true } : {}),
      });
    }

    return jsonResponse({ results }, 200);
  };
}
