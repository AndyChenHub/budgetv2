import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SHEET_CONFIG,
  type BudgetTransaction,
  type Household,
  type Member,
  type SheetPullSummary,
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
import { generateUuid } from "../lib/id";
import {
  clearWalletShortcutCredentials,
  saveWalletShortcutCredentials,
} from "../lib/walletShortcutNative";
import {
  OfflineMutationQueue,
  applyQueuedMutationsOverlay,
  computeRetryBackoffMs,
  isTransientSyncError,
  mergeServerTransaction,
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
  DEFAULT_SAVINGS_GOAL,
  getSavingsGoalStorageKey,
  parseSavingsGoalJson,
  type SavingsGoalConfig,
} from "../lib/savingsGoal";
import { getAppEnv, getSupabaseClient } from "../lib/supabase";
import { countUnsortedForMember } from "../lib/transactions";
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

export type AuthStatus = "demo" | "loading" | "signed_out" | "signed_in";
export type MemberLinkStatus = "loading" | "linked" | "unlinked";

interface SaveValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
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
  household: Household;
  members: Member[];
  activeMember: Member | null;
  setActiveMemberId: (id: string) => Promise<void>;
  /** All household transactions (used by the shared Summary tab). */
  transactions: BudgetTransaction[];
  /** Transactions belonging strictly to `activeMember`. */
  myTransactions: BudgetTransaction[];
  /** Pending unsorted transaction count for `activeMember` only. */
  myUnsortedCount: number;
  queuedMutations: QueuedMutation[];
  /** True while the local-first queue is actively uploading mutations in the background. */
  syncingQueue: boolean;
  refresh: () => Promise<void>;
  flushOfflineQueue: () => Promise<void>;
  createManual: (values: SaveValues) => Promise<void>;
  approveInbox: (tx: BudgetTransaction, values: SaveValues) => Promise<void>;
  dismissInbox: (tx: BudgetTransaction) => Promise<void>;
  editLogged: (tx: BudgetTransaction, values: SaveValues) => Promise<void>;
  deleteTransaction: (tx: BudgetTransaction) => Promise<void>;
  setCategoryBudget: (
    memberId: string,
    categoryType: string,
    budgetCents: number,
  ) => Promise<void>;
  retrySync: (transactionId: string) => Promise<void>;
  pullingSheets: boolean;
  lastSheetPull: { at: string; summary: SheetPullSummary } | null;
  pullFromSheets: (months?: string[]) => Promise<SheetPullSummary>;
  /** Full-screen Tinder triage gate state shown before Home when pending taps exist. */
  triageGateDismissed: boolean;
  triageSessionStats: { count: number; totalCents: number };
  dismissTriageGate: () => void;
  reopenTriageDeck: () => void;
  recordTriageClassified: (amountCents: number) => void;
  /** User-configurable integer-cent savings goal persisted per account on device. */
  savingsGoal: SavingsGoalConfig;
  updateSavingsGoal: (next: SavingsGoalConfig) => Promise<void>;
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
  rotateMyIngestToken: () => Promise<{ token: string; rotatedAt: string }>;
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
  sheetConfig: { ...DEFAULT_SHEET_CONFIG },
  createdAt: new Date(0).toISOString(),
};

const BudgetContext = createContext<BudgetContextValue | null>(null);

interface RepoBundle {
  repo: BudgetRepository;
  supabase: SupabaseClient | null;
  ingestWebhookUrl: string;
}

function createRepositoryBundle(): RepoBundle {
  const env = getAppEnv();
  if (env.demoMode) {
    return {
      repo: new DemoBudgetRepository(),
      supabase: null,
      ingestWebhookUrl: env.ingestWebhookUrl,
    };
  }
  const supabase = getSupabaseClient(AsyncStorage);
  return {
    repo: new SupabaseBudgetRepository(supabase, env.householdId),
    supabase,
    ingestWebhookUrl: env.ingestWebhookUrl,
  };
}

