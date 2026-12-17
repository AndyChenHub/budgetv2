import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DEFAULT_CATEGORIES,
  PROTECTED_CATEGORY,
  type BudgetScope,
  type BudgetTransaction,
  type CategoryStyle,
  type Household,
  type Member,
  type ParsedStatementRow,
  type RecurringItem,
  type RecurringItemKind,
  type YearlySavingsGoal,
} from "@budget-app/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";
import {
  formatAuthError,
  resolveSignedInMember,
  validateSignInCredentials,
  type AuthUserInfo,
} from "../lib/auth";
import { setActiveCategoryStyles } from "../lib/categories";
import { generateUuid } from "../lib/id";
import {
  clearWalletShortcutCredentials,
  flushPendingWalletTaps,
  reconcileWalletShortcutOwner,
  recordWalletShortcutOwnerIfMissing,
  removeWalletShortcutOwnerUid,
  saveWalletShortcutCredentials,
  writeWalletShortcutOwnerUid,
  type WalletShortcutNativeStatus,
} from "../lib/walletShortcutNative";
import {
  MAX_TRANSIENT_QUEUE_ATTEMPTS,
  OfflineMutationQueue,
  applyQueuedMutationsOverlay,
  computeRetryDelayMs,
  isTransientSyncError,
  isUnauthorizedSyncError,
  mergeServerTransaction,
  mergeServerTransactionsBatch,
  validateMutationCommand,
  type ConflictReport,
  type MutationCommand,
  type QueuedMutation,
  type RejectedMutationReport,
} from "../lib/offlineQueue";
import {
  DemoBudgetRepository,
  SupabaseBudgetRepository,
  type BudgetRepository,
} from "../lib/repository";
import {
  DEFAULT_YEARLY_SAVINGS_GOAL,
  type SavingsGoalConfig,
} from "../lib/savingsGoal";
import {
  buildStatementImportItems,
  uploadPdfForLineExtraction,
  type ExtractedPdfResult,
  type PdfUploadSource,
} from "../lib/statementImport";
import { getAppEnv, getSupabaseClient } from "../lib/supabase";
import {
  canChangeBudgetScope,
  canEditTransaction,
  countUnsortedForMember,
} from "../lib/transactions";
import {
  DEFAULT_WALLET_CONNECT_PREFS,
  deriveWalletConnectionStatus,
  generateIngestTokenPair,
  getWalletConnectStorageKey,
  parseWalletConnectPrefs,
  sendApplePayTestTap,
  type WalletConnectPrefs,
  type WalletConnectionStatus,
} from "../lib/walletConnect";

const ACTIVE_MEMBER_STORAGE_KEY = "budget_app_active_member_id_v1";
const DEMO_QUEUE_STORAGE_KEY = "budget_app_offline_queue_v1";
const SESSION_FRESH_WINDOW_MS = 5_000;
const STORAGE_WARNING_MESSAGE =
  "Couldn't save pending change to device storage — keep the app open until syncing finishes.";

function formatBatchNotice(
  items: ReadonlyArray<{ message: string }>,
  fallback: string,
): string {
  const first = items[0]?.message || fallback;
  return items.length > 1 ? `${first} (+${items.length - 1} more)` : first;
}

export type AuthStatus = "demo" | "loading" | "signed_out" | "signed_in";
export type MemberLinkStatus = "loading" | "linked" | "unlinked";

export interface SaveValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
  budgetScope?: BudgetScope;
}

export interface SaveRecurringItemValues {
  id?: string | null;
  kind: RecurringItemKind;
  budgetScope: BudgetScope;
  name: string;
  categoryType?: string | null;
  amountCents: number;
  isActive?: boolean;
}

interface BudgetContextValue {
  mode: "demo" | "supabase";
  authStatus: AuthStatus;
  authUser: AuthUserInfo | null;
  memberLinkStatus: MemberLinkStatus;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  ingestWebhookUrl: string;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  conflictNotice: string | null;
  clearConflictNotice: () => void;
  rejectedNotice: string | null;
  clearRejectedNotice: () => void;
  storageWarning: string | null;
  clearStorageWarning: () => void;
  categoryStyles: Record<string, CategoryStyle>;
  household: Household;
  members: Member[];
  activeMember: Member | null;
  setActiveMemberId: (id: string) => Promise<void>;
  /** All household logged transactions plus the signed-in member's private inbox items. */
  transactions: BudgetTransaction[];
  /** Transactions belonging strictly to `activeMember`. */
  myTransactions: BudgetTransaction[];
  /** Recurring monthly baseline expenses and income across the household. */
  recurringItems: RecurringItem[];
  /** Pending unsorted transaction count for `activeMember` only. */
  myUnsortedCount: number;
  queuedMutations: QueuedMutation[];
  /** True while the local-first queue is actively uploading mutations in the background. */
  syncingQueue: boolean;
  refresh: () => Promise<void>;
  flushOfflineQueue: () => Promise<void>;
  createManual: (values: SaveValues) => Promise<void>;
  extractPdfStatement: (source: PdfUploadSource) => Promise<ExtractedPdfResult>;
  importBankStatement: (
    rows: ReadonlyArray<ParsedStatementRow>,
    cardLabelOverride?: string | null,
    exactSkippedRows?: ReadonlyArray<ParsedStatementRow>,
  ) => Promise<{ insertedCount: number; duplicateCount: number }>;
  approveInbox: (tx: BudgetTransaction, values: SaveValues) => Promise<void>;
  dismissInbox: (tx: BudgetTransaction) => Promise<void>;
  editLogged: (tx: BudgetTransaction, values: SaveValues) => Promise<void>;
  deleteTransaction: (tx: BudgetTransaction) => Promise<void>;
  setCategoryBudget: (
    memberId: string,
    categoryType: string,
    budgetCents: number,
  ) => Promise<void>;
  setSharedCategoryBudget: (
    categoryType: string,
    budgetCents: number,
  ) => Promise<void>;
  addCategory: (name: string, style?: CategoryStyle) => Promise<void>;
  renameCategory: (
    oldName: string,
    newName: string,
    style?: CategoryStyle,
  ) => Promise<void>;
  reorderCategories: (categories: string[]) => Promise<void>;
  setCategoryStyle: (
    categoryType: string,
    style: CategoryStyle,
  ) => Promise<void>;
  deleteCategory: (name: string) => Promise<void>;
  saveRecurringItem: (values: SaveRecurringItemValues) => Promise<void>;
  deleteRecurringItem: (itemId: string) => Promise<void>;
  /** Full-screen Tinder triage gate state shown before Home when pending taps exist. */
  triageGateDismissed: boolean;
  triageSessionStats: { count: number; totalCents: number };
  dismissTriageGate: () => void;
  reopenTriageDeck: (delayMs?: number) => void;
  recordTriageClassified: (amountCents: number) => void;
  /** Household-synced integer-cent joint yearly savings goal. */
  savingsGoal: YearlySavingsGoal;
  updateSavingsGoal: (next: SavingsGoalConfig) => Promise<void>;
  /** One-time guided budgeting setup wizard (auto-opens once per member; re-runnable in Settings). */
  setupWizardOpen: boolean;
  openSetupWizard: () => void;
  closeSetupWizard: () => void;
  completeSetup: () => Promise<void>;
  /** Apple Wallet Shortcuts connection status & setup popup controls. */
  walletConnection: WalletConnectionStatus;
  walletPrefsLoaded: boolean;
  walletModalOpen: boolean;
  openWalletConnectModal: () => void;
  closeWalletConnectModal: (
    outcome?: "dismissed" | "completed",
  ) => Promise<void>;
  /**
   * Generates a 256-bit CSPRNG `X-Ingest-Token` on device and persists ONLY its
   * lowercase SHA-256 hash via `rotate_my_ingest_token`. Caller holds raw token
   * strictly in ephemeral modal memory and clears it on close.
   */
  rotateMyIngestToken: () => Promise<{
    token: string;
    rotatedAt: string;
    keychainSaved: boolean;
  }>;
  /** Saves an existing manual `X-Ingest-Token` to iPhone Keychain and binds ownership to the signed-in account. */
  saveWalletKeyToKeychain: (token: string) => Promise<WalletShortcutNativeStatus>;
  /** Explicitly removes the stored `X-Ingest-Token` from iPhone Keychain on this device. */
  clearWalletKeyFromKeychain: () => Promise<boolean>;
  /** Increments whenever Keychain credentials are saved or cleared so setup UI stays in sync. */
  walletKeychainRevision: number;
  sendWalletTestTap: (token?: string) => Promise<
    | { ok: true; deduplicated: boolean; isDemo: boolean }
    | { ok: false; error: string }
  >;
  simulateApplePayTap: (() => Promise<void>) | null;
}

