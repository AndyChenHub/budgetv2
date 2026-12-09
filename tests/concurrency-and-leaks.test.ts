import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  OptimisticConcurrencyError,
  canonicalizeStatementMerchant,
  parseBankStatementText,
  type ParsedStatementRow,
} from "@budget-app/shared";
import {
  OfflineMutationQueue,
  isTransientSyncError,
  type KeyValueStorage,
} from "../apps/mobile/src/lib/offlineQueue";
import {
  DemoBudgetRepository,
  SupabaseBudgetRepository,
} from "../apps/mobile/src/lib/repository";
import {
  buildStatementImportItems,
  chunkStatementImportItems,
} from "../apps/mobile/src/lib/statementImport";
import { groupPdfTextItemsToLines } from "../supabase/functions/_shared/pdf-lines";

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => {
      map.set(k, v);
    },
    removeItem: async (k) => {
      map.delete(k);
    },
  };
}

function makeRows(count: number, dateFn?: (i: number) => string): ParsedStatementRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `stmt-${i}`,
    txDate: dateFn ? dateFn(i) : `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    description: `Sample Merchant ${i}`,
    merchantRaw: `SAMPLE MERCHANT ${i}`,
    amountCents: (i + 1) * 100,
    cardLabel: null,
    occurrenceIndex: 1,
  }));
}

describe("Concurrency, idempotency, and partial-failure safety", () => {
  it("prevents duplicate inserts when identical statements import concurrently via Promise.all", async () => {
    const repo = new DemoBudgetRepository();
    const household = (await repo.getHousehold())!;
    const member = (await repo.listMembers())[0]!;
    const items = await buildStatementImportItems(makeRows(15), member.id);

    const results = await Promise.all([
      repo.importBankStatement({ householdId: household.id, memberId: member.id, items }),
      repo.importBankStatement({ householdId: household.id, memberId: member.id, items }),
      repo.importBankStatement({ householdId: household.id, memberId: member.id, items }),
    ]);

    const totalInserted = results.reduce((sum, r) => sum + r.insertedCount, 0);
    const totalDupes = results.reduce((sum, r) => sum + r.duplicateCount, 0);
    expect(totalInserted).toBe(15);
    expect(totalDupes).toBe(30);
  });

  it("isolates dedupe keys across different household members importing identical charges", async () => {
    const repo = new DemoBudgetRepository();
    const household = (await repo.getHousehold())!;
    const [annie, andrew] = await repo.listMembers();
    const rows = makeRows(3);

    const annieItems = await buildStatementImportItems(rows, annie!.id);
    const andrewItems = await buildStatementImportItems(rows, andrew!.id);
    expect(annieItems[0]?.ingestDedupeKey).not.toBe(andrewItems[0]?.ingestDedupeKey);

    const r1 = await repo.importBankStatement({
      householdId: household.id,
      memberId: annie!.id,
      items: annieItems,
    });
    const r2 = await repo.importBankStatement({
      householdId: household.id,
      memberId: andrew!.id,
      items: andrewItems,
    });
    expect(r1.insertedCount).toBe(3);
    expect(r2.insertedCount).toBe(3);
  });

  it("submits 320 rows atomically in a single RPC (<=2,000 limit), keeps chunk boundaries by date, and deduplicates full retry", async () => {
    const memberId = "00000000-0000-4000-8000-000000000011";
    const householdId = "00000000-0000-4000-8000-000000000001";
    const items = await buildStatementImportItems(makeRows(320), memberId);
    const batches = chunkStatementImportItems(items, 250);
    expect(batches.length).toBeGreaterThanOrEqual(2);
    expect(batches.flat()).toHaveLength(320);

    // No single calendar date should split across adjacent batches when each day has <250 rows.
    for (let i = 1; i < batches.length; i += 1) {
      const prevLast = batches[i - 1]![batches[i - 1]!.length - 1]!.txDate;
      const nextFirst = batches[i]![0]!.txDate;
      expect(prevLast).not.toBe(nextFirst);
    }

    const committedKeys = new Set<string>();
    let failFirst = true;
    const rpc = vi.fn(async (_fn: string, args: { p_items: Array<{ ingest_dedupe_key: string; tx_date: string; description: string; amount_cents: number }> }) => {
      if (failFirst) {
        failFirst = false;
        return { data: null, error: { message: "transient network reset" } };
      }
      let ins = 0;
      let dup = 0;
      const txs = [];
      for (const row of args.p_items) {
        if (committedKeys.has(row.ingest_dedupe_key)) {
          dup += 1;
          continue;
        }
        committedKeys.add(row.ingest_dedupe_key);
        ins += 1;
        txs.push({
          id: `00000000-0000-4000-8000-${String(committedKeys.size).padStart(12, "0")}`,
          household_id: householdId,
          member_id: memberId,
          source: "bank_statement",
          status: "inbox",
          budget_scope: "personal",
          tx_date: row.tx_date,
          occurred_at: `${row.tx_date}T00:00:00Z`,
          merchant_raw: row.description,
          description: row.description,
          category_type: null,
          amount_cents: row.amount_cents,
          card_label: null,
          version: 1,
          created_at: "2026-12-09T00:00:00Z",
          updated_at: "2026-12-09T00:00:00Z",
        });
      }
      return { data: { insertedCount: ins, duplicateCount: dup, transactions: txs }, error: null };
    });

    const repo = new SupabaseBudgetRepository({ rpc } as unknown as SupabaseClient, householdId);
    await expect(
      repo.importBankStatement({ householdId, memberId, items }),
    ).rejects.toThrow(/transient network reset/);
    expect(committedKeys.size).toBe(0);

    // Retry commits all 320 in a single atomic RPC call.
    const retry = await repo.importBankStatement({ householdId, memberId, items });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(retry.insertedCount).toBe(320);
    expect(retry.duplicateCount).toBe(0);

    // Repeating once more deduplicates 100%.
    const repeat = await repo.importBankStatement({ householdId, memberId, items });
    expect(repeat.insertedCount).toBe(0);
    expect(repeat.duplicateCount).toBe(320);
  });

  it("handles concurrent offline queue drain without dropping newly queued mutations or losing conflict safety", async () => {
    const queue = new OfflineMutationQueue(createMemoryStorage(), "test_queue_concurrency");
    const tx1 = "00000000-0000-4000-8000-000000000101";
    const tx2 = "00000000-0000-4000-8000-000000000102";

    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: tx1,
        expectedVersion: 1,
        txDate: "2026-11-12",
        description: "Coffee",
        categoryType: "DINING OUT",
        amountCents: 450,
        budgetScope: "personal",
        idempotencyKey: "00000000-0000-4000-8000-000000001101",
      },
    });
    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: tx2,
        expectedVersion: 1,
        txDate: "2026-11-13",
        description: "Groceries",
        categoryType: "GROCERIES",
        amountCents: 3200,
        budgetScope: "personal",
        idempotencyKey: "00000000-0000-4000-8000-000000001102",
      },
    });

    const tx3 = "00000000-0000-4000-8000-000000000103";
    // Same-version double-tap on tx1 must coalesce cleanly into the existing entry.
    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: tx1,
        expectedVersion: 1,
        txDate: "2026-11-12",
        description: "Coffee",
        categoryType: "DINING OUT",
        amountCents: 450,
        budgetScope: "personal",
        idempotencyKey: "00000000-0000-4000-8000-000000009999",
      },
    });
    expect(queue.getItems()).toHaveLength(2);

    const applied: string[] = [];
    let enqueuedMidFlush = false;
    const executor = vi.fn(async (item: { command: { payload: { transactionId?: string } } }) => {
      const id = item.command.payload.transactionId ?? "";
      if (!enqueuedMidFlush) {
        enqueuedMidFlush = true;
        void queue.enqueue({
          kind: "approve_inbox",
          payload: {
            transactionId: tx3,
            expectedVersion: 1,
            txDate: "2026-11-14",
            description: "Transit",
            categoryType: "TRAVEL",
            amountCents: 420,
            budgetScope: "personal",
            idempotencyKey: "00000000-0000-4000-8000-000000001103",
          },
        });
      }
      await new Promise((r) => setTimeout(r, 15));
      if (id === tx1) {
        throw new OptimisticConcurrencyError("stale version", null);
      }
      applied.push(id);
    });

    // Two concurrent flushes must share the exact same in-flight promise (no double execution).
    const [r1, r2] = await Promise.all([
      queue.flush(executor),
      queue.flush(executor),
    ]);
    expect(r1).toBe(r2);
    expect(r1.conflicts).toHaveLength(1);
    expect(applied).toEqual([tx2]);
    // Mid-flush enqueued tx3 was preserved and drains cleanly on the next pass.
    expect(queue.getItems()).toHaveLength(1);
    await queue.flush(executor);
    expect(applied).toEqual([tx2, tx3]);
    expect(queue.getItems()).toHaveLength(0);
  });

  it("extracts realistic positioned multi-page PDF without dropping rows across page breaks", () => {
    const p1 = groupPdfTextItemsToLines([
      { str: "Statement Period 01 Nov 2026 - 30 Nov 2026", x: 36, y: 780, width: 220, height: 10 },
      { str: "Date", x: 36, y: 740, width: 28, height: 10 },
      { str: "Description", x: 96, y: 740, width: 62, height: 10 },
      { str: "Withdrawals", x: 320, y: 740, width: 60, height: 10 },
      { str: "Deposits", x: 405, y: 740, width: 45, height: 10 },
      { str: "Balance", x: 490, y: 740, width: 42, height: 10 },
      { str: "02 Nov", x: 36, y: 718, width: 32, height: 10 },
      { str: "SAMPLE ELECTRICITY", x: 96, y: 718, width: 110, height: 10 },
      { str: "145.60", x: 342, y: 718, width: 38, height: 10 },
      { str: "45.60 DR", x: 486, y: 718, width: 46, height: 10 },
    ]);
    const p2 = groupPdfTextItemsToLines(
      [
        { str: "Page 2 of 2", x: 260, y: 30, width: 55, height: 8 },
        { str: "04 Nov", x: 36, y: 740, width: 32, height: 10 },
        { str: "SALARY PAYMENT", x: 96, y: 740, width: 95, height: 10 },
        { str: "2,100.00", x: 406, y: 740, width: 44, height: 10 },
        { str: "2,054.40 CR", x: 472, y: 740, width: 60, height: 10 },
      ],
      p1.anchors,
    );
    const parsed = parseBankStatementText([...p1.lines, ...p2.lines].join("\n"), {
      formatHint: "text",
    });
    expect(parsed.rows.map((r) => [r.txDate, r.amountCents])).toEqual([
      ["2026-11-02", 14560],
      ["2026-11-04", -210000],
    ]);
  });

  it("aborts offline queue flush without deleting mutations when signOut fires mid-flight (#1) and treats JWT expiry / 5xx as transient (#3)", async () => {
    expect(isTransientSyncError(new Error("JWT expired"))).toBe(true);
    expect(isTransientSyncError(new Error("HTTP 500 Internal Server Error"))).toBe(true);
    expect(isTransientSyncError(new Error("522 Connection timed out"))).toBe(true);
    expect(isTransientSyncError(new Error("524 A timeout occurred"))).toBe(true);
    expect(isTransientSyncError(new Error("Unexpected token < in JSON"))).toBe(true);
    expect(isTransientSyncError(new Error("Forbidden: 42501"))).toBe(false);

    const queue = new OfflineMutationQueue(createMemoryStorage(), "test_signout_abort");
    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000201",
        expectedVersion: 1,
        txDate: "2026-12-01",
        description: "Coffee 1",
        categoryType: "DINING OUT",
        amountCents: 450,
        budgetScope: "personal",
        idempotencyKey: "00000000-0000-4000-8000-000000002201",
      },
    });
    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000202",
        expectedVersion: 1,
        txDate: "2026-12-02",
        description: "Coffee 2",
        categoryType: "DINING OUT",
        amountCents: 450,
        budgetScope: "personal",
        idempotencyKey: "00000000-0000-4000-8000-000000002202",
      },
    });

    let signedOut = false;
    const rejected = vi.fn();
    const executor = vi.fn(async () => {
      // Simulate user signing out while item 1 is in flight, yielding a 42501 error.
      signedOut = true;
      throw new Error("Forbidden: 42501");
    });

    await queue.flush(executor, {
      isRetryableError: isTransientSyncError,
      shouldAbort: () => signedOut,
      onItemRejected: rejected,
    });

    // Item 2 was never attempted, rejected callback did not fire, and BOTH mutations stay preserved.
    expect(executor).toHaveBeenCalledTimes(1);
    expect(rejected).not.toHaveBeenCalled();
    expect(queue.getItems()).toHaveLength(2);
  });

  it("reserves client-skipped exact matches via skipInsert so a 2nd identical same-day purchase is never dropped (#2)", async () => {
    const repo = new DemoBudgetRepository();
    const household = (await repo.getHousehold())!;
    const member = (await repo.listMembers())[0]!;

    // Existing manual transaction (no statement dedupe key).
    await repo.createManualTx({
      householdId: household.id,
      memberId: member.id,
      status: "logged",
      budgetScope: "personal",
      txDate: "2026-12-01",
      description: "Corner Coffee",
      categoryType: "DINING OUT",
      amountCents: 500,
      clientMutationId: "00000000-0000-4000-8000-000000003301",
    });

    const row1: ParsedStatementRow = {
      id: "stmt-0",
      txDate: "2026-12-01",
      description: "Corner Coffee",
      merchantRaw: "CORNER COFFEE",
      amountCents: 500,
      cardLabel: null,
      occurrenceIndex: 1,
    };
    const row2: ParsedStatementRow = {
      id: "stmt-1",
      txDate: "2026-12-01",
      description: "Corner Coffee",
      merchantRaw: "CORNER COFFEE",
      amountCents: 500,
      cardLabel: null,
      occurrenceIndex: 2,
    };

    // Pass only row2 as selected and row1 as exactSkippedRows (mirroring import-statement.tsx).
    const items = await buildStatementImportItems([row2], member.id, null, [row1]);
    const res = await repo.importBankStatement({
      householdId: household.id,
      memberId: member.id,
      items,
    });
    expect(res.insertedCount).toBe(1);
    expect(res.duplicateCount).toBe(0);
  });

  it("preserves alphabetic words after 'store' when canonicalizing merchant names (#12)", () => {
    expect(canonicalizeStatementMerchant("Apple Store Sydney")).toBe(
      "apple store sydney",
    );
    expect(canonicalizeStatementMerchant("Sample Shop Store 1234")).toBe(
      "sample shop",
    );
  });
});
