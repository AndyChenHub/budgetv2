import { describe, expect, it, vi } from "vitest";
import {
  createSyncHandler,
  type OutboxJob,
  type SyncHouseholdRecord,
  type SyncRepository,
} from "../../supabase/functions/_shared/sync-handler";
import {
  buildAtomicInsertBatchRequest,
  buildClearMappedCellsBatchRequest,
  buildUpdateRowBatchRequest,
  findNextEmptyRowIndex,
  type SheetsGateway,
} from "../../supabase/functions/_shared/sheets-client";
import type { SheetConfig } from "@budget-app/shared";

const VERIFIED_CONFIG: SheetConfig = {
  spreadsheetId: "1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs",
  sheetGid: 1364416681,
  tabName: "budget",
  headerRowCount: 1,
  columns: {
    date: "A",
    transaction: "B",
    type: "C",
    amount: "D",
  },
  dateMode: "serial",
  amountSign: "positive",
  trackingMode: "developer_metadata",
  deleteMode: "clear_mapped_cells",
  verifiedLayout: true,
};

function makeJob(overrides: Partial<OutboxJob> = {}): OutboxJob {
  return {
    jobId: "job-1",
    householdId: "hh-1",
    transactionId: "tx-1",
    op: "insert",
    targetVersion: 2,
    attemptCount: 0,
    maxAttempts: 8,
    sheetSeq: 42,
    txDate: "2026-12-08",
    description: "Woolworths",
    categoryType: "Groceries",
    amountCents: 6420,
    txStatus: "logged",
    txVersion: 2,
    ...overrides,
  };
}

describe("sheets-client pure batchUpdate builders", () => {
  it("writes only non-adjacent mapped column indices and attaches compact developer metadata atomically", () => {
    const nonAdjacent: SheetConfig = {
      ...VERIFIED_CONFIG,
      columns: { date: "A", transaction: "C", type: "E", amount: "G" },
    };
    const reqs = buildAtomicInsertBatchRequest({
      config: nonAdjacent,
      targetRowIndex: 5,
      gridRowCount: 5, // triggers appendDimension!
      syncTag: "16",
      txDate: "2026-12-08",
      description: "=CMD|'/C calc'!A0",
      categoryType: "Groceries",
      amountCents: 6420,
    });

    expect(reqs[0]).toMatchObject({
      appendDimension: { sheetId: 1364416681, dimension: "ROWS" },
    });

    const cellUpdates = reqs.filter((r) => "updateCells" in r);
    const writtenCols = cellUpdates.map(
      (r) => (r as { updateCells: { start: { columnIndex: number } } }).updateCells.start.columnIndex,
    );
    expect(writtenCols).toEqual([0, 2, 4, 6]); // B(1), D(3), F(5) completely untouched!

    // Formula-injection neutralized AND explicit stringValue (never formulaValue)
    const txCell = (
      cellUpdates[1] as {
        updateCells: {
          rows: Array<{ values: Array<{ userEnteredValue: Record<string, unknown> }> }>;
        };
      }
    ).updateCells.rows[0]!.values[0]!.userEnteredValue;
    expect(txCell).toEqual({ stringValue: "'=CMD|'/C calc'!A0" });

    const metaReq = reqs.find((r) => "createDeveloperMetadata" in r) as {
      createDeveloperMetadata: {
        developerMetadata: { metadataKey: string; metadataValue: string };
      };
    };
    expect(metaReq.createDeveloperMetadata.developerMetadata.metadataKey).toBe("t");
    expect(metaReq.createDeveloperMetadata.developerMetadata.metadataValue).toBe("16");
  });

  it("clears only mapped columns and deletes metadata without deleteDimension", () => {
    const reqs = buildClearMappedCellsBatchRequest(VERIFIED_CONFIG, 9, 999);
    expect(reqs.some((r) => "deleteDimension" in r)).toBe(false);
    expect(reqs.filter((r) => "updateCells" in r)).toHaveLength(4);
    expect(reqs.some((r) => "deleteDeveloperMetadata" in r)).toBe(true);
  });

  it("builds update row request targeting shifted row index", () => {
    const reqs = buildUpdateRowBatchRequest({
      config: VERIFIED_CONFIG,
      rowIndex: 13,
      txDate: "2026-12-08",
      description: "Edited Merchant",
      categoryType: "Dining",
      amountCents: 2500,
    });
    expect(reqs).toHaveLength(4);
    for (const r of reqs) {
      expect(
        (r as { updateCells: { start: { rowIndex: number } } }).updateCells.start.rowIndex,
      ).toBe(13);
    }
  });

  it("finds next empty row strictly after headerRowCount", () => {
    expect(findNextEmptyRowIndex([], 1)).toBe(1);
    expect(findNextEmptyRowIndex([["Date", "Tx"], ["2026-12-01", "Coffee"], ["", ""]], 1)).toBe(2);
    expect(findNextEmptyRowIndex([["Date"], ["2026-12-01"], ["2026-12-02"]], 1)).toBe(3);
  });
});