const FALLBACK_HOUSEHOLD: Household = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Household Budget",
  currencyCode: "AUD",
  categories: [...DEFAULT_CATEGORIES],
  categoryStyles: {},
  sharedCategoryBudgets: {},
  yearlySavingsGoal: { ...DEFAULT_YEARLY_SAVINGS_GOAL },
  createdAt: new Date(0).toISOString(),
};

const BudgetContext = createContext<BudgetContextValue | null>(null);

interface RepoBundle {
  repo: BudgetRepository;
  supabase: SupabaseClient | null;
  ingestWebhookUrl: string;
  parseStatementUrl: string;
  supabaseAnonKey: string;
}

function createRepositoryBundle(): RepoBundle {
  const env = getAppEnv();
  if (env.demoMode) {
    return {
      repo: new DemoBudgetRepository(),
      supabase: null,
      ingestWebhookUrl: env.ingestWebhookUrl,
      parseStatementUrl: "",
      supabaseAnonKey: "",
    };
  }
  const supabase = getSupabaseClient(AsyncStorage);
  return {
    repo: new SupabaseBudgetRepository(supabase, env.householdId),
    supabase,
    ingestWebhookUrl: env.ingestWebhookUrl,
    parseStatementUrl: env.parseStatementUrl,
    supabaseAnonKey: env.supabaseAnonKey,
  };
}

