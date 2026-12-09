import { describe, expect, it, vi } from "vitest";
import { DemoBudgetRepository, SupabaseBudgetRepository } from "../repository";
import {
  DEFAULT_WALLET_CONNECT_PREFS,
  EMPTY_STRING_SHA256,
  INGEST_TOKEN_PREFIX,
  SHORTCUT_TOKEN_PLACEHOLDER,
  buildShortcutAiPrompt,
  deriveWalletConnectionStatus,
  encodeBase64Url,
  formatLastTapDate,
  generateIngestTokenPair,
  getSharedShortcutIcloudUrl,
  getWalletConnectStorageKey,
  isAllowedIcloudShortcutUrl,
  isAllowedWebhookUrl,
  isSyntheticWalletTestTap,
  isValidSha256Hex,
  maskIngestToken,
  parseWalletConnectPrefs,
  sendApplePayTestTap,
} from "../walletConnect";
import { sha256Hex } from "../id";

describe("walletConnect helpers", () => {
  it("encodes RFC 4648 unpadded base64url accurately", () => {
    expect(encodeBase64Url(new Uint8Array([0, 1, 2]))).toBe("AAEC");
    expect(encodeBase64Url(new Uint8Array([255, 254]))).toBe("__4");
    expect(encodeBase64Url(new Uint8Array([251]))).toBe("-w");
  });

  it("generates a 256-bit prefixed token paired with its exact lowercase SHA-256 hash", async () => {
    const pair = await generateIngestTokenPair();
    expect(pair.token.startsWith(INGEST_TOKEN_PREFIX)).toBe(true);
    // 32 bytes base64url unpadded = 43 chars + 3-char "bg_" prefix = 46 chars.
    expect(pair.token).toHaveLength(46);
    expect(pair.token).toMatch(/^bg_[A-Za-z0-9_-]{43}$/);
    expect(isValidSha256Hex(pair.tokenHash)).toBe(true);
    expect(await sha256Hex(pair.token)).toBe(pair.tokenHash);

    // Uniqueness sanity check across two fresh tokens.
    const pair2 = await generateIngestTokenPair();
    expect(pair2.token).not.toBe(pair.token);
    expect(pair2.tokenHash).not.toBe(pair.tokenHash);
  });

  it("rejects empty, malformed, and wrong-length SHA-256 token hashes", () => {
    expect(isValidSha256Hex(EMPTY_STRING_SHA256)).toBe(false);
    expect(isValidSha256Hex("")).toBe(false);
    expect(isValidSha256Hex(null)).toBe(false);
    expect(isValidSha256Hex("abc123")).toBe(false);
    expect(isValidSha256Hex("z".repeat(64))).toBe(false);
    expect(isValidSha256Hex("A".repeat(64))).toBe(true);
  });

  it("fails closed when custom RNG returns wrong length or bad digest", async () => {
    await expect(
      generateIngestTokenPair({ randomBytes: () => new Uint8Array(16) }),
    ).rejects.toThrow("32 cryptographically random bytes");
    await expect(
      generateIngestTokenPair({
        randomBytes: () => new Uint8Array(32),
        digestSha256: async () => EMPTY_STRING_SHA256,
      }),
    ).rejects.toThrow("invalid SHA-256");
  });

  it("masks tokens while keeping only prefix and trailing 4 characters", () => {
    expect(maskIngestToken("short")).toBe("••••••••");
    const masked = maskIngestToken("bg_1234567890abcdefghijklmnopqrstuvwxyzABCD");
    expect(masked.startsWith("bg_1234")).toBe(true);
    expect(masked.endsWith("ABCD")).toBe(true);
    expect(masked).not.toContain("mnop");
  });

  it("scopes storage keys per authenticated user or demo member and parses safely", () => {
    expect(getWalletConnectStorageKey(false, "uid-1")).toBe(
      "budget_app_wallet_connect_v1:uid-1",
    );
    expect(getWalletConnectStorageKey(true, null, "m-1")).toBe(
      "budget_app_wallet_connect_v1:demo:m-1",
    );
    expect(parseWalletConnectPrefs(null)).toEqual(DEFAULT_WALLET_CONNECT_PREFS);
    expect(parseWalletConnectPrefs("{invalid")).toEqual(
      DEFAULT_WALLET_CONNECT_PREFS,
    );
    expect(
      parseWalletConnectPrefs(
        JSON.stringify({
          status: "completed",
          updatedAt: "2026-12-08T10:00:00Z",
          tokenRotatedAt: "2026-12-08T09:55:00Z",
        }),
      ),
    ).toEqual({
      status: "completed",
      updatedAt: "2026-12-08T10:00:00Z",
      tokenRotatedAt: "2026-12-08T09:55:00Z",
    });
  });

  it("derives live connection status and auto-prompt eligibility accurately", () => {
    const fresh = deriveWalletConnectionStatus(
      [
        {
          source: "manual",
          status: "logged",
          occurredAt: "2026-12-01T00:00:00Z",
        },
      ],
      DEFAULT_WALLET_CONNECT_PREFS,
    );
    expect(fresh).toMatchObject({
      verifiedLive: false,
      markedReady: false,
      shortcutTxCount: 0,
      lastTapAt: null,
      shouldAutoPrompt: true,
    });

    const dismissed = deriveWalletConnectionStatus([], {
      status: "dismissed",
      updatedAt: "2026-12-08T00:00:00Z",
      tokenRotatedAt: null,
    });
    expect(dismissed.shouldAutoPrompt).toBe(false);
    expect(dismissed.markedReady).toBe(false);

    const rotated = deriveWalletConnectionStatus([], {
      status: "dismissed",
      updatedAt: "2026-12-08T00:00:00Z",
      tokenRotatedAt: "2026-12-08T00:00:00Z",
    });
    expect(rotated.markedReady).toBe(true);

    const live = deriveWalletConnectionStatus(
      [
        {
          source: "apple_pay_shortcut",
          status: "logged",
          occurredAt: "2026-12-06T09:00:00Z",
        },
        {
          source: "apple_pay_shortcut",
          status: "inbox",
          occurredAt: "2026-12-08T14:20:00Z",
        },
      ],
      DEFAULT_WALLET_CONNECT_PREFS,
    );
    expect(live).toMatchObject({
      verifiedLive: true,
      shortcutTxCount: 2,
      lastTapAt: "2026-12-08T14:20:00Z",
      shouldAutoPrompt: false,
    });
  });

  it("excludes synthetic $0.01 Apple Wallet Test Tap rows from live verification", () => {
    const syntheticByDesc = {
      source: "apple_pay_shortcut" as const,
      status: "inbox" as const,
      occurredAt: "2026-12-09T10:00:00Z",
      amountCents: 1,
      description: "Apple Wallet Test Tap",
      merchantRaw: null,
    };
    const syntheticByMerchant = {
      source: "apple_pay_shortcut" as const,
      status: "logged" as const,
      occurredAt: "2026-12-09T11:00:00Z",
      amountCents: 1,
      description: "Test",
      merchantRaw: "APPLE WALLET TEST TAP",
    };
    const realOneCent = {
      source: "apple_pay_shortcut" as const,
      status: "inbox" as const,
      occurredAt: "2026-12-08T08:30:00Z",
      amountCents: 1,
      description: "Corner Store",
      merchantRaw: "CORNER STORE",
    };

    expect(isSyntheticWalletTestTap(syntheticByDesc)).toBe(true);
    expect(isSyntheticWalletTestTap(syntheticByMerchant)).toBe(true);
    expect(isSyntheticWalletTestTap(realOneCent)).toBe(false);
    expect(
      isSyntheticWalletTestTap({ ...syntheticByDesc, amountCents: 250 }),
    ).toBe(false);

    const onlySynthetic = deriveWalletConnectionStatus(
      [syntheticByDesc, syntheticByMerchant],
      DEFAULT_WALLET_CONNECT_PREFS,
    );
    expect(onlySynthetic).toMatchObject({
      verifiedLive: false,
      shortcutTxCount: 0,
      lastTapAt: null,
      shouldAutoPrompt: true,
    });

    const mixed = deriveWalletConnectionStatus(
      [syntheticByDesc, realOneCent, syntheticByMerchant],
      DEFAULT_WALLET_CONNECT_PREFS,
    );
    expect(mixed).toMatchObject({
      verifiedLive: true,
      shortcutTxCount: 1,
      lastTapAt: "2026-12-08T08:30:00Z",
      shouldAutoPrompt: false,
    });
  });

  it("enforces HTTPS or loopback URLs for test webhook calls", () => {
    expect(
      isAllowedWebhookUrl(
        "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay",
      ),
    ).toBe(true);
    expect(isAllowedWebhookUrl("http://localhost:54321/functions/v1/ingest")).toBe(
      true,
    );
    expect(isAllowedWebhookUrl("http://127.0.0.1:8080/test")).toBe(true);
    expect(isAllowedWebhookUrl("http://evil.example.com/hook")).toBe(false);
    expect(isAllowedWebhookUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedWebhookUrl("")).toBe(false);
  });

  it("sends authenticated test taps and handles 201, 200 deduplicated, 401, and network errors", async () => {
    const fetchOk = vi.fn(async () =>
      new Response(JSON.stringify({ deduplicated: false }), { status: 201 }),
    );
    const ok = await sendApplePayTestTap({
      webhookUrl: "https://example.supabase.co/functions/v1/ingest-apple-pay",
      token: "bg_sample_token_value",
      fetchImpl: fetchOk as unknown as typeof fetch,
      now: new Date("2026-12-08T12:00:00.000Z"),
      eventId: "setup-test-1",
    });
    expect(ok).toEqual({ ok: true, deduplicated: false });
    expect(fetchOk).toHaveBeenCalledTimes(1);
    const [, init] = fetchOk.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["X-Ingest-Token"]).toBe(
      "bg_sample_token_value",
    );
    expect(JSON.parse(String(init.body))).toMatchObject({
      merchant: "Apple Wallet Test Tap",
      amount: "$0.01",
      client_event_id: "setup-test-1",
    });

    const fetch401 = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const unauth = await sendApplePayTestTap({
      webhookUrl: "https://example.supabase.co/functions/v1/ingest-apple-pay",
      token: "bg_wrong",
      fetchImpl: fetch401 as unknown as typeof fetch,
    });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) expect(unauth.error).toContain("401");

    const fetchErr = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const net = await sendApplePayTestTap({
      webhookUrl: "https://example.supabase.co/functions/v1/ingest-apple-pay",
      token: "bg_sample",
      fetchImpl: fetchErr as unknown as typeof fetch,
    });
    expect(net.ok).toBe(false);

    const missingTok = await sendApplePayTestTap({
      webhookUrl: "https://example.supabase.co/functions/v1/ingest-apple-pay",
      token: "   ",
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(missingTok.ok).toBe(false);

    const badUrl = await sendApplePayTestTap({
      webhookUrl: "http://insecure.example.com/hook",
      token: "bg_sample",
      fetchImpl: fetchOk as unknown as typeof fetch,
    });
    expect(badUrl.ok).toBe(false);
  });

  it("validates token rotation RPC contract on Demo and Supabase repositories", async () => {
    const demo = new DemoBudgetRepository();
    await expect(demo.rotateMyIngestToken("not-a-hash")).rejects.toThrow(
      "Invalid SHA-256",
    );
    const validHash = "a".repeat(64);
    const demoRes = await demo.rotateMyIngestToken(validHash);
    expect(demoRes.memberId).toBeTruthy();
    expect(Date.parse(demoRes.rotatedAt)).not.toBeNaN();

    const rpc = vi.fn(async () => ({
      data: { member_id: "m-42", rotated_at: "2026-12-08T12:34:56Z" },
      error: null,
    }));
    const supa = new SupabaseBudgetRepository(
      { rpc } as unknown as ConstructorParameters<
        typeof SupabaseBudgetRepository
      >[0],
      "00000000-0000-4000-8000-000000000001",
    );
    await expect(supa.rotateMyIngestToken(EMPTY_STRING_SHA256)).rejects.toThrow(
      "Invalid SHA-256",
    );
    const supaRes = await supa.rotateMyIngestToken("B".repeat(64));
    expect(rpc).toHaveBeenCalledWith("rotate_my_ingest_token", {
      p_token_hash: "b".repeat(64),
    });
    expect(supaRes).toEqual({
      memberId: "m-42",
      rotatedAt: "2026-12-08T12:34:56Z",
    });
  });

  it("formats last tap dates cleanly", () => {
    expect(formatLastTapDate(null)).toBeNull();
    expect(formatLastTapDate("not-a-date")).toBeNull();
    expect(
      formatLastTapDate("2026-12-08T10:00:00Z", { timeZone: "UTC" }),
    ).toBe("Dec 8");
  });

  it("builds a redacted AI shortcut prompt by default and validates iCloud shortcut URLs", () => {
    const url = "https://evjfkesmesbqnlxzdnip.supabase.co/functions/v1/ingest-apple-pay";
    const redacted = buildShortcutAiPrompt({ webhookUrl: url, token: "bg_secret_123" });
    expect(redacted).toContain(url);
    expect(redacted).toContain(SHORTCUT_TOKEN_PLACEHOLDER);
    expect(redacted).not.toContain("bg_secret_123");

    const embedded = buildShortcutAiPrompt({
      webhookUrl: url,
      token: "bg_secret_123",
      includeToken: true,
    });
    expect(embedded).toContain("bg_secret_123");
    expect(embedded).not.toContain(SHORTCUT_TOKEN_PLACEHOLDER);

    expect(
      isAllowedIcloudShortcutUrl("https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef"),
    ).toBe(true);
    expect(isAllowedIcloudShortcutUrl("http://www.icloud.com/shortcuts/0123456789abcdef")).toBe(false);
    expect(isAllowedIcloudShortcutUrl("https://evil.example.com/shortcuts/0123456789abcdef")).toBe(false);
    expect(getSharedShortcutIcloudUrl("https://icloud.com/shortcuts/0123456789abcdef")).toBe(
      "https://icloud.com/shortcuts/0123456789abcdef",
    );
    expect(getSharedShortcutIcloudUrl("invalid")).toBeNull();
  });
});
