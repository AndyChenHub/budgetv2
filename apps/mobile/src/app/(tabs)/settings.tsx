import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBudget } from "../../context/BudgetContext";
import { getCurrentMonthKey } from "../../lib/id";
import { getMemberMonthTabLabel } from "../../lib/transactions";
import { COLORS, RADIUS, SPACING } from "../../theme";

const SHORTCUT_JSON_TEMPLATE = JSON.stringify(
  {
    merchant: "<Shortcut Input: Merchant>",
    amount: "<Shortcut Input: Amount>",
    card_label: "<Shortcut Input: Card or Pass>",
    occurred_at: "<Formatted Current Date (ISO 8601)>",
  },
  null,
  2,
);

export default function SettingsScreen() {
  const {
    mode,
    ingestWebhookUrl,
    household,
    members,
    activeMember,
    setActiveMemberId,
    queuedMutations,
    flushOfflineQueue,
  } = useBudget();

  const [copiedField, setCopiedField] = useState<string | null>(null);

  async function copy(label: string, value: string) {
    await Clipboard.setStringAsync(value);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
  }

  const cfg = household.sheetConfig;
  const activeTabLabel = getMemberMonthTabLabel(
    cfg,
    getCurrentMonthKey(),
    activeMember?.sheetCode,
  );

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.eyebrow}>
            {mode === "demo" ? "Local Demo Mode" : "Connected to Supabase"}
          </Text>
          <Text style={styles.title}>Settings</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Your Profile (Auth Deferred)</Text>
          <Text style={styles.cardSub}>
            Choose who is using this iPhone. Transactions only shows your own
            entries; Summary combines everyone in the household. Full login UI
            will replace this selector when auth is enabled.
          </Text>
          <View style={styles.memberList}>
            {members.map((m) => {
              const selected = activeMember?.id === m.id;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => void setActiveMemberId(m.id)}
                  style={[styles.memberRow, selected && styles.memberRowActive]}
                  accessibilityRole="radio"
                  aria-checked={selected}
                  accessibilityState={{ selected }}
                >
                  <View style={styles.memberLeft}>
                    <View
                      style={[styles.avatar, { backgroundColor: m.avatarColor }]}
                    >
                      <Text style={styles.avatarText}>
                        {m.displayName.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <Text style={styles.memberName}>
                      {m.displayName}
                      {m.sheetCode ? ` (${m.sheetCode})` : ""}
                    </Text>
                  </View>
                  {selected ? (
                    <Ionicons
                      name="checkmark-circle"
                      size={22}
                      color={COLORS.primary}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Google Sheet Target</Text>
          <Text style={styles.kv}>
            Routing:{" "}
            {cfg.tabRoutingMode === "monthly_member"
              ? "Monthly per-member tab ({Mmm}{YY} {code}, space-tolerant)"
              : `Fixed tab · ${cfg.tabName} (gid ${cfg.sheetGid})`}
          </Text>
          {activeMember ? (
            <Text style={styles.kv}>
              Your current tab: {activeMember.displayName} → {activeTabLabel}
            </Text>
          ) : null}
          <Text style={styles.kv} numberOfLines={1}>
            ID: {cfg.spreadsheetId}
          </Text>
          <Text style={styles.kv}>
            Columns: {cfg.columns.date}=DATE · {cfg.columns.transaction}=TRANSACTION ·{" "}
            {cfg.columns.type}=CATEGORY · {cfg.columns.amount}=ACTUAL
          </Text>
          <Text style={styles.kv}>
            Bounds: "{cfg.headerMarker}" → "{cfg.footerMarker}" ·{" "}
            {cfg.autoInsertAboveTotal ? "auto-insert above Total" : "fixed rows"}
          </Text>
          <Text style={styles.kv}>
            Tracking: {cfg.trackingMode} · Delete: {cfg.deleteMode}
          </Text>

          {!cfg.verifiedLayout ? (
            <View style={styles.warnBox}>
              <Ionicons name="shield-checkmark-outline" size={16} color={COLORS.warning} />
              <Text style={styles.warnText}>
                Sync safety gate active: confirm exact column letters on tab "
                {cfg.tabName}" and set verifiedLayout=true in households.sheet_config
                before running live sync.
              </Text>
            </View>
          ) : (
            <View style={styles.okBox}>
              <Ionicons name="checkmark-circle-outline" size={16} color={COLORS.success} />
              <Text style={styles.okText}>
                Verified workbook layout active (header marker "{cfg.headerMarker}"
                required before every write).
              </Text>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Offline Mutation Queue</Text>
          <Text style={styles.cardSub}>
            {queuedMutations.length === 0
              ? "All device edits are synced."
              : `${queuedMutations.length} change(s) waiting to replay safely with UUID idempotency keys.`}
          </Text>
          {queuedMutations.length > 0 ? (
            <Pressable
              onPress={() => void flushOfflineQueue()}
              style={styles.actionBtn}
              accessibilityRole="button"
            >
              <Text style={styles.actionBtnText}>Retry Queue Now</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Apple Pay Shortcuts Setup</Text>
          <Text style={styles.cardSub}>
            In iPhone Shortcuts → Automation → + → Transaction (Wallet) → Run
            Immediately → Get Contents of URL (POST JSON with header{" "}
            <Text style={styles.codeInline}>X-Ingest-Token</Text>).
          </Text>

          <Pressable
            onPress={() => void copy("url", ingestWebhookUrl)}
            style={styles.copyBox}
            accessibilityRole="button"
            accessibilityLabel="Copy webhook URL"
          >
            <Text style={styles.copyLabel}>
              {copiedField === "url" ? "Copied Webhook URL" : "Webhook URL (tap to copy)"}
            </Text>
            <Text style={styles.mono} numberOfLines={2}>
              {ingestWebhookUrl}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void copy("json", SHORTCUT_JSON_TEMPLATE)}
            style={styles.copyBox}
            accessibilityRole="button"
            accessibilityLabel="Copy JSON payload template"
          >
            <Text style={styles.copyLabel}>
              {copiedField === "json"
                ? "Copied JSON template"
                : "JSON Payload Template (tap to copy)"}
            </Text>
            <Text style={styles.mono}>{SHORTCUT_JSON_TEMPLATE}</Text>
          </Pressable>

          <Text style={styles.footnote}>
            Note: iOS triggers Wallet automations on physical NFC taps only. Use
            Quick Add for online or in-app Apple Pay purchases.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: SPACING.lg, gap: SPACING.lg, paddingBottom: 40 },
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
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: SPACING.sm,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: COLORS.ink },
  cardSub: { fontSize: 13, color: COLORS.inkSecondary, lineHeight: 19 },
  memberList: { gap: SPACING.sm, marginTop: SPACING.xs },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  memberRowActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primarySoft,
  },
  memberLeft: { flexDirection: "row", alignItems: "center", gap: SPACING.md },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: COLORS.white, fontWeight: "700", fontSize: 15 },
  memberName: { fontSize: 15, fontWeight: "700", color: COLORS.ink },
  kv: { fontSize: 13, color: COLORS.inkSecondary, fontVariant: ["tabular-nums"] },
  warnBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.warningSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.xs,
  },
  warnText: { flex: 1, fontSize: 12, color: COLORS.warning, lineHeight: 17 },
  okBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: SPACING.sm,
    backgroundColor: COLORS.successSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    marginTop: SPACING.xs,
  },
  okText: { flex: 1, fontSize: 12, color: COLORS.success, lineHeight: 17 },
  actionBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: SPACING.xs,
  },
  actionBtnText: { color: COLORS.white, fontWeight: "700", fontSize: 14 },
  codeInline: { fontWeight: "700", color: COLORS.ink },
  copyBox: {
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 4,
  },
  copyLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.primaryText,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  mono: { fontSize: 12, color: COLORS.ink },
  footnote: { fontSize: 12, color: COLORS.inkMuted, lineHeight: 17 },
});