export function BudgetProvider({ children }: { children: ReactNode }) {
  const repoBundleRef = useRef<RepoBundle | null>(null);
  if (!repoBundleRef.current) {
    repoBundleRef.current = createRepositoryBundle();
  }
  const { repo, supabase, ingestWebhookUrl } = repoBundleRef.current;
  const isDemo = repo.mode === "demo";

  const [authStatus, setAuthStatus] = useState<AuthStatus>(
    isDemo ? "demo" : "loading",
  );
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [household, setHousehold] = useState<Household>(FALLBACK_HOUSEHOLD);
  const [members, setMembers] = useState<Member[]>([]);
  const [demoMemberId, setDemoMemberId] = useState<string | null>(null);
  const [serverTransactions, setServerTransactions] = useState<
    BudgetTransaction[]
  >([]);
  const [queuedMutations, setQueuedMutations] = useState<QueuedMutation[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [pullingSheets, setPullingSheets] = useState(false);
  const [lastSheetPull, setLastSheetPull] = useState<{
    at: string;
    summary: SheetPullSummary;
  } | null>(null);
  const [triageGateDismissed, setTriageGateDismissed] = useState(false);
  const [triageSessionStats, setTriageSessionStats] = useState<{
    count: number;
    totalCents: number;
  }>({ count: 0, totalCents: 0 });
  const [savingsGoal, setSavingsGoal] =
    useState<SavingsGoalConfig>(DEFAULT_SAVINGS_GOAL);
  const [walletPrefs, setWalletPrefs] = useState<WalletConnectPrefs>(
    DEFAULT_WALLET_CONNECT_PREFS,
  );
  const walletPrefsRef = useRef<WalletConnectPrefs>(
    DEFAULT_WALLET_CONNECT_PREFS,
  );
  const [walletPrefsLoaded, setWalletPrefsLoaded] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const fetchSeqRef = useRef(0);
  const sessionEpochRef = useRef(0);
  const goalEpochRef = useRef(0);
  const walletEpochRef = useRef(0);
  const prevAuthUidRef = useRef<string | null>(null);
  const pullInFlightRef = useRef<Promise<SheetPullSummary> | null>(null);
  const drainPromiseRef = useRef<Promise<void> | null>(null);
  const syncingQueueRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realtimeDirtyRef = useRef(false);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

    const applySession = (user: { id: string; email?: string | null } | null) => {
      if (!active) return;
      if (user) {
        const nextEmail = user.email ?? null;
        if (prevAuthUidRef.current !== user.id) {
          prevAuthUidRef.current = user.id;
          fetchSeqRef.current += 1;
          sessionEpochRef.current += 1;
          goalEpochRef.current += 1;
          walletEpochRef.current += 1;
          pullInFlightRef.current = null;
          setLoading(true);
          setRefreshing(false);
          setHousehold(FALLBACK_HOUSEHOLD);
          setMembers([]);
          setServerTransactions([]);
          setQueuedMutations([]);
          syncingQueueRef.current = false;
          setSyncingQueue(false);
          drainPromiseRef.current = null;
          realtimeDirtyRef.current = false;
          if (retryTimerRef.current) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
          setLastSheetPull(null);
          setPullingSheets(false);
          setTriageGateDismissed(false);
          setTriageSessionStats({ count: 0, totalCents: 0 });
          setSavingsGoal(DEFAULT_SAVINGS_GOAL);
          walletPrefsRef.current = DEFAULT_WALLET_CONNECT_PREFS;
          setWalletPrefs(DEFAULT_WALLET_CONNECT_PREFS);
          setWalletPrefsLoaded(false);
          setWalletModalOpen(false);
          setError(null);
          setConflictNotice(null);
        }
        setAuthUser((prev) =>
          prev?.id === user.id && prev?.email === nextEmail
            ? prev
            : { id: user.id, email: nextEmail },
        );
        setAuthStatus("signed_in");
      } else {
        prevAuthUidRef.current = null;
        fetchSeqRef.current += 1;
        sessionEpochRef.current += 1;
        goalEpochRef.current += 1;
        walletEpochRef.current += 1;
        pullInFlightRef.current = null;
        setAuthUser(null);
        setAuthStatus("signed_out");
        setHousehold(FALLBACK_HOUSEHOLD);
        setMembers([]);
        setServerTransactions([]);
        setQueuedMutations([]);
        syncingQueueRef.current = false;
        setSyncingQueue(false);
        drainPromiseRef.current = null;
        realtimeDirtyRef.current = false;
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        setLastSheetPull(null);
        setPullingSheets(false);
        setTriageGateDismissed(false);
        setTriageSessionStats({ count: 0, totalCents: 0 });
        setSavingsGoal(DEFAULT_SAVINGS_GOAL);
        walletPrefsRef.current = DEFAULT_WALLET_CONNECT_PREFS;
        setWalletPrefs(DEFAULT_WALLET_CONNECT_PREFS);
        setWalletPrefsLoaded(false);
        setWalletModalOpen(false);
        setError(null);
        setConflictNotice(null);
        setLoading(false);
        setRefreshing(false);
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        applySession(data.session?.user ?? null);
      })
      .catch(() => {
        applySession(null);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session?.user ?? null);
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
    const txs = await repo.listTransactions();
    if (seq === fetchSeqRef.current) {
      setServerTransactions(txs);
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
      const goalEpoch = goalEpochRef.current;
      const goalKey = getSavingsGoalStorageKey(isDemo, authUser?.id);
      try {
        const [hh, mems, txs, savedMemberId, qItems, rawGoal] = await Promise.all([
          repo.getHousehold(),
          repo.listMembers(),
          repo.listTransactions(),
          isDemo ? AsyncStorage.getItem(ACTIVE_MEMBER_STORAGE_KEY) : Promise.resolve(null),
          queue ? queue.load() : Promise.resolve([]),
          AsyncStorage.getItem(goalKey).catch(() => null),
        ]);
        if (seq !== fetchSeqRef.current) return;
        if (goalEpoch === goalEpochRef.current) {
          const parsedGoal = parseSavingsGoalJson(rawGoal);
          setSavingsGoal(parsedGoal ?? DEFAULT_SAVINGS_GOAL);
        }
        if (!hh) {
          if (
            isDemo ||
            resolveSignedInMember(mems, authUser?.id).status === "linked"
          ) {
            throw new Error("Failed to load household: not found");
          }
          // Under strict RLS (`enable_auth_rls.sql`), an authenticated but
          // unlinked user receives 0 rows from `households` and `members_public`.
          // Surface the unlinked profile helper cleanly instead of a load error.
          setHousehold(FALLBACK_HOUSEHOLD);
          setMembers(mems);
          setServerTransactions([]);
          setQueuedMutations(qItems);
          setError(null);
          return;
        }
        setHousehold(hh);
        setMembers(mems);
        setServerTransactions(txs);
        setQueuedMutations(qItems);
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

  const handleConflicts = useCallback((conflicts: ConflictReport[]) => {
    if (conflicts.length === 0) return;
    setConflictNotice(
      conflicts[0]?.message ??
        "Another household member updated an item. Reloaded latest state.",
    );
  }, []);

  const handleRejected = useCallback((rejected: RejectedMutationReport[]) => {
    if (rejected.length === 0) return;
    setError(
      rejected[0]?.message ??
        "Could not save one of your queued changes. Reloaded latest state.",
    );
  }, []);

  const drainQueueRef = useRef<((includeDeferred: boolean) => Promise<void>) | null>(
    null,
  );

  const scheduleDeferredRetry = useCallback((items: ReadonlyArray<QueuedMutation>) => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (items.length === 0 || !mountedRef.current) return;
    const maxAttempts = items.reduce(
      (max, item) => Math.max(max, item.attempts),
      1,
    );
    const delayMs = computeRetryBackoffMs(maxAttempts);
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      void drainQueueRef.current?.(true);
    }, delayMs);
  }, []);

  const flushOfflineQueue = useCallback(
    async (includeDeferred = true) => {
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
      const run = (async () => {
        if (mountedRef.current && epoch === sessionEpochRef.current) {
          syncingQueueRef.current = true;
          setSyncingQueue(true);
        }
        let needsReconcile = false;
        let forceFirstPass = includeDeferred;

        try {
          while (mountedRef.current && epoch === sessionEpochRef.current) {
            const pending = queue.getItems();
            const hasFresh = pending.some((i) => i.attempts === 0);
            if (!forceFirstPass && !hasFresh) {
              break;
            }
            forceFirstPass = false;

            const summary = await queue.flush(
              (item) => executeCommand(item.command),
              {
                isRetryableError: isTransientSyncError,
                stopOnTransientError: true,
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
                  setQueuedMutations(queue.getItems());
                  handleConflicts([report]);
                },
                onItemRejected: (report) => {
                  if (!mountedRef.current || epoch !== sessionEpochRef.current) {
                    return;
                  }
                  needsReconcile = true;
                  setQueuedMutations(queue.getItems());
                  handleRejected([report]);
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
            setQueuedMutations(queue.getItems());

            if (summary.deferred > 0) {
              scheduleDeferredRetry(queue.getItems());
              break;
            }
            // Keep looping seamlessly if the user sorted/edited more items while flushing.
            if (!queue.getItems().some((i) => i.attempts === 0)) {
              break;
            }
          }
        } finally {
          drainPromiseRef.current = null;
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
            }
          }, 400);
        }
      })();

      drainPromiseRef.current = run;
      await run;
    },
    [
      queue,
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

  // Only load data & open Realtime subscription in Demo Mode or after sign-in.
  useEffect(() => {
    if (authStatus !== "demo" && authStatus !== "signed_in") {
      return;
    }
    void loadAll(false).then(() => {
      if (queue && queue.getItems().length > 0) {
        void drainQueueRef.current?.(true);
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
    const appStateSub =
      Platform.OS !== "web"
        ? AppState.addEventListener("change", (nextState) => {
            if (nextState === "active" && queue && queue.getItems().length > 0) {
              void drainQueueRef.current?.(true);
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
  }, [authStatus, authUser?.id, loadAll, repo, queue, fetchLatestTransactions]);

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
    await clearWalletShortcutCredentials().catch(() => false);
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
      void persistPromise.catch(() => undefined);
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
      assertOwnedByActiveMember(tx);
      await runResilientMutation({
        kind: "edit_logged",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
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

  const deleteTransaction = useCallback(
    async (tx: BudgetTransaction) => {
      assertOwnedByActiveMember(tx);
      await runResilientMutation({
        kind: "delete_tx",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [assertOwnedByActiveMember, runResilientMutation],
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

  const retrySync = useCallback(
    async (transactionId: string) => {
      if (!activeMember || !myTransactions.some((t) => t.id === transactionId)) {
        setError("You can only retry sync for your own transactions.");
        return;
      }
      try {
        setError(null);
        await repo.retrySync(transactionId);
        await fetchLatestTransactions();
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to retry Google Sheets sync.",
        );
      }
    },
    [activeMember, myTransactions, repo, fetchLatestTransactions],
  );

  const pullFromSheets = useCallback(
    async (months?: string[]): Promise<SheetPullSummary> => {
      if (pullInFlightRef.current) {
        return pullInFlightRef.current;
      }
      if (!isDemo && authStatus !== "signed_in") {
        throw new Error("Sign in first to sync historical months from Google Sheets.");
      }
      const epoch = sessionEpochRef.current;
      setPullingSheets(true);
      const run = (async () => {
        try {
          const summary = await repo.pullFromSheets(months);
          if (epoch === sessionEpochRef.current) {
            setLastSheetPull({ at: new Date().toISOString(), summary });
            await fetchLatestTransactions();
          }
          return summary;
        } finally {
          pullInFlightRef.current = null;
          if (epoch === sessionEpochRef.current) {
            setPullingSheets(false);
          }
        }
      })();
      pullInFlightRef.current = run;
      return run;
    },
    [isDemo, authStatus, repo, fetchLatestTransactions],
  );

  const dismissTriageGate = useCallback(() => {
    setTriageGateDismissed(true);
    setTriageSessionStats({ count: 0, totalCents: 0 });
  }, []);

  const reopenTriageDeck = useCallback(() => {
    setTriageSessionStats({ count: 0, totalCents: 0 });
    setTriageGateDismissed(false);
  }, []);

  const recordTriageClassified = useCallback((amountCents: number) => {
    setTriageSessionStats((prev) => ({
      count: prev.count + 1,
      totalCents: prev.totalCents + amountCents,
    }));
  }, []);

  const updateSavingsGoal = useCallback(
    async (next: SavingsGoalConfig) => {
      const clean: SavingsGoalConfig = {
        name: next.name.trim().slice(0, 60) || DEFAULT_SAVINGS_GOAL.name,
        targetCents: Math.max(100, Math.round(next.targetCents)),
        savedOverrideCents:
          next.savedOverrideCents === null
            ? null
            : Math.max(0, Math.round(next.savedOverrideCents)),
      };
      const epoch = ++goalEpochRef.current;
      const goalKey = getSavingsGoalStorageKey(isDemo, authUser?.id);
      await AsyncStorage.setItem(goalKey, JSON.stringify(clean));
      if (epoch === goalEpochRef.current) {
        setSavingsGoal(clean);
      }
    },
    [isDemo, authUser?.id],
  );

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
    const { token, tokenHash } = await generateIngestTokenPair();
    const res = await repo.rotateMyIngestToken(tokenHash);
    if (!isDemo && ingestWebhookUrl.toLowerCase().startsWith("https://")) {
      await saveWalletShortcutCredentials({
        webhookUrl: ingestWebhookUrl,
        token,
        memberName: activeMember.displayName,
      }).catch(() => undefined);
    }
    await persistWalletPrefs((prev) => ({
      ...prev,
      tokenRotatedAt: res.rotatedAt,
      updatedAt: res.rotatedAt,
    }));
    return { token, rotatedAt: res.rotatedAt };
  }, [isDemo, authStatus, activeMember, repo, ingestWebhookUrl, persistWalletPrefs]);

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
        const nowIso = new Date().toISOString();
        await persistWalletPrefs((prev) => ({
          ...prev,
          status: "completed",
          updatedAt: nowIso,
        }));
        return { ok: true as const, deduplicated: false, isDemo: true };
      }
      const res = await sendApplePayTestTap({
        webhookUrl: ingestWebhookUrl,
        token: token ?? "",
        cardLabel: activeMember?.sheetCode
          ? `Apple Wallet (${activeMember.sheetCode})`
          : "Apple Wallet",
      });
      if (!res.ok) {
        return res;
      }
      await fetchLatestTransactions().catch(() => undefined);
      const nowIso = new Date().toISOString();
      await persistWalletPrefs((prev) => ({
        ...prev,
        status: "completed",
        updatedAt: nowIso,
      }));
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
      activeMember?.sheetCode,
      fetchLatestTransactions,
      persistWalletPrefs,
    ],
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
      clearConflictNotice: () => setConflictNotice(null),
      household,
      members,
      activeMember,
      setActiveMemberId,
      transactions,
      myTransactions,
      myUnsortedCount,
      queuedMutations,
      syncingQueue,
      refresh: async () => {
        if (activeMember) {
          await flushOfflineQueue(true);
        }
        await loadAll(true);
      },
      flushOfflineQueue: () => flushOfflineQueue(true),
      createManual,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      retrySync,
      pullingSheets,
      lastSheetPull,
      pullFromSheets,
      triageGateDismissed,
      triageSessionStats,
      dismissTriageGate,
      reopenTriageDeck,
      recordTriageClassified,
      savingsGoal,
      updateSavingsGoal,
      walletConnection,
      walletPrefsLoaded,
      walletModalOpen,
      openWalletConnectModal,
      closeWalletConnectModal,
      rotateMyIngestToken,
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
      household,
      members,
      activeMember,
      setActiveMemberId,
      transactions,
      myTransactions,
      myUnsortedCount,
      queuedMutations,
      syncingQueue,
      flushOfflineQueue,
      loadAll,
      createManual,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      retrySync,
      pullingSheets,
      lastSheetPull,
      pullFromSheets,
      triageGateDismissed,
      triageSessionStats,
      dismissTriageGate,
      reopenTriageDeck,
      recordTriageClassified,
      savingsGoal,
      updateSavingsGoal,
      walletConnection,
      walletPrefsLoaded,
      walletModalOpen,
      openWalletConnectModal,
      closeWalletConnectModal,
      rotateMyIngestToken,
      sendWalletTestTap,
      simulateApplePayTap,
    ],
  );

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
