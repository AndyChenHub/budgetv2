import { describe, expect, it, vi } from "vitest";
import {
  AUTO_CHECK_COOLDOWN_MS,
  DEFAULT_OTA_PREFS,
  MAX_OTA_BUNDLE_BYTES,
  buildCacheBustedBundleUrl,
  buildSideloadStoreUrl,
  evaluateOtaManifest,
  fetchOtaManifest,
  formatOtaTimestamp,
  formatShortSha,
  friendlyOtaError,
  getGithubRepoUrl,
  getOtaManifestUrl,
  isAllowedOtaBundleUrl,
  parseOtaManifest,
  parseOtaPrefs,
  sameCommitSha,
  shouldAutoDownloadManifest,
  shouldRunAutoCheck,
  type NativeOtaMetadata,
  type OtaManifest,
} from "../otaUpdate";

const REPO = "AndyChenHub/budgetv2";
const VALID_HASH = "a".repeat(64);
const OTHER_HASH = "b".repeat(64);
const VALID_SHA = "1234567890abcdef1234567890abcdef12345678";
const OLD_SHA = "fedcba0987654321fedcba0987654321fedcba09";

function makeRawManifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    channel: "production",
    platform: "ios",
    version: "1.4.1",
    runtimeKey: "rt-4d8c4280a260",
    sha: VALID_SHA,
    shortSha: VALID_SHA.slice(0, 7),
    message: "feat(mobile): polish summary chart tooltip\nextra line",
    publishedAt: "2026-12-09T01:00:00Z",
    bundleUrl: `https://github.com/${REPO}/releases/download/ota-latest/budget-ios-ota.hbc`,
    bundleFileName: "budget-ios-ota.hbc",
    bundleSha256: VALID_HASH,
    bundleSize: 4_720_000,
    format: "hbc",
    ...overrides,
  };
}

function makeManifest(overrides: Partial<OtaManifest> = {}): OtaManifest {
  const parsed = parseOtaManifest(makeRawManifest(), REPO);
  if (!parsed.ok) throw new Error(parsed.error);
  return { ...parsed.manifest, ...overrides };
}

function makeNativeMeta(
  overrides: Partial<NativeOtaMetadata> = {},
): NativeOtaMetadata {
  return {
    version: "1.4.1",
    sha: VALID_SHA,
    message: "feat: update",
    publishedAt: "2026-12-09T01:00:00Z",
    installedAt: "2026-12-09T01:05:00Z",
    bundleSha256: VALID_HASH,
    bundleFileName: "bundle-aaaaaaaaaaaa.hbc",
    bundleSize: 4_720_000,
    format: "hbc",
    runtimeKey: "rt-4d8c4280a260",
    installedOnIpaVersion: "1.4.0",
    installedOnIpaBuild: "15",
    healthy: true,
    pendingAttempts: 0,
    ...overrides,
  };
}

