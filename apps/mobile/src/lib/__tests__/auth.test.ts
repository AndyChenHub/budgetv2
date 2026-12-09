import { describe, expect, it } from "vitest";
import type { Member } from "@budget-app/shared";
import {
  formatAuthError,
  formatHouseholdLoadError,
  resolveSignedInMember,
  validateSignInCredentials,
} from "../auth";

const MEMBERS: Member[] = [
  {
    id: "m-annie",
    householdId: "h1",
    authUserId: "u-annie",
    displayName: "Annie",
    memberCode: "AQ",
    categoryBudgets: {},
    avatarColor: "#0F766E",
    isActive: true,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "m-andrew",
    householdId: "h1",
    authUserId: null,
    displayName: "Andrew",
    memberCode: "AC",
    categoryBudgets: {},
    avatarColor: "#2563EB",
    isActive: true,
    createdAt: "2026-12-01T00:01:00Z",
  },
  {
    id: "m-inactive",
    householdId: "h1",
    authUserId: "u-inactive",
    displayName: "Old Member",
    memberCode: "OM",
    categoryBudgets: {},
    avatarColor: "#64748B",
    isActive: false,
    createdAt: "2026-12-01T00:02:00Z",
  },
];

describe("auth helpers", () => {
  it("resolves only active linked members matching authUserId", () => {
    expect(resolveSignedInMember(MEMBERS, "u-annie")).toEqual({
      status: "linked",
      member: MEMBERS[0],
    });
    expect(resolveSignedInMember(MEMBERS, "u-andrew-unlinked")).toEqual({
      status: "unlinked",
    });
    expect(resolveSignedInMember(MEMBERS, "u-inactive")).toEqual({
      status: "unlinked",
    });
    expect(resolveSignedInMember(MEMBERS, "")).toEqual({
      status: "unlinked",
    });
  });

  it("validates and normalizes email/password credentials", () => {
    expect(validateSignInCredentials("  Andrew@Example.COM ", "secret123")).toEqual({
      ok: true,
      email: "andrew@example.com",
      password: "secret123",
    });
    expect(validateSignInCredentials("", "secret123").ok).toBe(false);
    expect(validateSignInCredentials("not-an-email", "secret123").ok).toBe(false);
    expect(validateSignInCredentials("a@b.com", "").ok).toBe(false);
    expect(validateSignInCredentials("a@b.com", "12345").ok).toBe(false);
  });

  it("maps raw Supabase auth errors without echoing unknown internal text", () => {
    expect(formatAuthError(new Error("Invalid login credentials"))).toContain(
      "Incorrect email or password",
    );
    expect(formatAuthError(new Error("Email not confirmed"))).toContain(
      "not confirmed",
    );
    expect(formatAuthError(new Error("User is banned"))).toContain("disabled");
    expect(formatAuthError(new Error("rate limit exceeded"))).toContain(
      "Too many sign-in attempts",
    );
    expect(formatAuthError(new Error("Network request failed"))).toContain(
      "internet connection",
    );
    expect(formatAuthError({ message: "Database error querying schema auth" })).toBe(
      "Could not sign in. Please try again.",
    );
    expect(formatAuthError("unknown")).toBe(
      "Could not sign in. Please try again.",
    );
  });

  it("sanitizes household load errors for AuthScreen", () => {
    expect(formatHouseholdLoadError("Failed to fetch")).toContain(
      "internet connection",
    );
    expect(formatHouseholdLoadError("JWT expired")).toContain("session expired");
    const generic = formatHouseholdLoadError(
      'Failed to load household: relation "public.households" permission denied',
    );
    expect(generic).not.toContain("public.households");
    expect(generic).toContain("Could not load your household data");
    expect(formatHouseholdLoadError(null)).toContain(
      "Could not load your household data",
    );
  });
});
