import { describe, expect, it, vi } from "vitest";
import {
  createSyncHandler,
  type OutboxJob,
  type SyncHouseholdRecord,
  type SyncRepository,
} from "../../supabase/functions/_shared/sync-handler";
import {
  buildAtomicInsertBatchRequest,
  buildClearDuplicatedTabBatchRequest,
  buildClearMappedCellsBatchRequest,
  buildUpdateRowBatchRequest,
  matchUntaggedImportRow,
  type SheetsGateway,
} from "../../supabase/functions/_shared/sheets-client";
import type { SheetConfig, SheetTabDescriptor } from "../../supabase/functions/_shared/domain";

const MONTHLY_CONFIG: SheetConfig = {
  spreadsheetId: "1MKB4Z9grRqxhlQsW4uMg8wGWnQU_-A0idoMVQaFt1gs",
  tabRoutingMode: "monthly_member",
  sheetGid: 1364416681,
  tabName: "budget",
  headerRowCount: 37,
  headerMarker: "DATE",
  footerMarker: "Total",
  autoInsertAboveTotal: true,
  autoCreateMonthlyTab: true,
  columns: {
    date: "J",
    transaction: "K",
    type: "L",
    amount: "M",
  },
  dateMode: "serial",
  amountSign: "positive",
  trackingMode: "developer_metadata",
  deleteMode: "clear_mapped_cells",
  verifiedLayout: true,
};

const FIXED_CONFIG: SheetConfig = {
  ...MONTHLY_CONFIG,
  tabRoutingMode: "fixed",
  headerRowCount: 1,
  headerMarker: "",
  footerMarker: "",
  columns: { date: "A", transaction: "B", type: "C", amount: "D" },
};

const WORKBOOK_TABS: SheetTabDescriptor[] = [
  { sheetId: 101, title: "Nov26 AQ", rowCount: 150, index: 14 },
  { sheetId: 102, title: "Dec26 AQ", rowCount: 150, index: 15 },
  { sheetId: 103, title: "template AQ", rowCount: 150, index: 16 },
  { sheetId: 201, title: "Jul26 AC", rowCount: 150, index: 24 },
  { sheetId: 202, title: "Dec26AC", rowCount: 150, index: 29 },
  { sheetId: 203, title: " monthly template", rowCount: 150, index: 30 },
  { sheetId: 1364416681, title: "budget", rowCount: 1000, index: 31 },
];

function makeJob(overrides: Partial<OutboxJob> = {}): OutboxJob {
  return {
    jobId: "job-1",
    householdId: "00000000-0000-4000-8000-000000000001",
    transactionId: "tx-1",
    op: "insert",
    targetVersion: 2,
    attemptCount: 0,
    maxAttempts: 8,
    sheetSeq: 42,
    memberSheetCode: "AQ",
    txDate: "2026-12-08",
    description: "Woolworths",
    categoryType: "GROCERIES",
    amountCents: 6420,
    txStatus: "logged",
    txVersion: 2,
    ...overrides,
  };
}