describe("otaUpdate URL helpers & pinning", () => {
  it("builds canonical ota-latest manifest and repo URLs", () => {
    expect(getOtaManifestUrl(REPO)).toBe(
      "https://github.com/AndyChenHub/budgetv2/releases/download/ota-latest/ota-manifest.json",
    );
    expect(getGithubRepoUrl(REPO)).toBe(
      "https://github.com/AndyChenHub/budgetv2",
    );
  });

  it("allows only HTTPS github.com release download URLs for the expected repo", () => {
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/ota-latest/budget-ios-ota.hbc`,
        REPO,
      ),
    ).toBe(true);
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/ANDYCHENHUB/BUDGETV2/releases/download/ota-latest/budget-ios-ota.hbc`,
        REPO,
      ),
    ).toBe(true);
    // Reject HTTP, other repos, arbitrary GitHub paths, and direct CDN spoofs.
    expect(
      isAllowedOtaBundleUrl(
        `http://github.com/${REPO}/releases/download/ota-latest/budget-ios-ota.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        "https://github.com/evil/budgetv2/releases/download/ota-latest/budget-ios-ota.hbc",
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        "https://objects.githubusercontent.com/evil/bundle.hbc",
        REPO,
      ),
    ).toBe(false);
    expect(isAllowedOtaBundleUrl("not a url", REPO)).toBe(false);
    // Reject literal and percent-encoded path traversal segments & credentials (SD16).
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/ota-latest/../../evil/bundle.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/%2e%2e/bundle.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/ota-latest%2fbundle.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/ota-latest%5cbundle.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        `https://user:pass@github.com/${REPO}/releases/download/ota-latest/bundle.hbc`,
        REPO,
      ),
    ).toBe(false);
    expect(
      isAllowedOtaBundleUrl(
        `https://github.com/${REPO}/releases/download/`,
        REPO,
      ),
    ).toBe(false);
  });

  it("appends deterministic sha cache-buster query param", () => {
    const out = buildCacheBustedBundleUrl(
      `https://github.com/${REPO}/releases/download/ota-latest/budget-ios-ota.hbc`,
      "ABCDEF0123456789".repeat(4),
    );
    expect(out).toBe(
      `https://github.com/${REPO}/releases/download/ota-latest/budget-ios-ota.hbc?sha=abcdef012345`,
    );
  });

  it("builds sideload store source URLs with URL encoding", () => {
    const src = `https://github.com/${REPO}/releases/latest/download/source.json`;
    expect(buildSideloadStoreUrl("sidestore", src)).toBe(
      `sidestore://source?url=${encodeURIComponent(src)}`,
    );
    expect(buildSideloadStoreUrl("altstore", src)).toBe(
      `altstore://source?url=${encodeURIComponent(src)}`,
    );
    expect(buildSideloadStoreUrl("flarestore", src)).toBe(
      `flarestore://source?url=${encodeURIComponent(src)}`,
    );
  });
});

describe("parseOtaManifest", () => {
  it("parses and sanitizes a valid Hermes .hbc manifest", () => {
    const res = parseOtaManifest(makeRawManifest(), REPO);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.manifest.version).toBe("1.4.1");
    expect(res.manifest.shortSha).toBe("1234567");
    expect(res.manifest.message).toBe(
      "feat(mobile): polish summary chart tooltip extra line",
    );
    expect(res.manifest.format).toBe("hbc");
    expect(res.manifest.bundleSha256).toBe(VALID_HASH);
  });

  it("rejects untrusted hosts, wrong repo, bad checksum, bad runtimeKey, bad bounds", () => {
    expect(parseOtaManifest(null, REPO).ok).toBe(false);
    expect(parseOtaManifest([], REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ schemaVersion: 2 }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ platform: "android" }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ version: "invalid" }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ runtimeKey: "bad" }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ sha: "xyz" }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ bundleSha256: "abc" }), REPO).ok).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ bundleSize: 100 }), REPO).ok).toBe(false);
    expect(
      parseOtaManifest(makeRawManifest({ bundleSize: MAX_OTA_BUNDLE_BYTES + 1 }), REPO).ok,
    ).toBe(false);
    expect(parseOtaManifest(makeRawManifest({ format: "wasm" }), REPO).ok).toBe(false);
    expect(
      parseOtaManifest(
        makeRawManifest({
          bundleUrl: "https://evil.example.com/releases/download/ota-latest/a.hbc",
        }),
        REPO,
      ).ok,
    ).toBe(false);
  });

  it("replaces unsafe traversal bundleFileName with safe default", () => {
    const res = parseOtaManifest(
      makeRawManifest({ bundleFileName: "../evil.hbc", format: "js" }),
      REPO,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.manifest.bundleFileName).toBe("budget-ios-ota.jsbundle");
    }
  });
});

