import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeOtaRuntimeDescriptor } from "../../scripts/compute-ota-runtime.mjs";

const tempDirs: string[] = [];

function createFixtureRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "budget-ota-rt-"));
  tempDirs.push(root);

  const mobile = path.join(root, "apps", "mobile");
  const modIos = path.join(mobile, "modules", "github-ota", "ios");
  fs.mkdirSync(modIos, { recursive: true });

  fs.writeFileSync(
    path.join(mobile, "package.json"),
    JSON.stringify({
      name: "@budget-app/mobile",
      dependencies: {
        "@budget-app/shared": "workspace:*",
        "@supabase/supabase-js": "^2.90.0",
        expo: "~58.1.1",
        "react-native": "0.88.1",
        zod: "^4.0.0",
      },
    }),
  );
  fs.writeFileSync(
    path.join(mobile, "app.json"),
    JSON.stringify({
      expo: {
        version: "1.4.0",
        scheme: "budgetapp",
        orientation: "portrait",
        userInterfaceStyle: "light",
        ios: {
          bundleIdentifier: "com.household.budgetapp",
          buildNumber: "15",
          supportsTablet: false,
        },
        plugins: ["expo-router", "./plugins/withGithubOta"],
        extra: {
          bundledCommitSha: "1111111",
        },
      },
    }),
  );
  fs.writeFileSync(
    path.join(mobile, "modules", "github-ota", "expo-module.config.json"),
    JSON.stringify({
      platforms: ["apple"],
      apple: { modules: ["GithubOtaModule"] },
    }),
  );
  fs.writeFileSync(
    path.join(modIos, "GithubOtaStore.swift"),
    "import Foundation\nfinal class GithubOtaStore {}\n",
  );
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("compute-ota-runtime", () => {
  it("produces a deterministic rt-<12 hex> fingerprint for the real repo", () => {
    const a = computeOtaRuntimeDescriptor();
    const b = computeOtaRuntimeDescriptor();
    expect(a.runtimeKey).toMatch(/^rt-[0-9a-f]{12}$/);
    expect(a.runtimeKey).toBe(b.runtimeKey);
    expect(a.payload.nativeSources.length).toBeGreaterThanOrEqual(7);
    expect(a.payload.nativeSources.map((s: { path: string }) => s.path)).toContain(
      "plugins/wallet-intent/LogApplePayTapIntent.swift",
    );
    expect(a.payload.nativeSources.map((s: { path: string }) => s.path)).toContain(
      "modules/wallet-shortcut/ios/WalletShortcutModule.swift",
    );
  });

  it("ignores pure-JS version bumps, app.json version/buildNumber/extra, and CRLF vs LF", () => {
    const root = createFixtureRepo();
    const base = computeOtaRuntimeDescriptor(root).runtimeKey;

    const pkgPath = path.join(root, "apps", "mobile", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.dependencies.zod = "^4.2.0";
    pkg.dependencies["@supabase/supabase-js"] = "^2.99.0";
    fs.writeFileSync(pkgPath, JSON.stringify(pkg));

    const appPath = path.join(root, "apps", "mobile", "app.json");
    const app = JSON.parse(fs.readFileSync(appPath, "utf8"));
    app.expo.version = "1.4.9";
    app.expo.ios.buildNumber = "42";
    app.expo.extra.bundledCommitSha = "9999999";
    fs.writeFileSync(appPath, JSON.stringify(app));

    const swiftPath = path.join(
      root,
      "apps",
      "mobile",
      "modules",
      "github-ota",
      "ios",
      "GithubOtaStore.swift",
    );
    fs.writeFileSync(
      swiftPath,
      "import Foundation\r\nfinal class GithubOtaStore {}\r\n",
    );

    expect(computeOtaRuntimeDescriptor(root).runtimeKey).toBe(base);
  });

  it("changes immediately when a native dependency or Swift file changes", () => {
    const root = createFixtureRepo();
    const base = computeOtaRuntimeDescriptor(root).runtimeKey;

    const pkgPath = path.join(root, "apps", "mobile", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.dependencies["expo-notifications"] = "~58.0.0";
    fs.writeFileSync(pkgPath, JSON.stringify(pkg));
    const afterDep = computeOtaRuntimeDescriptor(root).runtimeKey;
    expect(afterDep).not.toBe(base);

    const swiftPath = path.join(
      root,
      "apps",
      "mobile",
      "modules",
      "github-ota",
      "ios",
      "GithubOtaStore.swift",
    );
    fs.writeFileSync(
      swiftPath,
      "import Foundation\nfinal class GithubOtaStore { let v = 2 }\n",
    );
    const afterSwift = computeOtaRuntimeDescriptor(root).runtimeKey;
    expect(afterSwift).not.toBe(afterDep);
  });
});
