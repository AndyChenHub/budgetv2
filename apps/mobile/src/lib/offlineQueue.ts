import {
  OptimisticConcurrencyError,
  type ApproveInboxTxInput,
  type BudgetTransaction,
  type CreateManualTxInput,
  type DeleteTxInput,
  type DismissInboxTxInput,
  type EditLoggedTxInput,
} from "@budget-app/shared";

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export type MutationCommand =
  | { kind: "create_manual"; payload: CreateManualTxInput }
  | { kind: "approve_inbox"; payload: ApproveInboxTxInput }
  | { kind: "dismiss_inbox"; payload: DismissInboxTxInput }
  | { kind: "edit_logged"; payload: EditLoggedTxInput }
  | { kind: "delete_tx"; payload: DeleteTxInput };

export interface QueuedMutation {
  idempotencyKey: string;
  command: MutationCommand;
  enqueuedAt: string;
  attempts: number;
  lastError: string | null;
}

export interface ConflictReport {
  mutation: QueuedMutation;
  message: string;
  latest: BudgetTransaction | null;
}

export interface FlushSummary {
  succeeded: number;
  deferred: number;
  conflicts: ConflictReport[];
}

const DEFAULT_STORAGE_KEY = "budget_app_offline_queue_v1";

function extractIdempotencyKey(command: MutationCommand): string {
  if (command.kind === "create_manual") {
    return command.payload.clientMutationId;
  }
  return command.payload.idempotencyKey;
}

/**
 * Pure optimistic overlay reflecting queued offline mutations in the local
 * transaction list so users see their edits immediately and cannot double-submit
 * stale versions of the same inbox or ledger item.
 */