describe("evaluateOtaManifest & auto-download guardrails", () => {
  it("flags native_update_required when runtimeKey mismatches", () => {
    const ev = evaluateOtaManifest(makeManifest({ runtimeKey: "rt-ffffffffffff" }), {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: null,
      rollback: null,
    });
    expect(ev.status).toBe("native_update_required");
  });

  it("fails closed when local runtimeKey is empty and blocks downgrades below active OTA version (SD16)", () => {
    const emptyRuntimeEv = evaluateOtaManifest(makeManifest(), {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "   ",
      bootedBundleSha: "",
      activeOta: null,
      rollback: null,
    });
    expect(emptyRuntimeEv.status).toBe("native_update_required");

    const activeNewer = makeNativeMeta({
      version: "1.5.0",
      sha: OLD_SHA,
      bundleSha256: OTHER_HASH,
    });
    const downgradeEv = evaluateOtaManifest(
      makeManifest({ version: "1.4.9", sha: VALID_SHA, bundleSha256: VALID_HASH }),
      {
        bundledVersion: "1.4.0",
        bundledCommitSha: OLD_SHA,
        runtimeKey: "rt-4d8c4280a260",
        bootedBundleSha: OTHER_HASH,
        activeOta: activeNewer,
        rollback: null,
      },
    );
    expect(downgradeEv).toMatchObject({ status: "up_to_date", reason: "ota_newer" });
  });

  it("maps raw OTA runtime, HTTP, CORS, and integrity errors to friendly copy (US8)", () => {
    expect(friendlyOtaError("GitHub OTA check failed (HTTP 503).")).not.toMatch(/503/);
    expect(friendlyOtaError("GitHub OTA check failed (HTTP 429).")).toMatch(/few minutes/i);
    expect(
      friendlyOtaError("In-app OTA applies to Release .ipa builds (Debug uses Metro live reload)."),
    ).not.toMatch(/Metro/i);
    expect(friendlyOtaError("browser CORS blocks direct release JSON fetches")).toMatch(
      /web preview/i,
    );
    expect(friendlyOtaError("SHA-256 checksum mismatch for bundle")).toMatch(/verified/i);
    expect(friendlyOtaError("Network request failed")).toMatch(/offline|reached/i);
  });

  it("never downgrades a newly sideloaded .ipa with a higher SemVer", () => {
    const ev = evaluateOtaManifest(makeManifest({ version: "1.4.0" }), {
      bundledVersion: "1.5.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: null,
      rollback: null,
    });
    expect(ev).toMatchObject({ status: "up_to_date", reason: "bundled_newer" });
  });

  it("reports up_to_date when bundled IPA already contains the exact commit SHA", () => {
    const ev = evaluateOtaManifest(makeManifest({ version: "1.4.0" }), {
      bundledVersion: "1.4.0",
      bundledCommitSha: VALID_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: null,
      rollback: null,
    });
    expect(ev).toMatchObject({ status: "up_to_date", reason: "bundled_current" });
  });

  it("reports up_to_date when running the exact same booted OTA bundle", () => {
    const active = makeNativeMeta({ bundleSha256: VALID_HASH });
    const ev = evaluateOtaManifest(makeManifest({ bundleSha256: VALID_HASH }), {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: VALID_HASH,
      activeOta: active,
      rollback: null,
    });
    expect(ev).toMatchObject({ status: "up_to_date", reason: "ota_current" });
  });

  it("reports ready_to_reload when bundle is staged on disk but not yet booted", () => {
    const active = makeNativeMeta({ bundleSha256: VALID_HASH, healthy: false });
    const ev = evaluateOtaManifest(makeManifest({ bundleSha256: VALID_HASH }), {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: active,
      rollback: null,
    });
    expect(ev.status).toBe("ready_to_reload");
  });

  it("detects update_available for newer commit on same SemVer and pauses auto-download after rollback or explicit revert", () => {
    const manifest = makeManifest({ version: "1.4.0", bundleSha256: OTHER_HASH });
    const cleanEv = evaluateOtaManifest(manifest, {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: null,
      rollback: null,
    });
    expect(cleanEv).toMatchObject({
      status: "update_available",
      previouslyRolledBack: false,
    });
    expect(
      shouldAutoDownloadManifest(cleanEv, DEFAULT_OTA_PREFS, {
        supported: true,
        isDebug: false,
      }),
    ).toBe(true);
    expect(
      shouldAutoDownloadManifest(cleanEv, DEFAULT_OTA_PREFS, {
        supported: true,
        isDebug: true,
      }),
    ).toBe(false);
    expect(
      shouldAutoDownloadManifest(
        cleanEv,
        { ...DEFAULT_OTA_PREFS, autoUpdate: false },
        { supported: true, isDebug: false },
      ),
    ).toBe(false);
    expect(
      shouldAutoDownloadManifest(
        cleanEv,
        { ...DEFAULT_OTA_PREFS, skippedAutoSha: VALID_SHA.slice(0, 7) },
        { supported: true, isDebug: false },
      ),
    ).toBe(false);

    const rolledBackEv = evaluateOtaManifest(manifest, {
      bundledVersion: "1.4.0",
      bundledCommitSha: OLD_SHA,
      runtimeKey: "rt-4d8c4280a260",
      bootedBundleSha: "",
      activeOta: null,
      rollback: {
        sha: VALID_SHA,
        version: "1.4.0",
        reason: "boot failed",
        at: "2026-12-09T01:02:00Z",
      },
    });
    expect(rolledBackEv).toMatchObject({
      status: "update_available",
      previouslyRolledBack: true,
    });
    expect(
      shouldAutoDownloadManifest(rolledBackEv, DEFAULT_OTA_PREFS, {
        supported: true,
        isDebug: false,
      }),
    ).toBe(false);
  });
});