describe("sync-sheets Edge Function handler", () => {
  const secret = "test-sync-worker-secret-32-chars!!";
  const HH_UUID = "00000000-0000-4000-8000-000000000001";

  function makeAuthRequest(body: unknown = { householdId: HH_UUID }) {
    return new Request("https://example.supabase.co/functions/v1/sync-sheets", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sync-Secret": secret,
      },
      body: JSON.stringify(body),
    });
  }

  function makeMocks(
    household: SyncHouseholdRecord,
    jobs: OutboxJob[],
    lockAcquired = true,
  ) {
    const repo: SyncRepository = {
      listHouseholds: vi.fn(async () => [household]),
      acquireLock: vi.fn(async () => lockAcquired),
      releaseLock: vi.fn(async () => undefined),
      claimOutboxBatch: vi.fn(async () => jobs),
      completeOutboxJob: vi.fn(async () => undefined),
      failOutboxJob: vi.fn(async () => undefined),
    };
    const sheets: SheetsGateway = {
      findRowBySyncTag: vi.fn(async () => null),
      getNextEmptyRowAndGridSize: vi.fn(async () => ({
        nextRowIndex: 1,
        gridRowCount: 1000,
      })),
      insertRowAtomic: vi.fn(async () => undefined),
      updateRow: vi.fn(async () => undefined),
      deleteRow: vi.fn(async () => undefined),
    };
    return { repo, sheets };
  }

  it("rejects unauthorized requests with 401", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(
      new Request("https://example.supabase.co/functions/v1/sync-sheets", {
        method: "POST",
        headers: { "X-Sync-Secret": "wrong" },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("skips writes safely when verifiedLayout is false", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: { ...VERIFIED_CONFIG, verifiedLayout: false } },
      [makeJob()],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      results: Array<{ skippedReason?: string }>;
    };
    expect(json.results[0]?.skippedReason).toBe("unverified_sheet_layout");
    expect(repo.claimOutboxBatch).not.toHaveBeenCalled();
    expect(sheets.insertRowAtomic).not.toHaveBeenCalled();
  });

  it("AC-006: skips processing when another worker holds the spreadsheet lease lock", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [makeJob()],
      false,
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      results: Array<{ skippedReason?: string }>;
    };
    expect(json.results[0]?.skippedReason).toBe("lock_held");
    expect(repo.claimOutboxBatch).not.toHaveBeenCalled();
    expect(repo.releaseLock).not.toHaveBeenCalled();
  });

  it("AC-006: prevents duplicate append when previous attempt succeeded before timeout", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [makeJob({ sheetSeq: 42 })],
    );
    vi.mocked(sheets.findRowBySyncTag).mockResolvedValueOnce({
      rowIndex: 11, // 1-based row 12 already exists in Sheets!
      metadataId: 500,
    });
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(sheets.insertRowAtomic).not.toHaveBeenCalled();
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job-1",
        sheetRowNumber: 12,
        syncTag: "16", // 42 in base36
      }),
    );
    expect(repo.releaseLock).toHaveBeenCalledOnce();
  });

  it("inserts atomically when tag does not yet exist in Sheets", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [makeJob({ sheetSeq: 42 })],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(sheets.insertRowAtomic).toHaveBeenCalledOnce();
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job-1",
        sheetRowNumber: 2, // nextRowIndex 1 -> 1-based row 2
      }),
    );
  });

  it("updates shifted row index on update op and clears row on delete op", async () => {
    const updateJob = makeJob({ jobId: "job-u", op: "update", targetVersion: 3 });
    const deleteJob = makeJob({
      jobId: "job-d",
      op: "delete",
      targetVersion: 4,
      txStatus: "deleted",
    });
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [updateJob, deleteJob],
    );
    vi.mocked(sheets.findRowBySyncTag)
      .mockResolvedValueOnce({ rowIndex: 14, metadataId: 77 })
      .mockResolvedValueOnce({ rowIndex: 14, metadataId: 77 });

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(sheets.updateRow).toHaveBeenCalledWith(
      expect.objectContaining({ rowIndex: 14 }),
    );
    expect(sheets.deleteRow).toHaveBeenCalledWith(
      VERIFIED_CONFIG,
      14,
      77,
    );
    expect(repo.completeOutboxJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ jobId: "job-d", removeMapping: true }),
    );
  });

  it("marks job failed with backoff and still releases lease lock when Google Sheets throws", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [makeJob()],
    );
    vi.mocked(sheets.insertRowAtomic).mockRejectedValueOnce(
      new Error("Sheets API 503 Service Unavailable"),
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(repo.failOutboxJob).toHaveBeenCalledWith(
      "job-1",
      expect.stringContaining("503"),
    );
    expect(repo.releaseLock).toHaveBeenCalledOnce();
  });

  it("defers subsequent outbox jobs for the same transaction when an earlier op fails, skips deleted insert, and emits quota warning", async () => {
    const job1 = makeJob({ jobId: "j1", transactionId: "tx-a", sheetSeq: 3600 });
    const job2 = makeJob({
      jobId: "j2",
      transactionId: "tx-a",
      op: "update",
      targetVersion: 3,
      sheetSeq: 3600,
    });
    const job3 = makeJob({
      jobId: "j3",
      transactionId: "tx-b",
      op: "insert",
      txStatus: "deleted",
      sheetSeq: 12,
    });
    const job4 = makeJob({
      jobId: "j4",
      transactionId: "tx-c",
      op: "update",
      targetVersion: 2,
      sheetSeq: 13,
    });

    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [job1, job2, job3, job4],
    );
    vi.mocked(sheets.insertRowAtomic)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      results: Array<{
        processed: number;
        failed: number;
        metadataQuotaWarning?: boolean;
      }>;
    };
    expect(json.results[0]).toMatchObject({
      processed: 2,
      failed: 2,
      metadataQuotaWarning: true,
    });
    expect(repo.failOutboxJob).toHaveBeenCalledWith(
      "j2",
      expect.stringContaining("Deferred"),
    );
  });

  it("rejects non-POST (405) and invalid JSON body (400)", async () => {
    const { repo, sheets } = makeMocks(
      { id: "hh-1", sheetConfig: VERIFIED_CONFIG },
      [],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    expect(
      (
        await handler(
          new Request("https://example.supabase.co/functions/v1/sync-sheets", {
            method: "GET",
          }),
        )
      ).status,
    ).toBe(405);

    expect(
      (
        await handler(
          new Request("https://example.supabase.co/functions/v1/sync-sheets", {
            method: "POST",
            headers: { "X-Sync-Secret": secret },
            body: "{bad",
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await handler(makeAuthRequest({ householdId: "not-a-uuid" }))
      ).status,
    ).toBe(400);
  });

  it("renews lease before subsequent jobs and aborts safely if lease is lost mid-batch", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: VERIFIED_CONFIG },
      [
        makeJob({ jobId: "j1", transactionId: "tx-1", sheetSeq: 1 }),
        makeJob({ jobId: "j2", transactionId: "tx-2", sheetSeq: 2 }),
      ],
    );
    vi.mocked(repo.acquireLock)
      .mockResolvedValueOnce(true)  // initial lock
      .mockResolvedValueOnce(false); // renewal before job 2 fails!

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      results: Array<{ processed: number; skippedReason?: string }>;
    };
    expect(json.results[0]).toMatchObject({
      processed: 1,
      skippedReason: "lease_lost",
    });
    expect(sheets.insertRowAtomic).toHaveBeenCalledTimes(1);
    expect(repo.releaseLock).toHaveBeenCalledOnce();
  });
});
