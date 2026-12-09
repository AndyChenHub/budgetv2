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

describe("walletShortcutNative Keychain bridge", () => {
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
    });
    expect(
      await mod.saveWalletShortcutCredentials({
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        token: "bg_token_1234",
        memberName: "Andrew",
      }),
    ).toMatchObject({ supported: false, configured: false });
    expect(await mod.clearWalletShortcutCredentials()).toBe(false);
  });

  it("saves HTTPS credentials, reads masked status, validates input, and clears on sign-out", async () => {
    const fake = {
      getStatusAsync: vi.fn().mockResolvedValue({
        supported: true,
        configured: true,
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        memberName: "Andrew",
        lastSavedAt: "2026-12-09T00:00:00Z",
        tokenHint: "••••ABCD",
      }),
      saveCredentialsAsync: vi.fn().mockResolvedValue({
        supported: true,
        configured: true,
        webhookUrl: "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
        memberName: "Andrew",
        lastSavedAt: "2026-12-09T00:01:00Z",
        tokenHint: "••••WXYZ",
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
    expect(fake.saveCredentialsAsync).toHaveBeenCalledWith(
      "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
      "bg_test_WXYZ",
      "Andrew",
    );

    expect(await mod.clearWalletShortcutCredentials()).toBe(true);
  });

  it("handles native exceptions gracefully on read and clear", async () => {
    mockRequireOptionalNativeModule.mockReturnValue({
      getStatusAsync: vi.fn().mockRejectedValue(new Error("keychain locked")),
      saveCredentialsAsync: vi.fn(),
      clearCredentialsAsync: vi.fn().mockRejectedValue(new Error("boom")),
    });
    const mod = await import("../walletShortcutNative");
    expect((await mod.readWalletShortcutStatus()).supported).toBe(false);
    expect(await mod.clearWalletShortcutCredentials()).toBe(false);
  });
});