describe("prefs, cooldown, formatting, and fetchOtaManifest", () => {
  it("defaults autoUpdate to true and handles corrupt JSON", () => {
    expect(parseOtaPrefs(null)).toEqual(DEFAULT_OTA_PREFS);
    expect(parseOtaPrefs("{not json")).toEqual(DEFAULT_OTA_PREFS);
    expect(
      parseOtaPrefs(
        JSON.stringify({
          autoUpdate: false,
          lastCheckedAt: "2026-12-09T01:00:00Z",
          dismissedReadySha: "abc1234",
          skippedAutoSha: "def5678",
        }),
      ),
    ).toEqual({
      autoUpdate: false,
      lastCheckedAt: "2026-12-09T01:00:00Z",
      dismissedReadySha: "abc1234",
      skippedAutoSha: "def5678",
    });
  });

  it("enforces foreground auto-check cooldown", () => {
    const now = Date.parse("2026-12-09T01:10:00Z");
    expect(shouldRunAutoCheck(DEFAULT_OTA_PREFS, now)).toBe(true);
    expect(
      shouldRunAutoCheck(
        {
          ...DEFAULT_OTA_PREFS,
          lastCheckedAt: new Date(now - AUTO_CHECK_COOLDOWN_MS + 1000).toISOString(),
        },
        now,
      ),
    ).toBe(false);
    expect(
      shouldRunAutoCheck(
        {
          ...DEFAULT_OTA_PREFS,
          lastCheckedAt: new Date(now - AUTO_CHECK_COOLDOWN_MS).toISOString(),
        },
        now,
      ),
    ).toBe(true);
  });

  it("matches commit SHA prefixes safely and formats relative timestamps", () => {
    expect(sameCommitSha("1234567", VALID_SHA)).toBe(true);
    expect(sameCommitSha("123456", VALID_SHA)).toBe(false);
    expect(formatShortSha(VALID_SHA)).toBe("1234567");
    expect(formatShortSha("")).toBe("");

    const now = new Date("2026-12-09T10:00:00Z");
    expect(formatOtaTimestamp("2026-12-09T09:59:35Z", now)).toBe("Just now");
    expect(formatOtaTimestamp("2026-12-09T09:42:00Z", now)).toBe("18m ago");
    expect(formatOtaTimestamp("2026-12-09T06:00:00Z", now)).toBe("4h ago");
    expect(formatOtaTimestamp("2026-12-01T00:00:00Z", now)).toBe("Dec 1");
    expect(formatOtaTimestamp("2025-11-15T00:00:00Z", now)).toBe("Nov 15, 2025");
    expect(formatOtaTimestamp("not-a-date", now)).toBe("");
  });

  it("handles 200 valid, 404 not published, HTTP 500, and AbortError", async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(makeRawManifest()), { status: 200 }),
    );
    const ok = await fetchOtaManifest({ repo: REPO, fetchImpl: okFetch });
    expect(ok.ok).toBe(true);

    const notFoundFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("", { status: 404 }));
    const nf = await fetchOtaManifest({ repo: REPO, fetchImpl: notFoundFetch });
    expect(nf).toEqual({ ok: false, notPublished: true });

    const errFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("", { status: 503 }));
    const fail = await fetchOtaManifest({ repo: REPO, fetchImpl: errFetch });
    expect(fail).toEqual({
      ok: false,
      notPublished: false,
      message: "GitHub OTA check failed (HTTP 503).",
    });

    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    const timeoutFetch = vi.fn<typeof fetch>().mockRejectedValue(abortErr);
    const timedOut = await fetchOtaManifest({ repo: REPO, fetchImpl: timeoutFetch });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok && !timedOut.notPublished) {
      expect(timedOut.message).toMatch(/timed out/i);
    }
  });
});
