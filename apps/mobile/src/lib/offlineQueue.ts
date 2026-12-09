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
const BASE_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 60_000;
export const MAX_TRANSIENT_QUEUE_ATTEMPTS = 8;

const VALID_MUTATION_KINDS: ReadonlySet<string> = new Set<MutationCommand["kind"]>([
  "create_manual",
  "approve_inbox",
  "dismiss_inbox",
  "edit_logged",
  "delete_tx",
]);

const TRANSIENT_HTTP_STATUSES = new Set([401, 408, 425, 429]);
const TRANSIENT_HTTP_STATUS_RE =
  /\b(?:http|status(?:\s*code)?)\s*[:/]?\s*(?:401|408|425|429|5\d{2})\b/i;
const UNAUTHORIZED_SYNC_RE =
  /\b(?:http\s*[:/]?\s*401|status(?:\s*code)?\s*[:/]?\s*401|unauthorized|jwt expired|pgrst301)\b/i;
const NETWORK_TYPE_ERROR_RE =
  /network|fetch|load failed|internet|connection|offline|timeout|timed out/i;
const EXPLICIT_TRANSIENT_PHRASES = [
  "network request failed",
  "network error",
  "networkerror",
  "failed to fetch",
  "load failed",
  "timed out",
  "request timeout",
  "timeout occurred",
  "socket hang up",
  "econnreset",
  "econnrefused",
  "etimedout",
  "enotfound",
  "offline",
  "jwt expired",
  "unexpected token <",
  "temporarily unavailable",
  "service unavailable",
  "bad gateway",
  "gateway timeout",
  "too many requests",
  "rate limit",
] as const;

function readErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const rec = err as { status?: unknown; statusCode?: unknown };
  const candidate =
    typeof rec.status === "number"
      ? rec.status
      : typeof rec.statusCode === "number"
        ? rec.statusCode
        : null;
  return candidate !== null && Number.isInteger(candidate) ? candidate : null;
}

function readErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (
    err &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message?: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return "";
}

function readErrorName(err: unknown): string {
  if (err instanceof Error) return err.name;
  if (
    err &&
    typeof err === "object" &&
    "name" in err &&
    typeof (err as { name?: unknown }).name === "string"
  ) {
    return (err as { name: string }).name;
  }
  return "";
}

export function isOfflineSyntheticId(id: string): boolean {
  return id.startsWith(OFFLINE_ID_PREFIX);
}

/** Returns `true` when an error explicitly represents an HTTP 401 / expired JWT failure. */
export function isUnauthorizedSyncError(err: unknown): boolean {
  if (readErrorStatus(err) === 401) return true;
  const msg = readErrorMessage(err).trim();
  return msg.length > 0 && UNAUTHORIZED_SYNC_RE.test(msg);
}

/**
 * Classifies errors raised while draining the background mutation queue.
 * Inspects structured HTTP status codes, network/timeout error names, and
 * explicit transient phrases so blank errors or numeric substrings in UUIDs
 * are never retried indefinitely.
 */
export function isTransientSyncError(err: unknown): boolean {
  if (err instanceof OptimisticConcurrencyError) return false;
  if (err == null) return false;

  const status = readErrorStatus(err);
  if (status !== null) {
    if (TRANSIENT_HTTP_STATUSES.has(status) || (status >= 500 && status <= 599)) {
      return true;
    }
    if (status >= 400 && status < 500) {
      return false;
    }
  }

  const name = readErrorName(err);
  if (name === "AbortError" || name === "TimeoutError") {
    return true;
  }

  const msg = readErrorMessage(err).trim().toLowerCase();
  if (!msg) return false;

  if (name === "TypeError" && NETWORK_TYPE_ERROR_RE.test(msg)) {
    return true;
  }

  if (TRANSIENT_HTTP_STATUS_RE.test(msg)) {
    return true;
  }

  return EXPLICIT_TRANSIENT_PHRASES.some((phrase) => msg.includes(phrase));
}

/** Computes fixed-step exponential backoff delay (ms) before retrying deferred background items. */
export function computeRetryBackoffMs(attempts: number): number {
  const safe = Math.max(1, Math.floor(attempts));
  const idx = Math.min(RETRY_BACKOFF_STEPS_MS.length - 1, safe - 1);
  return RETRY_BACKOFF_STEPS_MS[idx] ?? MAX_RETRY_DELAY_MS;
}

/**
 * Computes bounded exponential backoff delay (ms) with mild jitter (85%–100% of
 * each exponential step, strictly capped at 60s) to avoid synchronized retry storms.
 */
