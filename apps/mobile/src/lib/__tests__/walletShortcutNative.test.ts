import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireOptionalNativeModule = vi.fn();
let mockPlatformOS: "ios" | "android" | "web" = "ios";

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: (...args: unknown[]) =>
    mockRequireOptionalNativeModule(...args),
}));

beforeEach(() => {
  vi.resetModules();
  mockRequireOptionalNativeModule.mockReset();
  mockPlatformOS = "ios";
});

describe("walletShortcutNative Keychain bridge & offline tap flusher", () => {
  it("returns unsupported fallback cleanly on web or older IPAs", async () => {
    mockPlatformOS = "web";
    const mod = await import("../walletShortcutNative");
    expect(await mod.readWalletShortcutStatus()).toEqual({
      supported: false,
      configured: false,
      webhookUrl: "",
      memberName: "",
      lastSavedAt: "",
      tokenHint: "",
      pendingTapCount: 0,
    });
    expect(
      await mod.saveWalletShortcutCredentials({
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        token: "bg_token_1234",
        memberName: "Andrew",
      }),
    ).toMatchObject({ supported: false, configured: false, pendingTapCount: 0 });
    expect(await mod.flushPendingWalletTaps()).toEqual({
      supported: false,
      configured: false,
      flushed: 0,
      dropped: 0,
      remaining: 0,
      unauthorized: false,
    });
    expect(await mod.clearWalletShortcutCredentials()).toBe(false);
  });

  it("saves HTTPS credentials, reads masked status + pendingTapCount, flushes offline taps, and clears explicitly", async () => {
    const fake = {
      getStatusAsync: vi.fn().mockResolvedValue({
        supported: true,
        configured: true,
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        memberName: "Andrew",
        lastSavedAt: "2026-12-09T00:00:00Z",
        tokenHint: "••••ABCD",
        pendingTapCount: 2,
      }),
      saveCredentialsAsync: vi.fn().mockResolvedValue({
        supported: true,
        configured: true,
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        memberName: "Andrew",
        lastSavedAt: "2026-12-09T00:01:00Z",
        tokenHint: "••••WXYZ",
        pendingTapCount: 2,
      }),
      flushPendingTapsAsync: vi.fn().mockResolvedValue({
        configured: true,
        flushed: 2,
        dropped: 0,
        remaining: 0,
        unauthorized: false,
      }),
      clearCredentialsAsync: vi.fn().mockResolvedValue(true),
    };
    mockRequireOptionalNativeModule.mockReturnValue(fake);

    const mod = await import("../walletShortcutNative");
    const st = await mod.readWalletShortcutStatus();
    expect(st).toMatchObject({
      supported: true,
      configured: true,
      memberName: "Andrew",
      tokenHint: "••••ABCD",
      pendingTapCount: 2,
    });

    await expect(
      mod.saveWalletShortcutCredentials({
        webhookUrl: "http://insecure.example.com/hook",
        token: "bg_secret",
        memberName: "Andrew",
      }),
    ).rejects.toThrow(/HTTPS/i);

    await expect(
      mod.saveWalletShortcutCredentials({
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        token: "   ",
        memberName: "Andrew",
      }),
    ).rejects.toThrow(/1 and 256/i);

    const saved = await mod.saveWalletShortcutCredentials({
      webhookUrl: " https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay ",
      token: " bg_test_WXYZ ",
      memberName: " Andrew ",
    });
    expect(saved.tokenHint).toBe("••••WXYZ");
    expect(saved.pendingTapCount).toBe(2);
    expect(fake.saveCredentialsAsync).toHaveBeenCalledWith(
      "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
      "bg_test_WXYZ",
      "Andrew",
    );

    const flushed = await mod.flushPendingWalletTaps();
    expect(flushed).toEqual({
      supported: true,
      configured: true,
      flushed: 2,
      dropped: 0,
      remaining: 0,
      unauthorized: false,
    });

    expect(await mod.clearWalletShortcutCredentials()).toBe(true);
  });

  it("gracefully falls back when flushing on an older IPA without flushPendingTapsAsync", async () => {
    mockRequireOptionalNativeModule.mockReturnValue({
      getStatusAsync: vi.fn().mockResolvedValue({
        supported: true,
        configured: true,
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        memberName: "Andrew",
        lastSavedAt: "2026-12-09T00:00:00Z",
        tokenHint: "••••ABCD",
      }),
      saveCredentialsAsync: vi.fn(),
      clearCredentialsAsync: vi.fn().mockResolvedValue(true),
    });

    const mod = await import("../walletShortcutNative");
    const st = await mod.readWalletShortcutStatus();
    expect(st.pendingTapCount).toBe(0);
    expect(await mod.flushPendingWalletTaps()).toEqual(
      mod.FALLBACK_WALLET_FLUSH_RESULT,
    );
  });

  it("handles native exceptions gracefully on read, flush, and clear", async () => {
    mockRequireOptionalNativeModule.mockReturnValue({
      getStatusAsync: vi.fn().mockRejectedValue(new Error("keychain locked")),
      saveCredentialsAsync: vi.fn(),
      flushPendingTapsAsync: vi.fn().mockRejectedValue(new Error("flush boom")),
      clearCredentialsAsync: vi.fn().mockRejectedValue(new Error("boom")),
    });
    const mod = await import("../walletShortcutNative");
    expect((await mod.readWalletShortcutStatus()).supported).toBe(false);
    expect((await mod.flushPendingWalletTaps()).supported).toBe(false);
    expect(await mod.clearWalletShortcutCredentials()).toBe(false);
  });
});

function createMemoryStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    map,
    async getItem(key: string) {
      return map.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      map.set(key, value);
    },
    async removeItem(key: string) {
      map.delete(key);
    },
  };
}

describe("walletShortcutNative owner persistence across sign-out", () => {
  const configuredStatus = {
    supported: true,
    configured: true,
    webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
    memberName: "Andrew",
    lastSavedAt: "2026-12-09T00:00:00Z",
    tokenHint: "••••ABCD",
    pendingTapCount: 0,
  };

  const unconfiguredStatus = {
    supported: true,
    configured: false,
    webhookUrl: "",
    memberName: "",
    lastSavedAt: "",
    tokenHint: "",
    pendingTapCount: 0,
  };

  const noopFlushResult = {
    supported: true,
    configured: true,
    flushed: 0,
    dropped: 0,
    remaining: 0,
    unauthorized: false,
  };

  it("keeps Keychain credentials unchanged when the same user signs back in after sign-out", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage({
      [mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY]: "uid-andrew",
    });
    const flushPendingTaps = vi.fn().mockResolvedValue(noopFlushResult);
    const clearCredentials = vi.fn().mockResolvedValue(true);

    const outcome = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-andrew",
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });

    expect(outcome).toBe("kept");
    expect(flushPendingTaps).not.toHaveBeenCalled();
    expect(clearCredentials).not.toHaveBeenCalled();
    expect(storage.map.get(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(
      "uid-andrew",
    );
  });

  it("flushes previous user's pending taps BEFORE clearing Keychain when a different user signs in", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage({
      [mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY]: "uid-andrew",
    });
    const callOrder: string[] = [];
    const flushPendingTaps = vi.fn(async () => {
      callOrder.push("flush");
      return { ...noopFlushResult, flushed: 1 };
    });
    const clearCredentials = vi.fn(async () => {
      callOrder.push("clear");
      return true;
    });

    const outcome = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-annie",
      readStatus: async () => ({ ...configuredStatus, pendingTapCount: 1 }),
      flushPendingTaps,
      clearCredentials,
    });

    expect(outcome).toBe("cleared");
    expect(callOrder).toEqual(["flush", "clear"]);
    expect(storage.map.has(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(false);
  });

  it("retains owner UID to retry if clearing another user's Keychain fails", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage({
      [mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY]: "uid-andrew",
    });
    const flushPendingTaps = vi.fn().mockResolvedValue(noopFlushResult);
    const clearCredentials = vi.fn().mockResolvedValue(false);

    const outcome = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-annie",
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });

    expect(outcome).toBe("clear_failed");
    expect(storage.map.get(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(
      "uid-andrew",
    );
  });

  it("preserves private key on legacy upgrade when user renamed their own display name, while clearing if name belongs to another member", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage();
    const flushPendingTaps = vi.fn().mockResolvedValue(noopFlushResult);
    const clearCredentials = vi.fn().mockResolvedValue(true);

    // Wait for linked member before deciding ownership.
    const pending = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-andrew",
      memberDisplayName: null,
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });
    expect(pending).toBe("pending_member");
    expect(clearCredentials).not.toHaveBeenCalled();

    // Another household member ("Annie") signs in where legacy Keychain belongs to "Andrew" (in otherMemberDisplayNames) -> flush + clear!
    const otherMemberConflict = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-annie",
      memberDisplayName: "Annie",
      otherMemberDisplayNames: ["Andrew"],
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });
    expect(otherMemberConflict).toBe("cleared");
    expect(flushPendingTaps).toHaveBeenCalledTimes(1);
    expect(clearCredentials).toHaveBeenCalledTimes(1);

    // Same user renamed their display name ("Andrew" -> "Andy Chen") while other member is "Annie" -> DO NOT wipe key!
    flushPendingTaps.mockClear();
    clearCredentials.mockClear();
    const renamedSelf = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-andrew",
      memberDisplayName: "Andy Chen",
      otherMemberDisplayNames: ["Annie"],
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });
    expect(renamedSelf).toBe("backfilled");
    expect(clearCredentials).not.toHaveBeenCalled();
    expect(storage.map.get(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(
      "uid-andrew",
    );
  });

  it("records missing owner UID before sign-out without overwriting an existing owner", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage();

    expect(
      await mod.recordWalletShortcutOwnerIfMissing({
        storage,
        authUserId: "uid-andrew",
        readStatus: async () => unconfiguredStatus,
      }),
    ).toBe(false);
    expect(storage.map.has(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(false);

    expect(
      await mod.recordWalletShortcutOwnerIfMissing({
        storage,
        authUserId: "uid-andrew",
        readStatus: async () => configuredStatus,
      }),
    ).toBe(true);
    expect(storage.map.get(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(
      "uid-andrew",
    );

    // Does not overwrite already recorded owner.
    expect(
      await mod.recordWalletShortcutOwnerIfMissing({
        storage,
        authUserId: "uid-annie",
        readStatus: async () => configuredStatus,
      }),
    ).toBe(false);
    expect(storage.map.get(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(
      "uid-andrew",
    );
  });

  it("cleans up stale owner UID when Keychain is unconfigured and respects stale guard", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage({
      [mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY]: "uid-andrew",
    });

    const unconfigured = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-andrew",
      readStatus: async () => unconfiguredStatus,
    });
    expect(unconfigured).toBe("unconfigured");
    expect(storage.map.has(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY)).toBe(false);

    const flushPendingTaps = vi.fn().mockResolvedValue(noopFlushResult);
    const clearCredentials = vi.fn().mockResolvedValue(true);
    storage.map.set(mod.WALLET_SHORTCUT_OWNER_STORAGE_KEY, "uid-andrew");
    let stale = false;
    const aborted = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-annie",
      isStale: () => stale,
      readStatus: async () => {
        stale = true;
        return configuredStatus;
      },
      flushPendingTaps,
      clearCredentials,
    });
    expect(aborted).toBe("stale");
    expect(flushPendingTaps).not.toHaveBeenCalled();
    expect(clearCredentials).not.toHaveBeenCalled();
  });

  it("flushes then clears legacy Keychain immediately on in-session account switch without waiting for member profile", async () => {
    const mod = await import("../walletShortcutNative");
    const storage = createMemoryStorage();
    const callOrder: string[] = [];
    const flushPendingTaps = vi.fn(async () => {
      callOrder.push("flush");
      return noopFlushResult;
    });
    const clearCredentials = vi.fn(async () => {
      callOrder.push("clear");
      return true;
    });

    const outcome = await mod.reconcileWalletShortcutOwner({
      storage,
      authUserId: "uid-annie",
      previousAuthUserId: "uid-andrew",
      memberDisplayName: null,
      readStatus: async () => configuredStatus,
      flushPendingTaps,
      clearCredentials,
    });

    expect(outcome).toBe("cleared");
    expect(callOrder).toEqual(["flush", "clear"]);
  });
});
