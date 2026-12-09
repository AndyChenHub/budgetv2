import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useBudget } from "../context/BudgetContext";
import { formatHouseholdLoadError, validateSignInCredentials } from "../lib/auth";
import { getSupabaseClient } from "../lib/supabase";
import { COLORS, RADIUS, SHADOWS, SPACING } from "../theme";
import { Ionicons } from "./Icon";

const RESET_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface AuthScreenProps {
  variant: "loading" | "sign_in" | "unlinked" | "load_error";
  onResetPassword?: (email: string) => Promise<void>;
}

export function AuthScreen({ variant, onResetPassword }: AuthScreenProps) {
  const {
    mode,
    authUser,
    error,
    refreshing,
    signInWithPassword,
    signOut,
    refresh,
  } = useBudget();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<"uid" | "sql" | null>(null);
  const [showAdminSteps, setShowAdminSteps] = useState(false);
  const passwordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submittingRef = useRef(false);
  const resettingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleSignIn() {
    if (submittingRef.current) return;
    const validation = validateSignInCredentials(email, password);
    if (!validation.ok) {
      setFormError(validation.message);
      return;
    }
    submittingRef.current = true;
    setFormError(null);
    setResetNotice(null);
    setSubmitting(true);
    try {
      await signInWithPassword(validation.email, validation.password);
      if (mountedRef.current) setPassword("");
    } catch (err) {
      if (mountedRef.current) {
        setFormError(
          err instanceof Error ? err.message : "Could not sign in. Try again.",
        );
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }

  const canResetPassword = Boolean(onResetPassword) || mode === "supabase";

  async function handleForgotPassword() {
    if (!canResetPassword || resettingRef.current || submittingRef.current) {
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !RESET_EMAIL_PATTERN.test(cleanEmail)) {
      setResetNotice(null);
      setFormError("Enter a valid email address above to reset your password.");
      return;
    }
    resettingRef.current = true;
    setFormError(null);
    setResetNotice(null);
    setResetting(true);
    try {
      if (onResetPassword) {
        await onResetPassword(cleanEmail);
      } else {
        const client = getSupabaseClient(AsyncStorage);
        const { error: resetErr } =
          await client.auth.resetPasswordForEmail(cleanEmail);
        if (resetErr) throw resetErr;
      }
      if (mountedRef.current) {
        setResetNotice(
          "If an account exists for that email, a password reset link has been sent.",
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error ? err.message.toLowerCase() : "";
        if (msg.includes("rate limit") || msg.includes("too many requests")) {
          setFormError("Too many reset requests. Wait a minute and try again.");
        } else if (
          msg.includes("network") ||
          msg.includes("fetch") ||
          msg.includes("timeout") ||
          msg.includes("offline")
        ) {
          setFormError(
            "Could not reach the server. Check your internet connection and try again.",
          );
        } else {
          setResetNotice(
            "If an account exists for that email, a password reset link has been sent.",
          );
        }
      }
    } finally {
      resettingRef.current = false;
      if (mountedRef.current) setResetting(false);
    }
  }

  async function handleCopyValue(field: "uid" | "sql", value: string) {
    try {
      await Clipboard.setStringAsync(value);
      if (!mountedRef.current) return;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      setCopiedField(field);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedField(null);
      }, 2000);
    } catch {
      if (mountedRef.current) {
        setFormError("Could not copy to clipboard on this device.");
      }
    }
  }

  if (variant === "loading") {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.center}>
          <View style={styles.logoMark}>
            <Ionicons
              name="wallet-outline"
              size={30}
              color={COLORS.obsidianInk}
              importantForAccessibility="no"
            />
          </View>
          <ActivityIndicator
            size="large"
            color={COLORS.primary}
            style={styles.spinner}
          />
          <Text style={styles.loadingText}>Loading your household…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (variant === "load_error") {
    return (
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.card}>
            <View style={[styles.badgeIcon, styles.badgeIconWarn]}>
              <Ionicons
                name="cloud-offline-outline"
                size={26}
                color={COLORS.warning}
              />
            </View>
            <Text style={styles.cardTitle} accessibilityRole="header">
              Couldn&apos;t load household
            </Text>
            <Text style={styles.cardBody}>
              {formatHouseholdLoadError(error)}
            </Text>
            <Pressable
              onPress={() => void refresh()}
              disabled={refreshing}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && !refreshing && styles.pressed,
                refreshing && styles.primaryBtnBusy,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Retry loading household"
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
            >
              <Text style={styles.primaryBtnText}>
                {refreshing ? "Retrying…" : "Try Again"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void signOut()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
            >
              <Text style={styles.secondaryBtnText}>Sign Out</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (variant === "unlinked") {
    const uid = authUser?.id ?? "<YOUR_AUTH_USER_ID>";
    const linkSnippet = `update public.members set auth_user_id = '${uid}' where id = '<MEMBER_ID>';`;
    return (
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.card}>
            <View style={[styles.badgeIcon, styles.badgeIconInfo]}>
              <Ionicons
                name="link-outline"
                size={26}
                color={COLORS.primary}
                importantForAccessibility="no"
              />
            </View>
            <Text style={styles.cardTitle} accessibilityRole="header">
              Almost there
            </Text>
            <Text style={styles.cardBody}>
              You&apos;re signed in as{" "}
              <Text style={styles.bold}>{authUser?.email ?? "your account"}</Text>
              , but your login hasn&apos;t been connected to a household profile
              yet. Share your Account ID below so your household admin can assign
              it to your member record, then tap{" "}
              <Text style={styles.bold}>Check Again</Text>.
            </Text>

            {formError ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle"
                  size={18}
                  color={COLORS.danger}
                  importantForAccessibility="no"
                />
                <Text style={styles.errorText}>{formError}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={() => {
                if (authUser?.id) void handleCopyValue("uid", authUser.id);
              }}
              style={({ pressed }) => [
                styles.copyBox,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Copy your account ID"
            >
              <Text style={styles.copyLabel}>
                {copiedField === "uid"
                  ? "Copied Account ID"
                  : "Account ID (tap to copy)"}
              </Text>
              <Text style={styles.mono} selectable>
                {uid}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setShowAdminSteps((prev) => !prev)}
              style={({ pressed }) => [
                styles.disclosureBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ expanded: showAdminSteps }}
              accessibilityLabel="Toggle admin setup note"
            >
              <Text style={styles.disclosureText}>For household admins</Text>
              <Ionicons
                name={showAdminSteps ? "chevron-up" : "chevron-down"}
                size={16}
                color={COLORS.inkSubtle}
                importantForAccessibility="no"
              />
            </Pressable>

            {showAdminSteps ? (
              <Pressable
                onPress={() => void handleCopyValue("sql", linkSnippet)}
                style={({ pressed }) => [
                  styles.copyBox,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Copy admin linking snippet"
              >
                <Text style={styles.copyLabel}>
                  {copiedField === "sql"
                    ? "Copied snippet"
                    : "Save this ID to public.members.auth_user_id (tap to copy)"}
                </Text>
                <Text style={styles.mono} selectable>
                  {linkSnippet}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => void refresh()}
              disabled={refreshing}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && !refreshing && styles.pressed,
                refreshing && styles.primaryBtnBusy,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Check if profile is linked"
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
            >
              <Text style={styles.primaryBtnText}>
                {refreshing ? "Checking…" : "Check Again"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => void signOut()}
              style={({ pressed }) => [
                styles.secondaryBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
            >
              <Text style={styles.secondaryBtnText}>Sign Out</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 16 : 0}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <View style={styles.brandBlock}>
            <View style={styles.logoMark}>
              <Ionicons
                name="wallet-outline"
                size={32}
                color={COLORS.obsidianInk}
                importantForAccessibility="no"
              />
            </View>
            <Text style={styles.brandTitle} accessibilityRole="header">
              Budget App
            </Text>
            <Text style={styles.brandSub}>
              Sign in to access your personal transactions and household summary.
            </Text>
          </View>

          <View style={styles.card}>
            {formError ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <Ionicons
                  name="alert-circle"
                  size={18}
                  color={COLORS.danger}
                  importantForAccessibility="no"
                />
                <Text style={styles.errorText}>{formError}</Text>
              </View>
            ) : null}

            {resetNotice ? (
              <View style={styles.infoBox} accessibilityRole="alert">
                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color={COLORS.info}
                  importantForAccessibility="no"
                />
                <Text style={styles.infoText}>{resetNotice}</Text>
              </View>
            ) : null}

            <View style={styles.field}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                value={email}
                onChangeText={(t) => {
                  setEmail(t);
                  if (formError) setFormError(null);
                }}
                placeholder="you@example.com"
                placeholderTextColor={COLORS.inkMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                style={styles.input}
                editable={!submitting}
                accessibilityLabel="Email address"
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>Password</Text>
              <View style={styles.passwordWrap}>
                <TextInput
                  ref={passwordRef}
                  value={password}
                  onChangeText={(t) => {
                    setPassword(t);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Enter your password"
                  placeholderTextColor={COLORS.inkMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="password"
                  textContentType="password"
                  returnKeyType="go"
                  onSubmitEditing={() => void handleSignIn()}
                  style={styles.passwordInput}
                  editable={!submitting}
                  accessibilityLabel="Password"
                />
                <Pressable
                  onPress={() => setShowPassword((prev) => !prev)}
                  hitSlop={12}
                  style={styles.eyeBtn}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showPassword ? "Hide password" : "Show password"
                  }
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={20}
                    color={COLORS.inkMuted}
                    importantForAccessibility="no"
                  />
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={() => void handleSignIn()}
              disabled={submitting}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && !submitting && styles.pressed,
                submitting && styles.primaryBtnBusy,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Sign in"
              accessibilityState={{ disabled: submitting, busy: submitting }}
            >
              {submitting ? (
                <View style={styles.btnInner}>
                  <ActivityIndicator size="small" color={COLORS.white} />
                  <Text style={styles.primaryBtnText}>Signing in…</Text>
                </View>
              ) : (
                <Text style={styles.primaryBtnText}>Sign In</Text>
              )}
            </Pressable>

            {canResetPassword ? (
              <Pressable
                onPress={() => void handleForgotPassword()}
                disabled={submitting || resetting}
                style={({ pressed }) => [
                  styles.forgotBtn,
                  pressed && !submitting && !resetting && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Forgot password"
                accessibilityState={{
                  disabled: submitting || resetting,
                  busy: resetting,
                }}
              >
                <Text style={styles.forgotText}>
                  {resetting ? "Sending reset link…" : "Forgot password?"}
                </Text>
              </Pressable>
            ) : null}

            <Text style={styles.footnote}>
              Private household app. Need an account? Ask your household admin
              to add your email.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  flex: { flex: 1 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: SPACING.xl,
    gap: SPACING.md,
  },
  spinner: { marginTop: SPACING.sm },
  loadingText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: SPACING.xl,
    maxWidth: 440,
    width: "100%",
    alignSelf: "center",
    gap: SPACING.xl,
  },
  brandBlock: {
    alignItems: "center",
    gap: SPACING.sm,
  },
  logoMark: {
    width: 68,
    height: 68,
    borderRadius: 18,
    backgroundColor: COLORS.obsidian,
    borderWidth: 1,
    borderColor: COLORS.obsidianRimTop,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: SPACING.xs,
    ...SHADOWS.obsidian,
  },
  brandTitle: {
    fontSize: 30,
    fontWeight: "700",
    color: COLORS.ink,
    letterSpacing: -0.7,
  },
  brandSub: {
    fontSize: 14,
    color: COLORS.inkSecondary,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 320,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.card,
    padding: SPACING.xl,
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  badgeIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  badgeIconInfo: { backgroundColor: COLORS.primarySoft },
  badgeIconWarn: { backgroundColor: COLORS.warningSoft },
  cardTitle: {
    fontSize: 20,
    fontWeight: "600",
    color: COLORS.ink,
    textAlign: "center",
    letterSpacing: -0.35,
  },
  cardBody: {
    fontSize: 14,
    color: COLORS.inkSecondary,
    textAlign: "center",
    lineHeight: 20,
  },
  bold: { fontWeight: "700", color: COLORS.ink },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  errorText: {
    flex: 1,
    color: COLORS.danger,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 18,
  },
  infoBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
    backgroundColor: COLORS.infoSoft,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
  },
  infoText: {
    flex: 1,
    color: COLORS.info,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 18,
  },
  field: { gap: 6 },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.inkSecondary,
  },
  input: {
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: COLORS.ink,
    minHeight: 48,
  },
  passwordWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingLeft: 14,
    paddingRight: 4,
    minHeight: 48,
    gap: SPACING.xs,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  passwordInput: {
    flex: 1,
    fontSize: 16,
    color: COLORS.ink,
    paddingVertical: 12,
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    marginTop: SPACING.xs,
  },
  primaryBtnBusy: {
    backgroundColor: COLORS.primaryBusy,
    opacity: 1,
  },
  forgotBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -SPACING.xs,
  },
  forgotText: {
    color: COLORS.primaryText,
    fontSize: 14,
    fontWeight: "500",
  },
  btnInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: SPACING.sm,
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 16,
    fontWeight: "600",
  },
  pressed: { opacity: 0.72 },
  disclosureBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingHorizontal: SPACING.xs,
  },
  disclosureText: {
    fontSize: 14,
    fontWeight: "500",
    color: COLORS.primaryText,
  },
  secondaryBtn: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtnText: {
    color: COLORS.inkSecondary,
    fontSize: 14,
    fontWeight: "600",
  },
  copyBox: {
    backgroundColor: COLORS.surfaceSubtle,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 4,
  },
  copyLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primaryText,
  },
  mono: { fontSize: 12, color: COLORS.ink, fontVariant: ["tabular-nums"] },
  footnote: {
    fontSize: 12,
    color: COLORS.inkMuted,
    textAlign: "center",
    lineHeight: 17,
  },
});
