import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CryptoIntTypedArray,
  generateUuid,
  getCurrentMonthKey,
  getLocalTodayIso,
  installCryptoRandomProvider,
} from "../id";

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("id helpers & CSPRNG provider", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "crypto",
  );

  afterEach(() => {
    installCryptoRandomProvider(null);
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "crypto", originalDescriptor);
    } else {
      delete (globalThis as { crypto?: unknown }).crypto;
    }
  });

  it("generates lowercase RFC 4122 UUID v4 using Web Crypto randomUUID", () => {
    const id = generateUuid();
    expect(id).toMatch(UUID_V4_RE);
  });

  it("falls back to Web Crypto getRandomValues when randomUUID is absent", () => {
    Object.defineProperty(globalThis, "crypto", {
      value: {
        getRandomValues<T extends ArrayBufferView>(arr: T): T {
          new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).fill(0xff);
          return arr;
        },
      },
      configurable: true,
      writable: true,
    });

    const id = generateUuid();
    expect(id).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
    expect(id).toMatch(UUID_V4_RE);
  });

  it("backfills globalThis.crypto on Hermes when undefined and normalizes UUID casing", () => {
    Object.defineProperty(globalThis, "crypto", {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const randomUUID = vi.fn(() => "A1B2C3D4-E5F6-4789-ABCD-0123456789EF");
    const getRandomValuesSpy = vi.fn();
    const getRandomValues = <T extends CryptoIntTypedArray>(arr: T): T => {
      getRandomValuesSpy(arr.byteLength);
      new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).fill(0x12);
      return arr;
    };

    installCryptoRandomProvider({ randomUUID, getRandomValues });

    expect(typeof globalThis.crypto.randomUUID).toBe("function");
    expect(typeof globalThis.crypto.getRandomValues).toBe("function");
    expect(generateUuid()).toBe("a1b2c3d4-e5f6-4789-abcd-0123456789ef");
    expect(randomUUID).toHaveBeenCalledTimes(1);

    const buf = new Uint8Array(4);
    globalThis.crypto.getRandomValues(buf);
    expect(Array.from(buf)).toEqual([0x12, 0x12, 0x12, 0x12]);
    expect(getRandomValuesSpy).toHaveBeenCalledWith(4);
  });

  it("uses registered provider even when globalThis.crypto is frozen/undefined", () => {
    Object.defineProperty(globalThis, "crypto", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const frozenTarget = Object.freeze({});
    installCryptoRandomProvider(
      {
        getRandomValues(arr) {
          new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).fill(0x00);
          return arr;
        },
      },
      frozenTarget,
    );

    expect(generateUuid()).toBe("00000000-0000-4000-8000-000000000000");

    installCryptoRandomProvider(
      { randomUUID: () => "12345678-1234-4123-8123-1234567890AB" },
      frozenTarget,
    );
    expect(generateUuid()).toBe("12345678-1234-4123-8123-1234567890ab");
  });

  it("backfills only missing methods without overwriting existing Web Crypto methods", () => {
    const nativeGetRandom = <T extends CryptoIntTypedArray>(arr: T): T => arr;
    const providerGetRandom = <T extends CryptoIntTypedArray>(arr: T): T => arr;
    const providerUuid = vi.fn(() => "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    const target: { crypto?: Record<string, unknown> } = {
      crypto: { getRandomValues: nativeGetRandom },
    };

    installCryptoRandomProvider(
      { getRandomValues: providerGetRandom, randomUUID: providerUuid },
      target,
    );

    expect(target.crypto?.getRandomValues).toBe(nativeGetRandom);
    expect(typeof target.crypto?.randomUUID).toBe("function");
    expect((target.crypto?.randomUUID as () => string)()).toBe(
      "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    );
  });

  it("ignores read-only partial crypto objects without throwing", () => {
    const readOnlyCrypto = Object.freeze({});
    const target = { crypto: readOnlyCrypto };
    expect(() =>
      installCryptoRandomProvider(
        {
          randomUUID: () => "11111111-2222-4333-8444-555555555555",
          getRandomValues: (arr) => arr,
        },
        target,
      ),
    ).not.toThrow();
  });

  it("fails closed when no cryptographically secure random source exists", () => {
    Object.defineProperty(globalThis, "crypto", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    expect(() => generateUuid()).toThrow(
      "Cryptographically secure random source unavailable",
    );
  });

  it("formats local ISO date and month key", () => {
    const sample = new Date(2026, 11, 8, 9, 30, 0);
    expect(getLocalTodayIso(sample)).toBe("2026-12-08");
    expect(getCurrentMonthKey(sample)).toBe("2026-12");
  });
});
