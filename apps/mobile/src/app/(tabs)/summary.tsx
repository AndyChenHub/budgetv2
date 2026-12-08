import { Ionicons } from "@expo/vector-icons";
import {
  centsToDecimalNumber,
  formatCents,
  parseCurrencyToCents,
} from "@budget-app/shared";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MonthStrip } from "../../components/MonthStrip";
import { MonthlyTrendChart } from "../../components/MonthlyTrendChart";
import { useBudget } from "../../context/BudgetContext";
import { formatCategoryLabel, getCategoryVisual } from "../../lib/categories";
import { getCurrentMonthKey } from "../../lib/id";
import {
  buildContinuousMonthRange,
  computeMonthOverMonthDelta,
  computeMonthlySummary,
  computeMonthlyTrend,
  formatMonthShortLabel,
  getAvailableMonths,
} from "../../lib/summary";
import {
  countAllUnsorted,
  countUnsortedForMember,
} from "../../lib/transactions";
import {
  COLORS,
  RADIUS,
  SHADOWS,
  SPACING,
  splitFormattedCurrency,
} from "../../theme";

export default function SummaryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string }>();
  const {
    mode,
    household,
    members,
    activeMember,
    transactions,
    myUnsortedCount,
    refreshing,
    refresh,
    pullingSheets,
    pullFromSheets,
    reopenTriageDeck,
    setCategoryBudget,
  } = useBudget();

  const currentMonth = getCurrentMonthKey();
  const dataMonths = useMemo(
    () => getAvailableMonths(transactions, currentMonth),
    [transactions, currentMonth],
  );
  const monthRange = useMemo(
    () => buildContinuousMonthRange(dataMonths, currentMonth),
    [dataMonths, currentMonth],
  );
  const months = monthRange.monthsDesc;
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [memberScope, setMemberScope] = useState<string>("all");
  const [editingCategory, setEditingCategory] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState("");
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(
    null,
  );
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const requested = typeof params.month === "string" ? params.month : "";
    if (requested && months.includes(requested)) {
      setSelectedMonth(requested);
    }
  }, [params.month, months]);

  useEffect(() => {
    setEditingCategory(null);
  }, [activeMember?.id, memberScope]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  function showToast(text: string, tone: "ok" | "err" = "ok") {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }

  const effectiveMonth = months.includes(selectedMonth)
    ? selectedMonth
    : currentMonth;
  const monthIdx = Math.max(0, months.indexOf(effectiveMonth));
  const prevMonthKey = months[monthIdx + 1] ?? null;

  const scopedMember =
    memberScope === "all"
      ? null
      : members.find((m) => m.id === memberScope) ?? null;

  const summary = useMemo(
    () =>
      computeMonthlySummary(transactions, members, effectiveMonth, {
        categories: household.categories,
        memberId: scopedMember?.id ?? null,
      }),
    [transactions, members, effectiveMonth, household.categories, scopedMember],
  );

  const prevSummary = useMemo(
    () =>
      prevMonthKey
        ? computeMonthlySummary(transactions, members, prevMonthKey, {
            categories: household.categories,
            memberId: scopedMember?.id ?? null,
          })
        : null,
    [transactions, members, prevMonthKey, household.categories, scopedMember],
  );

  const momDelta = useMemo(
    () =>
      prevSummary
        ? computeMonthOverMonthDelta(summary.totalCents, prevSummary.totalCents)
        : null,
    [summary.totalCents, prevSummary],
  );

  const trendPoints = useMemo(
    () =>
      computeMonthlyTrend(transactions, members, dataMonths, {
        memberId: scopedMember?.id ?? null,
        maxMonths: 12,
      }),
    [transactions, members, dataMonths, scopedMember],
  );

  const scopedUnsortedCount = useMemo(
    () =>
      scopedMember
        ? countUnsortedForMember(transactions, scopedMember.id)
        : countAllUnsorted(transactions),
    [transactions, scopedMember],
  );

  const positiveSpendCategories = useMemo(
    () => summary.byCategory.filter((r) => r.totalCents > 0),
    [summary.byCategory],
  );
  const positiveSpendSum = useMemo(
    () => positiveSpendCategories.reduce((s, r) => s + r.totalCents, 0),
    [positiveSpendCategories],
  );

  const canEditBudget =
    activeMember !== null &&
    (scopedMember === null || scopedMember.id === activeMember.id);
  const budgetEditTarget = canEditBudget ? activeMember : null;

  function openBudgetEditor(category: string) {
    if (!budgetEditTarget) return;
    const currentCents = budgetEditTarget.categoryBudgets?.[category] ?? 0;
    setEditingCategory(category);
    setBudgetInput(
      currentCents > 0 ? centsToDecimalNumber(currentCents).toFixed(2) : "0",
    );
    setBudgetError(null);
  }

  async function saveBudget() {
    if (!budgetEditTarget || !editingCategory) return;
    setBudgetError(null);
    const trimmed = budgetInput.trim();
    let cents = 0;
    if (
      trimmed !== "" &&
      trimmed !== "0" &&
      trimmed !== "0.00" &&
      trimmed !== "$0"
    ) {
      try {
        cents = parseCurrencyToCents(trimmed);
      } catch (err) {
        setBudgetError(
          err instanceof Error
            ? err.message
            : "Enter 0 or a valid positive amount.",
        );
        return;
      }
    }
    setSavingBudget(true);
    try {
      await setCategoryBudget(budgetEditTarget.id, editingCategory, cents);
      setEditingCategory(null);
      showToast(
        `Saved ${formatCategoryLabel(editingCategory)} cap`,
      );
    } catch (err) {
      setBudgetError(
        err instanceof Error ? err.message : "Failed to save budget cap.",
      );
    } finally {
      setSavingBudget(false);
    }
  }

  async function handlePullSheets() {
    if (pullingSheets) return;
    try {
      const res = await pullFromSheets();
      await Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => undefined);
      const changed = res.inserted + res.restored + res.removed;
      showToast(
        changed > 0
          ? `Synced ${res.months.length} month(s) · ${res.inserted + res.restored} imported`
          : `All ${res.tabsScanned} Sheet tab(s) already up to date`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not pull from Google Sheets.",
        "err",
      );
    }
  }

  const hasAnyBudget = summary.totalBudgetCents > 0;
  const overallOver = hasAnyBudget && summary.leftToSpendCents < 0;
  const overallPct = hasAnyBudget
    ? Math.max(
        0,
        Math.round((summary.totalCents / summary.totalBudgetCents) * 100),
      )
    : 0;
  const overallFillColor = overallOver ? COLORS.dangerMark : COLORS.tint;

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.topHeader}>
        <View style={styles.titleCluster}>
          <Text style={styles.title}>Summary</Text>
          {mode === "demo" ? (
            <View style={styles.demoTag}>
              <Text style={styles.demoTagText}>Demo</Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={() => void handlePullSheets()}
          disabled={pullingSheets}
          hitSlop={4}
          style={({ pressed }) => [
            styles.syncPill,
            pressed && styles.syncPillPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Pull historical data from Google Sheets"
        >
          {pullingSheets ? (
            <ActivityIndicator size="small" color={COLORS.primary} />
          ) : (
            <Ionicons
              name="cloud-download-outline"
              size={15}
              color={COLORS.primaryText}
            />
          )}
          <Text style={styles.syncPillText}>
            {pullingSheets ? "Syncing…" : "Pull sheets"}
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={COLORS.primary}
          />
        }
      >

        {toast ? (
          <View
            style={[
              styles.toast,
              toast.tone === "err" ? styles.toastErr : styles.toastOk,
            ]}
            accessibilityRole="alert"
          >
            <Ionicons
              name={toast.tone === "err" ? "alert-circle" : "checkmark-circle"}
              size={15}
              color={toast.tone === "err" ? COLORS.danger : COLORS.primary}
            />
            <Text
              style={[
                styles.toastText,
                toast.tone === "err" ? styles.toastTextErr : styles.toastTextOk,
              ]}
            >
              {toast.text}
            </Text>
          </View>
        ) : null}

        <MonthStrip
          months={months}
          dataMonths={dataMonths}
          currentMonth={currentMonth}
          selectedMonth={effectiveMonth}
          onSelect={setSelectedMonth}
          horizontalPadding={0}
        />

        <View style={styles.segmented} accessibilityRole="tablist">
          <Pressable
            onPress={() => setMemberScope("all")}
            hitSlop={{ top: 3, bottom: 3 }}
            style={[
              styles.segBtn,
              memberScope === "all" && styles.segBtnActive,
            ]}
            accessibilityRole="tab"
            aria-selected={memberScope === "all"}
            accessibilityState={{ selected: memberScope === "all" }}
          >
            <Text
              style={[
                styles.segText,
                memberScope === "all" && styles.segTextActive,
              ]}
            >
              Everyone
            </Text>
          </Pressable>
          {members.map((m) => {
            const active = memberScope === m.id;
            return (
              <Pressable
                key={m.id}
                onPress={() => setMemberScope(m.id)}
                hitSlop={{ top: 3, bottom: 3 }}
                style={[styles.segBtn, active && styles.segBtnActive]}
                accessibilityRole="tab"
                aria-selected={active}
                accessibilityState={{ selected: active }}
              >
                <View style={styles.segInner}>
                  <View
                    style={[styles.segDot, { backgroundColor: m.avatarColor }]}
                  />
                  <Text
                    style={[styles.segText, active && styles.segTextActive]}
                  >
                    {m.displayName}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {myUnsortedCount > 0 ? (
          <Pressable
            onPress={() => {
              reopenTriageDeck();
              router.push("/(tabs)");
            }}
            style={styles.pendingBanner}
            accessibilityRole="button"
          >
            <View style={styles.pendingLeft}>
              <View style={styles.pendingDot} />
              <Text style={styles.pendingText}>
                Your {myUnsortedCount} pending transaction
                {myUnsortedCount === 1 ? "" : "s"} to sort
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={15}
              color={COLORS.primaryText}
            />
          </Pressable>
        ) : null}

        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <Text style={styles.heroLabel}>
              {scopedMember ? `${scopedMember.displayName}'s Spend` : "Household Spend"}
            </Text>
            {momDelta && prevMonthKey ? (
              <View
                style={[
                  styles.deltaPill,
                  momDelta.direction === "down"
                    ? styles.deltaDown
                    : momDelta.direction === "up"
                      ? styles.deltaUp
                      : styles.deltaFlat,
                ]}
              >
                <Ionicons
                  name={
                    momDelta.direction === "down"
                      ? "trending-down"
                      : momDelta.direction === "up"
                        ? "trending-up"
                        : "remove"
                  }
                  size={12}
                  color={
                    momDelta.direction === "down"
                      ? COLORS.success
                      : momDelta.direction === "up"
                        ? COLORS.danger
                        : COLORS.inkSecondary
                  }
                />
                <Text
                  style={[
                    styles.deltaText,
                    momDelta.direction === "down"
                      ? styles.heroUnder
                      : momDelta.direction === "up"
                        ? styles.heroOver
                        : styles.deltaFlatText,
                  ]}
                >
                  {momDelta.direction === "flat"
                    ? `Same vs ${formatMonthShortLabel(prevMonthKey)}`
                    : `${momDelta.percentChange}% vs ${formatMonthShortLabel(prevMonthKey)}`}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.heroValue}>
            {(() => {
              const parts = splitFormattedCurrency(
                formatCents(summary.totalCents, household.currencyCode),
              );
              return (
                <>
                  {parts.whole}
                  {parts.cents ? (
                    <Text style={styles.heroCents}>{parts.cents}</Text>
                  ) : null}
                </>
              );
            })()}
          </Text>
          <Text style={styles.heroSub}>
            {summary.transactionCount} transaction
            {summary.transactionCount === 1 ? "" : "s"}
            {summary.refundTotalCents < 0
              ? `, includes ${formatCents(Math.abs(summary.refundTotalCents), household.currencyCode)} refunded`
              : ""}
            {scopedUnsortedCount > 0 ? `, ${scopedUnsortedCount} pending` : ""}
          </Text>

          {hasAnyBudget ? (
            <>
              <View style={styles.heroTrack}>
                <View
                  style={[
                    styles.heroFill,
                    {
                      width: `${Math.min(
                        Math.max(overallPct, summary.totalCents > 0 ? 2 : 0),
                        100,
                      )}%`,
                      backgroundColor: overallFillColor,
                    },
                  ]}
                />
              </View>

              <View style={styles.heroStatsRow}>
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>Budget</Text>
                  <Text style={styles.heroStatValue}>
                    {formatCents(
                      summary.totalBudgetCents,
                      household.currencyCode,
                    )}
                  </Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>Used</Text>
                  <Text style={styles.heroStatValue}>{overallPct}%</Text>
                </View>
                <View style={styles.heroStatDivider} />
                <View style={styles.heroStat}>
                  <Text style={styles.heroStatLabel}>
                    {overallOver ? "Over" : "Left"}
                  </Text>
                  <Text
                    style={[
                      styles.heroStatValue,
                      overallOver ? styles.heroOver : styles.heroUnder,
                    ]}
                  >
                    {formatCents(
                      Math.abs(summary.leftToSpendCents),
                      household.currencyCode,
                    )}
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>

        {trendPoints.length > 1 ? (
          <MonthlyTrendChart
            points={trendPoints}
            selectedMonth={effectiveMonth}
            onSelectMonth={setSelectedMonth}
          />
        ) : (
          <Pressable
            onPress={() => void handlePullSheets()}
            disabled={pullingSheets}
            style={styles.historyPrompt}
            accessibilityRole="button"
          >
            <View style={styles.historyPromptIcon}>
              <Ionicons
                name="bar-chart-outline"
                size={20}
                color={COLORS.primary}
              />
            </View>
            <View style={styles.historyPromptBody}>
              <Text style={styles.historyPromptTitle}>
                Unlock historical month trends
              </Text>
              <Text style={styles.historyPromptSub}>
                Pull past tabs from Google Sheets to compare spending across all
                months.
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={COLORS.inkMuted}
            />
          </Pressable>
        )}

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Category Breakdown</Text>
            <Text style={styles.sectionHint}>
              {canEditBudget
                ? scopedMember
                  ? "Tap to edit cap"
                  : `Tap for ${activeMember.displayName}'s cap`
                : scopedMember
                  ? "View only"
                  : ""}
            </Text>
          </View>

          {positiveSpendSum > 0 ? (
            <View style={styles.mixBar}>
              {positiveSpendCategories.map((row) => {
                const vis = getCategoryVisual(row.category);
                const share = (row.totalCents / positiveSpendSum) * 100;
                return (
                  <View
                    key={row.category}
                    style={[
                      styles.mixSeg,
                      { flexGrow: Math.max(share, 1), backgroundColor: vis.color },
                    ]}
                  />
                );
              })}
            </View>
          ) : null}

          <View style={styles.catList}>
            {summary.byCategory.map((row, idx) => {
              const vis = getCategoryVisual(row.category);
              const barWidth =
                row.budgetPercent !== null
                  ? Math.min(row.budgetPercent, 100)
                  : row.percent;
              const showBar = barWidth > 0;
              const barColor = row.isOverBudget
                ? COLORS.danger
                : row.budgetPercent !== null && row.budgetPercent >= 85
                  ? COLORS.warning
                  : vis.color;
              const isLast = idx === summary.byCategory.length - 1;

              return (
                <Pressable
                  key={row.category}
                  onPress={
                    canEditBudget
                      ? () => openBudgetEditor(row.category)
                      : undefined
                  }
                  disabled={!canEditBudget}
                  style={({ pressed }) => [
                    styles.catRow,
                    !isLast && styles.catRowBorder,
                    pressed && canEditBudget && styles.catRowPressed,
                  ]}
                  accessibilityRole={canEditBudget ? "button" : undefined}
                  accessibilityLabel={
                    canEditBudget
                      ? `Edit ${vis.label} monthly budget`
                      : `${vis.label} monthly budget`
                  }
                >
                  <View style={[styles.catIcon, { backgroundColor: vis.bg }]}>
                    <Ionicons name={vis.icon} size={17} color={vis.color} />
                  </View>
                  <View style={styles.catMain}>
                    <View style={styles.barTop}>
                      <Text style={styles.barName} numberOfLines={1}>
                        {vis.label}{" "}
                        {row.count > 0 ? (
                          <Text style={styles.barCount}>· {row.count}</Text>
                        ) : null}
                      </Text>
                      <Text style={styles.barAmount}>
                        {formatCents(row.totalCents, household.currencyCode)}
                        {row.budgetCents > 0 ? (
                          <Text style={styles.barBudgetCap}>
                            {" "}
                            /{" "}
                            {formatCents(
                              row.budgetCents,
                              household.currencyCode,
                            )}
                          </Text>
                        ) : null}
                      </Text>
                    </View>
                    <View style={styles.track}>
                      {showBar ? (
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${Math.max(barWidth, 2)}%`,
                              backgroundColor: barColor,
                            },
                          ]}
                        />
                      ) : null}
                    </View>
                    <View style={styles.catFoot}>
                      <Text style={styles.catFootMuted}>
                        {row.budgetCents > 0
                          ? `${row.budgetPercent ?? 0}% of cap`
                          : row.totalCents > 0
                            ? `${row.percent}% of spend`
                            : "No cap set"}
                      </Text>
                      {row.budgetCents > 0 || row.totalCents < 0 ? (
                        <Text
                          style={[
                            styles.catLeft,
                            row.isOverBudget
                              ? styles.catLeftOver
                              : row.budgetCents > 0 && row.leftToSpendCents >= 0
                                ? styles.catLeftOk
                                : styles.catFootMuted,
                          ]}
                        >
                          {row.budgetCents > 0
                            ? row.leftToSpendCents >= 0
                              ? `${formatCents(row.leftToSpendCents, household.currencyCode)} left`
                              : `Over ${formatCents(Math.abs(row.leftToSpendCents), household.currencyCode)}`
                            : "Net credit"}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {memberScope === "all" ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Household Split</Text>
              <Text style={styles.sectionHint}>Tap member to focus</Text>
            </View>
            {summary.byMember.length === 0 ? (
              <Text style={styles.emptyText}>No member activity yet.</Text>
            ) : (
              summary.byMember.map((row) => {
                const over =
                  row.budgetCents > 0 && row.totalCents > row.budgetCents;
                const fillPct =
                  row.budgetCents > 0
                    ? Math.round((row.totalCents / row.budgetCents) * 100)
                    : row.percent;
                return (
                  <Pressable
                    key={row.memberId}
                    onPress={() => setMemberScope(row.memberId)}
                    style={({ pressed }) => [
                      styles.memberRow,
                      pressed && styles.catRowPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Filter summary to ${row.displayName}`}
                  >
                    <View
                      style={[
                        styles.memberAvatar,
                        { backgroundColor: row.avatarColor },
                      ]}
                    >
                      <Text style={styles.memberAvatarText}>
                        {row.displayName.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.catMain}>
                      <View style={styles.barTop}>
                        <Text style={styles.barName}>
                          {row.displayName}{" "}
                          <Text style={styles.barCount}>
                            {row.sheetCode ? `${row.sheetCode} · ` : ""}
                            {row.count}
                          </Text>
                        </Text>
                        <Text style={styles.barAmount}>
                          {formatCents(row.totalCents, household.currencyCode)}
                          {row.budgetCents > 0 ? (
                            <Text style={styles.barBudgetCap}>
                              {" "}
                              /{" "}
                              {formatCents(
                                row.budgetCents,
                                household.currencyCode,
                              )}
                            </Text>
                          ) : (
                            <Text style={styles.barBudgetCap}>
                              {" "}
                              · {row.percent}%
                            </Text>
                          )}
                        </Text>
                      </View>
                      <View style={styles.track}>
                        <View
                          style={[
                            styles.fill,
                            {
                              width: `${Math.min(
                                Math.max(fillPct, row.totalCents > 0 ? 2 : 0),
                                100,
                              )}%`,
                              backgroundColor: over
                                ? COLORS.danger
                                : row.avatarColor,
                            },
                          ]}
                        />
                      </View>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={COLORS.inkSubtle}
                    />
                  </Pressable>
                );
              })
            )}
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={editingCategory !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingCategory(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {budgetEditTarget?.displayName} ·{" "}
              {formatCategoryLabel(editingCategory)}
            </Text>
            <Text style={styles.modalSub}>
              Monthly budget cap ({household.currencyCode}). Enter 0 for no cap.
            </Text>
            {budgetError ? (
              <Text style={styles.modalError} accessibilityRole="alert">
                {budgetError}
              </Text>
            ) : null}
            <TextInput
              value={budgetInput}
              onChangeText={setBudgetInput}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={COLORS.inkMuted}
              style={styles.modalInput}
              autoFocus
              accessibilityLabel={`Monthly budget cap in ${household.currencyCode}`}
            />
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setEditingCategory(null)}
                style={styles.modalCancelBtn}
                accessibilityRole="button"
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => void saveBudget()}
                disabled={savingBudget}
                style={styles.modalSaveBtn}
                accessibilityRole="button"
              >
                <Text style={styles.modalSaveText}>
                  {savingBudget ? "Saving…" : "Save"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingTop: 2,
    gap: SPACING.md,
    paddingBottom: 36,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  topHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs + 2,
    paddingBottom: SPACING.xs,
    gap: SPACING.md,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
    minHeight: 48,
  },
  titleCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  title: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
  },
  demoTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.border,
  },
  demoTagText: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  syncPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.surface,
    paddingHorizontal: 13,
    minHeight: 36,
    borderRadius: RADIUS.pill,
    ...SHADOWS.pill,
  },
  syncPillPressed: { backgroundColor: COLORS.surfaceSubtle },
  syncPillText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
  },
  toastOk: {
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
  },
  toastErr: { backgroundColor: COLORS.dangerSoft },
  toastText: { flex: 1, fontSize: 12, fontWeight: "700" },
  toastTextOk: { color: COLORS.primaryText },
  toastTextErr: { color: COLORS.danger },
  segmented: {
    flexDirection: "row",
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    minHeight: 38,
    paddingVertical: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: RADIUS.sm,
  },
  segBtnActive: {
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  segInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  segDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  segText: { fontSize: 13, fontWeight: "600", color: COLORS.inkMuted },
  segTextActive: { color: COLORS.ink, fontWeight: "700" },
  pendingBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.surface,
    paddingHorizontal: 15,
    paddingVertical: 12,
    minHeight: 46,
    borderRadius: RADIUS.lg,
    gap: SPACING.sm,
    ...SHADOWS.card,
  },
  pendingLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    flex: 1,
  },
  pendingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.tint,
  },
  pendingText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkPrimary,
    flex: 1,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    padding: SPACING.xl,
    gap: 6,
    ...SHADOWS.card,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    flexWrap: "wrap",
  },
  heroLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  deltaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  deltaDown: { backgroundColor: COLORS.successSoft },
  deltaUp: { backgroundColor: COLORS.dangerSoft },
  deltaFlat: { backgroundColor: COLORS.surfaceSubtle },
  deltaText: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  deltaFlatText: { color: COLORS.inkSecondary },
  heroValue: {
    fontSize: 40,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -1.4,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  heroCents: {
    fontSize: 24,
    fontWeight: "500",
    color: COLORS.inkMuted,
    letterSpacing: -0.4,
  },
  heroSub: { fontSize: 13, color: COLORS.inkMuted },
  heroTrack: {
    height: 7,
    borderRadius: 3.5,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
    marginTop: SPACING.md,
  },
  heroFill: {
    height: 7,
    borderRadius: 3.5,
  },
  heroStatsRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  heroStat: { flex: 1, gap: 2 },
  heroStatDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
    backgroundColor: COLORS.divider,
    marginHorizontal: SPACING.sm,
  },
  heroStatLabel: {
    fontSize: 12,
    fontWeight: "400",
    color: COLORS.inkMuted,
  },
  heroStatValue: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.inkPrimary,
    fontVariant: ["tabular-nums"],
  },
  heroUnder: { color: COLORS.success },
  heroOver: { color: COLORS.danger },
  historyPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    ...SHADOWS.card,
  },
  historyPromptIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  historyPromptBody: { flex: 1, gap: 2 },
  historyPromptTitle: { fontSize: 14, fontWeight: "700", color: COLORS.ink },
  historyPromptSub: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 17 },
  section: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  sectionHint: {
    fontSize: 11,
    color: COLORS.inkMuted,
    fontWeight: "600",
    textAlign: "right",
  },
  mixBar: {
    flexDirection: "row",
    height: 9,
    borderRadius: 4.5,
    overflow: "hidden",
    gap: 2,
    backgroundColor: COLORS.surfaceSubtle,
  },
  mixSeg: {
    height: 9,
    borderRadius: 2,
  },
  catList: {
    marginTop: 2,
  },
  emptyText: { fontSize: 14, color: COLORS.inkMuted },
  catRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 11,
  },
  catRowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.divider,
  },
  catRowPressed: {
    opacity: 0.7,
  },
  catIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  catMain: {
    flex: 1,
    gap: 5,
  },
  barTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  barName: { fontSize: 14, fontWeight: "700", color: COLORS.ink, flex: 1 },
  barCount: { color: COLORS.inkMuted, fontWeight: "500", fontSize: 12 },
  barAmount: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.ink,
    fontVariant: ["tabular-nums"],
  },
  barBudgetCap: {
    fontWeight: "500",
    color: COLORS.inkMuted,
  },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.surfaceSubtle,
    overflow: "hidden",
  },
  fill: {
    height: 6,
    borderRadius: 3,
  },
  catFoot: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catFootMuted: { fontSize: 11, color: COLORS.inkMuted },
  catLeft: { fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  catLeftOk: { color: COLORS.success },
  catLeftOver: { color: COLORS.danger },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.md,
    paddingVertical: 6,
  },
  memberAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  memberAvatarText: {
    color: COLORS.white,
    fontSize: 14,
    fontWeight: "800",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: COLORS.scrim,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.xl,
    gap: SPACING.md,
    ...SHADOWS.elevated,
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: COLORS.ink },
  modalSub: { fontSize: 13, color: COLORS.inkSecondary },
  modalError: { fontSize: 13, color: COLORS.danger, fontWeight: "600" },
  modalInput: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 24,
    fontWeight: "700",
    color: COLORS.ink,
    backgroundColor: COLORS.surfaceMuted,
    fontVariant: ["tabular-nums"],
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: SPACING.sm,
  },
  modalCancelBtn: {
    paddingHorizontal: 16,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: RADIUS.md,
  },
  modalCancelText: {
    fontSize: 15,
    fontWeight: "500",
    color: COLORS.inkSecondary,
  },
  modalSaveBtn: {
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    minHeight: 44,
    justifyContent: "center",
    borderRadius: RADIUS.md,
  },
  modalSaveText: { fontSize: 15, fontWeight: "600", color: COLORS.white },
});
