import * as Haptics from "expo-haptics";
import { memo, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  buildContinuousMonthRange,
  formatMonthLabel,
  formatMonthShortLabel,
} from "../lib/summary";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { Ionicons } from "./Icon";
import { SpringPressable } from "./Motion";

const CALENDAR_MONTH_ROWS = [
  [
    { num: 1, short: "Jan", full: "January" },
    { num: 2, short: "Feb", full: "February" },
    { num: 3, short: "Mar", full: "March" },
    { num: 4, short: "Apr", full: "April" },
  ],
  [
    { num: 5, short: "May", full: "May" },
    { num: 6, short: "Jun", full: "June" },
    { num: 7, short: "Jul", full: "July" },
    { num: 8, short: "Aug", full: "August" },
  ],
  [
    { num: 9, short: "Sep", full: "September" },
    { num: 10, short: "Oct", full: "October" },
    { num: 11, short: "Nov", full: "November" },
    { num: 12, short: "Dec", full: "December" },
  ],
] as const;

interface MonthStripProps {
  /** Continuous or sparse `YYYY-MM` months (descending). */
  months: ReadonlyArray<string>;
  selectedMonth: string;
  onSelect: (monthKey: string) => void;
  /** Upper bound `"this month"` (`YYYY-MM`). Defaults to newest month in `months`. */
  currentMonth?: string;
  /** Optional `YYYY-MM` keys that actually have transactions (shows indicator dots in picker). */
  dataMonths?: ReadonlyArray<string>;
  /** Optional horizontal padding to align with screen gutters. */
  horizontalPadding?: number;
}

/**
 * Compact Month & Year selector with 1-tap prev/next arrows and a calendar grid
 * modal covering every month continuously from the earliest available data month
 * up to this month.
 */
