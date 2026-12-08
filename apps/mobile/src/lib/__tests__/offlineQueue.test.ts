import { describe, expect, it, vi } from "vitest";
import { OptimisticConcurrencyError } from "@budget-app/shared";
import {
  OfflineMutationQueue,
  applyQueuedMutationsOverlay,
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
      syncStatus: "pending",
    });
  });
});
