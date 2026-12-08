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
  sha256Hex?: (input: string) => Promise<string>;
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
 * Fills a fresh `Uint8Array` of `byteLength` bytes using Web Crypto or the
 * registered native CSPRNG provider (`expo-crypto` on Hermes). Fails closed if
 * no cryptographically secure random source is available.
 */
export function generateRandomBytes(byteLength: number): Uint8Array {
  if (!Number.isSafeInteger(byteLength) || byteLength < 1 || byteLength > 1024) {
    throw new Error("byteLength must be an integer between 1 and 1024");
  }
  const bytes = new Uint8Array(byteLength);
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
    return bytes;
  }
  if (typeof registeredRandomProvider?.getRandomValues === "function") {
    registeredRandomProvider.getRandomValues(bytes);
    return bytes;
  }
  throw new Error("Cryptographically secure random source unavailable");
}

/**
 * Computes a lowercase 64-char SHA-256 hex digest using Web Crypto `subtle`
 * (Node 24, secure browsers) or the registered native provider (`expo-crypto`
 * on iOS/Android Hermes). Fails closed if unavailable.
 */
export async function sha256Hex(input: string): Promise<string> {
  if (typeof registeredRandomProvider?.sha256Hex === "function") {
    const digest = (await registeredRandomProvider.sha256Hex(input))
      .trim()
      .toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(digest)) {
      throw new Error("Invalid SHA-256 digest returned by crypto provider");
    }
    return digest;
  }
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest === "function") {
    const encoded = new TextEncoder().encode(input);
    const hashBuffer = await subtle.digest("SHA-256", encoded);
    return Array.from(new Uint8Array(hashBuffer), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  throw new Error("SHA-256 digest provider unavailable");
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
  const bytes = generateRandomBytes(16);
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
