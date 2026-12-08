import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SHEET_CONFIG,
  OptimisticConcurrencyError,
  type BudgetTransaction,
  type Household,
  type Member,
} from "@budget-app/shared";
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
import { generateUuid } from "../lib/id";
import {
  OfflineMutationQueue,
  applyQueuedMutationsOverlay,
  type ConflictReport,
  type MutationCommand,
  type QueuedMutation,
} from "../lib/offlineQueue";
import {
  DemoBudgetRepository,
  SupabaseBudgetRepository,
  type BudgetRepository,
} from "../lib/repository";
import { getAppEnv, getSupabaseClient } from "../lib/supabase";

const ACTIVE_MEMBER_STORAGE_KEY = "budget_app_active_member_id_v1";

interface SaveValues {
  txDate: string;
  description: string;
  categoryType: string;
  amountCents: number;
}

interface BudgetContextValue {
  mode: "demo" | "supabase";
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
  transactions: BudgetTransaction[];
  inboxCount: number;
  queuedMutations: QueuedMutation[];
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

function createRepository(): { repo: BudgetRepository; ingestWebhookUrl: string } {
  const env = getAppEnv();
  if (env.demoMode) {
    return {
      repo: new DemoBudgetRepository(),
      ingestWebhookUrl: env.ingestWebhookUrl,
    };
  }
  return {
    repo: new SupabaseBudgetRepository(getSupabaseClient(), env.householdId),
    ingestWebhookUrl: env.ingestWebhookUrl,
  };
}

function isLikelyNetworkError(err: unknown): boolean {
  if (err instanceof OptimisticConcurrencyError) return false;
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  return (
    msg.includes("network") ||
    msg.includes("fetch") ||
    msg.includes("timeout") ||
    msg.includes("offline")
  );
}

export function BudgetProvider({ children }: { children: ReactNode }) {
  const repoBundleRef = useRef<{
    repo: BudgetRepository;
    ingestWebhookUrl: string;
  } | null>(null);
  if (!repoBundleRef.current) {
    repoBundleRef.current = createRepository();
  }
  const { repo, ingestWebhookUrl } = repoBundleRef.current;

  const queueRef = useRef<OfflineMutationQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new OfflineMutationQueue(AsyncStorage);
  }
  const queue = queueRef.current;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [household, setHousehold] = useState<Household>(FALLBACK_HOUSEHOLD);
  const [members, setMembers] = useState<Member[]>([]);
  const [activeMemberId, setActiveMemberIdState] = useState<string | null>(null);
  const [serverTransactions, setServerTransactions] = useState<
    BudgetTransaction[]
  >([]);
  const [queuedMutations, setQueuedMutations] = useState<QueuedMutation[]>([]);
  const fetchSeqRef = useRef(0);

