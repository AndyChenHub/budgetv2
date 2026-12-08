import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OtaManifest } from "../otaUpdate";

const mockReloadAppAsync = vi.fn<() => Promise<void>>();
const mockRequireOptionalNativeModule = vi.fn();
let mockPlatformOS: "ios" | "android" | "web" = "ios";
let mockExtra: Record<string, unknown> = {
  otaRuntimeKey: "rt-4d8c4280a260",
  bundledCommitSha: "abcdef1234567890",
  githubRepo: "AndyChenHub/budgetv2",
};

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
}));

vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return {
        version: "1.4.0",
        ios: { buildNumber: "15" },
        extra: mockExtra,
      };
    },
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: (...args: unknown[]) =>
    mockRequireOptionalNativeModule(...args),
  reloadAppAsync: (...args: unknown[]) => mockReloadAppAsync(...(args as [])),
}));

const SAMPLE_MANIFEST: OtaManifest = {
  schemaVersion: 1,
  channel: "production",
  platform: "ios",
  version: "1.4.1",
  runtimeKey: "rt-4d8c4280a260",
  sha: "1234567890abcdef1234567890abcdef12345678",
  shortSha: "1234567",
  message: "feat: fast patch",
  publishedAt: "2026-12-09T01:00:00Z",
  bundleUrl:
    "https://github.com/AndyChenHub/budgetv2/releases/download/ota-latest/budget-ios-ota.hbc",
  bundleFileName: "budget-ios-ota.hbc",
  bundleSha256: "a".repeat(64),
  bundleSize: 4_500_000,
  format: "hbc",
};

beforeEach(() => {
  vi.resetModules();
  mockReloadAppAsync.mockReset();
  mockRequireOptionalNativeModule.mockReset();
  mockPlatformOS = "ios";
  mockExtra = {
    otaRuntimeKey: "rt-4d8c4280a260",
    bundledCommitSha: "abcdef1234567890",
    githubRepo: "AndyChenHub/budgetv2",
  };
});