export const MonthStrip = memo(function MonthStrip({
  months,
  selectedMonth,
  onSelect,
  currentMonth,
  dataMonths,
  horizontalPadding = SPACING.lg,
}: MonthStripProps) {
  const anchorMonth = currentMonth ?? months[0] ?? selectedMonth;
  const range = useMemo(
    () =>
      buildContinuousMonthRange(
        dataMonths !== undefined ? dataMonths : months,
        anchorMonth,
      ),
    [dataMonths, months, anchorMonth],
  );

  const [pickerOpen, setPickerOpen] = useState(false);
  const selectedYear = Number(selectedMonth.slice(0, 4)) || range.yearsDesc[0] || 2026;
  const [viewingYear, setViewingYear] = useState(selectedYear);

  const currentIdx = range.monthsDesc.indexOf(selectedMonth);
  // `monthsDesc` is newest -> oldest, so older is idx + 1 and newer is idx - 1.
  const prevMonth =
    currentIdx >= 0 && currentIdx + 1 < range.monthsDesc.length
      ? range.monthsDesc[currentIdx + 1]!
      : null;
  const nextMonth =
    currentIdx > 0 ? range.monthsDesc[currentIdx - 1]! : null;
  const jumpMonth =
    currentMonth && range.monthsDesc.includes(currentMonth)
      ? currentMonth
      : range.maxMonth;
  const isAtCurrentMonth = selectedMonth === jumpMonth;

  const hasExplicitDataDots =
    dataMonths !== undefined && range.dataMonthSet.size > 0;
  const monthSpanCount = range.monthsDesc.length;
  const monthSpanLabel = `${monthSpanCount} ${monthSpanCount === 1 ? "month" : "months"}`;
  const rangeCaption =
    range.minMonth === range.maxMonth
      ? formatMonthShortLabel(range.maxMonth, { includeYear: true })
      : `${formatMonthShortLabel(range.minMonth, { includeYear: true })} – ${formatMonthShortLabel(range.maxMonth, { includeYear: true })}`;

  function openPicker() {
    const initialYear = range.yearsDesc.includes(selectedYear)
      ? selectedYear
      : (range.yearsDesc[0] ?? selectedYear);
    setViewingYear(initialYear);
    setPickerOpen(true);
  }

  function chooseMonth(monthKey: string) {
    void Haptics.selectionAsync().catch(() => undefined);
    onSelect(monthKey);
    setPickerOpen(false);
  }

  return (
    <>
      <View
        style={[
          styles.bar,
          horizontalPadding > 0 && { paddingHorizontal: horizontalPadding },
        ]}
      >
        <View style={styles.stepperGroup}>
          <SpringPressable
            onPress={() => {
              if (prevMonth) onSelect(prevMonth);
            }}
            disabled={!prevMonth}
            hitSlop={5}
            scaleTo={0.89}
            haptic="selection"
            contentStyle={[styles.navBtn, !prevMonth && styles.navBtnDisabled]}
            accessibilityRole="button"
            accessibilityLabel={
              prevMonth
                ? `Previous month, ${formatMonthLabel(prevMonth)}`
                : "No earlier month available"
            }
            accessibilityState={{ disabled: !prevMonth }}
          >
            <Ionicons
              name="chevron-back"
              size={15}
              color={prevMonth ? COLORS.inkSecondary : COLORS.inkSubtle}
              importantForAccessibility="no"
            />
          </SpringPressable>

          <SpringPressable
            onPress={openPicker}
            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
            scaleTo={0.96}
            haptic="selection"
            style={styles.selectorWrap}
            contentStyle={styles.selectorPill}
            accessibilityRole="button"
            accessibilityLabel={`Select month and year, currently ${formatMonthLabel(selectedMonth)}`}
          >
            <Ionicons
              name="calendar-outline"
              size={14}
              color={COLORS.tint}
              importantForAccessibility="no"
            />
            <Text style={styles.selectorText} numberOfLines={1}>
              {formatMonthLabel(selectedMonth)}
            </Text>
            <Ionicons
              name="chevron-down"
              size={14}
              color={COLORS.inkSecondary}
              importantForAccessibility="no"
            />
          </SpringPressable>

          <SpringPressable
            onPress={() => {
              if (nextMonth) onSelect(nextMonth);
            }}
            disabled={!nextMonth}
            hitSlop={5}
            scaleTo={0.89}
            haptic="selection"
            contentStyle={[styles.navBtn, !nextMonth && styles.navBtnDisabled]}
            accessibilityRole="button"
            accessibilityLabel={
              nextMonth
                ? `Next month, ${formatMonthLabel(nextMonth)}`
                : "Already viewing latest month"
            }
            accessibilityState={{ disabled: !nextMonth }}
          >
            <Ionicons
              name="chevron-forward"
              size={15}
              color={nextMonth ? COLORS.inkSecondary : COLORS.inkSubtle}
              importantForAccessibility="no"
            />
          </SpringPressable>
        </View>

        {!isAtCurrentMonth ? (
          <SpringPressable
            onPress={() => onSelect(jumpMonth)}
            hitSlop={{ top: 5, bottom: 5, left: 4, right: 4 }}
            scaleTo={0.95}
            haptic="selection"
            contentStyle={styles.todayBtn}
            accessibilityRole="button"
            accessibilityLabel={`Jump to current month, ${formatMonthLabel(jumpMonth)}`}
          >
            <Text style={styles.todayText}>This month</Text>
          </SpringPressable>
        ) : (
          <Text style={styles.rangeHint} numberOfLines={1}>
            {monthSpanLabel}
          </Text>
        )}
      </View>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(false)}
      >
        <SafeAreaView
          style={styles.backdrop}
          edges={["top", "bottom"]}
          accessibilityViewIsModal
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setPickerOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss month picker"
          />
          <View style={styles.modalCard}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.modalScroll}
            >
            <View style={styles.modalHeader}>
              <View style={styles.modalHeaderCopy}>
                <Text
                  style={styles.modalTitle}
                  accessibilityRole="header"
                  numberOfLines={1}
                >
                  Select month
                </Text>
                <Text style={styles.modalSub} numberOfLines={1}>
                  {rangeCaption}
                </Text>
              </View>
              <Pressable
                onPress={() => setPickerOpen(false)}
                style={({ pressed }) => [
                  styles.closeBtn,
                  pressed && styles.pressed,
                ]}
                hitSlop={7}
                accessibilityRole="button"
                accessibilityLabel="Close month picker"
              >
                <Ionicons
                  name="close"
                  size={18}
                  color={COLORS.inkSecondary}
                  importantForAccessibility="no"
                />
              </Pressable>
            </View>

            {/* Year selector pills */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.yearRow}
              accessibilityRole="tablist"
            >
              {range.yearsDesc.map((yr) => {
                const active = yr === viewingYear;
                return (
                  <Pressable
                    key={yr}
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setViewingYear(yr);
                    }}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    style={({ pressed }) => [
                      styles.yearPill,
                      active && styles.yearPillActive,
                      pressed && !active && styles.yearPillPressed,
                    ]}
                    accessibilityRole="tab"
                    aria-selected={active}
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`Year ${yr}`}
                  >
                    <Text
                      style={[
                        styles.yearPillText,
                        active && styles.yearPillTextActive,
                      ]}
                    >
                      {yr}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* 3x4 Month Grid (explicit rows guarantee exact 4 columns on any viewport) */}
            <View style={styles.grid}>
              {CALENDAR_MONTH_ROWS.map((row, rowIdx) => (
                <View key={rowIdx} style={styles.gridRow}>
                  {row.map((m) => {
                    const key = `${String(viewingYear).padStart(4, "0")}-${String(m.num).padStart(2, "0")}`;
                    const inRange = key >= range.minMonth && key <= range.maxMonth;
                    const isSelected = key === selectedMonth;
                    const hasData = hasExplicitDataDots && range.dataMonthSet.has(key);

                    return (
                      <Pressable
                        key={key}
                        onPress={() => chooseMonth(key)}
                        disabled={!inRange}
                        style={({ pressed }) => [
                          styles.monthTile,
                          isSelected && styles.monthTileActive,
                          !inRange && styles.monthTileDisabled,
                          pressed && inRange && !isSelected && styles.monthTilePressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`${m.full} ${viewingYear}${hasData ? ", has transactions" : ""}${!inRange ? ", unavailable" : ""}`}
                        accessibilityState={{
                          selected: isSelected,
                          disabled: !inRange,
                        }}
                        aria-pressed={isSelected}
                      >
                        <Text
                          style={[
                            styles.monthTileText,
                            isSelected && styles.monthTileTextActive,
                            !inRange && styles.monthTileTextDisabled,
                          ]}
                        >
                          {m.short}
                        </Text>
                        <View
                          style={[
                            styles.dataDot,
                            hasData
                              ? isSelected
                                ? styles.dataDotActive
                                : styles.dataDotTint
                              : styles.dataDotHidden,
                          ]}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>

            {hasExplicitDataDots || !isAtCurrentMonth ? (
              <View style={styles.modalFooter}>
                {hasExplicitDataDots ? (
                  <View style={styles.legendWrap}>
                    <View style={[styles.dataDot, styles.dataDotTint]} />
                    <Text style={styles.legendText} numberOfLines={1}>
                      Has transactions
                    </Text>
                  </View>
                ) : (
                  <View />
                )}

                {!isAtCurrentMonth ? (
                  <Pressable
                    onPress={() => chooseMonth(jumpMonth)}
                    style={({ pressed }) => [
                      styles.jumpBtn,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Jump to current month"
                  >
                    <Text style={styles.jumpBtnText}>This month</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            </ScrollView>
          </View>
        </SafeAreaView>
      </Modal>
    </>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingVertical: 1,
  },
  stepperGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  navBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surface,
    alignItems: "center",
    justifyContent: "center",
    ...SHADOWS.pill,
  },
  navBtnDisabled: {
    opacity: 0.38,
  },
  selectorWrap: {
    flexShrink: 1,
  },
  selectorPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    minHeight: 36,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    ...SHADOWS.pill,
  },
  selectorText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: COLORS.ink,
    letterSpacing: -0.15,
    fontVariant: ["tabular-nums"],
  },
  todayBtn: {
    paddingHorizontal: 11,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primaryBorder,
  },
  todayText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
  },
  rangeHint: {
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.inkMuted,
    fontVariant: ["tabular-nums"],
    paddingRight: 2,
  },
  backdrop: {
    flex: 1,
    backgroundColor: COLORS.scrim,
    justifyContent: "center",
    alignItems: "center",
    padding: SPACING.lg,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    maxHeight: "88%",
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.elevated,
  },
  modalScroll: {
    gap: SPACING.md,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: SPACING.sm,
  },
  modalHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  pressed: {
    opacity: 0.65,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.2,
  },
  modalSub: {
    fontSize: 12,
    color: COLORS.inkMuted,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  yearRow: {
    gap: 8,
    paddingVertical: 4,
  },
  yearPill: {
    paddingHorizontal: 15,
    minHeight: 36,
    justifyContent: "center",
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  yearPillPressed: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  yearPillActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  yearPillText: {
    fontSize: 13,
    fontWeight: "700",
    color: COLORS.inkSecondary,
    fontVariant: ["tabular-nums"],
  },
  yearPillTextActive: {
    color: COLORS.white,
  },
  grid: {
    gap: 8,
  },
  gridRow: {
    flexDirection: "row",
    gap: 8,
  },
  monthTile: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 8,
  },
  monthTilePressed: {
    backgroundColor: COLORS.surfaceSubtle,
  },
  monthTileActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  monthTileDisabled: {
    opacity: 0.38,
  },
  monthTileText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.ink,
  },
  monthTileTextActive: {
    color: COLORS.white,
    fontWeight: "700",
  },
  monthTileTextDisabled: {
    color: COLORS.inkMuted,
  },
  dataDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  dataDotTint: {
    backgroundColor: COLORS.tint,
  },
  dataDotActive: {
    backgroundColor: COLORS.white,
  },
  dataDotHidden: {
    backgroundColor: "transparent",
  },
  modalFooter: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: SPACING.sm,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.divider,
  },
  legendWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  legendText: {
    fontSize: 11,
    color: COLORS.inkMuted,
  },
  jumpBtn: {
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primarySoft,
    justifyContent: "center",
  },
  jumpBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
});
