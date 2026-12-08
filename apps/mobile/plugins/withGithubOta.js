const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { withInfoPlist } = require("expo/config-plugins");

const DEFAULT_REPO = "AndyChenHub/budgetv2";
const EXTRA_QUERY_SCHEMES = ["shortcuts", "sidestore", "altstore", "flarestore"];

function resolveRuntimeKey(projectRoot, explicitKey) {
  if (typeof explicitKey === "string" && explicitKey.trim().length > 0) {
    return explicitKey.trim();
  }
  try {
    const repoRoot = path.resolve(projectRoot, "..", "..");
    const script = path.join(repoRoot, "scripts", "compute-ota-runtime.mjs");
    return execFileSync(process.execPath, [script, "--root", repoRoot], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

/**
 * Stamps `Info.plist` with the deterministic iOS OTA runtime fingerprint,
 * pinned GitHub repository slug, and bundled commit SHA for `BudgetGithubOta`.
 */
module.exports = function withGithubOta(config) {
  return withInfoPlist(config, (mod) => {
    const extra = mod.extra ?? {};
    const runtimeKey = resolveRuntimeKey(
      mod.modRequest.projectRoot,
      extra.otaRuntimeKey,
    );
    const githubRepo =
      typeof extra.githubRepo === "string" && extra.githubRepo.trim().length > 0
        ? extra.githubRepo.trim()
        : (process.env.EXPO_PUBLIC_GITHUB_REPO?.trim() || DEFAULT_REPO);
    const bundledSha =
      typeof extra.bundledCommitSha === "string" &&
      extra.bundledCommitSha.trim().length > 0
        ? extra.bundledCommitSha.trim()
        : (process.env.EXPO_PUBLIC_BUNDLED_SHA?.trim() || "");

    if (runtimeKey) {
      mod.modResults.BudgetOtaRuntimeKey = runtimeKey;
    }
    mod.modResults.BudgetOtaGithubRepo = githubRepo;
    if (bundledSha) {
      mod.modResults.BudgetOtaBundledSha = bundledSha;
    }

    const existingSchemes = Array.isArray(
      mod.modResults.LSApplicationQueriesSchemes,
    )
      ? mod.modResults.LSApplicationQueriesSchemes
      : [];
    mod.modResults.LSApplicationQueriesSchemes = Array.from(
      new Set([...existingSchemes, ...EXTRA_QUERY_SCHEMES]),
    );
    return mod;
  });
};
