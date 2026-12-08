export type CryptoIntTypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

export interface CryptoRandomProvider {
  randomUUID?: () => string;
  getRandomValues?: <T extends CryptoIntTypedArray>(array: T) => T;
}

interface CryptoLikeGlobal {
  crypto?: {
    randomUUID?: () => string;
    getRandomValues?: <T extends CryptoIntTypedArray>(array: T) => T;
    [key: string]: unknown;
  };
}

let registeredRandomProvider: CryptoRandomProvider | null = null;

/**
 * Registers a native CSPRNG provider (e.g. `expo-crypto` on iOS/Android where
 * Hermes omits Web Crypto `globalThis.crypto`) and backfills missing methods on
 * `targetGlobal.crypto` so libraries such as `@supabase/supabase-js` work too.
 *
 * Only pass `expo-crypto` on native platforms (`Platform.OS !== "web"`), since
 * its web implementation delegates back to `globalThis.crypto`.
 */
export function installCryptoRandomProvider(
  provider: CryptoRandomProvider | null,
  targetGlobal: CryptoLikeGlobal = globalThis as unknown as CryptoLikeGlobal,
): void {
  registeredRandomProvider = provider;
  if (!provider) return;

  const existing = targetGlobal.crypto;
  if (!existing || typeof existing !== "object") {
    const polyfill: NonNullable<CryptoLikeGlobal["crypto"]> = {};
    if (typeof provider.getRandomValues === "function") {
      polyfill.getRandomValues = provider.getRandomValues.bind(provider);
    }
    if (typeof provider.randomUUID === "function") {
      polyfill.randomUUID = provider.randomUUID.bind(provider);
    }
    try {
      Object.defineProperty(targetGlobal, "crypto", {
        value: polyfill,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    } catch {
      // Frozen globalThis: generateUuid() still reads registeredRandomProvider.
    }
    return;
  }

  if (
    typeof existing.getRandomValues !== "function" &&
    typeof provider.getRandomValues === "function"
  ) {
    try {
      existing.getRandomValues = provider.getRandomValues.bind(provider);
    } catch {
      // Read-only globalThis.crypto: generateUuid() still reads registeredRandomProvider.
    }
  }
  if (
    typeof existing.randomUUID !== "function" &&
    typeof provider.randomUUID === "function"
  ) {
    try {
      existing.randomUUID = provider.randomUUID.bind(provider);
    } catch {
      // Read-only globalThis.crypto: generateUuid() still reads registeredRandomProvider.
    }
  }
}

/**
 * Generates a lowercase RFC 4122 UUID v4 using Web Crypto (Node 24, browsers)
 * or the registered native CSPRNG provider (`expo-crypto` on React Native
 * Hermes). Fails closed if no cryptographically secure source is available.
 */
export function generateUuid(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === "function") {
    return webCrypto.randomUUID().toLowerCase();
  }
  if (typeof registeredRandomProvider?.randomUUID === "function") {
    return registeredRandomProvider.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (typeof webCrypto?.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else if (typeof registeredRandomProvider?.getRandomValues === "function") {
    registeredRandomProvider.getRandomValues(bytes);
  } else {
    throw new Error("Cryptographically secure random source unavailable");
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Returns today's local calendar date formatted as `YYYY-MM-DD`. */
export function getLocalTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getCurrentMonthKey(now: Date = new Date()): string {
  return getLocalTodayIso(now).slice(0, 7);
}
