import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssetSourceResolverLike,
  ResolvedAssetSourceLike,
} from "../otaAssets";

const mockRequireOptionalNativeModule = vi.fn();
const mockAddTransformer = vi.fn();
const mockSetTransformer = vi.fn();
let mockPlatformOS: "ios" | "android" | "web" = "ios";
let includeAddTransformer = true;
let includeSetTransformer = true;

vi.mock("expo", () => ({
  requireOptionalNativeModule: (...args: unknown[]) =>
    mockRequireOptionalNativeModule(...args),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mockPlatformOS;
    },
  },
  Image: {
    get resolveAssetSource() {
      const fn = (() => null) as unknown as Record<string, unknown>;
      if (includeAddTransformer) {
        fn.addCustomSourceTransformer = mockAddTransformer;
      }
      if (includeSetTransformer) {
        fn.setCustomSourceTransformer = mockSetTransformer;
      }
      return fn;
    },
  },
}));

function makeResolver(
  overrides: Partial<AssetSourceResolverLike> & { relPath?: string } = {},
): AssetSourceResolverLike {
  const relPath =
    overrides.relPath ??
    "assets/__node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/Ionicons.ttf";
  return {
    jsbundleUrl:
      "file:///var/mobile/Containers/Data/Application/DATA-UUID/Library/Application%20Support/BudgetAppOTA/",
    isLoadedFromServer: () => false,
    isLoadedFromFileSystem: () => true,
    scaledAssetPath: () => ({
      __packager_asset: true,
      uri: relPath,
      scale: 1,
    }),
    fromSource: (uri: string): ResolvedAssetSourceLike => ({
      __packager_asset: true,
      uri,
      scale: 1,
    }),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetModules();
  mockRequireOptionalNativeModule.mockReset();
  mockAddTransformer.mockReset();
  mockSetTransformer.mockReset();
  mockPlatformOS = "ios";
  includeAddTransformer = true;
  includeSetTransformer = true;
});

describe("toBundleFileUrlPrefix", () => {
  it("normalizes raw POSIX Bundle.main.bundlePath with trailing slash", async () => {
    const { toBundleFileUrlPrefix } = await import("../otaAssets");
    expect(
      toBundleFileUrlPrefix(
        "/private/var/containers/Bundle/Application/APP-UUID/BudgetApp.app",
      ),
    ).toBe(
      "file:///private/var/containers/Bundle/Application/APP-UUID/BudgetApp.app/",
    );
  });

  it("encodes spaces without double-encoding pre-encoded file:// URLs", async () => {
    const { toBundleFileUrlPrefix } = await import("../otaAssets");
    expect(toBundleFileUrlPrefix("/var/containers/Budget App.app/")).toBe(
      "file:///var/containers/Budget%20App.app/",
    );
    expect(
      toBundleFileUrlPrefix("file:///var/containers/Budget%20App.app"),
    ).toBe("file:///var/containers/Budget%20App.app/");
    expect(toBundleFileUrlPrefix("file:///")).toBe("file:///");
  });

  it("rejects empty or relative paths", async () => {
    const { toBundleFileUrlPrefix } = await import("../otaAssets");
    expect(toBundleFileUrlPrefix("")).toBeNull();
    expect(toBundleFileUrlPrefix("relative/path")).toBeNull();
    expect(toBundleFileUrlPrefix("file://relative/path")).toBeNull();
    expect(toBundleFileUrlPrefix("https://example.com/app")).toBeNull();
  });

  it("handles malformed percent sequences without throwing", async () => {
    const { toBundleFileUrlPrefix } = await import("../otaAssets");
    expect(toBundleFileUrlPrefix("/var/100%bad/BudgetApp.app")).toBe(
      "file:///var/100%25bad/BudgetApp.app/",
    );
  });
});

