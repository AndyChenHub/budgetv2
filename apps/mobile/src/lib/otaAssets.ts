import { requireOptionalNativeModule } from "expo";
import { Image, Platform } from "react-native";

export interface ResolvedAssetSourceLike {
  readonly __packager_asset: boolean;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly uri: string;
  readonly scale: number;
}

export interface AssetSourceResolverLike {
  readonly jsbundleUrl?: string | null;
  isLoadedFromServer(): boolean;
  isLoadedFromFileSystem(): boolean;
  scaledAssetPath(): ResolvedAssetSourceLike;
  fromSource(source: string): ResolvedAssetSourceLike;
}

type CustomSourceTransformer = (
  resolver: AssetSourceResolverLike,
) => ResolvedAssetSourceLike | null | undefined;

interface ResolveAssetSourceWithTransformers {
  addCustomSourceTransformer?: (transformer: CustomSourceTransformer) => void;
  setCustomSourceTransformer?: (transformer: CustomSourceTransformer) => void;
}

interface NativeFileSystemConstants {
  readonly bundleDirectory?: unknown;
}

let installed = false;

function encodePathSegment(segment: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(segment));
  } catch {
    return encodeURIComponent(segment);
  }
}

/**
 * Normalizes iOS `Bundle.main.bundlePath` (or an existing `file://` URL) into a
 * canonical `file:///.../` directory URL prefix without double-encoding.
 */
export function toBundleFileUrlPrefix(rawDir: string): string | null {
  const trimmed = rawDir.trim();
  if (!trimmed) return null;

  let rawPath: string;
  if (trimmed.startsWith("file://")) {
    rawPath = trimmed.slice("file://".length);
    if (!rawPath.startsWith("/")) return null;
  } else if (trimmed.startsWith("/")) {
    rawPath = trimmed;
  } else {
    return null;
  }

  const stripped = rawPath.replace(/\/+$/, "");
  if (!stripped) return "file:///";

  const encoded = stripped
    .split("/")
    .map((segment, index) => (index === 0 ? "" : encodePathSegment(segment)))
    .join("/");

  return `file://${encoded}/`;
}

function normalizeFileUrlForCompare(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let decoded = trimmed;
  try {
    decoded = decodeURI(trimmed);
  } catch {
    decoded = trimmed;
  }
  return decoded.replace(/^file:\/\/\/private\//, "file:///");
}

/**
 * When React Native boots an OTA Hermes `.hbc` stored under `Application Support/BudgetAppOTA`,
 * `AssetSourceResolver.scaledAssetURLNearBundle()` resolves bundled assets (like `Ionicons.ttf`
 * and `expo-router` PNGs) relative to the OTA directory instead of `BudgetApp.app`, where those
 * files do not exist. Redirect those relative asset lookups back to the `.ipa`'s `Bundle.main`
 * directory while leaving dev-server and embedded-IPA boots untouched.
 */
export function resolveOtaBundleAssetSource(
  resolver: AssetSourceResolverLike,
  bundleFileUrlPrefix: string,
): ResolvedAssetSourceLike | null {
  if (resolver.isLoadedFromServer() || !resolver.isLoadedFromFileSystem()) {
    return null;
  }

  const jsbundleUrl = resolver.jsbundleUrl;
  if (typeof jsbundleUrl !== "string" || !jsbundleUrl.trim()) {
    return null;
  }

  if (
    normalizeFileUrlForCompare(jsbundleUrl) ===
    normalizeFileUrlForCompare(bundleFileUrlPrefix)
  ) {
    return null;
  }

  const scaled = resolver.scaledAssetPath();
  if (!scaled || typeof scaled.uri !== "string") {
    return null;
  }

  const rawRel = scaled.uri.trim();
  if (!rawRel || /^[a-z][a-z0-9+.-]*:/i.test(rawRel)) {
    return null;
  }

  const normalizedRel = rawRel.replace(/\.\.\//g, "_").replace(/^\/+/, "");
  if (
    !normalizedRel ||
    normalizedRel.split("/").some((segment) => segment === "..")
  ) {
    return null;
  }

  return resolver.fromSource(`${bundleFileUrlPrefix}${normalizedRel}`);
}

function readNativeMainBundleDirectory(): string | null {
  for (const moduleName of ["FileSystem", "ExponentFileSystem"] as const) {
    try {
      const mod =
        requireOptionalNativeModule<NativeFileSystemConstants>(moduleName);
      if (typeof mod?.bundleDirectory === "string" && mod.bundleDirectory.trim()) {
        return mod.bundleDirectory;
      }
    } catch {
      // Try next candidate module.
    }
  }
  return null;
}

/**
 * Registers an iOS `Image.resolveAssetSource` transformer pointing OTA asset
 * lookups (`Ionicons.ttf`, navigation PNGs, etc.) at the installed `.ipa`'s
 * main bundle `assets/` directory. Pure JS — preserves the OTA `runtimeKey`.
 */
export function installOtaAssetSourceFix(): boolean {
  if (Platform.OS !== "ios") return false;
  if (installed) return true;

  const rawDir = readNativeMainBundleDirectory();
  const bundlePrefix = rawDir ? toBundleFileUrlPrefix(rawDir) : null;
  if (!bundlePrefix) return false;

  const resolverApi = Image.resolveAssetSource as unknown as
    | ResolveAssetSourceWithTransformers
    | undefined;
  const register =
    resolverApi?.addCustomSourceTransformer ??
    resolverApi?.setCustomSourceTransformer;
  if (typeof register !== "function") return false;

  register((resolver) => resolveOtaBundleAssetSource(resolver, bundlePrefix));
  installed = true;
  return true;
}