export function computeRetryDelayMs(
  attempts: number,
  random: () => number = Math.random,
): number {
  const safe = Math.max(1, Math.floor(Number.isFinite(attempts) ? attempts : 1));
  const exp = Math.min(
    MAX_RETRY_DELAY_MS,
    BASE_RETRY_DELAY_MS * 2 ** Math.min(safe - 1, 6),
  );
  const rawRand = random();
  const unit = Number.isFinite(rawRand) ? Math.min(1, Math.max(0, rawRand)) : 1;
  return Math.min(MAX_RETRY_DELAY_MS, Math.round(exp * (0.85 + 0.15 * unit)));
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

function compareStringsDesc(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

function compareTransactionsDesc(a: BudgetTransaction, b: BudgetTransaction): number {
  return (
    compareStringsDesc(a.txDate, b.txDate) ||
    compareStringsDesc(a.createdAt, b.createdAt) ||
    compareStringsDesc(a.id, b.id)
  );
}

/**
 * Merges a batch of authoritative server rows in O((N + K) log(N + K)) using a
 * single `Map` upsert followed by one lexicographical sort.
 */
export function mergeServerTransactionsBatch(
  base: readonly BudgetTransaction[],
  savedRows: readonly BudgetTransaction[],
): BudgetTransaction[] {
  if (savedRows.length === 0) return [...base];
  const map = new Map<string, BudgetTransaction>(base.map((t) => [t.id, t]));
  for (const saved of savedRows) {
    if (saved.status === "dismissed" || saved.status === "deleted") {
      map.delete(saved.id);
    } else {
      map.set(saved.id, { ...saved });
    }
  }
  return Array.from(map.values()).sort(compareTransactionsDesc);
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

function getTargetTransactionId(command: MutationCommand): string | null {
  if (command.kind === "create_manual") {
    return null;
  }
  return command.payload.transactionId;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseQueuedMutation(raw: unknown): QueuedMutation | null {
  if (!isPlainRecord(raw)) return null;
  const { idempotencyKey, enqueuedAt, attempts, lastError, command } = raw;
  if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
    return null;
  }
  if (
    typeof enqueuedAt !== "string" ||
    enqueuedAt.trim().length === 0 ||
    !Number.isFinite(Date.parse(enqueuedAt))
  ) {
    return null;
  }
  if (typeof attempts !== "number" || !Number.isSafeInteger(attempts) || attempts < 0) {
    return null;
  }
  if (lastError !== null && lastError !== undefined && typeof lastError !== "string") {
    return null;
  }
  if (
    !isPlainRecord(command) ||
    typeof command.kind !== "string" ||
    !VALID_MUTATION_KINDS.has(command.kind) ||
    !isPlainRecord(command.payload)
  ) {
    return null;
  }
  try {
    const validatedCommand = validateMutationCommand(command as MutationCommand);
    if (extractIdempotencyKey(validatedCommand) !== idempotencyKey) {
      return null;
    }
    return {
      idempotencyKey,
      command: validatedCommand,
      enqueuedAt,
      attempts,
      lastError: typeof lastError === "string" ? lastError : null,
    };
  } catch {
    return null;
  }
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
      let raw: string | null = null;
      try {
        raw = await this.storage.getItem(this.storageKey);
      } catch {
        raw = null;
      }
      const fromDisk: QueuedMutation[] = [];
      const seen = new Set<string>();
      let needsRewrite = false;
      let droppedCount = 0;

      if (raw !== null) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            for (const entry of parsed) {
              const valid = parseQueuedMutation(entry);
              if (!valid || seen.has(valid.idempotencyKey)) {
                needsRewrite = true;
                droppedCount += 1;
                continue;
              }
              seen.add(valid.idempotencyKey);
              fromDisk.push(valid);
            }
          } else {
            needsRewrite = true;
          }
        } catch {
          needsRewrite = true;
        }
      }

      if (needsRewrite) {
        console.warn(
          droppedCount > 0
            ? `[OfflineMutationQueue] Quarantined ${droppedCount} malformed queued mutation(s) during load.`
            : "[OfflineMutationQueue] Reset unreadable persisted queue storage to [].",
        );
      }

      // Merge any items enqueued before load() resolved without losing them.
      const inMemExtra = this.items.filter((i) => !seen.has(i.idempotencyKey));
      this.items = [...fromDisk, ...inMemExtra];
      if (needsRewrite) {
        try {
          await this.storage.setItem(this.storageKey, JSON.stringify(this.items));
        } catch {
          // Never throw during cold-start hydration if disk rewrite fails.
        }
      }
      this.loaded = true;
      return [...this.items];
    });
  }

  /**
   * Rewrites pending (non-in-flight) queued commands whose `categoryType`
   * matches `oldName` (case-insensitive trimmed comparison) to `newName` after
   * a household category rename or delete cascade.
   */
  remapQueuedCategory(oldName: string, newName: string): Promise<number> {
    const fromUpper = oldName.trim().toUpperCase();
    const toUpper = newName.trim().toUpperCase();
    if (!fromUpper || !toUpper || fromUpper === toUpper) {
      return Promise.resolve(0);
    }
    let changed = 0;
    this.items = this.items.map((item) => {
      if (this.inFlightKeys.has(item.idempotencyKey)) {
        return item;
      }
      const cmd = item.command;
      if (
        (cmd.kind === "create_manual" ||
          cmd.kind === "approve_inbox" ||
          cmd.kind === "edit_logged") &&
        typeof cmd.payload.categoryType === "string" &&
        cmd.payload.categoryType.trim().toUpperCase() === fromUpper
      ) {
        changed += 1;
        return {
          ...item,
          command: {
            ...cmd,
            payload: {
              ...cmd.payload,
              categoryType: toUpper,
            },
          } as MutationCommand,
        };
      }
      return item;
    });
    if (changed === 0) {
      return Promise.resolve(0);
    }
    return this.persistCurrentItems().then(() => changed);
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

    // Coalesce pending (non-in-flight) duplicate `edit_logged` mutations sharing
    // the same `(transactionId, expectedVersion)` so the latest edit wins in place.
    if (command.kind === "edit_logged") {
      const editIdx = this.items.findIndex(
        (i) =>
          !this.inFlightKeys.has(i.idempotencyKey) &&
          i.command.kind === "edit_logged" &&
          i.command.payload.transactionId === command.payload.transactionId &&
          i.command.payload.expectedVersion === command.payload.expectedVersion,
      );
      if (editIdx !== -1) {
        const target = this.items[editIdx]!;
        const updatedEntry: QueuedMutation = {
          ...target,
          idempotencyKey,
          command,
          attempts: 0,
          lastError: null,
        };
        this.items = this.items.map((item, i) => (i === editIdx ? updatedEntry : item));
        return this.persistCurrentItems().then(() => updatedEntry);
      }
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
          const targetTxId = getTargetTransactionId(currentItem.command);
          const chained = targetTxId
            ? this.items.filter(
                (i) =>
                  i.idempotencyKey !== currentItem.idempotencyKey &&
                  getTargetTransactionId(i.command) === targetTxId,
              )
            : [];
          const removedKeys = new Set<string>([
            currentItem.idempotencyKey,
            ...chained.map((i) => i.idempotencyKey),
          ]);
          const reports: ConflictReport[] = [
            {
              mutation: currentItem,
              message: err.message,
              latest: err.latest,
            },
            ...chained.map((dep) => ({
              mutation: dep,
              message:
                "Cancelled a follow-up offline change because an earlier edit to this transaction conflicted.",
              latest: err.latest,
            })),
          ];
          conflicts.push(...reports);
          this.items = this.items.filter((i) => !removedKeys.has(i.idempotencyKey));
          for (const report of reports) {
            options?.onItemConflict?.(report);
          }
          await this.persistCurrentItems();
        } else if (!isRetryable(err)) {
          const targetTxId = getTargetTransactionId(currentItem.command);
          const chained = targetTxId
            ? this.items.filter(
                (i) =>
                  i.idempotencyKey !== currentItem.idempotencyKey &&
                  getTargetTransactionId(i.command) === targetTxId,
              )
            : [];
          const removedKeys = new Set<string>([
            currentItem.idempotencyKey,
            ...chained.map((i) => i.idempotencyKey),
          ]);
          const reports: RejectedMutationReport[] = [
            {
              mutation: currentItem,
              message:
                err instanceof Error
                  ? err.message
                  : "Could not save queued change.",
            },
            ...chained.map((dep) => ({
              mutation: dep,
              message:
                "Cancelled a follow-up offline change because an earlier edit to this transaction was rejected.",
            })),
          ];
          rejected.push(...reports);
          this.items = this.items.filter((i) => !removedKeys.has(i.idempotencyKey));
          for (const report of reports) {
            options?.onItemRejected?.(report);
          }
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