describe("resolveOtaBundleAssetSource", () => {
  const bundlePrefix =
    "file:///private/var/containers/Bundle/Application/APP-UUID/BudgetApp.app/";

  it("redirects Ionicons.ttf from BudgetAppOTA back to Bundle.main", async () => {
    const { resolveOtaBundleAssetSource } = await import("../otaAssets");
    const result = resolveOtaBundleAssetSource(makeResolver(), bundlePrefix);
    expect(result).toEqual({
      __packager_asset: true,
      uri: `${bundlePrefix}assets/__node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/Ionicons.ttf`,
      scale: 1,
    });
  });

  it("converts monorepo ../ segments to _ just like React Native", async () => {
    const { resolveOtaBundleAssetSource } = await import("../otaAssets");
    const result = resolveOtaBundleAssetSource(
      makeResolver({
        relPath:
          "/assets/../../node_modules/expo-router/assets/react-navigation/elements/back-icon@3x.png",
      }),
      bundlePrefix,
    );
    expect(result?.uri).toBe(
      `${bundlePrefix}assets/__node_modules/expo-router/assets/react-navigation/elements/back-icon@3x.png`,
    );
  });

  it("returns null for Metro dev server, non-filesystem, and embedded IPA boots", async () => {
    const { resolveOtaBundleAssetSource } = await import("../otaAssets");
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ isLoadedFromServer: () => true }),
        bundlePrefix,
      ),
    ).toBeNull();
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ isLoadedFromFileSystem: () => false }),
        bundlePrefix,
      ),
    ).toBeNull();
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ jsbundleUrl: null }),
        bundlePrefix,
      ),
    ).toBeNull();
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ jsbundleUrl: bundlePrefix }),
        bundlePrefix,
      ),
    ).toBeNull();
    // /var vs /private/var symlink on iOS should also match embedded bundle
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({
          jsbundleUrl:
            "file:///var/containers/Bundle/Application/APP-UUID/BudgetApp.app/",
        }),
        bundlePrefix,
      ),
    ).toBeNull();
  });

  it("rejects absolute URLs, empty paths, and trailing traversal segments", async () => {
    const { resolveOtaBundleAssetSource } = await import("../otaAssets");
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ relPath: "https://cdn.example.com/icon.png" }),
        bundlePrefix,
      ),
    ).toBeNull();
    expect(
      resolveOtaBundleAssetSource(makeResolver({ relPath: "" }), bundlePrefix),
    ).toBeNull();
    expect(
      resolveOtaBundleAssetSource(
        makeResolver({ relPath: "assets/.." }),
        bundlePrefix,
      ),
    ).toBeNull();
  });
});

describe("installOtaAssetSourceFix", () => {
  it("registers a transformer once on iOS using FileSystem.bundleDirectory", async () => {
    mockRequireOptionalNativeModule.mockImplementation((name: string) =>
      name === "FileSystem"
        ? {
            bundleDirectory:
              "/private/var/containers/Bundle/Application/APP-UUID/BudgetApp.app",
          }
        : null,
    );

    const { installOtaAssetSourceFix } = await import("../otaAssets");
    expect(installOtaAssetSourceFix()).toBe(true);
    expect(installOtaAssetSourceFix()).toBe(true);
    expect(mockAddTransformer).toHaveBeenCalledTimes(1);

    const transformer = mockAddTransformer.mock.calls[0]?.[0] as (
      r: AssetSourceResolverLike,
    ) => ResolvedAssetSourceLike | null;
    const resolved = transformer(makeResolver());
    expect(resolved?.uri).toContain("BudgetApp.app/assets/__node_modules/");
    expect(resolved?.uri).toContain("Ionicons.ttf");
  });

  it("falls back to ExponentFileSystem and setCustomSourceTransformer", async () => {
    includeAddTransformer = false;
    mockRequireOptionalNativeModule.mockImplementation((name: string) => {
      if (name === "FileSystem") throw new Error("unavailable");
      if (name === "ExponentFileSystem") {
        return { bundleDirectory: "/var/containers/BudgetApp.app" };
      }
      return null;
    });

    const { installOtaAssetSourceFix } = await import("../otaAssets");
    expect(installOtaAssetSourceFix()).toBe(true);
    expect(mockSetTransformer).toHaveBeenCalledTimes(1);
  });

  it("is a no-op on web/android or when native module/API is missing", async () => {
    mockPlatformOS = "web";
    const modWeb = await import("../otaAssets");
    expect(modWeb.installOtaAssetSourceFix()).toBe(false);

    vi.resetModules();
    mockPlatformOS = "ios";
    mockRequireOptionalNativeModule.mockReturnValue(null);
    const modNoFs = await import("../otaAssets");
    expect(modNoFs.installOtaAssetSourceFix()).toBe(false);

    vi.resetModules();
    mockPlatformOS = "ios";
    includeAddTransformer = false;
    includeSetTransformer = false;
    mockRequireOptionalNativeModule.mockReturnValue({
      bundleDirectory: "/var/containers/BudgetApp.app",
    });
    const modNoApi = await import("../otaAssets");
    expect(modNoApi.installOtaAssetSourceFix()).toBe(false);
  });
});