export function applyQueuedMutationsOverlay(
  base: ReadonlyArray<BudgetTransaction>,
  queued: ReadonlyArray<QueuedMutation>,
): BudgetTransaction[] {
  if (queued.length === 0) return [...base];
  const map = new Map(base.map((t) => [t.id, { ...t }]));

  for (const item of queued) {
    const cmd = item.command;
    if (cmd.kind === "create_manual") {
      const syntheticId = `offline:${cmd.payload.clientMutationId}`;
      map.set(syntheticId, {
        id: syntheticId,
        sheetSeq: 0,
        householdId: cmd.payload.householdId,
        memberId: cmd.payload.memberId,
        source: "manual",
        status: cmd.payload.status,
        txDate: cmd.payload.txDate,
        occurredAt: item.enqueuedAt,
        merchantRaw: null,
        description: cmd.payload.description,
        categoryType: cmd.payload.categoryType,
        amountCents: cmd.payload.amountCents,
        cardLabel: cmd.payload.cardLabel ?? null,
        version: 1,
        syncStatus: "pending",
        syncError: null,
        createdAt: item.enqueuedAt,
        updatedAt: item.enqueuedAt,
      });
    } else if (cmd.kind === "approve_inbox") {
      const existing = map.get(cmd.payload.transactionId);
      if (existing) {
        map.set(existing.id, {
          ...existing,
          status: "logged",
          txDate: cmd.payload.txDate,
          description: cmd.payload.description,
          categoryType: cmd.payload.categoryType,
          amountCents: cmd.payload.amountCents,
          syncStatus: "pending",
          syncError: null,
          updatedAt: item.enqueuedAt,
        });
      }
    } else if (cmd.kind === "edit_logged") {
      const existing = map.get(cmd.payload.transactionId);
      if (existing) {
        map.set(existing.id, {
          ...existing,
          txDate: cmd.payload.txDate,
          description: cmd.payload.description,
          categoryType: cmd.payload.categoryType,
          amountCents: cmd.payload.amountCents,
          syncStatus: "pending",
          syncError: null,
          updatedAt: item.enqueuedAt,
        });
      }
    } else if (cmd.kind === "dismiss_inbox" || cmd.kind === "delete_tx") {
      map.delete(cmd.payload.transactionId);
    }
  }

  return Array.from(map.values()).sort(
    (a, b) =>
      b.txDate.localeCompare(a.txDate) || b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * Persisted offline mutation queue with stable client UUID idempotency keys,
 * serialized AsyncStorage writes, mid-flush enqueue safety, and single-flight
 * flush protection.
 */
export class OfflineMutationQueue {
  private items: QueuedMutation[] = [];
  private loaded = false;
  private activeFlush: Promise<FlushSummary> | null = null;
  private storageChain: Promise<void> = Promise.resolve();
  private readonly storageKey: string;

  constructor(
    private readonly storage: KeyValueStorage,
    storageKey = DEFAULT_STORAGE_KEY,
  ) {
    this.storageKey = storageKey;
  }

  private runStorageOp<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.storageChain.then(fn, fn);
    this.storageChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async load(): Promise<QueuedMutation[]> {
    return this.runStorageOp(async () => {
      if (this.loaded) {
        return [...this.items];
      }
      const raw = await this.storage.getItem(this.storageKey);
      const fromDisk: QueuedMutation[] = [];
      if (raw) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            fromDisk.push(...(parsed as QueuedMutation[]));
          }
        } catch {
          // Ignore malformed persisted queue JSON
        }
      }
      // Merge any items enqueued before load() resolved without losing them.
      const seen = new Set(fromDisk.map((i) => i.idempotencyKey));
      const inMemExtra = this.items.filter((i) => !seen.has(i.idempotencyKey));
      this.items = [...fromDisk, ...inMemExtra];
      this.loaded = true;
      return [...this.items];
    });
  }

  getItems(): QueuedMutation[] {
    return [...this.items];
  }

  async enqueue(command: MutationCommand): Promise<QueuedMutation> {
    return this.runStorageOp(async () => {
      const idempotencyKey = extractIdempotencyKey(command);
      const existing = this.items.find((i) => i.idempotencyKey === idempotencyKey);
      if (existing) {
        return existing;
      }

      const entry: QueuedMutation = {
        idempotencyKey,
        command,
        enqueuedAt: new Date().toISOString(),
        attempts: 0,
        lastError: null,
      };
      this.items = [...this.items, entry];
      await this.storage.setItem(this.storageKey, JSON.stringify(this.items));
      return entry;
    });
  }

  async flush(
    executor: (item: QueuedMutation) => Promise<void>,
  ): Promise<FlushSummary> {
    if (this.activeFlush) {
      return this.activeFlush;
    }

    this.activeFlush = this.runFlush(executor).finally(() => {
      this.activeFlush = null;
    });
    return this.activeFlush;
  }

  private async runFlush(
    executor: (item: QueuedMutation) => Promise<void>,
  ): Promise<FlushSummary> {
    if (!this.loaded) {
      await this.load();
    }
    // Capture immutable pre-loop snapshot so items enqueued while awaiting
    // executor() are never misclassified as processed and dropped.
    const snapshot = await this.runStorageOp(async () => [...this.items]);
    const snapshotKeys = new Set(snapshot.map((i) => i.idempotencyKey));

    let succeeded = 0;
    let deferred = 0;
    const conflicts: ConflictReport[] = [];
    const remaining: QueuedMutation[] = [];

    for (const item of snapshot) {
      try {
        await executor(item);
        succeeded += 1;
      } catch (err) {
        if (err instanceof OptimisticConcurrencyError) {
          conflicts.push({
            mutation: item,
            message: err.message,
            latest: err.latest,
          });
        } else {
          deferred += 1;
          remaining.push({
            ...item,
            attempts: item.attempts + 1,
            lastError:
              err instanceof Error ? err.message : "Transient sync failure",
          });
        }
      }
    }

    await this.runStorageOp(async () => {
      const newlyAdded = this.items.filter(
        (i) => !snapshotKeys.has(i.idempotencyKey),
      );
      this.items = [...remaining, ...newlyAdded];
      await this.storage.setItem(this.storageKey, JSON.stringify(this.items));
    });

    return { succeeded, deferred, conflicts };
  }
}
