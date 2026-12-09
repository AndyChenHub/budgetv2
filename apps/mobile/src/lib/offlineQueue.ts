import {
  OptimisticConcurrencyError,
  approveInboxTxSchema,
  createManualTxSchema,
  deleteTxSchema,
  dismissInboxTxSchema,
  editLoggedTxSchema,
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

export interface RejectedMutationReport {
  mutation: QueuedMutation;
  message: string;
}

export interface FlushSummary {
  succeeded: number;
  deferred: number;
  conflicts: ConflictReport[];
  rejected: RejectedMutationReport[];
}

export interface FlushOptions<TResult = unknown> {
  /** Return `false` for permanent client/validation/RLS errors that should not retry forever. Defaults to `true`. */
  isRetryableError?: (err: unknown) => boolean;
  /** Stop the current pass after the first transient failure so offline bursts do not hammer timeouts. */
  stopOnTransientError?: boolean;
  /** Checked before executing each queued item and before mutating state on failure (e.g. sign-out or unmount). */
  shouldAbort?: () => boolean;
  onItemSucceeded?: (item: QueuedMutation, result: TResult) => void;
  onItemConflict?: (report: ConflictReport) => void;
  onItemRejected?: (report: RejectedMutationReport) => void;
  onItemDeferred?: (item: QueuedMutation) => void;
}

const DEFAULT_STORAGE_KEY = "budget_app_offline_queue_v1";
const OFFLINE_ID_PREFIX = "offline:";
const RETRY_BACKOFF_STEPS_MS = [4_000, 10_000, 25_000, 60_000] as const;

export function isOfflineSyntheticId(id: string): boolean {
  return id.startsWith(OFFLINE_ID_PREFIX);
}

/**
 * Classifies errors raised while draining the background mutation queue.
 * Network outages, timeouts, Safari/iOS `Load failed`, HTTP 429, and 5xx
 * responses are transient and stay safely queued for automatic retry.
 */
export function isTransientSyncError(err: unknown): boolean {
  if (err instanceof OptimisticConcurrencyError) return false;
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  if (!msg) return true;
  return (
    msg.includes("network") ||
    msg.includes("failed to fetch") ||
    msg.includes("load failed") ||
    msg.includes("fetch") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("offline") ||
    msg.includes("abort") ||
    msg.includes("econn") ||
    msg.includes("socket") ||
    msg.includes("jwt expired") ||
    msg.includes("401") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("520") ||
    msg.includes("522") ||
    msg.includes("524") ||
    msg.includes("429") ||
    msg.includes("unexpected token <") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("rate limit")
  );
}

/** Computes exponential backoff delay (ms) before retrying deferred background items. */
export function computeRetryBackoffMs(attempts: number): number {
  const safe = Math.max(1, Math.floor(attempts));
  const idx = Math.min(RETRY_BACKOFF_STEPS_MS.length - 1, safe - 1);
  return RETRY_BACKOFF_STEPS_MS[idx] ?? 60_000;
}

/**
 * Synchronously validates a mutation payload before optimistic enqueue so invalid
 * user input fails immediately inside the UI instead of sticking in the queue.
 */
export function validateMutationCommand(command: MutationCommand): MutationCommand {
  switch (command.kind) {
    case "create_manual":
      return {
        kind: "create_manual",
        payload: createManualTxSchema.parse(command.payload),
      };
    case "approve_inbox":
      return {
        kind: "approve_inbox",
        payload: approveInboxTxSchema.parse(command.payload),
      };
    case "dismiss_inbox":
      return {
        kind: "dismiss_inbox",
        payload: dismissInboxTxSchema.parse(command.payload),
      };
    case "edit_logged": {
      if (isOfflineSyntheticId(command.payload.transactionId)) {
        const clientId = command.payload.transactionId.slice(OFFLINE_ID_PREFIX.length);
        const validated = editLoggedTxSchema.parse({
          ...command.payload,
          transactionId: clientId,
        });
        return {
          kind: "edit_logged",
          payload: {
            ...validated,
            transactionId: command.payload.transactionId,
          },
        };
      }
      return {
        kind: "edit_logged",
        payload: editLoggedTxSchema.parse(command.payload),
      };
    }
    case "delete_tx": {
      if (isOfflineSyntheticId(command.payload.transactionId)) {
        const clientId = command.payload.transactionId.slice(OFFLINE_ID_PREFIX.length);
        const validated = deleteTxSchema.parse({
          ...command.payload,
          transactionId: clientId,
        });
        return {
          kind: "delete_tx",
          payload: {
            ...validated,
            transactionId: command.payload.transactionId,
          },
        };
      }
      return {
        kind: "delete_tx",
        payload: deleteTxSchema.parse(command.payload),
      };
    }
  }
}

function compareTransactionsDesc(a: BudgetTransaction, b: BudgetTransaction): number {
  return (
    b.txDate.localeCompare(a.txDate) ||
    b.createdAt.localeCompare(a.createdAt) ||
    b.id.localeCompare(a.id)
  );
}

/**
 * Merges an authoritative server row returned by a background RPC directly into
 * `serverTransactions` so clearing the item from `queuedMutations` never flickers
 * or requires a redundant full-table refetch on every single tap.
 */
export function mergeServerTransaction(
  base: ReadonlyArray<BudgetTransaction>,
  saved: BudgetTransaction,
  kind: MutationCommand["kind"],
): BudgetTransaction[] {
  if (
    kind === "dismiss_inbox" ||
    kind === "delete_tx" ||
    saved.status === "dismissed" ||
    saved.status === "deleted"
  ) {
    return base.filter((t) => t.id !== saved.id);
  }

  const normalized: BudgetTransaction = { ...saved };

  let replaced = false;
  const next = base.map((t) => {
    if (t.id === normalized.id) {
      replaced = true;
      return normalized;
    }
    return t;
  });
  if (!replaced) {
    next.push(normalized);
  }
  return next.sort(compareTransactionsDesc);
}

function extractIdempotencyKey(command: MutationCommand): string {
  if (command.kind === "create_manual") {
    return command.payload.clientMutationId;
  }
  return command.payload.idempotencyKey;
}

/**
 * Pure optimistic overlay reflecting queued mutations in the local transaction
 * list so users see their edits immediately (`0ms`) and chained mutations on the
 * same row carry incremented optimistic `version` numbers matching server FIFO.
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
      const syntheticId = `${OFFLINE_ID_PREFIX}${cmd.payload.clientMutationId}`;
      map.set(syntheticId, {
        id: syntheticId,
        householdId: cmd.payload.householdId,
        memberId: cmd.payload.memberId,
        source: "manual",
        status: cmd.payload.status ?? "logged",
        budgetScope: cmd.payload.budgetScope ?? "personal",
        txDate: cmd.payload.txDate,
        occurredAt: item.enqueuedAt,
        merchantRaw: null,
        description: cmd.payload.description,
        categoryType: cmd.payload.categoryType,
        amountCents: cmd.payload.amountCents,
        cardLabel: cmd.payload.cardLabel ?? null,
        version: 1,
        createdAt: item.enqueuedAt,
        updatedAt: item.enqueuedAt,
      });
    } else if (cmd.kind === "approve_inbox") {
      const existing = map.get(cmd.payload.transactionId);
      if (existing) {
        map.set(existing.id, {
          ...existing,
          status: "logged",
          budgetScope: cmd.payload.budgetScope ?? existing.budgetScope ?? "personal",
          txDate: cmd.payload.txDate,
          description: cmd.payload.description,
          categoryType: cmd.payload.categoryType,
          amountCents: cmd.payload.amountCents,
          version: existing.version + 1,
          updatedAt: item.enqueuedAt,
        });
      }
    } else if (cmd.kind === "edit_logged") {
      const existing = map.get(cmd.payload.transactionId);
      if (existing) {
        map.set(existing.id, {
          ...existing,
          budgetScope: cmd.payload.budgetScope ?? existing.budgetScope ?? "personal",
          txDate: cmd.payload.txDate,
          description: cmd.payload.description,
          categoryType: cmd.payload.categoryType,
          amountCents: cmd.payload.amountCents,
          version: existing.version + 1,
          updatedAt: item.enqueuedAt,
        });
      }
    } else if (cmd.kind === "dismiss_inbox" || cmd.kind === "delete_tx") {
      map.delete(cmd.payload.transactionId);
    }
  }

  return Array.from(map.values()).sort(compareTransactionsDesc);
}

/**
 * Persisted local-first mutation queue with synchronous in-memory enqueue (`0ms`
 * UI updates), stable client UUID idempotency keys, serialized AsyncStorage
 * persistence, mid-flush enqueue safety, `offline:` create coalescing, and
 * single-flight flush protection.
 */
export class OfflineMutationQueue {
  private items: QueuedMutation[] = [];
  private loaded = false;
  private activeFlush: Promise<FlushSummary> | null = null;
  private storageChain: Promise<void> = Promise.resolve();
  private readonly inFlightKeys = new Set<string>();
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

  private persistCurrentItems(): Promise<void> {
    return this.runStorageOp(async () => {
      await this.storage.setItem(this.storageKey, JSON.stringify(this.items));
    });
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

  isFlushing(): boolean {
    return this.activeFlush !== null;
  }

  /**
   * Synchronously appends (or coalesces an `offline:` create edit/delete into)
   * the in-memory queue so callers can paint optimistically on the same frame,
   * while durably persisting to `storage` in serialized FIFO order.
   */
  enqueue(command: MutationCommand): Promise<QueuedMutation | null> {
    if (
      (command.kind === "edit_logged" || command.kind === "delete_tx") &&
      isOfflineSyntheticId(command.payload.transactionId)
    ) {
      const clientMutationId = command.payload.transactionId.slice(
        OFFLINE_ID_PREFIX.length,
      );
      if (this.inFlightKeys.has(clientMutationId)) {
        throw new Error(
          "This new transaction is still finishing saving — try again in a second.",
        );
      }
      const idx = this.items.findIndex(
        (i) =>
          i.command.kind === "create_manual" &&
          i.command.payload.clientMutationId === clientMutationId,
      );
      if (idx === -1) {
        throw new Error(
          "This new transaction already finished saving — refresh and edit it again.",
        );
      }

      if (command.kind === "delete_tx") {
        this.items = this.items.filter((_, i) => i !== idx);
        return this.persistCurrentItems().then(() => null);
      }

      const target = this.items[idx]!;
      const createCmd = target.command as Extract<
        MutationCommand,
        { kind: "create_manual" }
      >;
      const updatedEntry: QueuedMutation = {
        ...target,
        attempts: 0,
        lastError: null,
        command: {
          kind: "create_manual",
          payload: {
            ...createCmd.payload,
            budgetScope:
              command.payload.budgetScope ?? createCmd.payload.budgetScope ?? "personal",
            txDate: command.payload.txDate,
            description: command.payload.description,
            categoryType: command.payload.categoryType,
            amountCents: command.payload.amountCents,
          },
        },
      };
      this.items = this.items.map((item, i) => (i === idx ? updatedEntry : item));
      return this.persistCurrentItems().then(() => updatedEntry);
    }

    const idempotencyKey = extractIdempotencyKey(command);
    const existing = this.items.find((i) => i.idempotencyKey === idempotencyKey);
    if (existing) {
      return Promise.resolve(existing);
    }

    // Guard against same-frame double-taps submitting duplicate terminal actions
    // (e.g. approving or dismissing the same inbox row twice at the same version).
    if (
      command.kind === "approve_inbox" ||
      command.kind === "dismiss_inbox" ||
      command.kind === "delete_tx"
    ) {
      const duplicateTarget = this.items.find((i) => {
        const c = i.command;
        if (
          c.kind === "approve_inbox" ||
          c.kind === "dismiss_inbox" ||
          c.kind === "delete_tx"
        ) {
          return (
            c.payload.transactionId === command.payload.transactionId &&
            c.payload.expectedVersion === command.payload.expectedVersion
          );
        }
        return false;
      });
      if (duplicateTarget) {
        return Promise.resolve(duplicateTarget);
      }
    }

    const entry: QueuedMutation = {
      idempotencyKey,
      command,
      enqueuedAt: new Date().toISOString(),
      attempts: 0,
      lastError: null,
    };
    this.items = [...this.items, entry];
    return this.persistCurrentItems().then(() => entry);
  }

  async flush<TResult = void>(
    executor: (item: QueuedMutation) => Promise<TResult>,
    options?: FlushOptions<TResult>,
  ): Promise<FlushSummary> {
    if (this.activeFlush) {
      return this.activeFlush;
    }

    this.activeFlush = this.runFlush(executor, options).finally(() => {
      this.activeFlush = null;
    });
    return this.activeFlush;
  }

  private async runFlush<TResult>(
    executor: (item: QueuedMutation) => Promise<TResult>,
    options?: FlushOptions<TResult>,
  ): Promise<FlushSummary> {
    if (!this.loaded) {
      await this.load();
    }
    // Capture immutable pre-loop snapshot so items enqueued while awaiting
    // executor() are never dropped or skipped; callers can run another pass.
    const snapshot = await this.runStorageOp(async () => [...this.items]);
    const isRetryable = options?.isRetryableError ?? (() => true);

    let succeeded = 0;
    let deferred = 0;
    const conflicts: ConflictReport[] = [];
    const rejected: RejectedMutationReport[] = [];

    for (const snapItem of snapshot) {
      if (options?.shouldAbort?.()) {
        break;
      }
      // Pick the freshest in-memory copy in case an `offline:` create was coalesced before launch.
      const currentItem = this.items.find(
        (i) => i.idempotencyKey === snapItem.idempotencyKey,
      );
      if (!currentItem) {
        // Removed before launch (e.g. user deleted a pending offline create).
        continue;
      }

      this.inFlightKeys.add(currentItem.idempotencyKey);
      try {
        const result = await executor(currentItem);
        succeeded += 1;
        this.items = this.items.filter(
          (i) => i.idempotencyKey !== currentItem.idempotencyKey,
        );
        options?.onItemSucceeded?.(currentItem, result);
        await this.persistCurrentItems();
      } catch (err) {
        // Leave the mutation safely queued in memory & storage if the session ended mid-flight.
        if (options?.shouldAbort?.()) {
          break;
        }
        if (err instanceof OptimisticConcurrencyError) {
          const report: ConflictReport = {
            mutation: currentItem,
            message: err.message,
            latest: err.latest,
          };
          conflicts.push(report);
          this.items = this.items.filter(
            (i) => i.idempotencyKey !== currentItem.idempotencyKey,
          );
          options?.onItemConflict?.(report);
          await this.persistCurrentItems();
        } else if (!isRetryable(err)) {
          const report: RejectedMutationReport = {
            mutation: currentItem,
            message:
              err instanceof Error
                ? err.message
                : "Could not save queued change.",
          };
          rejected.push(report);
          this.items = this.items.filter(
            (i) => i.idempotencyKey !== currentItem.idempotencyKey,
          );
          options?.onItemRejected?.(report);
          await this.persistCurrentItems();
        } else {
          deferred += 1;
          const updatedItem: QueuedMutation = {
            ...currentItem,
            attempts: currentItem.attempts + 1,
            lastError:
              err instanceof Error ? err.message : "Transient sync failure",
          };
          this.items = this.items.map((i) =>
            i.idempotencyKey === currentItem.idempotencyKey ? updatedItem : i,
          );
          options?.onItemDeferred?.(updatedItem);
          await this.persistCurrentItems();
          if (options?.stopOnTransientError) {
            break;
          }
        }
      } finally {
        this.inFlightKeys.delete(currentItem.idempotencyKey);
      }
    }

    return { succeeded, deferred, conflicts, rejected };
  }
}
