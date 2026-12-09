import type { Member } from "@budget-app/shared";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 6;

export interface AuthUserInfo {
  id: string;
  email: string | null;
}

export type MemberLinkResolution =
  | { status: "linked"; member: Member }
  | { status: "unlinked" };

export type CredentialValidationResult =
  | { ok: true; email: string; password: string }
  | { ok: false; message: string };

/**
 * Resolves the signed-in Supabase `auth.uid()` to an active household member.
 * Returns `{ status: "unlinked" }` if no active member has a matching `authUserId`
 * (never falls back to another household member).
 */
export function resolveSignedInMember(
  members: ReadonlyArray<Member>,
  authUserId: string | null | undefined,
): MemberLinkResolution {
  const cleanId = authUserId?.trim() ?? "";
  if (cleanId.length === 0) {
    return { status: "unlinked" };
  }
  const match = members.find((m) => m.isActive && m.authUserId === cleanId);
  return match ? { status: "linked", member: match } : { status: "unlinked" };
}

/** Validates and normalizes email + password input prior to calling Supabase Auth. */
export function validateSignInCredentials(
  rawEmail: string,
  password: string,
): CredentialValidationResult {
  const email = rawEmail.trim().toLowerCase();
  if (email.length === 0) {
    return { ok: false, message: "Enter your email address." };
  }
  if (!EMAIL_PATTERN.test(email)) {
    return { ok: false, message: "Enter a valid email address." };
  }
  if (password.length === 0) {
    return { ok: false, message: "Enter your password." };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  }
  return { ok: true, email, password };
}

/** Maps raw Supabase Auth errors to concise, non-leaky user messages. */
export function formatAuthError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "object" &&
          err !== null &&
          "message" in err &&
          typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "";
  const code =
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as { code?: unknown }).code === "string"
      ? (err as { code: string }).code.toLowerCase()
      : "";
  const lower = raw.toLowerCase();

  if (
    code === "invalid_credentials" ||
    lower.includes("invalid login credentials") ||
    lower.includes("invalid_credentials")
  ) {
    return "Incorrect email or password. Try again.";
  }
  if (code === "email_not_confirmed" || lower.includes("email not confirmed")) {
    return "Your email is not confirmed yet. Ask your household admin to confirm your account.";
  }
  if (
    code === "user_banned" ||
    lower.includes("user is banned") ||
    lower.includes("user_banned") ||
    lower.includes("user is disabled") ||
    lower.includes("account disabled") ||
    lower.includes("account is disabled")
  ) {
    return "This account is currently disabled. Contact your household admin.";
  }
  if (
    code === "over_request_rate_limit" ||
    lower.includes("rate limit") ||
    lower.includes("too many requests")
  ) {
    return "Too many sign-in attempts. Wait a minute and try again.";
  }
  if (
    lower.includes("network") ||
    lower.includes("fetch") ||
    lower.includes("timeout") ||
    lower.includes("offline")
  ) {
    return "Could not reach the server. Check your internet connection and try again.";
  }
  return "Could not sign in. Please try again.";
}

/** Maps raw household load errors to sanitized user-facing copy (no raw PostgREST text). */
export function formatHouseholdLoadError(rawError: string | null | undefined): string {
  const lower = (rawError ?? "").toLowerCase();
  if (
    lower.includes("network") ||
    lower.includes("fetch") ||
    lower.includes("timeout") ||
    lower.includes("offline")
  ) {
    return "Could not reach the server. Check your internet connection and try again.";
  }
  if (
    lower.includes("jwt") ||
    lower.includes("unauthorized") ||
    lower.includes("expired") ||
    lower.includes("401")
  ) {
    return "Your session expired. Sign out and sign back in to continue.";
  }
  return "Could not load your household data right now. Check your connection and try again.";
}