export function BudgetProvider({ children }: { children: ReactNode }) {
  const repoBundleRef = useRef<RepoBundle | null>(null);
  if (!repoBundleRef.current) {
    repoBundleRef.current = createRepositoryBundle();
  }
  const { repo, supabase, ingestWebhookUrl, parseStatementUrl, supabaseAnonKey } =
    repoBundleRef.current;
  const isDemo = repo.mode === "demo";

  const [authStatus, setAuthStatus] = useState<AuthStatus>(
    isDemo ? "demo" : "loading",
  );
  const authStatusRef = useRef<AuthStatus>(authStatus);
  authStatusRef.current = authStatus;
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [rejectedNotice, setRejectedNotice] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const pauseNoticeActiveRef = useRef(false);
  const [household, setHousehold] = useState<Household>(FALLBACK_HOUSEHOLD);
  const [members, setMembers] = useState<Member[]>([]);
  const [demoMemberId, setDemoMemberId] = useState<string | null>(null);
  const [serverTransactions, setServerTransactions] = useState<
    BudgetTransaction[]
  >([]);
  const [recurringItems, setRecurringItems] = useState<RecurringItem[]>([]);
  const [queuedMutations, setQueuedMutations] = useState<QueuedMutation[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [triageGateDismissed, setTriageGateDismissed] = useState(false);
  const [triageSessionStats, setTriageSessionStats] = useState<{
    count: number;
    totalCents: number;
  }>({ count: 0, totalCents: 0 });
  const [walletPrefs, setWalletPrefs] = useState<WalletConnectPrefs>(
    DEFAULT_WALLET_CONNECT_PREFS,
  );
  const walletPrefsRef = useRef<WalletConnectPrefs>(
    DEFAULT_WALLET_CONNECT_PREFS,
  );
  const [walletPrefsLoaded, setWalletPrefsLoaded] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletKeychainRevision, setWalletKeychainRevision] = useState(0);
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const fetchSeqRef = useRef(0);
  const sessionEpochRef = useRef(0);
  const walletEpochRef = useRef(0);
  const walletShortcutEpochRef = useRef(0);
  const linkedAuthUidRef = useRef<string | null>(null);
  const switchedFromUidRef = useRef<string | null>(null);
  const prevAuthUidRef = useRef<string | null>(null);
  const lastSessionVerifiedAtRef = useRef<number>(0);
  const drainPromiseRef = useRef<Promise<void> | null>(null);
  const syncingQueueRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realtimeDirtyRef = useRef(false);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triageReopenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      if (triageReopenTimerRef.current) {
        clearTimeout(triageReopenTimerRef.current);
        triageReopenTimerRef.current = null;
      }
    };
  }, []);

  // Scope persisted offline queue per authenticated Supabase user so queued
  // edits never cross profiles on a shared device.
  const queueKey = isDemo
    ? DEMO_QUEUE_STORAGE_KEY
    : authUser
      ? `${DEMO_QUEUE_STORAGE_KEY}:${authUser.id}`
      : null;

  const queue = useMemo(
    () => (queueKey ? new OfflineMutationQueue(AsyncStorage, queueKey) : null),
    [queueKey],
  );

  // Restore & listen to Supabase Auth sessions in live mode.
  useEffect(() => {
    if (!supabase) return;
    let active = true;

    const resetSessionState = (opts?: { preserveError?: boolean }) => {
      fetchSeqRef.current += 1;
      sessionEpochRef.current += 1;
      walletEpochRef.current += 1;
      lastSessionVerifiedAtRef.current = 0;
      setRefreshing(false);
      setHousehold(FALLBACK_HOUSEHOLD);
      setMembers([]);
      setServerTransactions([]);
      setRecurringItems([]);
      setQueuedMutations([]);
      syncingQueueRef.current = false;
      setSyncingQueue(false);
      drainPromiseRef.current = null;
      realtimeDirtyRef.current = false;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setTriageGateDismissed(false);
      setTriageSessionStats({ count: 0, totalCents: 0 });
      walletPrefsRef.current = DEFAULT_WALLET_CONNECT_PREFS;
      setWalletPrefs(DEFAULT_WALLET_CONNECT_PREFS);
      setWalletPrefsLoaded(false);
      setWalletModalOpen(false);
      setSetupWizardOpen(false);
      if (!opts?.preserveError) {
        setError(null);
      }
      setConflictNotice(null);
      pauseNoticeActiveRef.current = false;
      setRejectedNotice(null);
      setStorageWarning(null);
    };

    const applySession = (
      user: { id: string; email?: string | null } | null,
      expiresAt?: number,
      opts?: { preserveError?: boolean },
    ) => {
      if (!active) return;
      if (user) {
        const nextEmail = user.email ?? null;
        const previousUid = prevAuthUidRef.current;
        if (previousUid !== user.id) {
          switchedFromUidRef.current = previousUid;
          prevAuthUidRef.current = user.id;
          resetSessionState(opts);
          setLoading(true);
        }
        const nowSec = Math.floor(Date.now() / 1000);
        if (typeof expiresAt !== "number" || expiresAt - nowSec >= 60) {
          lastSessionVerifiedAtRef.current = Date.now();
        }
        setAuthUser((prev) =>
          prev?.id === user.id && prev?.email === nextEmail
            ? prev
            : { id: user.id, email: nextEmail },
        );
        setAuthStatus("signed_in");
      } else {
        walletShortcutEpochRef.current += 1;
        switchedFromUidRef.current = null;
        prevAuthUidRef.current = null;
        resetSessionState(opts);
        setAuthUser(null);
        setAuthStatus("signed_out");
        setLoading(false);
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        applySession(data.session?.user ?? null, data.session?.expires_at);
      })
      .catch(() => {
        if (!active) return;
        setError(
          "Couldn't restore your saved session. Please retry or sign in again.",
        );
        applySession(null, undefined, { preserveError: true });
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session?.user ?? null, session?.expires_at);
    });

    // Keep JWT auto-refresh running only while iOS/Android app is foregrounded.
    if (Platform.OS !== "web" && AppState.currentState === "active") {
      void supabase.auth.startAutoRefresh();
    }
    const appStateSub =
      Platform.OS !== "web"
        ? AppState.addEventListener("change", (nextState) => {
            if (nextState === "active") {
              void supabase.auth.startAutoRefresh();
            } else {
              void supabase.auth.stopAutoRefresh();
            }
          })
        : null;

    return () => {
      active = false;
      sub.subscription.unsubscribe();
      appStateSub?.remove();
      if (Platform.OS !== "web") {
        void supabase.auth.stopAutoRefresh();
      }
    };
  }, [supabase]);

  const fetchLatestTransactions = useCallback(async () => {
    if (!isDemo && authStatus !== "signed_in") return;
    const seq = ++fetchSeqRef.current;
    const [hh, mems, txs, rec] = await Promise.all([
      repo.getHousehold(),
      repo.listMembers(),
      repo.listTransactions(),
      repo.listRecurringItems(),
    ]);
    if (seq === fetchSeqRef.current) {
      if (hh) setHousehold(hh);
      setMembers(mems);
      setServerTransactions(txs);
      setRecurringItems(rec);
    }
  }, [isDemo, authStatus, repo]);

  const executeCommand = useCallback(
    async (command: MutationCommand): Promise<BudgetTransaction> => {
      switch (command.kind) {
        case "create_manual":
          return repo.createManualTx(command.payload);
        case "approve_inbox":
          return repo.approveInboxTx(command.payload);
        case "dismiss_inbox":
          return repo.dismissInboxTx(command.payload);
        case "edit_logged":
          return repo.editLoggedTx(command.payload);
        case "delete_tx":
          return repo.deleteTx(command.payload);
      }
    },
    [repo],
  );

  const loadAll = useCallback(
    async (isRefresh = false) => {
      if (!isDemo && authStatus !== "signed_in") {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      const seq = ++fetchSeqRef.current;
      try {
        const [hh, mems, txs, rec, savedMemberId] = await Promise.all([
          repo.getHousehold(),
          repo.listMembers(),
          repo.listTransactions(),
          repo.listRecurringItems(),
          isDemo ? AsyncStorage.getItem(ACTIVE_MEMBER_STORAGE_KEY) : Promise.resolve(null),
          queue ? queue.load() : Promise.resolve([]),
        ]);
        if (seq !== fetchSeqRef.current) return;
        if (!hh) {
          if (
            isDemo ||
            resolveSignedInMember(mems, authUser?.id).status === "linked"
          ) {
            throw new Error("Failed to load household: not found");
          }
          setHousehold(FALLBACK_HOUSEHOLD);
          setMembers(mems);
          setServerTransactions([]);
          setRecurringItems([]);
          setQueuedMutations(queue ? queue.getItems() : []);
          setError(null);
          return;
        }
        setHousehold(hh);
        setMembers(mems);
        setServerTransactions(txs);
        setRecurringItems(rec);
        setQueuedMutations(queue ? queue.getItems() : []);
        setError(null);

        if (isDemo) {
          const validSaved = mems.find((m) => m.id === savedMemberId);
          setDemoMemberId((prev) => {
            if (prev && mems.some((m) => m.id === prev)) return prev;
            return validSaved?.id ?? mems[0]?.id ?? null;
          });
        }
      } catch (err) {
        if (seq === fetchSeqRef.current) {
          setError(
            err instanceof Error ? err.message : "Failed to load budget data",
          );
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [isDemo, authStatus, authUser?.id, repo, queue],
  );

  const clearConflictNotice = useCallback(() => {
    setConflictNotice(null);
  }, []);

  const clearRejectedNotice = useCallback(() => {
    pauseNoticeActiveRef.current = false;
    setRejectedNotice(null);
  }, []);

  const clearStorageWarning = useCallback(() => {
    setStorageWarning(null);
  }, []);

  const handleConflicts = useCallback((conflicts: ConflictReport[]) => {
    if (conflicts.length === 0) return;
    setConflictNotice(
      formatBatchNotice(
        conflicts,
        "Another household member updated an item. Reloaded latest state.",
      ),
    );
  }, []);

  const handleRejected = useCallback((rejected: RejectedMutationReport[]) => {
    if (rejected.length === 0) return;
    pauseNoticeActiveRef.current = false;
    setRejectedNotice(
      formatBatchNotice(
        rejected,
        "Could not save one of your queued changes. Reloaded latest state.",
      ),
    );
  }, []);

  const drainQueueRef = useRef<
    | ((includeDeferred: boolean, opts?: { skipSessionCheck?: boolean }) => Promise<void>)
    | null
  >(null);

  const scheduleDeferredRetry = useCallback((items: ReadonlyArray<QueuedMutation>) => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const head = items[0];
    if (!head || !mountedRef.current) return;
    if (head.attempts >= MAX_TRANSIENT_QUEUE_ATTEMPTS) {
      pauseNoticeActiveRef.current = true;
      setRejectedNotice(
        items.length > 1
          ? `${items.length} pending changes paused after repeated sync failures. Tap retry when you're back online.`
          : "A pending change paused after repeated sync failures. Tap retry when you're back online.",
      );
      return;
    }
    const delayMs = computeRetryDelayMs(head.attempts);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      void drainQueueRef.current?.(true);
    }, delayMs);
  }, []);

  const flushOfflineQueue = useCallback(
    async (includeDeferred = true, opts?: { skipSessionCheck?: boolean }) => {
      if (!queue) return;
      if (!isDemo && authStatus !== "signed_in") return;

      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      if (drainPromiseRef.current) {
        await drainPromiseRef.current;
        if (includeDeferred && queue.getItems().length > 0 && !drainPromiseRef.current) {
          return flushOfflineQueue(true);
        }
        return;
      }

      const epoch = sessionEpochRef.current;
      let run: Promise<void> | null = null;
      run = (async () => {
        if (mountedRef.current && epoch === sessionEpochRef.current) {
          syncingQueueRef.current = true;
          setSyncingQueue(true);
        }
        let needsReconcile = false;
        let forceFirstPass = includeDeferred;
        let skipNextSessionCheck = Boolean(opts?.skipSessionCheck);
        let retriedAuthRefresh = false;
        const batchConflicts: ConflictReport[] = [];
        const batchRejected: RejectedMutationReport[] = [];

        try {
          while (mountedRef.current && epoch === sessionEpochRef.current) {
            const pending = queue.getItems();
            const hasFresh = pending.some((i) => i.attempts === 0);
            if (!forceFirstPass && !hasFresh) {
              break;
            }
            forceFirstPass = false;

            const sessionRecentlyVerified =
              skipNextSessionCheck ||
              Date.now() - lastSessionVerifiedAtRef.current < SESSION_FRESH_WINDOW_MS;
            skipNextSessionCheck = false;

            // Refresh an expired/near-expired JWT before draining queued RPCs after app resume.
            if (supabase && !sessionRecentlyVerified) {
              const { data: sessionData } = await supabase.auth
                .getSession()
                .catch(() => ({ data: { session: null } }));
              const exp = sessionData.session?.expires_at;
              if (
                sessionData.session &&
                typeof exp === "number" &&
                exp - Math.floor(Date.now() / 1000) < 60
              ) {
                const refreshed = await supabase.auth
                  .refreshSession()
                  .catch(() => ({ data: { session: null }, error: null }));
                if (refreshed.data.session) {
                  lastSessionVerifiedAtRef.current = Date.now();
                } else if (refreshed.error && isUnauthorizedSyncError(refreshed.error)) {
                  if (mountedRef.current && epoch === sessionEpochRef.current) {
                    pauseNoticeActiveRef.current = true;
                    setRejectedNotice(
                      "Session expired — please sign in again to sync pending changes.",
                    );
                  }
                  break;
                }
              } else if (sessionData.session) {
                lastSessionVerifiedAtRef.current = Date.now();
              }
              if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                return;
              }
            }

            let lastTransientError: unknown = null;
            const summary = await queue.flush(
              async (item) => {
                try {
                  return await executeCommand(item.command);
                } catch (err) {
                  lastTransientError = err;
                  throw err;
                }
              },
              {
                isRetryableError: isTransientSyncError,
                stopOnTransientError: true,
                shouldAbort: () =>
                  !mountedRef.current || epoch !== sessionEpochRef.current,
                onItemSucceeded: (item, saved) => {
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  // Invalidate any older in-flight full fetch so a stale snapshot
                  // cannot resurrect an already-sorted transaction.
                  fetchSeqRef.current += 1;
                  setServerTransactions((prev) =>
                    mergeServerTransaction(prev, saved, item.command.kind),
                  );
                  setQueuedMutations(queue.getItems());
                },
                onItemConflict: (report) => {
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  needsReconcile = true;
                  batchConflicts.push(report);
                  setQueuedMutations(queue.getItems());
                  handleConflicts(batchConflicts);
                },
                onItemRejected: (report) => {
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  needsReconcile = true;
                  batchRejected.push(report);
                  setQueuedMutations(queue.getItems());
                  handleRejected(batchRejected);
                },
                onItemDeferred: () => {
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  setQueuedMutations(queue.getItems());
                },
              },
            );

            if (!mountedRef.current || epoch !== sessionEpochRef.current) {
              return;
            }
            const remaining = queue.getItems();
            setQueuedMutations(remaining);

            if (summary.deferred === 0 && remaining.length === 0) {
              setStorageWarning(null);
              if (pauseNoticeActiveRef.current && batchRejected.length === 0) {
                pauseNoticeActiveRef.current = false;
                setRejectedNotice(null);
              }
            }

            if (summary.deferred > 0) {
              if (supabase && isUnauthorizedSyncError(lastTransientError)) {
                lastSessionVerifiedAtRef.current = 0;
                if (!retriedAuthRefresh) {
                  retriedAuthRefresh = true;
                  const refreshed = await supabase.auth
                    .refreshSession()
                    .catch((err: unknown) => ({ data: { session: null }, error: err }));
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  if (refreshed.data?.session && !refreshed.error) {
                    lastSessionVerifiedAtRef.current = Date.now();
                    skipNextSessionCheck = true;
                    forceFirstPass = true;
                    continue;
                  }
                }
                pauseNoticeActiveRef.current = true;
                setRejectedNotice(
                  "Session expired — please sign in again to sync pending changes.",
                );
                break;
              }
              scheduleDeferredRetry(remaining);
              break;
            }
            // Keep looping seamlessly if the user sorted/edited more items while flushing.
            if (!remaining.some((i) => i.attempts === 0)) {
              break;
            }
          }
        } finally {
          if (drainPromiseRef.current === run) {
            drainPromiseRef.current = null;
          }
          if (mountedRef.current && epoch === sessionEpochRef.current) {
            syncingQueueRef.current = false;
            setSyncingQueue(false);
          }
        }

        if (!mountedRef.current || epoch !== sessionEpochRef.current) {
          return;
        }

        if (needsReconcile) {
          realtimeDirtyRef.current = false;
          await fetchLatestTransactions().catch(() => undefined);
        } else if (realtimeDirtyRef.current) {
          realtimeDirtyRef.current = false;
          if (realtimeTimerRef.current) {
            clearTimeout(realtimeTimerRef.current);
          }
          realtimeTimerRef.current = setTimeout(() => {
            realtimeTimerRef.current = null;
            if (!syncingQueueRef.current) {
              void fetchLatestTransactions().catch(() => undefined);
            } else {
              realtimeDirtyRef.current = true;
            }
          }, 400);
        }
      })();

      drainPromiseRef.current = run;
      await run;
    },
    [
      queue,
      supabase,
      isDemo,
      authStatus,
      executeCommand,
      handleConflicts,
      handleRejected,
      scheduleDeferredRetry,
      fetchLatestTransactions,
    ],
  );

  drainQueueRef.current = flushOfflineQueue;

  const scheduleBackgroundDrain = useCallback(() => {
    // If a drain loop is already running, its `while` loop automatically picks up
    // newly queued items after the current pass — skip spawning redundant waiters
    // that could retry-storm when offline.
    if (drainPromiseRef.current) return;
    void Promise.resolve().then(() => {
      if (!drainPromiseRef.current) {
        void drainQueueRef.current?.(true);
      }
    });
  }, []);

  // Flush any offline Apple Pay Shortcut taps queued on this iPhone on launch
  // and foreground resume — even while signed out — so wallet taps never stay stuck.
  const drainNativePendingWalletTaps = useCallback(async () => {
    if (isDemo || Platform.OS !== "ios") return;
    const res = await flushPendingWalletTaps();
    if (!mountedRef.current || !res.supported) return;
    if (res.flushed > 0 || res.dropped > 0) {
      setWalletKeychainRevision((r) => r + 1);
    }
    if (res.flushed > 0 && authStatusRef.current === "signed_in") {
      if (syncingQueueRef.current) {
        realtimeDirtyRef.current = true;
      } else {
        void fetchLatestTransactions().catch(() => undefined);
      }
    }
  }, [isDemo, fetchLatestTransactions]);

  useEffect(() => {
    if (isDemo || Platform.OS !== "ios") return;
    void drainNativePendingWalletTaps();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void drainNativePendingWalletTaps();
      }
    });
    return () => {
      sub.remove();
    };
  }, [isDemo, drainNativePendingWalletTaps]);

  // Only load data & open Realtime subscription in Demo Mode or after sign-in.
  useEffect(() => {
    if (authStatus !== "demo" && authStatus !== "signed_in") {
      return;
    }
    if (authStatus === "signed_in") {
      void drainNativePendingWalletTaps();
    }
    void loadAll(false).then(() => {
      if (queue && queue.getItems().length > 0) {
        const skipSessionCheck =
          Date.now() - lastSessionVerifiedAtRef.current < SESSION_FRESH_WINDOW_MS;
        void drainQueueRef.current?.(true, { skipSessionCheck });
      }
    });
    const unsub = repo.subscribe(() => {
      if (syncingQueueRef.current) {
        realtimeDirtyRef.current = true;
        return;
      }
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        realtimeTimerRef.current = null;
        if (syncingQueueRef.current) {
          realtimeDirtyRef.current = true;
          return;
        }
        void fetchLatestTransactions().catch(() => undefined);
      }, 300);
    });
    let lastAppState = AppState.currentState;
    const appStateSub =
      Platform.OS !== "web"
        ? AppState.addEventListener("change", (nextState) => {
            const cameFromBackground = lastAppState === "background";
            lastAppState = nextState;
            if (nextState !== "active") return;
            if (queue && queue.getItems().length > 0) {
              void drainQueueRef.current?.(true);
            }
            if (cameFromBackground) {
              if (syncingQueueRef.current) {
                realtimeDirtyRef.current = true;
              } else {
                void fetchLatestTransactions().catch(() => undefined);
              }
            }
          })
        : null;
    const handleOnline = () => {
      if (queue && queue.getItems().length > 0) {
        void drainQueueRef.current?.(true);
      }
    };
    const webWindow =
      Platform.OS === "web" && typeof window !== "undefined" ? window : null;
    webWindow?.addEventListener?.("online", handleOnline);
    return () => {
      if (realtimeTimerRef.current) {
        clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      appStateSub?.remove();
      webWindow?.removeEventListener?.("online", handleOnline);
      unsub();
    };
  }, [
    authStatus,
    authUser?.id,
    loadAll,
    repo,
    queue,
    fetchLatestTransactions,
    drainNativePendingWalletTaps,
  ]);

  const signInWithPassword = useCallback(
    async (rawEmail: string, password: string) => {
      if (!supabase) return;
      const check = validateSignInCredentials(rawEmail, password);
      if (!check.ok) {
        throw new Error(check.message);
      }
      const { error: authErr } = await supabase.auth.signInWithPassword({
        email: check.email,
        password: check.password,
      });
      if (authErr) {
        throw new Error(formatAuthError(authErr));
      }
    },
    [supabase],
  );

  const signOut = useCallback(async () => {
    if (!supabase) return;
    // Invalidate any active queue flush before revoking session credentials so
    // in-flight failures stay preserved safely in per-user AsyncStorage.
    // Intentionally preserve iPhone Keychain Apple Pay Shortcut credentials so
    // background NFC taps keep logging into the member's private To Sort inbox
    // while signed out; another account signing in later clears them automatically.
    sessionEpochRef.current += 1;
    walletShortcutEpochRef.current += 1;
    const ownerUid = linkedAuthUidRef.current;
    if (ownerUid) {
      await recordWalletShortcutOwnerIfMissing({
        storage: AsyncStorage,
        authUserId: ownerUid,
      }).catch(() => false);
    }
    try {
      const { error: signOutErr } = await supabase.auth.signOut();
      if (signOutErr) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      }
    } catch {
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    }
  }, [supabase]);

  const setActiveMemberId = useCallback(
    async (id: string) => {
      if (!isDemo) return;
      setDemoMemberId(id);
      await AsyncStorage.setItem(ACTIVE_MEMBER_STORAGE_KEY, id);
    },
    [isDemo],
  );

  /**
   * Local-first optimistic mutation entry point: validates synchronously, appends
   * to the persisted FIFO queue on the same frame (`0ms` UI update), and drains
   * to Supabase in the background with automatic retry and conflict recovery.
   */
  const runResilientMutation = useCallback(
    async (command: MutationCommand) => {
      if (!queue) {
        throw new Error("Sign in first before saving changes.");
      }
      const validated = validateMutationCommand(command);
      const persistPromise = queue.enqueue(validated);
      setError(null);
      setQueuedMutations(queue.getItems());
      void persistPromise.catch(() => {
        if (mountedRef.current) {
          setStorageWarning(STORAGE_WARNING_MESSAGE);
        }
      });
      if (queue.getItems().length > 0) {
        scheduleBackgroundDrain();
      }
    },
    [queue, scheduleBackgroundDrain],
  );

  // In live mode, bind strictly to `auth.uid()` — NEVER fall back to `members[0]`.
  const { activeMember, memberLinkStatus } = useMemo<{
    activeMember: Member | null;
    memberLinkStatus: MemberLinkStatus;
  }>(() => {
    if (isDemo) {
      const m = members.find((x) => x.id === demoMemberId) ?? members[0] ?? null;
      return {
        activeMember: m,
        memberLinkStatus: loading ? "loading" : m ? "linked" : "unlinked",
      };
    }
    if (authStatus !== "signed_in" || loading) {
      return { activeMember: null, memberLinkStatus: "loading" };
    }
    const resolved = resolveSignedInMember(members, authUser?.id);
    if (resolved.status === "linked") {
      return { activeMember: resolved.member, memberLinkStatus: "linked" };
    }
    return { activeMember: null, memberLinkStatus: "unlinked" };
  }, [isDemo, members, demoMemberId, authStatus, loading, authUser?.id]);

  linkedAuthUidRef.current =
    !isDemo && authStatus === "signed_in" && activeMember && authUser?.id
      ? authUser.id
      : null;

  const otherMemberDisplayNames = useMemo(
    () =>
      activeMember
        ? members
            .filter((m) => m.id !== activeMember.id)
            .map((m) => m.displayName)
        : undefined,
    [members, activeMember],
  );

  // Keep iPhone Keychain Apple Pay Shortcut credentials unchanged across
  // sign-out/sign-in for the same account, and flush + clear them automatically
  // if a different household member signs in on the same device.
  useEffect(() => {
    if (isDemo || authStatus !== "signed_in" || !authUser?.id) return;
    const epoch = ++walletShortcutEpochRef.current;
    const previousAuthUserId = switchedFromUidRef.current;
    const isStale = () =>
      !mountedRef.current || walletShortcutEpochRef.current !== epoch;
    void reconcileWalletShortcutOwner({
      storage: AsyncStorage,
      authUserId: authUser.id,
      previousAuthUserId,
      memberDisplayName: activeMember?.displayName ?? null,
      otherMemberDisplayNames,
      isStale,
    }).then((outcome) => {
      if (isStale()) return;
      if (outcome !== "clear_failed") {
        switchedFromUidRef.current = null;
      }
      if (outcome === "cleared") {
        setWalletKeychainRevision((r) => r + 1);
      }
    });
  }, [
    isDemo,
    authStatus,
    authUser?.id,
    activeMember?.id,
    activeMember?.displayName,
    otherMemberDisplayNames,
  ]);

  const createManual = useCallback(
    async (values: SaveValues) => {
      if (!activeMember) {
        throw new Error(
          isDemo
            ? "Select an active household member in Settings first."
            : "Your account is not linked to an active household profile.",
        );
      }
      await runResilientMutation({
        kind: "create_manual",
        payload: {
          householdId: household.id,
          memberId: activeMember.id,
          status: "logged",
          budgetScope: values.budgetScope ?? "personal",
          txDate: values.txDate,
          description: values.description,
          categoryType: values.categoryType,
          amountCents: values.amountCents,
          clientMutationId: generateUuid(),
        },
      });
    },
    [activeMember, isDemo, household.id, runResilientMutation],
  );

  const assertOwnedByActiveMember = useCallback(
    (tx: BudgetTransaction) => {
      if (!activeMember || tx.memberId !== activeMember.id) {
        throw new Error("You can only modify your own transactions.");
      }
    },
    [activeMember],
  );

  const approveInbox = useCallback(
    async (tx: BudgetTransaction, values: SaveValues) => {
      assertOwnedByActiveMember(tx);
      await runResilientMutation({
        kind: "approve_inbox",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          budgetScope: values.budgetScope ?? "personal",
          txDate: values.txDate,
          description: values.description,
          categoryType: values.categoryType,
          amountCents: values.amountCents,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [assertOwnedByActiveMember, runResilientMutation],
  );

  const dismissInbox = useCallback(
    async (tx: BudgetTransaction) => {
      assertOwnedByActiveMember(tx);
      await runResilientMutation({
        kind: "dismiss_inbox",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [assertOwnedByActiveMember, runResilientMutation],
  );

  const editLogged = useCallback(
    async (tx: BudgetTransaction, values: SaveValues) => {
      if (!canEditTransaction(tx, activeMember?.id)) {
        throw new Error(
          "You can only edit your own personal entries or shared Together entries.",
        );
      }
      const nextScope = values.budgetScope ?? tx.budgetScope;
      if (nextScope !== tx.budgetScope && !canChangeBudgetScope(tx, activeMember?.id)) {
        throw new Error(
          "Only the member who logged this entry can move it back to Personal.",
        );
      }
      await runResilientMutation({
        kind: "edit_logged",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          budgetScope: nextScope,
          txDate: values.txDate,
          description: values.description,
          categoryType: values.categoryType,
          amountCents: values.amountCents,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [activeMember?.id, runResilientMutation],
  );

  const deleteTransaction = useCallback(
    async (tx: BudgetTransaction) => {
      if (!canEditTransaction(tx, activeMember?.id)) {
        throw new Error(
          "You can only delete your own transactions or shared Together entries.",
        );
      }
      await runResilientMutation({
        kind: "delete_tx",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [activeMember?.id, runResilientMutation],
  );

  const setCategoryBudget = useCallback(
    async (memberId: string, categoryType: string, budgetCents: number) => {
      if (!activeMember || memberId !== activeMember.id) {
        throw new Error("You can only edit your own budget caps.");
      }
      const updated = await repo.setCategoryBudget({
        memberId,
        categoryType,
        budgetCents,
      });
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m)),
      );
    },
    [activeMember, repo],
  );

  const setSharedCategoryBudget = useCallback(
    async (categoryType: string, budgetCents: number) => {
      if (!activeMember) {
        throw new Error("Sign in to update the Together budget.");
      }
      const updated = await repo.setSharedCategoryBudget({
        householdId: household.id,
        categoryType,
        budgetCents,
      });
      setHousehold(updated);
    },
    [activeMember, household.id, repo],
  );

  const addCategory = useCallback(
    async (name: string, style?: CategoryStyle) => {
      if (!activeMember) {
        throw new Error("Sign in to manage household categories.");
      }
      const updated = await repo.addCategory({
        householdId: household.id,
        name,
        ...(style?.color ? { color: style.color } : {}),
        ...(style?.icon ? { icon: style.icon } : {}),
      });
      setActiveCategoryStyles(updated.categoryStyles);
      setHousehold(updated);
    },
    [activeMember, household.id, repo],
  );

  const renameCategory = useCallback(
    async (oldName: string, newName: string, style?: CategoryStyle) => {
      if (!activeMember) {
        throw new Error("Sign in to manage household categories.");
      }
      const updated = await repo.renameCategory({
        householdId: household.id,
        oldName,
        newName,
        ...(style?.color ? { color: style.color } : {}),
        ...(style?.icon ? { icon: style.icon } : {}),
      });
      setActiveCategoryStyles(updated.categoryStyles);
      setHousehold(updated);
      const fromUpper = oldName.trim().toUpperCase();
      const toUpper = newName.trim().toUpperCase();
      if (fromUpper !== toUpper) {
        if (queue) {
          const remapPromise = queue.remapQueuedCategory(fromUpper, toUpper);
          setQueuedMutations(queue.getItems());
          await remapPromise.catch(() => {
            if (mountedRef.current) {
              setStorageWarning(STORAGE_WARNING_MESSAGE);
            }
          });
        }
        setServerTransactions((prev) => {
          let mutated = false;
          const next = prev.map((tx) => {
            if (tx.categoryType && tx.categoryType.trim().toUpperCase() === fromUpper) {
              mutated = true;
              return { ...tx, categoryType: toUpper };
            }
            return tx;
          });
          return mutated ? next : prev;
        });
        await fetchLatestTransactions().catch(() => undefined);
      }
    },
    [activeMember, household.id, repo, queue, fetchLatestTransactions],
  );

  const reorderSeqRef = useRef(0);
  const reorderCategories = useCallback(
    async (categories: string[]) => {
      if (!activeMember) {
        throw new Error("Sign in to manage household categories.");
      }
      const seq = ++reorderSeqRef.current;
      let previous: Household | null = null;
      setHousehold((prev) => {
        previous = prev;
        return { ...prev, categories: [...categories] };
      });
      try {
        const updated = await repo.reorderCategories({
          householdId: household.id,
          categories,
        });
        if (seq === reorderSeqRef.current) {
          setActiveCategoryStyles(updated.categoryStyles);
          setHousehold(updated);
        }
      } catch (err) {
        if (seq === reorderSeqRef.current) {
          if (previous) setHousehold(previous);
          void repo
            .getHousehold()
            .then((fresh) => {
              if (fresh && seq === reorderSeqRef.current) {
                setActiveCategoryStyles(fresh.categoryStyles);
                setHousehold(fresh);
              }
            })
            .catch(() => undefined);
        }
        throw err;
      }
    },
    [activeMember, household.id, repo],
  );

  const setCategoryStyle = useCallback(
    async (categoryType: string, style: CategoryStyle) => {
      if (!activeMember) {
        throw new Error("Sign in to manage household categories.");
      }
      const updated = await repo.setCategoryStyle({
        householdId: household.id,
        categoryType,
        color: style.color ?? null,
        icon: style.icon ?? null,
      });
      setActiveCategoryStyles(updated.categoryStyles);
      setHousehold(updated);
    },
    [activeMember, household.id, repo],
  );

  const deleteCategory = useCallback(
    async (name: string) => {
      if (!activeMember) {
        throw new Error("Sign in to manage household categories.");
      }
      const updated = await repo.deleteCategory({
        householdId: household.id,
        name,
      });
      setActiveCategoryStyles(updated.categoryStyles);
      setHousehold(updated);
      const fromUpper = name.trim().toUpperCase();
      if (fromUpper !== PROTECTED_CATEGORY) {
        if (queue) {
          const remapPromise = queue.remapQueuedCategory(
            fromUpper,
            PROTECTED_CATEGORY,
          );
          setQueuedMutations(queue.getItems());
          await remapPromise.catch(() => {
            if (mountedRef.current) {
              setStorageWarning(STORAGE_WARNING_MESSAGE);
            }
          });
        }
        setServerTransactions((prev) => {
          let mutated = false;
          const next = prev.map((tx) => {
            if (tx.categoryType && tx.categoryType.trim().toUpperCase() === fromUpper) {
              mutated = true;
              return { ...tx, categoryType: PROTECTED_CATEGORY };
            }
            return tx;
          });
          return mutated ? next : prev;
        });
      }
      await fetchLatestTransactions().catch(() => undefined);
    },
    [activeMember, household.id, repo, queue, fetchLatestTransactions],
  );

  const saveRecurringItem = useCallback(
    async (values: SaveRecurringItemValues) => {
      if (!activeMember) {
        throw new Error("Sign in to manage recurring monthly items.");
      }
      const saved = await repo.upsertRecurringItem(
        {
          householdId: household.id,
          id: values.id ?? null,
          kind: values.kind,
          budgetScope: values.budgetScope,
          name: values.name,
          categoryType: values.categoryType ?? null,
          amountCents: values.amountCents,
          isActive: values.isActive ?? true,
        },
        activeMember.id,
      );
      setRecurringItems((prev) => {
        const exists = prev.some((item) => item.id === saved.id);
        return exists
          ? prev.map((item) => (item.id === saved.id ? saved : item))
          : [...prev, saved];
      });
    },
    [activeMember, household.id, repo],
  );

  const deleteRecurringItem = useCallback(
    async (itemId: string) => {
      if (!activeMember) {
        throw new Error("Sign in to manage recurring monthly items.");
      }
      await repo.deleteRecurringItem({ itemId });
      setRecurringItems((prev) => prev.filter((item) => item.id !== itemId));
    },
    [activeMember, repo],
  );

  const transactions = useMemo(
    () => applyQueuedMutationsOverlay(serverTransactions, queuedMutations),
    [serverTransactions, queuedMutations],
  );

  const myTransactions = useMemo(
    () =>
      activeMember
        ? transactions.filter((t) => t.memberId === activeMember.id)
        : [],
    [transactions, activeMember],
  );

  const myUnsortedCount = useMemo(
    () => countUnsortedForMember(transactions, activeMember?.id ?? null),
    [transactions, activeMember],
  );

  const dismissTriageGate = useCallback(() => {
    setTriageGateDismissed(true);
    setTriageSessionStats({ count: 0, totalCents: 0 });
  }, []);

  const reopenTriageDeck = useCallback((delayMs = 0) => {
    if (triageReopenTimerRef.current) {
      clearTimeout(triageReopenTimerRef.current);
      triageReopenTimerRef.current = null;
    }
    const open = () => {
      if (!mountedRef.current) return;
      setTriageSessionStats({ count: 0, totalCents: 0 });
      setTriageGateDismissed(false);
    };
    const safeDelay =
      typeof delayMs === "number" && Number.isFinite(delayMs) && delayMs > 0
        ? delayMs
        : 0;
    if (safeDelay > 0) {
      triageReopenTimerRef.current = setTimeout(() => {
        triageReopenTimerRef.current = null;
        open();
      }, safeDelay);
    } else {
      open();
    }
  }, []);

  const recordTriageClassified = useCallback((amountCents: number) => {
    setTriageSessionStats((prev) => ({
      count: prev.count + 1,
      totalCents: prev.totalCents + amountCents,
    }));
  }, []);

  const savingsGoal = household.yearlySavingsGoal;

  const updateSavingsGoal = useCallback(
    async (next: SavingsGoalConfig) => {
      if (!activeMember) {
        throw new Error("Sign in to update the yearly savings goal.");
      }
      const cleanName =
        next.name.trim().slice(0, 60) || DEFAULT_YEARLY_SAVINGS_GOAL.name;
      const updated = await repo.setYearlySavingsGoal({
        householdId: household.id,
        name: cleanName,
        targetCents: Math.max(100, Math.round(next.targetCents)),
        savedOverrideCents:
          next.savedOverrideCents === null
            ? null
            : Math.max(0, Math.round(next.savedOverrideCents)),
        scope: "all",
      });
      setHousehold(updated);
    },
    [activeMember, household.id, repo],
  );

  const openSetupWizard = useCallback(() => {
    setSetupWizardOpen(true);
  }, []);

  const closeSetupWizard = useCallback(() => {
    setSetupWizardOpen(false);
  }, []);

  const completeSetup = useCallback(async () => {
    if (!activeMember) {
      setSetupWizardOpen(false);
      return;
    }
    const updated = await repo.completeMySetup(activeMember.id);
    setMembers((prev) =>
      prev.map((m) => (m.id === updated.id ? updated : m)),
    );
    setSetupWizardOpen(false);
  }, [activeMember, repo]);

  const walletStorageKey = useMemo(() => {
    if (isDemo) {
      return activeMember
        ? getWalletConnectStorageKey(true, null, activeMember.id)
        : null;
    }
    return authUser?.id
      ? getWalletConnectStorageKey(false, authUser.id)
      : null;
  }, [isDemo, activeMember, authUser?.id]);

  useEffect(() => {
    if (!walletStorageKey) {
      walletPrefsRef.current = DEFAULT_WALLET_CONNECT_PREFS;
      setWalletPrefs(DEFAULT_WALLET_CONNECT_PREFS);
      setWalletPrefsLoaded(false);
      return;
    }
    const epoch = ++walletEpochRef.current;
    setWalletPrefsLoaded(false);
    void AsyncStorage.getItem(walletStorageKey)
      .then((raw) => {
        if (epoch !== walletEpochRef.current) return;
        const parsed = parseWalletConnectPrefs(raw);
        walletPrefsRef.current = parsed;
        setWalletPrefs(parsed);
        setWalletPrefsLoaded(true);
      })
      .catch(() => {
        if (epoch !== walletEpochRef.current) return;
        walletPrefsRef.current = DEFAULT_WALLET_CONNECT_PREFS;
        setWalletPrefs(DEFAULT_WALLET_CONNECT_PREFS);
        setWalletPrefsLoaded(true);
      });
  }, [walletStorageKey]);

  const persistWalletPrefs = useCallback(
    async (updater: (prev: WalletConnectPrefs) => WalletConnectPrefs) => {
      const nextPrefs = updater(walletPrefsRef.current);
      walletPrefsRef.current = nextPrefs;
      setWalletPrefs(nextPrefs);
      if (!walletStorageKey) return;
      const epoch = ++walletEpochRef.current;
      await AsyncStorage.setItem(
        walletStorageKey,
        JSON.stringify(nextPrefs),
      ).catch(() => undefined);
      if (epoch === walletEpochRef.current) {
        setWalletPrefsLoaded(true);
      }
    },
    [walletStorageKey],
  );

  const walletConnection = useMemo<WalletConnectionStatus>(
    () => deriveWalletConnectionStatus(myTransactions, walletPrefs),
    [myTransactions, walletPrefs],
  );

  const openWalletConnectModal = useCallback(() => {
    setWalletModalOpen(true);
  }, []);

  const closeWalletConnectModal = useCallback(
    async (outcome?: "dismissed" | "completed") => {
      setWalletModalOpen(false);
      if (!outcome) return;
      const nowIso = new Date().toISOString();
      await persistWalletPrefs((prev) => ({
        ...prev,
        status:
          outcome === "completed"
            ? "completed"
            : prev.status === "completed"
              ? "completed"
              : "dismissed",
        updatedAt: nowIso,
      }));
    },
    [persistWalletPrefs],
  );

  const rotateMyIngestToken = useCallback(async () => {
    if (!isDemo && authStatus !== "signed_in") {
      throw new Error("Sign in first to generate a personal ingest token.");
    }
    if (!activeMember) {
      throw new Error("No active household member linked to this account.");
    }
    const sessionEpoch = sessionEpochRef.current;
    const ownerUid = authUser?.id ?? null;
    const { token, tokenHash } = await generateIngestTokenPair();
    const res = await repo.rotateMyIngestToken(tokenHash);
    let keychainSaved = false;
    if (
      !isDemo &&
      sessionEpoch === sessionEpochRef.current &&
      ingestWebhookUrl.toLowerCase().startsWith("https://")
    ) {
      const keychainEpoch = ++walletShortcutEpochRef.current;
      try {
        const status = await saveWalletShortcutCredentials({
          webhookUrl: ingestWebhookUrl,
          token,
          memberName: activeMember.displayName,
        });
        keychainSaved = status.configured;
        if (
          keychainSaved &&
          ownerUid &&
          walletShortcutEpochRef.current === keychainEpoch
        ) {
          await writeWalletShortcutOwnerUid(AsyncStorage, ownerUid);
          if (mountedRef.current) {
            setWalletKeychainRevision((r) => r + 1);
          }
          void drainNativePendingWalletTaps();
        }
      } catch {
        keychainSaved = false;
      }
    }
    await persistWalletPrefs((prev) => ({
      ...prev,
      tokenRotatedAt: res.rotatedAt,
      updatedAt: res.rotatedAt,
    }));
    return { token, rotatedAt: res.rotatedAt, keychainSaved };
  }, [
    isDemo,
    authStatus,
    authUser?.id,
    activeMember,
    repo,
    ingestWebhookUrl,
    persistWalletPrefs,
    drainNativePendingWalletTaps,
  ]);

  const saveWalletKeyToKeychain = useCallback(
    async (token: string): Promise<WalletShortcutNativeStatus> => {
      if (isDemo || authStatus !== "signed_in" || !authUser?.id || !activeMember) {
        throw new Error("Sign in to your household account first.");
      }
      const keychainEpoch = ++walletShortcutEpochRef.current;
      const status = await saveWalletShortcutCredentials({
        webhookUrl: ingestWebhookUrl,
        token,
        memberName: activeMember.displayName,
      });
      if (
        status.configured &&
        walletShortcutEpochRef.current === keychainEpoch
      ) {
        await writeWalletShortcutOwnerUid(AsyncStorage, authUser.id);
        if (mountedRef.current) {
          setWalletKeychainRevision((r) => r + 1);
        }
        void drainNativePendingWalletTaps();
      }
      return status;
    },
    [
      isDemo,
      authStatus,
      authUser?.id,
      activeMember,
      ingestWebhookUrl,
      drainNativePendingWalletTaps,
    ],
  );

  const clearWalletKeyFromKeychain = useCallback(async (): Promise<boolean> => {
    const keychainEpoch = ++walletShortcutEpochRef.current;
    // Best-effort deliver any queued offline taps before wiping Keychain so
    // disconnecting this device never drops an unsynced purchase.
    await flushPendingWalletTaps().catch(() => undefined);
    if (walletShortcutEpochRef.current !== keychainEpoch) return false;
    const cleared = await clearWalletShortcutCredentials();
    if (cleared && walletShortcutEpochRef.current === keychainEpoch) {
      await removeWalletShortcutOwnerUid(AsyncStorage);
      if (mountedRef.current) {
        setWalletKeychainRevision((r) => r + 1);
      }
    }
    return cleared;
  }, []);

  const simulateApplePayTap = useMemo(() => {
    if (!repo.simulateApplePayTap || !activeMember) return null;
    const simFn = repo.simulateApplePayTap.bind(repo);
    const memberId = activeMember.id;
    return async () => {
      await simFn(memberId);
      await fetchLatestTransactions();
    };
  }, [repo, activeMember, fetchLatestTransactions]);

  const sendWalletTestTap = useCallback(
    async (token?: string) => {
      if (isDemo && simulateApplePayTap) {
        await simulateApplePayTap();
        return { ok: true as const, deduplicated: false, isDemo: true };
      }
      const res = await sendApplePayTestTap({
        webhookUrl: ingestWebhookUrl,
        token: token ?? "",
        cardLabel: activeMember?.memberCode
          ? `Apple Wallet (${activeMember.memberCode})`
          : "Apple Wallet",
      });
      if (!res.ok) {
        return res;
      }
      await fetchLatestTransactions().catch(() => undefined);
      return {
        ok: true as const,
        deduplicated: res.deduplicated,
        isDemo: false,
      };
    },
    [
      isDemo,
      simulateApplePayTap,
      ingestWebhookUrl,
      activeMember?.memberCode,
      fetchLatestTransactions,
    ],
  );

  const extractPdfStatement = useCallback(
    async (source: PdfUploadSource): Promise<ExtractedPdfResult> => {
      if (isDemo || !supabase || !parseStatementUrl) {
        throw new Error(
          "PDF parsing requires a signed-in account. In Demo mode, import a CSV, OFX, or QIF file or paste statement text.",
        );
      }
      const { data: sessionData, error: sessionErr } =
        await supabase.auth.getSession();
      let session = sessionData.session;
      const nowSec = Math.floor(Date.now() / 1000);
      if (
        !sessionErr &&
        session &&
        typeof session.expires_at === "number" &&
        session.expires_at - nowSec < 60
      ) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        if (refreshed?.data.session) {
          session = refreshed.data.session;
        }
      }
      const accessToken = session?.access_token;
      if (sessionErr || !accessToken) {
        throw new Error("Your session expired. Sign in again and try importing.");
      }
      try {
        return await uploadPdfForLineExtraction({
          functionUrl: parseStatementUrl,
          anonKey: supabaseAnonKey,
          accessToken,
          source,
        });
      } catch (err) {
        if (err instanceof Error && /session expired/i.test(err.message)) {
          const refreshed = await supabase.auth.refreshSession().catch(() => null);
          const freshToken = refreshed?.data.session?.access_token;
          if (freshToken && freshToken !== accessToken) {
            return uploadPdfForLineExtraction({
              functionUrl: parseStatementUrl,
              anonKey: supabaseAnonKey,
              accessToken: freshToken,
              source,
            });
          }
        }
        throw err;
      }
    },
    [isDemo, supabase, parseStatementUrl, supabaseAnonKey],
  );

  const importBankStatement = useCallback(
    async (
      rows: ReadonlyArray<ParsedStatementRow>,
      cardLabelOverride?: string | null,
      exactSkippedRows: ReadonlyArray<ParsedStatementRow> = [],
    ): Promise<{ insertedCount: number; duplicateCount: number }> => {
      if (!activeMember) {
        throw new Error("Sign in to your household profile before importing.");
      }
      if (rows.length === 0) {
        return { insertedCount: 0, duplicateCount: 0 };
      }
      const epoch = sessionEpochRef.current;
      const memberId = activeMember.id;
      const householdId = household.id;
      const items = await buildStatementImportItems(
        rows,
        memberId,
        cardLabelOverride,
        exactSkippedRows,
      );
      if (sessionEpochRef.current !== epoch) {
        throw new Error("Account changed during import. Please retry under the active profile.");
      }
      const res = await repo.importBankStatement({
        householdId,
        memberId,
        items,
      });
      if (mountedRef.current && sessionEpochRef.current === epoch && res.transactions.length > 0) {
        fetchSeqRef.current += 1;
        setServerTransactions((prev) =>
          mergeServerTransactionsBatch(prev, res.transactions),
        );
      }
      return {
        insertedCount: res.insertedCount,
        duplicateCount: res.duplicateCount,
      };
    },
    [activeMember, household.id, repo],
  );

  const categoryStyles = useMemo<Record<string, CategoryStyle>>(
    () => household?.categoryStyles ?? {},
    [household?.categoryStyles],
  );

  const refresh = useCallback(async () => {
    if (!isDemo && Platform.OS === "ios") {
      const flushRes = await flushPendingWalletTaps().catch(() => null);
      if (
        mountedRef.current &&
        flushRes?.supported &&
        (flushRes.flushed > 0 || flushRes.dropped > 0)
      ) {
        setWalletKeychainRevision((r) => r + 1);
      }
    }
    if (activeMember) {
      await flushOfflineQueue(true);
    }
    await loadAll(true);
  }, [isDemo, activeMember, flushOfflineQueue, loadAll]);

  const triggerFlushOfflineQueue = useCallback(
    () => flushOfflineQueue(true),
    [flushOfflineQueue],
  );

  const value = useMemo<BudgetContextValue>(
    () => ({
      mode: repo.mode,
      authStatus,
      authUser,
      memberLinkStatus,
      signInWithPassword,
      signOut,
      ingestWebhookUrl,
      loading,
      refreshing,
      error,
      conflictNotice,
      clearConflictNotice,
      rejectedNotice,
      clearRejectedNotice,
      storageWarning,
      clearStorageWarning,
      categoryStyles,
      household,
      members,
      activeMember,
      setActiveMemberId,
      transactions,
      myTransactions,
      recurringItems,
      myUnsortedCount,
      queuedMutations,
      syncingQueue,
      refresh,
      flushOfflineQueue: triggerFlushOfflineQueue,
      createManual,
      extractPdfStatement,
      importBankStatement,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      setSharedCategoryBudget,
      addCategory,
      renameCategory,
      reorderCategories,
      setCategoryStyle,
      deleteCategory,
      saveRecurringItem,
      deleteRecurringItem,
      triageGateDismissed,
      triageSessionStats,
      dismissTriageGate,
      reopenTriageDeck,
      recordTriageClassified,
      savingsGoal,
      updateSavingsGoal,
      setupWizardOpen,
      openSetupWizard,
      closeSetupWizard,
      completeSetup,
      walletConnection,
      walletPrefsLoaded,
      walletModalOpen,
      openWalletConnectModal,
      closeWalletConnectModal,
      rotateMyIngestToken,
      saveWalletKeyToKeychain,
      clearWalletKeyFromKeychain,
      walletKeychainRevision,
      sendWalletTestTap,
      simulateApplePayTap,
    }),
    [
      repo.mode,
      authStatus,
      authUser,
      memberLinkStatus,
      signInWithPassword,
      signOut,
      ingestWebhookUrl,
      loading,
      refreshing,
      error,
      conflictNotice,
      clearConflictNotice,
      rejectedNotice,
      clearRejectedNotice,
      storageWarning,
      clearStorageWarning,
      categoryStyles,
      household,
      members,
      activeMember,
      setActiveMemberId,
      transactions,
      myTransactions,
      recurringItems,
      myUnsortedCount,
      queuedMutations,
      syncingQueue,
      refresh,
      triggerFlushOfflineQueue,
      createManual,
      extractPdfStatement,
      importBankStatement,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      setSharedCategoryBudget,
      addCategory,
      renameCategory,
      reorderCategories,
      setCategoryStyle,
      deleteCategory,
      saveRecurringItem,
      deleteRecurringItem,
      triageGateDismissed,
      triageSessionStats,
      dismissTriageGate,
      reopenTriageDeck,
      recordTriageClassified,
      savingsGoal,
      updateSavingsGoal,
      setupWizardOpen,
      openSetupWizard,
      closeSetupWizard,
      completeSetup,
      walletConnection,
      walletPrefsLoaded,
      walletModalOpen,
      openWalletConnectModal,
      closeWalletConnectModal,
      rotateMyIngestToken,
      saveWalletKeyToKeychain,
      clearWalletKeyFromKeychain,
      walletKeychainRevision,
      sendWalletTestTap,
      simulateApplePayTap,
    ],
  );

  useEffect(() => {
    setActiveCategoryStyles(household.categoryStyles);
  }, [household.categoryStyles]);

  return (
    <BudgetContext.Provider value={value}>{children}</BudgetContext.Provider>
  );
}

export function useBudget(): BudgetContextValue {
  const ctx = useContext(BudgetContext);
  if (!ctx) {
    throw new Error("useBudget must be used inside BudgetProvider");
  }
  return ctx;
}
