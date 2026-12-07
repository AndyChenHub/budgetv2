import { timingSafeEqualText } from "./crypto.ts";
import {
  DEVELOPER_METADATA_SAFE_ROW_WARN,
  encodeSyncTag,
  isValidUuid,
  parseSheetConfig,
  readBodyWithLimit,
  type SheetConfig,
} from "./domain.ts";

const MAX_SYNC_SECRET_LEN = 256;
const MAX_SYNC_BODY_BYTES = 4_096;
import type { SheetsGateway } from "./sheets-client.ts";

export interface SyncHouseholdRecord {
  id: string;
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
  txDate: string;
  description: string;
  categoryType: string | null;
  amountCents: number;
  txStatus: "inbox" | "logged" | "dismissed" | "deleted";
  txVersion: number;
}

export interface CompleteOutboxJobParams {
  jobId: string;
  spreadsheetId: string;
  sheetGid: number;
  syncTag: string;
  sheetRowNumber: number | null;
  syncedVersion: number;
  removeMapping?: boolean;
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

async function processSingleJob(
  job: OutboxJob,
  config: SheetConfig,
  sheets: SheetsGateway,
  repo: SyncRepository,
): Promise<void> {
  const syncTag = encodeSyncTag(job.sheetSeq);
  const existing = await sheets.findRowBySyncTag(config, syncTag);

  if (job.op === "delete") {
    if (existing) {
      await sheets.deleteRow(config, existing.rowIndex, existing.metadataId);
    }
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: config.sheetGid,
      syncTag,
      sheetRowNumber: null,
      syncedVersion: job.targetVersion,
      removeMapping: true,
    });
    return;
  }

  // If the transaction was soft-deleted before this earlier insert/update ran, no-op cleanly.
  if (job.txStatus === "deleted") {
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: config.sheetGid,
      syncTag,
      sheetRowNumber: existing ? existing.rowIndex + 1 : null,
      syncedVersion: job.targetVersion,
    });
    return;
  }

  const categoryType = job.categoryType?.trim() || "Uncategorized";

  if (job.op === "insert") {
    if (existing) {
      // Previous attempt succeeded inside Google Sheets right before timeout — reconcile only!
      await repo.completeOutboxJob({
        jobId: job.jobId,
        spreadsheetId: config.spreadsheetId,
        sheetGid: config.sheetGid,
        syncTag,
        sheetRowNumber: existing.rowIndex + 1,
        syncedVersion: job.targetVersion,
      });
      return;
    }

    const { nextRowIndex, gridRowCount } =
      await sheets.getNextEmptyRowAndGridSize(config);
    await sheets.insertRowAtomic({
      config,
      targetRowIndex: nextRowIndex,
      gridRowCount,
      syncTag,
      txDate: job.txDate,
      description: job.description,
      categoryType,
      amountCents: job.amountCents,
    });
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: config.sheetGid,
      syncTag,
      sheetRowNumber: nextRowIndex + 1,
      syncedVersion: job.targetVersion,
    });
    return;
  }

  // job.op === "update"
  if (existing) {
    await sheets.updateRow({
      config,
      rowIndex: existing.rowIndex,
      txDate: job.txDate,
      description: job.description,
      categoryType,
      amountCents: job.amountCents,
    });
    await repo.completeOutboxJob({
      jobId: job.jobId,
      spreadsheetId: config.spreadsheetId,
      sheetGid: config.sheetGid,
      syncTag,
      sheetRowNumber: existing.rowIndex + 1,
      syncedVersion: job.targetVersion,
    });
    return;
  }

  const { nextRowIndex, gridRowCount } =
    await sheets.getNextEmptyRowAndGridSize(config);
  await sheets.insertRowAtomic({
    config,
    targetRowIndex: nextRowIndex,
    gridRowCount,
    syncTag,
    txDate: job.txDate,
    description: job.description,
    categoryType,
    amountCents: job.amountCents,
  });
  await repo.completeOutboxJob({
    jobId: job.jobId,
    spreadsheetId: config.spreadsheetId,
    sheetGid: config.sheetGid,
    syncTag,
    sheetRowNumber: nextRowIndex + 1,
    syncedVersion: job.targetVersion,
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
        for (let idx = 0; idx < jobs.length; idx += 1) {
          const job = jobs[idx]!;
          // Renew single-writer lease before each subsequent job so long batches
          // never outlive TTL and overlap with a second worker.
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

          // Preserve per-transaction ordering when an earlier op failed in this batch.
          if (failedTxIds.has(job.transactionId)) {
            await deps.repo.failOutboxJob(
              job.jobId,
              "Deferred: earlier outbox job for this transaction failed",
            );
            failed += 1;
            continue;
          }

          if (
            cfg.trackingMode === "developer_metadata" &&
            job.sheetSeq >= DEVELOPER_METADATA_SAFE_ROW_WARN
          ) {
            metadataQuotaWarning = true;
          }

          try {
            await processSingleJob(job, cfg, deps.sheets, deps.repo);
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