  const fetchLatestTransactions = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    const txs = await repo.listTransactions();
    if (seq === fetchSeqRef.current) {
      setServerTransactions(txs);
    }
  }, [repo]);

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
      if (isRefresh) setRefreshing(true);
      try {
        const seq = ++fetchSeqRef.current;
        const [hh, mems, txs, savedMemberId, qItems] = await Promise.all([
          repo.getHousehold(),
          repo.listMembers(),
          repo.listTransactions(),
          AsyncStorage.getItem(ACTIVE_MEMBER_STORAGE_KEY),
          queue.load(),
        ]);
        setHousehold(hh);
        setMembers(mems);
        if (seq === fetchSeqRef.current) {
          setServerTransactions(txs);
        }
        setQueuedMutations(qItems);
        setError(null);

        const validSaved = mems.find((m) => m.id === savedMemberId);
        setActiveMemberIdState((prev) => {
          if (prev && mems.some((m) => m.id === prev)) return prev;
          return validSaved?.id ?? mems[0]?.id ?? null;
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load budget data",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [repo, queue],
  );

  const handleConflicts = useCallback((conflicts: ConflictReport[]) => {
    if (conflicts.length === 0) return;
    setConflictNotice(
      conflicts[0]?.message ??
        "Another household member updated an item. Reloaded latest state.",
    );
  }, []);

  const flushOfflineQueue = useCallback(async () => {
    const summary = await queue.flush(async (item) => {
      await executeCommand(item.command);
    });
    setQueuedMutations(queue.getItems());
    handleConflicts(summary.conflicts);
    if (summary.succeeded > 0 || summary.conflicts.length > 0) {
      await fetchLatestTransactions();
    }
  }, [queue, executeCommand, handleConflicts, fetchLatestTransactions]);

  useEffect(() => {
    void loadAll(false);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = repo.subscribe(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void fetchLatestTransactions().catch(() => undefined);
      }, 300);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [loadAll, repo, fetchLatestTransactions]);

  const setActiveMemberId = useCallback(async (id: string) => {
    setActiveMemberIdState(id);
    await AsyncStorage.setItem(ACTIVE_MEMBER_STORAGE_KEY, id);
  }, []);

  const runResilientMutation = useCallback(
    async (command: MutationCommand) => {
      try {
        await executeCommand(command);
        await fetchLatestTransactions();
      } catch (err) {
        if (err instanceof OptimisticConcurrencyError) {
          setConflictNotice(err.message);
          await fetchLatestTransactions();
          throw err;
        }
        if (isLikelyNetworkError(err)) {
          await queue.enqueue(command);
          setQueuedMutations(queue.getItems());
          return;
        }
        throw err;
      }
    },
    [executeCommand, queue, fetchLatestTransactions],
  );

  const activeMember = useMemo(
    () => members.find((m) => m.id === activeMemberId) ?? members[0] ?? null,
    [members, activeMemberId],
  );

  const createManual = useCallback(
    async (values: SaveValues) => {
      if (!activeMember) {
        throw new Error("Select an active household member in Settings first.");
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
    [activeMember, household.id, runResilientMutation],
  );

  const approveInbox = useCallback(
    async (tx: BudgetTransaction, values: SaveValues) => {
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
    [runResilientMutation],
  );

  const dismissInbox = useCallback(
    async (tx: BudgetTransaction) => {
      await runResilientMutation({
        kind: "dismiss_inbox",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [runResilientMutation],
  );

  const editLogged = useCallback(
    async (tx: BudgetTransaction, values: SaveValues) => {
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
    [runResilientMutation],
  );

  const deleteTransaction = useCallback(
    async (tx: BudgetTransaction) => {
      await runResilientMutation({
        kind: "delete_tx",
        payload: {
          transactionId: tx.id,
          expectedVersion: tx.version,
          idempotencyKey: generateUuid(),
        },
      });
    },
    [runResilientMutation],
  );

  const setCategoryBudget = useCallback(
    async (memberId: string, categoryType: string, budgetCents: number) => {
      const updated = await repo.setCategoryBudget({
        memberId,
        categoryType,
        budgetCents,
      });
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m)),
      );
    },
    [repo],
  );

  const retrySync = useCallback(
    async (transactionId: string) => {
      await repo.retrySync(transactionId);
      await fetchLatestTransactions();
    },
    [repo, fetchLatestTransactions],
  );

  const simulateApplePayTap = useMemo(() => {
    if (!repo.simulateApplePayTap || !activeMember) return null;
    const simFn = repo.simulateApplePayTap.bind(repo);
    const memberId = activeMember.id;
    return async () => {
      await simFn(memberId);
      await fetchLatestTransactions();
    };
  }, [repo, activeMember, fetchLatestTransactions]);

  const transactions = useMemo(
    () => applyQueuedMutationsOverlay(serverTransactions, queuedMutations),
    [serverTransactions, queuedMutations],
  );

  const inboxCount = useMemo(
    () => transactions.filter((t) => t.status === "inbox").length,
    [transactions],
  );

  const value = useMemo<BudgetContextValue>(
    () => ({
      mode: repo.mode,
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
      inboxCount,
      queuedMutations,
      refresh: async () => {
        await flushOfflineQueue();
        await loadAll(true);
      },
      flushOfflineQueue,
      createManual,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      retrySync,
      simulateApplePayTap,
    }),
    [
      repo.mode,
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
      inboxCount,
      queuedMutations,
      flushOfflineQueue,
      loadAll,
      createManual,
      approveInbox,
      dismissInbox,
      editLogged,
      deleteTransaction,
      setCategoryBudget,
      retrySync,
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
