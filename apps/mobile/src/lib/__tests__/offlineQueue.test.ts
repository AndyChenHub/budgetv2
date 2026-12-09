import { describe, expect, it, vi } from "vitest";
import {
  OptimisticConcurrencyError,
  type BudgetTransaction,
} from "@budget-app/shared";
import {
  OfflineMutationQueue,
  applyQueuedMutationsOverlay,
  computeRetryBackoffMs,
  isTransientSyncError,
  mergeServerTransaction,
  validateMutationCommand,
  type KeyValueStorage,
  type QueuedMutation,
} from "../offlineQueue";

function makeMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
  };
}

describe("OfflineMutationQueue (AC-008)", () => {
  it("persists queued mutations across reload with stable idempotency keys", async () => {
    const storage = makeMemoryStorage();
    const queueA = new OfflineMutationQueue(storage);
    await queueA.load();

    await queueA.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000101",
        expectedVersion: 1,
        txDate: "2026-12-08",
        description: "Cafe Luna",
        categoryType: "Dining",
        amountCents: 1450,
        idempotencyKey: "00000000-0000-4000-8000-000000000201",
      },
    });

    const queueB = new OfflineMutationQueue(storage);
    const items = await queueB.load();
    expect(items).toHaveLength(1);
    expect(items[0]?.idempotencyKey).toBe("00000000-0000-4000-8000-000000000201");
  });

  it("guards against concurrent double-flush executing the same mutation twice", async () => {
    const storage = makeMemoryStorage();
    const queue = new OfflineMutationQueue(storage);
    await queue.load();

    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000101",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000301",
      },
    });

    const executor = vi.fn(async (_item: QueuedMutation) => {
      await new Promise((r) => setTimeout(r, 20));
    });

    await Promise.all([queue.flush(executor), queue.flush(executor)]);
    expect(executor).toHaveBeenCalledTimes(1);
    expect(queue.getItems()).toHaveLength(0);
  });

  it("retains transient network errors for later retry", async () => {
    const storage = makeMemoryStorage();
    const queue = new OfflineMutationQueue(storage);
    await queue.load();

    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000102",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000302",
      },
    });

    const summary = await queue.flush(async () => {
      throw new Error("Network request failed");
    });
    expect(summary.succeeded).toBe(0);
    expect(summary.deferred).toBe(1);
    expect(queue.getItems()).toHaveLength(1);
    expect(queue.getItems()[0]?.attempts).toBe(1);
    expect(queue.getItems()[0]?.lastError).toContain("Network");
  });

  it("removes conflicting mutations and reports them instead of retrying forever", async () => {
    const storage = makeMemoryStorage();
    const queue = new OfflineMutationQueue(storage);
    await queue.load();

    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000103",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000303",
      },
    });

    const summary = await queue.flush(async () => {
      throw new OptimisticConcurrencyError("Modified by another member", null);
    });
    expect(summary.conflicts).toHaveLength(1);
    expect(queue.getItems()).toHaveLength(0);
  });

  it("preserves mutations enqueued concurrently while flush is awaiting network I/O", async () => {
    const storage = makeMemoryStorage();
    const queue = new OfflineMutationQueue(storage);
    await queue.load();

    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000110",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000401",
      },
    });

    await queue.flush(async () => {
      // Simulate user queueing M2 while M1 is still in-flight!
      await queue.enqueue({
        kind: "dismiss_inbox",
        payload: {
          transactionId: "00000000-0000-4000-8000-000000000111",
          expectedVersion: 1,
          idempotencyKey: "00000000-0000-4000-8000-000000000402",
        },
      });
    });

    expect(queue.getItems().map((i) => i.idempotencyKey)).toEqual([
      "00000000-0000-4000-8000-000000000402",
    ]);

    // Persisted copy must also keep M2 across app restart.
    const reloaded = new OfflineMutationQueue(storage);
    await reloaded.load();
    expect(reloaded.getItems().map((i) => i.idempotencyKey)).toEqual([
      "00000000-0000-4000-8000-000000000402",
    ]);
  });

  it("loads persisted mutations before flushing so an early flush cannot wipe storage", async () => {
    const storage = makeMemoryStorage();
    const writer = new OfflineMutationQueue(storage);
    await writer.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000120",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000501",
      },
    });

    const freshQueue = new OfflineMutationQueue(storage);
    const seen: string[] = [];
    const summary = await freshQueue.flush(async (item) => {
      seen.push(item.idempotencyKey);
    });

    expect(seen).toEqual(["00000000-0000-4000-8000-000000000501"]);
    expect(summary.succeeded).toBe(1);
    expect(freshQueue.getItems()).toHaveLength(0);
  });

  it("applies optimistic overlay for queued approve, edit, create, and dismiss commands", () => {
    const overlaid = applyQueuedMutationsOverlay(
      [
        {
          id: "tx-1",
          sheetSeq: 1,
          householdId: "h1",
          memberId: "m1",
          source: "apple_pay_shortcut",
          status: "inbox",
          txDate: "2026-12-08",
          occurredAt: "2026-12-08T00:00:00Z",
          merchantRaw: "CAFE",
          description: "CAFE",
          categoryType: null,
          amountCents: 500,
          cardLabel: "Visa",
          version: 1,
          syncStatus: "not_synced",
          syncError: null,
          createdAt: "2026-12-08T00:00:00Z",
          updatedAt: "2026-12-08T00:00:00Z",
        },
        {
          id: "tx-2",
          sheetSeq: 2,
          householdId: "h1",
          memberId: "m1",
          source: "apple_pay_shortcut",
          status: "inbox",
          txDate: "2026-12-08",
          occurredAt: "2026-12-08T00:00:00Z",
          merchantRaw: "NOISE",
          description: "NOISE",
          categoryType: null,
          amountCents: 100,
          cardLabel: "Visa",
          version: 1,
          syncStatus: "not_synced",
          syncError: null,
          createdAt: "2026-12-08T00:00:00Z",
          updatedAt: "2026-12-08T00:00:00Z",
        },
      ],
      [
        {
          idempotencyKey: "k0",
          enqueuedAt: "2026-12-08T00:30:00Z",
          attempts: 0,
          lastError: null,
          command: {
            kind: "create_manual",
            payload: {
              householdId: "h1",
              memberId: "m1",
              status: "logged",
              txDate: "2026-12-09",
              description: "Offline Lunch",
              categoryType: "Dining",
              amountCents: 1800,
              clientMutationId: "k0",
            },
          },
        },
        {
          idempotencyKey: "k1",
          enqueuedAt: "2026-12-08T01:00:00Z",
          attempts: 0,
          lastError: null,
          command: {
            kind: "approve_inbox",
            payload: {
              transactionId: "tx-1",
              expectedVersion: 1,
              txDate: "2026-12-08",
              description: "Morning Coffee",
              categoryType: "Dining",
              amountCents: 550,
              idempotencyKey: "k1",
            },
          },
        },
        {
          idempotencyKey: "k1b",
          enqueuedAt: "2026-12-08T01:02:00Z",
          attempts: 0,
          lastError: null,
          command: {
            kind: "edit_logged",
            payload: {
              transactionId: "tx-1",
              expectedVersion: 2,
              txDate: "2026-12-08",
              description: "Morning Coffee + Pastry",
              categoryType: "Dining",
              amountCents: 950,
              idempotencyKey: "k1b",
            },
          },
        },
        {
          idempotencyKey: "k2",
          enqueuedAt: "2026-12-08T01:01:00Z",
          attempts: 0,
          lastError: null,
          command: {
            kind: "dismiss_inbox",
            payload: {
              transactionId: "tx-2",
              expectedVersion: 1,
              idempotencyKey: "k2",
            },
          },
        },
      ],
    );
    expect(overlaid).toHaveLength(2);
    expect(overlaid[0]).toMatchObject({
      id: "offline:k0",
      description: "Offline Lunch",
      syncStatus: "pending",
    });
    expect(overlaid[1]).toMatchObject({
      id: "tx-1",
      status: "logged",
      description: "Morning Coffee + Pastry",
      amountCents: 950,
      version: 3,
      syncStatus: "pending",
    });
  });

  it("exposes enqueued mutations synchronously before disk persistence completes", async () => {
    let releaseWrite!: () => void;
    const writeDone = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const map = new Map<string, string>();
    const slowStorage: KeyValueStorage = {
      async getItem(key) {
        return map.get(key) ?? null;
      },
      async setItem(key, value) {
        await writeDone;
        map.set(key, value);
      },
    };

    const queue = new OfflineMutationQueue(slowStorage);
    await queue.load();

    const persistPromise = queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000130",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000601",
      },
    });

    // Immediately visible on the same tick for 0ms optimistic UI rendering.
    expect(queue.getItems()).toHaveLength(1);
    expect(queue.getItems()[0]?.idempotencyKey).toBe(
      "00000000-0000-4000-8000-000000000601",
    );
    expect(map.size).toBe(0);

    releaseWrite();
    await persistPromise;
    expect(map.size).toBe(1);
  });

  it("deduplicates same-frame double-taps targeting the same transaction version", async () => {
    const queue = new OfflineMutationQueue(makeMemoryStorage());
    await queue.load();

    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000140",
        expectedVersion: 1,
        txDate: "2026-12-09",
        description: "Cafe",
        categoryType: "DINING OUT",
        amountCents: 650,
        idempotencyKey: "00000000-0000-4000-8000-000000000701",
      },
    });
    await queue.enqueue({
      kind: "approve_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000140",
        expectedVersion: 1,
        txDate: "2026-12-09",
        description: "Cafe",
        categoryType: "GROCERIES",
        amountCents: 650,
        idempotencyKey: "00000000-0000-4000-8000-000000000702",
      },
    });

    expect(queue.getItems()).toHaveLength(1);
    expect(queue.getItems()[0]?.idempotencyKey).toBe(
      "00000000-0000-4000-8000-000000000701",
    );
  });

  it("coalesces edits and deletes targeting queued offline creates and guards in-flight creates", async () => {
    const queue = new OfflineMutationQueue(makeMemoryStorage());
    await queue.load();
    const clientId = "00000000-0000-4000-8000-000000000801";

    await queue.enqueue({
      kind: "create_manual",
      payload: {
        householdId: "00000000-0000-4000-8000-000000000001",
        memberId: "00000000-0000-4000-8000-000000000010",
        status: "logged",
        txDate: "2026-12-09",
        description: "Draft Coffee",
        categoryType: "DINING OUT",
        amountCents: 500,
        clientMutationId: clientId,
      },
    });

    // Edit coalesces directly into queued create_manual payload.
    await queue.enqueue({
      kind: "edit_logged",
      payload: {
        transactionId: `offline:${clientId}`,
        expectedVersion: 1,
        txDate: "2026-12-09",
        description: "Flat White",
        categoryType: "DINING OUT",
        amountCents: 550,
        idempotencyKey: "00000000-0000-4000-8000-000000000802",
      },
    });
    expect(queue.getItems()).toHaveLength(1);
    expect(queue.getItems()[0]?.command).toMatchObject({
      kind: "create_manual",
      payload: { description: "Flat White", amountCents: 550 },
    });

    // Editing while in-flight raises a friendly message instead of corrupting payload.
    await queue.flush(async () => {
      expect(queue.isFlushing()).toBe(true);
      expect(() =>
        queue.enqueue({
          kind: "edit_logged",
          payload: {
            transactionId: `offline:${clientId}`,
            expectedVersion: 1,
            txDate: "2026-12-09",
            description: "Too Late",
            categoryType: "DINING OUT",
            amountCents: 600,
            idempotencyKey: "00000000-0000-4000-8000-000000000803",
          },
        }),
      ).toThrow(/still finishing saving/i);
    });
    expect(queue.isFlushing()).toBe(false);

    // Deleting an already-flushed offline ID reports clearly.
    expect(() =>
      queue.enqueue({
        kind: "delete_tx",
        payload: {
          transactionId: `offline:${clientId}`,
          expectedVersion: 1,
          idempotencyKey: "00000000-0000-4000-8000-000000000804",
        },
      }),
    ).toThrow(/already finished saving/i);

    // Deleting a still-queued offline create removes it without hitting the server.
    const clientId2 = "00000000-0000-4000-8000-000000000805";
    await queue.enqueue({
      kind: "create_manual",
      payload: {
        householdId: "00000000-0000-4000-8000-000000000001",
        memberId: "00000000-0000-4000-8000-000000000010",
        status: "logged",
        txDate: "2026-12-09",
        description: "Cancel Me",
        categoryType: "SHOPPING",
        amountCents: 1200,
        clientMutationId: clientId2,
      },
    });
    const removed = await queue.enqueue({
      kind: "delete_tx",
      payload: {
        transactionId: `offline:${clientId2}`,
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000806",
      },
    });
    expect(removed).toBeNull();
    expect(queue.getItems()).toHaveLength(0);
  });

  it("drops permanent rejections, stops on transient errors when requested, and emits per-item callbacks", async () => {
    const queue = new OfflineMutationQueue(makeMemoryStorage());
    await queue.load();

    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000901",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000911",
      },
    });
    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000902",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000912",
      },
    });
    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000903",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000913",
      },
    });
    await queue.enqueue({
      kind: "dismiss_inbox",
      payload: {
        transactionId: "00000000-0000-4000-8000-000000000904",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000914",
      },
    });

    const events: string[] = [];
    const summary = await queue.flush(
      async (item) => {
        if (item.idempotencyKey.endsWith("911")) return "ok-911";
        if (item.idempotencyKey.endsWith("912")) {
          throw new Error("Row level security violation");
        }
        if (item.idempotencyKey.endsWith("913")) {
          throw new Error("Load failed");
        }
        return "should-not-run";
      },
      {
        isRetryableError: isTransientSyncError,
        stopOnTransientError: true,
        onItemSucceeded: (item, res) => events.push(`ok:${item.idempotencyKey.slice(-3)}:${res}`),
        onItemRejected: (r) => events.push(`rej:${r.mutation.idempotencyKey.slice(-3)}`),
        onItemDeferred: (item) => events.push(`def:${item.idempotencyKey.slice(-3)}`),
      },
    );

    expect(summary.succeeded).toBe(1);
    expect(summary.rejected).toHaveLength(1);
    expect(summary.deferred).toBe(1);
    expect(events).toEqual(["ok:911:ok-911", "rej:912", "def:913"]);
    // 913 stays deferred (attempts=1) and 914 stays untouched (attempts=0).
    expect(queue.getItems().map((i) => [i.idempotencyKey.slice(-3), i.attempts])).toEqual([
      ["913", 1],
      ["914", 0],
    ]);
  });

  it("classifies transient sync errors, computes backoff, validates commands, and merges server rows", () => {
    expect(isTransientSyncError(new OptimisticConcurrencyError("conflict", null))).toBe(false);
    expect(isTransientSyncError(new Error("Network request failed"))).toBe(true);
    expect(isTransientSyncError(new Error("Load failed"))).toBe(true);
    expect(isTransientSyncError(new Error("HTTP 503 Service Unavailable"))).toBe(true);
    expect(isTransientSyncError(new Error("permission denied for table transactions"))).toBe(false);

    expect(computeRetryBackoffMs(1)).toBe(4_000);
    expect(computeRetryBackoffMs(2)).toBe(10_000);
    expect(computeRetryBackoffMs(3)).toBe(25_000);
    expect(computeRetryBackoffMs(9)).toBe(60_000);

    const validEdit = validateMutationCommand({
      kind: "edit_logged",
      payload: {
        transactionId: "offline:00000000-0000-4000-8000-000000000801",
        expectedVersion: 1,
        txDate: "2026-12-09",
        description: "Lunch",
        categoryType: "DINING OUT",
        amountCents: 1500,
        idempotencyKey: "00000000-0000-4000-8000-000000000899",
      },
    });
    expect(validEdit.payload).toMatchObject({
      transactionId: "offline:00000000-0000-4000-8000-000000000801",
    });

    const validDel = validateMutationCommand({
      kind: "delete_tx",
      payload: {
        transactionId: "offline:00000000-0000-4000-8000-000000000801",
        expectedVersion: 1,
        idempotencyKey: "00000000-0000-4000-8000-000000000898",
      },
    });
    expect(validDel.payload).toMatchObject({
      transactionId: "offline:00000000-0000-4000-8000-000000000801",
    });

    const baseRow: BudgetTransaction = {
      id: "00000000-0000-4000-8000-000000000001",
      sheetSeq: 1,
      householdId: "h1",
      memberId: "m1",
      source: "apple_pay_shortcut",
      status: "inbox",
      txDate: "2026-12-09",
      occurredAt: "2026-12-09T01:00:00Z",
      merchantRaw: "COLES",
      description: "COLES",
      categoryType: null,
      amountCents: 4200,
      cardLabel: "Visa",
      version: 1,
      syncStatus: "not_synced",
      syncError: null,
      createdAt: "2026-12-09T01:00:00Z",
      updatedAt: "2026-12-09T01:00:00Z",
    };

    const approved = mergeServerTransaction(
      [baseRow],
      {
        ...baseRow,
        status: "logged",
        categoryType: "GROCERIES",
        version: 2,
        syncStatus: undefined as unknown as BudgetTransaction["syncStatus"],
      },
      "approve_inbox",
    );
    expect(approved).toHaveLength(1);
    expect(approved[0]?.syncStatus).toBe("pending");
    expect(approved[0]?.version).toBe(2);

    const added = mergeServerTransaction(
      approved,
      {
        ...baseRow,
        id: "00000000-0000-4000-8000-000000000002",
        status: "logged",
        txDate: "2026-12-10",
        syncStatus: "pending",
      },
      "create_manual",
    );
    expect(added.map((t) => t.id)).toEqual([
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000001",
    ]);

    const deleted = mergeServerTransaction(added, approved[0]!, "delete_tx");
    expect(deleted.map((t) => t.id)).toEqual([
      "00000000-0000-4000-8000-000000000002",
    ]);
  });
});
