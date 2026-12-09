#!/usr/bin/env node
/**
 * Computes a deterministic native iOS OTA runtime fingerprint (`rt-<12 hex>`).
 *
 * Whenever Expo SDK, React Native, native iOS dependencies, Expo config plugins,
 * or the local `github-ota` Swift files change, this fingerprint changes so old
 * `.ipa` binaries NEVER load an incompatible JS/Hermes bundle and instead prompt
 * the user to install the matching `.ipa`.
 *
 * Pure JS/TS screen, component, styling, and `@budget-app/shared` edits do NOT
 * change this fingerprint, allowing instant in-app OTA updates.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

/** Pure-JS dependencies whose version changes do not alter the iOS native binary. */
const JS_ONLY_PACKAGES = new Set([
  "@budget-app/shared",
  "@expo/metro-runtime",
  "@supabase/supabase-js",
  "react-dom",
  "react-native-web",
  "zod",
]);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function collectSwiftFiles(dirPath, rootDir) {
  if (!fs.existsSync(dirPath)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSwiftFiles(full, rootDir));
    } else if (/\.(swift|h|m|mm|podspec)$/i.test(entry.name)) {
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      const content = fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n");
      out.push({ path: rel, sha256: crypto.createHash("sha256").update(content).digest("hex") });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function collectLocalModuleConfigs(modulesDir) {
  if (!fs.existsSync(modulesDir)) return {};
  const configs = {};
  for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const cfgPath = path.join(modulesDir, entry.name, "expo-module.config.json");
    if (fs.existsSync(cfgPath)) {
      configs[entry.name] = readJson(cfgPath);
    }
  }
  return Object.fromEntries(
    Object.entries(configs).sort(([a], [b]) => a.localeCompare(b)),
  );
}

export function computeOtaRuntimeDescriptor(repoRoot = DEFAULT_ROOT) {
  const mobileDir = path.join(repoRoot, "apps", "mobile");
  const pkg = readJson(path.join(mobileDir, "package.json"));
  const appJson = readJson(path.join(mobileDir, "app.json"));

  const nativeDeps = {};
  for (const [name, version] of Object.entries(pkg.dependencies ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (JS_ONLY_PACKAGES.has(name)) continue;
    nativeDeps[name] = String(version);
  }

  const modulesDir = path.join(mobileDir, "modules");
  const expo = appJson.expo ?? {};
  const nativeConfig = {
    scheme: expo.scheme ?? "",
    orientation: expo.orientation ?? "",
    userInterfaceStyle: expo.userInterfaceStyle ?? "",
    bundleIdentifier: expo.ios?.bundleIdentifier ?? "",
    supportsTablet: Boolean(expo.ios?.supportsTablet),
    plugins: expo.plugins ?? [],
    localModuleConfigs: collectLocalModuleConfigs(modulesDir),
  };

  const nativeSources = [
    ...collectSwiftFiles(modulesDir, mobileDir),
    ...collectSwiftFiles(path.join(mobileDir, "plugins"), mobileDir),
  ].sort((a, b) => a.path.localeCompare(b.path));

  const payload = {
    schema: 1,
    nativeDeps,
    nativeConfig,
    nativeSources,
  };

  const fullHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");

  return {
    runtimeKey: `rt-${fullHash.slice(0, 12)}`,
    fullHash,
    payload,
  };
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const rootIdx = args.indexOf("--root");
  const root = rootIdx >= 0 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : DEFAULT_ROOT;
  const result = computeOtaRuntimeDescriptor(root);
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${result.runtimeKey}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
