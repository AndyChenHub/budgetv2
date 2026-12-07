import { Ionicons } from "@expo/vector-icons";
import { formatCents, type BudgetTransaction } from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  TransactionEditorModal,
  type EditorMode,
} from "../../components/TransactionEditorModal";
import { useBudget } from "../../context/BudgetContext";
import { COLORS, RADIUS, SPACING } from "../../theme";

export default function InboxScreen() {
  const {
    mode,
    loading,
    refreshing,
    error,
    conflictNotice,
    clearConflictNotice,
    household,
    members,
    activeMember,
    transactions,
    queuedMutations,
    refresh,
    createManual,
    approveInbox,
    dismissInbox,
    simulateApplePayTap,
  } = useBudget();

  const [scope, setScope] = useState<"all" | "mine">("all");
  const [editorVisible, setEditorVisible] = useState(false);
  const [editorMode, setEditorMode] = useState<EditorMode>("approve");
  const [selectedTx, setSelectedTx] = useState<BudgetTransaction | null>(null);

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  const inboxItems = useMemo(() => {
    const base = transactions.filter((t) => t.status === "inbox");
    if (scope === "mine" && activeMember) {
      return base.filter((t) => t.memberId === activeMember.id);
    }
    return base;
  }, [transactions, scope, activeMember]);

  const pendingTotalCents = useMemo(
    () => inboxItems.reduce((acc, t) => acc + t.amountCents, 0),
    [inboxItems],
  );

  function openApprove(tx: BudgetTransaction) {
    setSelectedTx(tx);
    setEditorMode("approve");
    setEditorVisible(true);
  }

  function openQuickAdd() {
    setSelectedTx(null);
    setEditorMode("create");
    setEditorVisible(true);
  }

  async function handleSimulateTap() {
    if (!simulateApplePayTap) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    await simulateApplePayTap();
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>
            {household.name} {mode === "demo" ? "· Demo" : ""}
          </Text>
          <Text style={styles.title}>Inbox</Text>
        </View>
        <Pressable
          onPress={openQuickAdd}
          style={styles.addBtn}
          accessibilityRole="button"
          accessibilityLabel="Quick add expense"
        >
          <Ionicons name="add" size={20} color={COLORS.white} />
          <Text style={styles.addBtnText}>Add</Text>
        </Pressable>
      </View>

      {conflictNotice ? (
        <Pressable onPress={clearConflictNotice} style={styles.conflictBanner}>
          <Ionicons name="alert-circle" size={18} color={COLORS.warning} />
          <Text style={styles.conflictText}>{conflictNotice}</Text>
          <Ionicons name="close" size={16} color={COLORS.warning} />
        </Pressable>
      ) : null}

      {queuedMutations.length > 0 ? (
        <View style={styles.queueBanner}>
          <Ionicons name="cloud-offline-outline" size={16} color={COLORS.info} />
          <Text style={styles.queueText}>
            {queuedMutations.length} offline change
            {queuedMutations.length === 1 ? "" : "s"} queued — pull to sync
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.controls}>
        <View style={styles.segmented}>
          <Pressable
            onPress={() => setScope("all")}
            style={[styles.segBtn, scope === "all" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: scope === "all" }}
          >
            <Text style={[styles.segText, scope === "all" && styles.segTextActive]}>
              Everyone
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setScope("mine")}
            style={[styles.segBtn, scope === "mine" && styles.segBtnActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: scope === "mine" }}
          >
            <Text style={[styles.segText, scope === "mine" && styles.segTextActive]}>
              {activeMember ? activeMember.displayName : "Mine"}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.pendingMeta}>
          {inboxItems.length} to sort ·{" "}
          {formatCents(pendingTotalCents, household.currencyCode)}
        </Text>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <FlatList
          data={inboxItems}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refresh()}
              tintColor={COLORS.primary}
            />
          }
          ListHeaderComponent={
            simulateApplePayTap ? (
              <Pressable
                onPress={() => void handleSimulateTap()}
                style={styles.simCard}
                accessibilityRole="button"
              >
                <View style={styles.simLeft}>
                  <Ionicons name="wallet-outline" size={18} color={COLORS.primary} />
                  <Text style={styles.simText}>Simulate Apple Pay NFC Tap</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
              </Pressable>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Ionicons
                  name="checkmark-done-outline"
                  size={28}
                  color={COLORS.primary}
                />
              </View>
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={styles.emptyBody}>
                New Apple Pay taps from iOS Shortcuts land here for quick sorting
                before syncing to the "{household.sheetConfig.tabName}" sheet.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const payer = memberMap.get(item.memberId);
            return (
              <Pressable
                onPress={() => openApprove(item)}
                style={styles.card}
                accessibilityRole="button"
                accessibilityLabel={`Sort ${item.description} ${formatCents(item.amountCents, household.currencyCode)}`}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleRow}>
                    <View
                      style={[
                        styles.avatarDot,
                        { backgroundColor: payer?.avatarColor ?? COLORS.inkMuted },
                      ]}
                    />
                    <Text style={styles.merchant} numberOfLines={1}>
                      {item.description}
                    </Text>
                  </View>
                  <Text style={styles.amount}>
                    {formatCents(item.amountCents, household.currencyCode)}
                  </Text>
                </View>

                <View style={styles.cardBottom}>
                  <Text style={styles.cardSub} numberOfLines={1}>
                    {payer?.displayName ?? "Member"} · {item.txDate}
                    {item.cardLabel ? ` · ${item.cardLabel}` : ""}
                  </Text>
                  <View style={styles.sortPill}>
                    <Text style={styles.sortPillText}>Sort</Text>
                    <Ionicons
                      name="arrow-forward"
                      size={12}
                      color={COLORS.primaryText}
                    />
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <TransactionEditorModal
        visible={editorVisible}
        mode={editorMode}
        transaction={selectedTx}
        categories={household.categories}
        currencyCode={household.currencyCode}
        onClose={() => setEditorVisible(false)}
        onSubmit={async (values) => {
          if (editorMode === "approve" && selectedTx) {
            await approveInbox(selectedTx, values);
          } else {
            await createManual(values);
          }
          await Haptics.notificationAsync(
            Haptics.NotificationFeedbackType.Success,
          ).catch(() => undefined);
        }}
        onDismissInbox={async (tx) => {
          await dismissInbox(tx);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.md,
  },
  eyebrow: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 30,
    fontWeight: "800",
    color: COLORS.ink,
    letterSpacing: -0.5,
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    gap: 4,
    minHeight: 40,
  },
  addBtnText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: "700",
  },
  conflictBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  conflictText: {
    flex: 1,
    color: COLORS.warning,
    fontSize: 13,
    fontWeight: "600",
  },
  queueBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.infoSoft,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.md,
  },
  queueText: {
    color: COLORS.info,
    fontSize: 12,
    fontWeight: "600",
  },
  errorBanner: {
    backgroundColor: COLORS.dangerSoft,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 13,
    fontWeight: "500",
  },
  controls: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    gap: SPACING.sm,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: RADIUS.sm + 2,
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  segText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkMuted,
  },
  segTextActive: {
    color: COLORS.ink,
  },
  pendingMeta: {
    fontSize: 13,
    color: COLORS.inkSecondary,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: 32,
    gap: SPACING.md,
  },
  simCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    marginBottom: SPACING.xs,
  },
  simLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  simText: {
    color: COLORS.primaryText,
    fontSize: 14,
    fontWeight: "700",
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.sm,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.md,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    flex: 1,
  },
  avatarDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  merchant: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    flex: 1,
  },
  amount: {
    fontSize: 17,
    fontWeight: "800",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  cardBottom: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  cardSub: {
    fontSize: 13,
    color: COLORS.inkMuted,
    flex: 1,
    fontVariant: ["tabular-nums"],
  },
  sortPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  sortPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  empty: {
    alignItems: "center",
    paddingVertical: 64,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.xs,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: COLORS.ink,
  },
  emptyBody: {
    fontSize: 14,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 20,
  },
});