describe("sheets-client pure batchUpdate builders", () => {
  it("writes only J:M columns, attaches compact metadata, and inserts row inside SUM range when insertRowAt is set", () => {
    const reqs = buildAtomicInsertBatchRequest({
      config: MONTHLY_CONFIG,
      sheetId: 102,
      targetRowIndex: 130,
      gridRowCount: 150,
      insertRowAt: 130,
      syncTag: "16",
      txDate: "2026-12-08",
      description: "=CMD|'/C calc'!A0",
      categoryType: "SHOPPING",
      amountCents: -1599, // refund!
    });

    expect(reqs[0]).toEqual({
      insertDimension: {
        range: {
          sheetId: 102,
          dimension: "ROWS",
          startIndex: 130,
          endIndex: 131,
        },
        inheritFromBefore: true,
      },
    });
    expect(reqs.some((r) => "appendDimension" in r)).toBe(false);

    const cellUpdates = reqs.filter((r) => "updateCells" in r);
    const writtenCols = cellUpdates.map(
      (r) =>
        (r as { updateCells: { start: { columnIndex: number; sheetId: number } } })
          .updateCells.start,
    );
    expect(writtenCols).toEqual([
      { sheetId: 102, columnIndex: 9, rowIndex: 130 },
      { sheetId: 102, columnIndex: 10, rowIndex: 130 },
      { sheetId: 102, columnIndex: 11, rowIndex: 130 },
      { sheetId: 102, columnIndex: 12, rowIndex: 130 },
    ]);

    const txCell = (
      cellUpdates[1] as {
        updateCells: {
          rows: Array<{ values: Array<{ userEnteredValue: Record<string, unknown> }> }>;
        };
      }
    ).updateCells.rows[0]!.values[0]!.userEnteredValue;
    expect(txCell).toEqual({ stringValue: "'=CMD|'/C calc'!A0" });

    const dateUpdate = cellUpdates[0] as {
      updateCells: {
        fields: string;
        rows: Array<{
          values: Array<{
            userEnteredValue: Record<string, unknown>;
            userEnteredFormat?: { numberFormat?: { type: string; pattern: string } };
          }>;
        }>;
      };
    };
    expect(dateUpdate.updateCells.fields).toBe(
      "userEnteredValue,userEnteredFormat.numberFormat",
    );
    expect(dateUpdate.updateCells.rows[0]!.values[0]!.userEnteredFormat?.numberFormat).toEqual({
      type: "DATE",
      pattern: "d mmm yyyy",
    });

    const amountUpdate = cellUpdates[3] as {
      updateCells: {
        fields: string;
        rows: Array<{
          values: Array<{
            userEnteredValue: Record<string, unknown>;
            userEnteredFormat?: { numberFormat?: { type: string; pattern: string } };
          }>;
        }>;
      };
    };
    expect(amountUpdate.updateCells.rows[0]!.values[0]!.userEnteredValue).toEqual({
      numberValue: -15.99,
    });
    expect(amountUpdate.updateCells.rows[0]!.values[0]!.userEnteredFormat?.numberFormat).toEqual({
      type: "NUMBER",
      pattern: "#,##0.00",
    });

    const metaReq = reqs.find((r) => "createDeveloperMetadata" in r) as {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: string;
          metadataValue: string;
          location: { dimensionRange: { sheetId: number; startIndex: number } };
        };
      };
    };
    expect(metaReq.createDeveloperMetadata.developerMetadata.metadataKey).toBe("t");
    expect(metaReq.createDeveloperMetadata.developerMetadata.metadataValue).toBe("16");
    expect(metaReq.createDeveloperMetadata.developerMetadata.location.dimensionRange.sheetId).toBe(102);
  });

  it("emits appendDimension when exceeding gridRowCount on open-ended fixed tab", () => {
    const reqs = buildAtomicInsertBatchRequest({
      config: FIXED_CONFIG,
      targetRowIndex: 5,
      gridRowCount: 5,
      syncTag: "1",
      txDate: "2026-12-08",
      description: "Coffee",
      categoryType: "DINING OUT",
      amountCents: 550,
    });
    expect(reqs[0]).toMatchObject({
      appendDimension: { sheetId: 1364416681, dimension: "ROWS" },
    });
  });

  it("clears only J:M cells and deletes metadata without deleteDimension", () => {
    const reqs = buildClearMappedCellsBatchRequest(MONTHLY_CONFIG, 40, 999, 102);
    expect(reqs.some((r) => "deleteDimension" in r)).toBe(false);
    expect(reqs.filter((r) => "updateCells" in r)).toHaveLength(4);
    expect(reqs.some((r) => "deleteDeveloperMetadata" in r)).toBe(true);
  });

  it("builds cleanup batchUpdate clearing only occupied J:M cells and copied metadataIds", () => {
    const reqs = buildClearDuplicatedTabBatchRequest(MONTHLY_CONFIG, 999, [37, 38], [501, 502]);
    expect(reqs.filter((r) => "updateCells" in r)).toHaveLength(8);
    expect(reqs.filter((r) => "deleteDeveloperMetadata" in r)).toHaveLength(2);
    expect(reqs.some((r) => "deleteDimension" in r)).toBe(false);
  });

  it("builds update row request targeting shifted row index on target sheetId", () => {
    const reqs = buildUpdateRowBatchRequest({
      config: MONTHLY_CONFIG,
      sheetId: 202,
      rowIndex: 45,
      txDate: "2026-12-08",
      description: "Edited",
      categoryType: "DINING OUT",
      amountCents: 2500,
    });
    expect(reqs).toHaveLength(4);
    for (const r of reqs) {
      expect(
        (r as { updateCells: { start: { sheetId: number; rowIndex: number } } })
          .updateCells.start,
      ).toMatchObject({ sheetId: 202, rowIndex: 45 });
    }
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
      listTabs: vi.fn(async () => WORKBOOK_TABS.map((t) => ({ ...t }))),
      findRowsBySyncTag: vi.fn(async () => []),
      getInsertSlot: vi.fn(async () => ({
        targetRowIndex: 37,
        gridRowCount: 150,
        insertRowAt: null,
      })),
      insertRowAtomic: vi.fn(async () => undefined),
      updateRow: vi.fn(async () => undefined),
      deleteRow: vi.fn(async () => undefined),
    };
    return { repo, sheets };
  }

  it("rejects unauthorized requests with 401", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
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
      { id: HH_UUID, sheetConfig: { ...MONTHLY_CONFIG, verifiedLayout: false } },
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
  });

  it("AC-006: skips processing when another worker holds the spreadsheet lease lock", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob()],
      false,
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    const json = (await res.json()) as {
      results: Array<{ skippedReason?: string }>;
    };
    expect(json.results[0]?.skippedReason).toBe("lock_held");
    expect(repo.releaseLock).not.toHaveBeenCalled();
  });

  it("routes monthly member transactions space-tolerantly (Dec26 AQ and Dec26AC) with 1 listTabs call", async () => {
    const annieJob = makeJob({
      jobId: "j-aq",
      transactionId: "tx-aq",
      memberSheetCode: "AQ",
      txDate: "2026-12-08",
      sheetSeq: 10,
    });
    const andrewJob = makeJob({
      jobId: "j-ac",
      transactionId: "tx-ac",
      memberSheetCode: "AC",
      txDate: "2026-12-08",
      sheetSeq: 11,
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [annieJob, andrewJob],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(sheets.listTabs).toHaveBeenCalledTimes(1);
    expect(sheets.insertRowAtomic).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sheetId: 102, targetRowIndex: 37 }),
    );
    expect(sheets.insertRowAtomic).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ sheetId: 202, targetRowIndex: 37 }),
    );
    expect(repo.completeOutboxJob).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sheetGid: 102, sheetRowNumber: 38 }),
    );
    expect(repo.completeOutboxJob).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ sheetGid: 202, sheetRowNumber: 38 }),
    );
  });

  it("AC-006: prevents duplicate append when previous attempt succeeded before timeout", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ sheetSeq: 42 })],
    );
    vi.mocked(sheets.findRowsBySyncTag).mockResolvedValueOnce([
      { sheetId: 102, rowIndex: 49, metadataId: 500 },
    ]);
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });

    await handler(makeAuthRequest());
    expect(sheets.insertRowAtomic).not.toHaveBeenCalled();
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job-1",
        sheetGid: 102,
        sheetRowNumber: 50,
        syncTag: "16",
      }),
    );
  });

  it("moves row crash-safely across monthly tabs when tx_date changes from Nov to Dec", async () => {
    const movedJob = makeJob({
      jobId: "job-move",
      op: "update",
      targetVersion: 3,
      memberSheetCode: "AQ",
      txDate: "2026-12-01",
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [movedJob],
    );
    // Existing row lives on Nov26 AQ (sheetId 101)
    vi.mocked(sheets.findRowsBySyncTag).mockResolvedValueOnce([
      { sheetId: 101, rowIndex: 60, metadataId: 88 },
    ]);

    const callOrder: string[] = [];
    vi.mocked(sheets.insertRowAtomic).mockImplementation(async () => {
      callOrder.push("insert-new");
    });
    vi.mocked(sheets.deleteRow).mockImplementation(async () => {
      callOrder.push("clear-old");
    });

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());

    expect(callOrder).toEqual(["insert-new", "clear-old"]);
    expect(sheets.insertRowAtomic).toHaveBeenCalledWith(
      expect.objectContaining({ sheetId: 102 }),
    );
    expect(sheets.deleteRow).toHaveBeenCalledWith(MONTHLY_CONFIG, 101, 60, 88);
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({ sheetGid: 102, sheetRowNumber: 38 }),
    );
  });

  it("auto-creates a new monthly tab from member template (AQ) and caches it for same-batch jobs", async () => {
    const j1 = makeJob({
      jobId: "j-jan1",
      transactionId: "tx-jan1",
      txDate: "2027-01-03",
      memberSheetCode: "AQ",
      sheetSeq: 90,
    });
    const j2 = makeJob({
      jobId: "j-jan2",
      transactionId: "tx-jan2",
      txDate: "2027-01-09",
      memberSheetCode: "AQ",
      sheetSeq: 91,
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [j1, j2],
    );
    const duplicateMock = vi.fn(async () => ({
      sheetId: 777,
      title: "Jan27 AQ",
      rowCount: 150,
      index: 16,
    }));
    sheets.duplicateMonthlyTab = duplicateMock;

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(duplicateMock).toHaveBeenCalledTimes(1);
    expect(duplicateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        newTitle: "Jan27 AQ",
        insertSheetIndex: 16,
        sourceTab: expect.objectContaining({ sheetId: 103, title: "template AQ" }),
      }),
    );
    expect(sheets.insertRowAtomic).toHaveBeenCalledTimes(2);
    expect(sheets.insertRowAtomic).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sheetId: 777 }),
    );
    expect(sheets.insertRowAtomic).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ sheetId: 777 }),
    );
  });

  it("duplicates latest prior member tab (Dec26AC) when member has no dedicated template tab", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ txDate: "2027-01-04", memberSheetCode: "AC" })],
    );
    const duplicateMock = vi.fn(async () => ({
      sheetId: 888,
      title: "Jan27 AC",
      rowCount: 150,
      index: 30,
    }));
    sheets.duplicateMonthlyTab = duplicateMock;

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(duplicateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        newTitle: "Jan27 AC",
        insertSheetIndex: 30,
        sourceTab: expect.objectContaining({ sheetId: 202, title: "Dec26AC" }),
      }),
    );
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({ sheetGid: 888, sheetRowNumber: 38 }),
    );
  });

  it("recovers gracefully if duplicateMonthlyTab hits HTTP 400 because tab was created concurrently", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ txDate: "2027-01-04", memberSheetCode: "AQ" })],
    );
    sheets.duplicateMonthlyTab = vi.fn(async () => {
      throw new Error("Google Sheets API error (HTTP 400)");
    });
    vi.mocked(sheets.listTabs)
      .mockResolvedValueOnce(WORKBOOK_TABS.map((t) => ({ ...t })))
      .mockResolvedValueOnce([
        ...WORKBOOK_TABS.map((t) => ({ ...t })),
        { sheetId: 901, title: "Jan27 AQ", rowCount: 150, index: 16 },
      ]);

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(sheets.insertRowAtomic).toHaveBeenCalledWith(
      expect.objectContaining({ sheetId: 901 }),
    );
    expect(repo.failOutboxJob).not.toHaveBeenCalled();
  });

  it("fails with descriptive message when monthly tab does not exist and autoCreateMonthlyTab is false", async () => {
    const { repo, sheets } = makeMocks(
      {
        id: HH_UUID,
        sheetConfig: { ...MONTHLY_CONFIG, autoCreateMonthlyTab: false },
      },
      [makeJob({ txDate: "2027-01-03", memberSheetCode: "AQ" })],
    );
    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(repo.failOutboxJob).toHaveBeenCalledWith(
      "job-1",
      expect.stringContaining("Jan27 AQ"),
    );
    expect(repo.releaseLock).toHaveBeenCalledOnce();
  });

  it("updates shifted row in-place and deletes across any tab without requiring tab lookup", async () => {
    const updateJob = makeJob({ jobId: "job-u", op: "update", targetVersion: 3 });
    const deleteJob = makeJob({
      jobId: "job-d",
      op: "delete",
      targetVersion: 4,
      txStatus: "deleted",
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [updateJob, deleteJob],
    );
    vi.mocked(sheets.findRowsBySyncTag)
      .mockResolvedValueOnce([{ sheetId: 102, rowIndex: 44, metadataId: 77 }])
      .mockResolvedValueOnce([{ sheetId: 102, rowIndex: 44, metadataId: 77 }]);

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(sheets.updateRow).toHaveBeenCalledWith(
      expect.objectContaining({ sheetId: 102, rowIndex: 44 }),
    );
    expect(sheets.deleteRow).toHaveBeenCalledWith(MONTHLY_CONFIG, 102, 44, 77);
    expect(repo.completeOutboxJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ jobId: "job-d", removeMapping: true }),
    );
  });

  it("defers same-tx jobs after failure, skips deleted inserts, and emits quota warning on fixed tab", async () => {
    const j1 = makeJob({ jobId: "j1", transactionId: "tx-a", sheetSeq: 3600 });
    const j2 = makeJob({
      jobId: "j2",
      transactionId: "tx-a",
      op: "update",
      targetVersion: 3,
      sheetSeq: 3600,
    });
    const j3 = makeJob({
      jobId: "j3",
      transactionId: "tx-b",
      op: "insert",
      txStatus: "deleted",
      sheetSeq: 12,
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: FIXED_CONFIG },
      [j1, j2, j3],
    );
    vi.mocked(sheets.insertRowAtomic).mockRejectedValueOnce(new Error("HTTP 503"));

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    const json = (await res.json()) as {
      results: Array<{
        processed: number;
        failed: number;
        metadataQuotaWarning?: boolean;
      }>;
    };
    expect(json.results[0]).toMatchObject({
      processed: 1,
      failed: 2,
      metadataQuotaWarning: true,
    });
    expect(repo.failOutboxJob).toHaveBeenCalledWith(
      "j2",
      expect.stringContaining("Deferred"),
    );
  });

  it("renews lease before subsequent jobs and aborts safely if lease is lost mid-batch", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [
        makeJob({ jobId: "j1", transactionId: "tx-1", sheetSeq: 1 }),
        makeJob({ jobId: "j2", transactionId: "tx-2", sheetSeq: 2 }),
      ],
    );
    vi.mocked(repo.acquireLock)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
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

  it("rejects non-POST (405), invalid JSON (400), and non-UUID householdId (400)", async () => {
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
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
      (await handler(makeAuthRequest({ householdId: "not-a-uuid" }))).status,
    ).toBe(400);
  });

  it("updates an untagged sheet_import row in place and atomically attaches sync metadata", async () => {
    const job = makeJob({
      op: "update",
      sheetSeq: 42,
      memberSheetCode: "AQ",
      txDate: "2026-12-09",
      description: "Coles Updated",
      categoryType: "GROCERIES",
      amountCents: 5500,
      sheetImportOrigin: {
        sheetGid: 102,
        txDate: "2026-12-08",
        description: "Coles",
        categoryType: "UNCATEGORISED",
        amountCents: 4500,
        rowIndex: 44,
      },
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, categories: ["GROCERIES", "UNCATEGORISED"], sheetConfig: MONTHLY_CONFIG },
      [job],
    );
    sheets.findUntaggedImportRow = vi.fn().mockResolvedValue({
      sheetId: 102,
      rowIndex: 44,
    });

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    expect(res.status).toBe(200);
    expect(sheets.insertRowAtomic).not.toHaveBeenCalled();
    expect(sheets.updateRow).toHaveBeenCalledWith(
      expect.objectContaining({
        sheetId: 102,
        rowIndex: 44,
        description: "Coles Updated",
        categoryType: "GROCERIES",
        amountCents: 5500,
        attachSyncTag: "16",
      }),
    );
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "job-1",
        sheetGid: 102,
        sheetRowNumber: 45,
        clearImportOrigin: true,
      }),
    );
  });

  it("moves an untagged sheet_import row across monthly tabs crash-safely (insert first, then clear old J:M)", async () => {
    const callOrder: string[] = [];
    const job = makeJob({
      op: "update",
      sheetSeq: 42,
      memberSheetCode: "AQ",
      txDate: "2026-12-02",
      description: "Moved Coffee",
      categoryType: "DINING OUT",
      amountCents: 650,
      sheetImportOrigin: {
        sheetGid: 101,
        txDate: "2026-11-30",
        description: "Coffee",
        categoryType: "DINING OUT",
        amountCents: 650,
        rowIndex: 52,
      },
    });
    const tabs: SheetTabDescriptor[] = [
      { sheetId: 101, title: "Nov26 AQ", rowCount: 150 },
      { sheetId: 102, title: "Dec26 AQ", rowCount: 150 },
    ];
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [job],
      tabs,
    );
    sheets.findUntaggedImportRow = vi.fn().mockResolvedValue({
      sheetId: 101,
      rowIndex: 52,
    });
    vi.mocked(sheets.insertRowAtomic).mockImplementation(async () => {
      callOrder.push("insert_new");
    });
    vi.mocked(sheets.deleteRow).mockImplementation(async () => {
      callOrder.push("clear_old");
    });

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(callOrder).toEqual(["insert_new", "clear_old"]);
    expect(sheets.deleteRow).toHaveBeenCalledWith(MONTHLY_CONFIG, 101, 52, undefined);
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({
        sheetGid: 102,
        clearImportOrigin: true,
      }),
    );
  });

  it("fails safely without duplicating when original untagged sheet_import row was modified/removed externally", async () => {
    const job = makeJob({
      op: "update",
      sheetSeq: 42,
      sheetImportOrigin: {
        sheetGid: 102,
        txDate: "2026-12-08",
        description: "Vanished Row",
        categoryType: "SHOPPING",
        amountCents: 2000,
        rowIndex: 40,
      },
    });
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [job],
    );
    sheets.findUntaggedImportRow = vi.fn().mockResolvedValue(null);

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    const res = await handler(makeAuthRequest());
    const json = (await res.json()) as { results: Array<{ failed: number }> };
    expect(json.results[0]?.failed).toBe(1);
    expect(sheets.insertRowAtomic).not.toHaveBeenCalled();
    expect(sheets.updateRow).not.toHaveBeenCalled();
    expect(repo.failOutboxJob).toHaveBeenCalledWith(
      "job-1",
      expect.stringContaining("Original imported row"),
    );
  });

  it("deletes an untagged sheet_import row (and completes cleanly if already cleared)", async () => {
    const origin = {
      sheetGid: 102,
      txDate: "2026-12-08",
      description: "Old Entry",
      categoryType: "AUTO",
      amountCents: 3000,
      rowIndex: 48,
    };
    const { repo, sheets } = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ op: "delete", txStatus: "deleted", sheetImportOrigin: origin })],
    );
    sheets.findUntaggedImportRow = vi.fn().mockResolvedValue({ sheetId: 102, rowIndex: 48 });

    const handler = createSyncHandler({ syncSecret: secret, repo, sheets });
    await handler(makeAuthRequest());
    expect(sheets.deleteRow).toHaveBeenCalledWith(MONTHLY_CONFIG, 102, 48, undefined);
    expect(repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({ removeMapping: true, clearImportOrigin: true }),
    );

    // Already gone in Sheets -> completes without throwing
    const mock2 = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ op: "delete", txStatus: "deleted", sheetImportOrigin: origin })],
    );
    mock2.sheets.findUntaggedImportRow = vi.fn().mockResolvedValue(null);
    await createSyncHandler({ syncSecret: secret, repo: mock2.repo, sheets: mock2.sheets })(
      makeAuthRequest(),
    );
    expect(mock2.sheets.deleteRow).not.toHaveBeenCalled();
    expect(mock2.repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({ removeMapping: true, clearImportOrigin: true }),
    );
  });

  it("cleans up leftover untagged row on cross-month retry and preserves origin on skipped no-op update before delete", async () => {
    const origin = {
      sheetGid: 101,
      txDate: "2026-11-28",
      description: "Train",
      categoryType: "TRAVEL",
      amountCents: 890,
      rowIndex: 41,
    };
    const tabs: SheetTabDescriptor[] = [
      { sheetId: 101, title: "Nov26 AQ", rowCount: 150 },
      { sheetId: 102, title: "Dec26 AQ", rowCount: 150 },
    ];
    // Retry where Dec26 AQ already received the syncTag before crash
    const retry = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ op: "update", txDate: "2026-12-01", sheetImportOrigin: origin })],
      tabs,
    );
    vi.mocked(retry.sheets.findRowsBySyncTag).mockResolvedValue([
      { sheetId: 102, rowIndex: 45, metadataId: 9 },
    ]);
    retry.sheets.findUntaggedImportRow = vi.fn().mockResolvedValue({ sheetId: 101, rowIndex: 41 });
    await createSyncHandler({ syncSecret: secret, repo: retry.repo, sheets: retry.sheets })(
      makeAuthRequest(),
    );
    expect(retry.sheets.deleteRow).toHaveBeenCalledWith(MONTHLY_CONFIG, 101, 41, undefined);
    expect(retry.repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.objectContaining({ clearImportOrigin: true }),
    );

    // No-op earlier update when txStatus is already deleted must NOT clear sheet_import_origin
    const noop = makeMocks(
      { id: HH_UUID, sheetConfig: MONTHLY_CONFIG },
      [makeJob({ op: "update", txStatus: "deleted", sheetImportOrigin: origin })],
      tabs,
    );
    await createSyncHandler({ syncSecret: secret, repo: noop.repo, sheets: noop.sheets })(
      makeAuthRequest(),
    );
    expect(noop.repo.completeOutboxJob).toHaveBeenCalledWith(
      expect.not.objectContaining({ clearImportOrigin: true }),
    );
  });

  it("buildUpdateRowBatchRequest attaches metadata when attachSyncTag is provided and matchUntaggedImportRow prefers rowIndex hint", () => {
    const reqs = buildUpdateRowBatchRequest({
      config: MONTHLY_CONFIG,
      sheetId: 102,
      rowIndex: 44,
      txDate: "2026-12-08",
      description: "Latte",
      categoryType: "DINING OUT",
      amountCents: 550,
      attachSyncTag: "16",
    });
    expect(reqs).toHaveLength(5);
    expect(reqs[4]).toMatchObject({
      createDeveloperMetadata: {
        developerMetadata: { metadataKey: "t", metadataValue: "16" },
      },
    });

    const rows = [
      { rowIndex: 40, txDate: "2026-12-08", description: "Cafe  A", categoryType: "DINING OUT", amountCents: 550 },
      { rowIndex: 44, txDate: "2026-12-08", description: "cafe a", categoryType: "dining out", amountCents: 550 },
    ];
    const hinted = matchUntaggedImportRow(rows, {
      sheetGid: 102,
      txDate: "2026-12-08",
      description: "Cafe A",
      categoryType: "DINING OUT",
      amountCents: 550,
      rowIndex: 44,
    });
    expect(hinted?.rowIndex).toBe(44);

    const fallback = matchUntaggedImportRow(rows, {
      sheetGid: 102,
      txDate: "2026-12-08",
      description: "Cafe A",
      categoryType: "DINING OUT",
      amountCents: 550,
      rowIndex: 99,
    });
    expect(fallback?.rowIndex).toBe(40);
  });
});