describe("otaNative bridge wrapper", () => {
  it("returns fallback state cleanly when running on web or missing native module", async () => {
    mockPlatformOS = "web";
    const mod = await import("../otaNative");
    const st = await mod.readNativeOtaState();
    expect(st).toMatchObject({
      supported: false,
      bundledVersion: "1.4.0",
      bundledBuild: "15",
      bundledCommitSha: "abcdef1234567890",
      runtimeKey: "rt-4d8c4280a260",
      githubRepo: "AndyChenHub/budgetv2",
      bootedFromOta: false,
      activeOta: null,
      rollback: null,
    });
    expect(await mod.markNativeBootHealthy()).toBe(false);
    expect(await mod.clearNativeOta()).toBe(false);
    await expect(mod.downloadAndInstallNativeOta(SAMPLE_MANIFEST)).rejects.toThrow(
      /release \.ipa/i,
    );
    const unsub = mod.subscribeNativeOtaProgress(() => undefined);
    expect(() => unsub()).not.toThrow();
  });

  it("reads normalized state, activeOta, rollback, marks healthy, and clears OTA on iOS", async () => {
    const fakeNative = {
      getStateAsync: vi.fn().mockResolvedValue({
        supported: true,
        isDebug: false,
        bundledVersion: "1.4.0",
        bundledBuild: "15",
        bundledCommitSha: "abcdef1",
        runtimeKey: "rt-4d8c4280a260",
        githubRepo: "AndyChenHub/budgetv2",
        bootedFromOta: true,
        bootedBundleSha: "a".repeat(64),
        activeOta: {
          version: "1.4.1",
          sha: SAMPLE_MANIFEST.sha,
          message: "feat: fast patch",
          publishedAt: "2026-12-09T01:00:00Z",
          installedAt: "2026-12-09T01:02:00Z",
          bundleSha256: "a".repeat(64),
          bundleFileName: "bundle-aaaaaaaaaaaa.hbc",
          bundleSize: 4_500_000,
          format: "hbc",
          runtimeKey: "rt-4d8c4280a260",
          installedOnIpaVersion: "1.4.0",
          installedOnIpaBuild: "15",
          healthy: true,
          pendingAttempts: 0,
        },
        rollback: {
          sha: "9999999",
          version: "1.4.0",
          reason: "startup failed",
          at: "2026-12-08T10:00:00Z",
        },
      }),
      markBootHealthyAsync: vi.fn().mockResolvedValue(true),
      clearOtaAsync: vi.fn().mockResolvedValue(true),
      downloadAndInstallAsync: vi.fn().mockResolvedValue({
        version: "1.4.1",
        sha: SAMPLE_MANIFEST.sha,
        bundleSha256: "a".repeat(64),
        bundleSize: 4_500_000,
        format: "hbc",
      }),
      addListener: vi.fn(),
    };
    mockRequireOptionalNativeModule.mockReturnValue(fakeNative);

    const mod = await import("../otaNative");
    const st = await mod.readNativeOtaState();
    expect(st.supported).toBe(true);
    expect(st.bootedFromOta).toBe(true);
    expect(st.activeOta?.version).toBe("1.4.1");
    expect(st.rollback?.sha).toBe("9999999");

    expect(await mod.markNativeBootHealthy()).toBe(true);
    expect(await mod.clearNativeOta()).toBe(true);

    const installed = await mod.downloadAndInstallNativeOta(SAMPLE_MANIFEST);
    expect(installed.bundleSha256).toBe("a".repeat(64));
    expect(fakeNative.downloadAndInstallAsync).toHaveBeenCalledWith(
      `${SAMPLE_MANIFEST.bundleUrl}?sha=aaaaaaaaaaaa`,
      SAMPLE_MANIFEST.bundleSha256,
      "hbc",
      expect.stringContaining('"runtimeKey":"rt-4d8c4280a260"'),
    );

    mockReloadAppAsync.mockResolvedValueOnce(undefined);
    await mod.reloadIntoUpdatedBundle();
    expect(mockReloadAppAsync).toHaveBeenCalledWith("BudgetGithubOtaUpdate");
  });

  it("clamps native progress events and handles invalid download metadata or native throw", async () => {
    const listeners: Array<(payload: Record<string, unknown>) => void> = [];
    const removeSpy = vi.fn();
    const fakeNative = {
      getStateAsync: vi.fn().mockRejectedValue(new Error("boom")),
      markBootHealthyAsync: vi.fn().mockRejectedValue(new Error("boom")),
      clearOtaAsync: vi.fn().mockResolvedValue(true),
      downloadAndInstallAsync: vi.fn().mockResolvedValue({ bad: true }),
      addListener: vi.fn((_name: string, cb: (p: Record<string, unknown>) => void) => {
        listeners.push(cb);
        return { remove: removeSpy };
      }),
    };
    mockRequireOptionalNativeModule.mockReturnValue(fakeNative);

    const mod = await import("../otaNative");
    const fallback = await mod.readNativeOtaState();
    expect(fallback.supported).toBe(false);
    expect(await mod.markNativeBootHealthy()).toBe(false);
    await expect(mod.downloadAndInstallNativeOta(SAMPLE_MANIFEST)).rejects.toThrow(
      /invalid metadata/i,
    );

    const events: unknown[] = [];
    const unsub = mod.subscribeNativeOtaProgress((e) => events.push(e));
    expect(listeners).toHaveLength(1);
    listeners[0]!({ percent: 150, bytesWritten: -5, totalBytes: 100, phase: "verifying" });
    listeners[0]!({ percent: 42, bytesWritten: 42, totalBytes: 100, phase: "unknown" });
    expect(events).toEqual([
      { percent: 100, bytesWritten: 0, totalBytes: 100, phase: "verifying" },
      { percent: 42, bytesWritten: 42, totalBytes: 100, phase: "downloading" },
    ]);
    unsub();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("reloads window.location on web safely", async () => {
    mockPlatformOS = "web";
    const reloadSpy = vi.fn();
    vi.stubGlobal("window", { location: { reload: reloadSpy } });
    try {
      const mod = await import("../otaNative");
      await mod.reloadIntoUpdatedBundle();
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
