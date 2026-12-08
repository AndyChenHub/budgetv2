#!/usr/bin/env node
/**
 * Monorepo semantic versioning & release helper for Budget App.
 *
 * Keeps all four manifests strictly synchronized:
 *   - package.json (`version`)
 *   - apps/mobile/package.json (`version`)
 *   - packages/shared/package.json (`version`)
 *   - apps/mobile/app.json (`expo.version`, optional `expo.ios.buildNumber`)
 *
 * Usage:
 *   node scripts/version.mjs current
 *   node scripts/version.mjs check [--tag v1.0.0]
 *   node scripts/version.mjs bump <patch|minor|major|X.Y.Z> [--build <n>] [--changelog] [--highlight "..."] [--commit] [--tag] [--dry-run]
 *   node scripts/version.mjs notes <X.Y.Z|vX.Y.Z> [--changelog-path CHANGELOG.md]
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
export const TAG_PATTERN = /^v(\d+)\.(\d+)\.(\d+)$/;

export const VERSION_MANIFESTS = [
  { relPath: "package.json", type: "package" },
  { relPath: "apps/mobile/package.json", type: "package" },
  { relPath: "packages/shared/package.json", type: "package" },
  { relPath: "apps/mobile/app.json", type: "expo" },
];

export function parseSemver(raw) {
  const clean = String(raw ?? "").trim().replace(/^v/, "");
  const m = SEMVER_PATTERN.exec(clean);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  return { major, minor, patch };
}

export function formatSemver(v) {
  return `${v.major}.${v.minor}.${v.patch}`;
}

export function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function bumpSemver(currentRaw, target) {
  const cur = parseSemver(currentRaw);
  if (!cur) {
    throw new Error(`Invalid current version "${currentRaw}". Expected X.Y.Z.`);
  }
  const kind = String(target ?? "").trim();
  if (kind === "major") {
    return formatSemver({ major: cur.major + 1, minor: 0, patch: 0 });
  }
  if (kind === "minor") {
    return formatSemver({ major: cur.major, minor: cur.minor + 1, patch: 0 });
  }
  if (kind === "patch") {
    return formatSemver({ major: cur.major, minor: cur.minor, patch: cur.patch + 1 });
  }
  const explicitClean = kind.replace(/^v/, "");
  if (!SEMVER_PATTERN.test(explicitClean)) {
    throw new Error(
      `Invalid bump argument "${target}". Use patch, minor, major, or explicit X.Y.Z.`,
    );
  }
  const next = parseSemver(explicitClean);
  if (compareSemver(next, cur) < 0) {
    throw new Error(
      `Refusing downgrade from ${formatSemver(cur)} to ${explicitClean}.`,
    );
  }
  return formatSemver(next);
}

export function readManifestVersion(rootDir, manifest) {
  const fullPath = path.join(rootDir, manifest.relPath);
  const data = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  const version =
    manifest.type === "expo" ? data?.expo?.version : data?.version;
  return {
    relPath: manifest.relPath,
    version: typeof version === "string" ? version.trim() : "",
  };
}

export function validateManifestVersions(rootDir, options = {}) {
  const records = VERSION_MANIFESTS.map((m) => readManifestVersion(rootDir, m));
  const errors = [];

  for (const rec of records) {
    if (!SEMVER_PATTERN.test(rec.version)) {
      errors.push(`${rec.relPath} has invalid SemVer "${rec.version}".`);
    }
  }

  const distinct = new Set(records.map((r) => r.version));
  if (distinct.size > 1) {
    const summary = records.map((r) => `${r.relPath}=${r.version}`).join(", ");
    errors.push(`Version mismatch across manifests: ${summary}`);
  }

  const canonical = records[0]?.version ?? "";
  if (options.tag) {
    const tagTrimmed = String(options.tag).trim();
    const tagMatch = TAG_PATTERN.exec(tagTrimmed);
    if (!tagMatch) {
      errors.push(
        `Release tag "${tagTrimmed}" must match strict SemVer format vX.Y.Z.`,
      );
    } else {
      const tagVer = `${tagMatch[1]}.${tagMatch[2]}.${tagMatch[3]}`;
      if (canonical && tagVer !== canonical) {
        errors.push(
          `Release tag ${tagTrimmed} does not match manifest version ${canonical}. Run "pnpm version:bump ${tagVer}" before tagging.`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    version: canonical,
    records,
    errors,
  };
}

export function writeManifestVersions(rootDir, nextVersion, options = {}) {
  if (!SEMVER_PATTERN.test(nextVersion)) {
    throw new Error(`Invalid SemVer "${nextVersion}".`);
  }
  const buildNumber =
    options.build !== undefined && options.build !== null
      ? String(options.build).trim()
      : null;
  if (buildNumber !== null && !/^\d+$/.test(buildNumber)) {
    throw new Error(`Invalid iOS build number "${buildNumber}". Expected positive integer.`);
  }

  for (const manifest of VERSION_MANIFESTS) {
    const fullPath = path.join(rootDir, manifest.relPath);
    const data = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    if (manifest.type === "expo") {
      data.expo = data.expo || {};
      data.expo.version = nextVersion;
      if (buildNumber !== null) {
        data.expo.ios = data.expo.ios || {};
        data.expo.ios.buildNumber = buildNumber;
      }
    } else {
      data.version = nextVersion;
    }
    fs.writeFileSync(fullPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }
}

export function categorizeCommits(commitSubjects) {
  const buckets = {
    features: [],
    fixes: [],
    ui: [],
    other: [],
  };
  for (const raw of commitSubjects) {
    const line = String(raw ?? "").trim();
    if (!line || /^chore\(release\):/i.test(line)) continue;
    if (/^feat(\([^)]+\))?:/i.test(line)) {
      buckets.features.push(line);
    } else if (/^fix(\([^)]+\))?:/i.test(line)) {
      buckets.fixes.push(line);
    } else if (/^style(\([^)]+\))?:/i.test(line)) {
      buckets.ui.push(line);
    } else {
      buckets.other.push(line);
    }
  }
  return buckets;
}

export function buildChangelogEntry({
  version,
  dateIso,
  commits = [],
  highlight = "",
}) {
  const lines = [`## [${version}] - ${dateIso}`, ""];
  const cleanHighlight = String(highlight ?? "").trim();
  if (cleanHighlight) {
    lines.push(cleanHighlight, "");
  }

  const buckets = categorizeCommits(commits);
  const groups = [
    ["Features", buckets.features],
    ["UI & Design", buckets.ui],
    ["Fixes", buckets.fixes],
    ["Maintenance", buckets.other],
  ];

  let addedGroup = false;
  for (const [heading, items] of groups) {
    if (items.length === 0) continue;
    addedGroup = true;
    lines.push(`### ${heading}`);
    for (const item of items) {
      lines.push(`- ${item}`);
    }
    lines.push("");
  }

  if (!addedGroup && !cleanHighlight) {
    lines.push("- Version bump and release packaging.", "");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function insertChangelogEntry(existingContent, version, entryText) {
  const header =
    "# Changelog\n\nAll notable changes to **Budget App** are documented in this file.\nThis project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).\n\n";
  const source = (existingContent || "").replace(/\r\n/g, "\n");
  if (!source.trim()) {
    return `${header}${entryText}`;
  }
  const headingMarker = `## [${version}]`;
  if (source.includes(headingMarker)) {
    return source;
  }
  const firstReleaseIdx = source.search(/^## \[/m);
  if (firstReleaseIdx === -1) {
    return `${source.trimEnd()}\n\n${entryText}`;
  }
  const prefix = source.slice(0, firstReleaseIdx).trimEnd();
  const suffix = source.slice(firstReleaseIdx);
  return `${prefix}\n\n${entryText}\n${suffix}`;
}

export function extractChangelogSection(content, versionOrTag) {
  const version = String(versionOrTag ?? "").trim().replace(/^v/, "");
  if (!version || !content) return null;
  const normalized = content.replace(/\r\n/g, "\n");
  const escaped = version.replace(/\./g, "\\.");
  const startRe = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n`, "m");
  const startMatch = startRe.exec(normalized);
  if (!startMatch) return null;
  const bodyStart = startMatch.index + startMatch[0].length;
  const rest = normalized.slice(bodyStart);
  const nextIdx = rest.search(/^## \[/m);
  const body = (nextIdx === -1 ? rest : rest.slice(0, nextIdx)).trim();
  return body.length > 0 ? body : null;
}

function runGit(rootDir, args) {
  return execFileSync("git", args, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function getCommitsSinceLastTag(rootDir) {
  let prevTag = "";
  try {
    prevTag = runGit(rootDir, ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*.[0-9]*.[0-9]*"]);
  } catch {
    prevTag = "";
  }
  const range = prevTag ? `${prevTag}..HEAD` : "HEAD";
  try {
    const out = runGit(rootDir, ["log", range, "--pretty=format:%s (%h)"]);
    return out ? out.split(/\r?\n/).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (
      key === "dry-run" ||
      key === "changelog" ||
      key === "commit" ||
      key === "tag" && (next === undefined || next.startsWith("--"))
    ) {
      flags[key] = true;
    } else if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, "..");
  const { positional, flags } = parseCliArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (cmd === "current") {
    const res = validateManifestVersions(rootDir);
    if (!res.ok) {
      for (const e of res.errors) console.error(`ERROR: ${e}`);
      process.exit(1);
    }
    console.log(res.version);
    return;
  }

  if (cmd === "check") {
    const tagArg = typeof flags.tag === "string" ? flags.tag : undefined;
    const res = validateManifestVersions(rootDir, { tag: tagArg });
    if (!res.ok) {
      for (const e of res.errors) console.error(`ERROR: ${e}`);
      process.exit(1);
    }
    console.log(
      `OK: all ${res.records.length} manifests synchronized at v${res.version}${tagArg ? ` (matches tag ${tagArg})` : ""}.`,
    );
    return;
  }

  if (cmd === "notes") {
    const verArg = positional[1];
    if (!verArg) {
      console.error("Usage: node scripts/version.mjs notes <X.Y.Z|vX.Y.Z>");
      process.exit(1);
    }
    const changelogPath = path.resolve(
      rootDir,
      typeof flags["changelog-path"] === "string"
        ? flags["changelog-path"]
        : "CHANGELOG.md",
    );
    if (fs.existsSync(changelogPath)) {
      const section = extractChangelogSection(
        fs.readFileSync(changelogPath, "utf8"),
        verArg,
      );
      if (section) {
        console.log(section);
        return;
      }
    }
    process.exit(2);
  }

  if (cmd === "bump") {
    const target = positional[1];
    if (!target) {
      console.error(
        "Usage: node scripts/version.mjs bump <patch|minor|major|X.Y.Z> [--build <n>] [--changelog] [--highlight \"...\"] [--commit] [--tag] [--dry-run]",
      );
      process.exit(1);
    }
    const check = validateManifestVersions(rootDir);
    if (!check.ok) {
      for (const e of check.errors) console.error(`ERROR: ${e}`);
      process.exit(1);
    }
    const nextVersion = bumpSemver(check.version, target);
    const nextTag = `v${nextVersion}`;
    const dryRun = flags["dry-run"] === true;
    const updateChangelog = flags.changelog === true;
    const doCommit = flags.commit === true;
    const doTag = flags.tag === true;

    if (doCommit || doTag) {
      const dirty = runGit(rootDir, ["status", "--porcelain"]);
      if (dirty && !dryRun) {
        console.error(
          "ERROR: Working tree is not clean. Commit or stash changes before using --commit or --tag.",
        );
        process.exit(1);
      }
      const existingTag = runGit(rootDir, ["tag", "-l", nextTag]);
      if (existingTag === nextTag) {
        console.error(`ERROR: Git tag ${nextTag} already exists.`);
        process.exit(1);
      }
    }

    if (dryRun) {
      console.log(`DRY RUN: ${check.version} -> ${nextVersion} (${nextTag})`);
      return;
    }

    writeManifestVersions(rootDir, nextVersion, {
      build: typeof flags.build === "string" ? flags.build : undefined,
    });

    const touched = VERSION_MANIFESTS.map((m) => m.relPath);
    if (updateChangelog) {
      const changelogPath = path.join(rootDir, "CHANGELOG.md");
      const existing = fs.existsSync(changelogPath)
        ? fs.readFileSync(changelogPath, "utf8")
        : "";
      const dateIso = new Date().toISOString().slice(0, 10);
      const commits = getCommitsSinceLastTag(rootDir);
      const entry = buildChangelogEntry({
        version: nextVersion,
        dateIso,
        commits,
        highlight: typeof flags.highlight === "string" ? flags.highlight : "",
      });
      fs.writeFileSync(
        changelogPath,
        insertChangelogEntry(existing, nextVersion, entry),
        "utf8",
      );
      touched.push("CHANGELOG.md");
    }

    console.log(`Bumped version: ${check.version} -> ${nextVersion} (${nextTag})`);
    if (doCommit) {
      runGit(rootDir, ["add", ...touched]);
      runGit(rootDir, ["commit", "-m", `chore(release): ${nextTag}`]);
      console.log(`Committed chore(release): ${nextTag}`);
    }
    if (doTag) {
      runGit(rootDir, ["tag", "-a", nextTag, "-m", `Release ${nextTag}`]);
      console.log(`Created annotated tag ${nextTag}`);
      console.log(`Next step: git push origin main ${nextTag}`);
    } else {
      console.log(
        `Next steps:\n  git add ${touched.join(" ")}\n  git commit -m "chore(release): ${nextTag}"\n  git tag -a ${nextTag} -m "Release ${nextTag}"\n  git push origin main ${nextTag}`,
      );
    }
    return;
  }

  console.error(
    "Unknown command. Use: current | check [--tag vX.Y.Z] | bump <patch|minor|major|X.Y.Z> | notes <vX.Y.Z>",
  );
  process.exit(1);
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
