#!/usr/bin/env node
/**
 * Generates an AltStore / FlareStore / SideStore-compatible `source.json` feed
 * for GitHub Releases, merging up to the 10 newest versions from an optional
 * prior `source.json` file.
 *
 * Usage:
 *   node scripts/generate-altstore-source.mjs \
 *     --repo AndyChenHub/budgetv2 \
 *     --version 0.1.0 \
 *     --build 12 \
 *     --tag v0.1.0-b12 \
 *     --ipa-name BudgetApp-unsigned.ipa \
 *     --size 18432000 \
 *     --notes "Short changelog" \
 *     --out apps/mobile/ios/build/source.json \
 *     [--prev previous-source.json]
 */
import fs from "node:fs";
import path from "node:path";

const MAX_VERSION_HISTORY = 10;

const VALUE_FLAGS = new Set([
  "repo",
  "version",
  "build",
  "tag",
  "ipa-name",
  "size",
  "date",
  "notes",
  "out",
  "prev",
  "bundle-id",
  "min-ios",
]);

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!flag.startsWith("--")) continue;
    const key = flag.slice(2);
    const val = argv[i + 1];
    if (VALUE_FLAGS.has(key)) {
      if (val !== undefined) {
        args[key] = val;
        i += 1;
      }
      continue;
    }
    if (val === undefined || val.startsWith("--")) {
      args[key] = "true";
    } else {
      args[key] = val;
      i += 1;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const repo = (args.repo || "").trim();
const version = (args.version || "0.1.0").replace(/^v/i, "").trim();
const buildVersion = String(args.build || "1").trim();
const tag = (args.tag || `v${version}-b${buildVersion}`).trim();
const ipaName = (args["ipa-name"] || "BudgetApp-unsigned.ipa").trim();
const size = Number.parseInt(String(args.size || "0"), 10);
const date = (args.date || new Date().toISOString()).trim();
const notes = (args.notes || `Build ${buildVersion} (${tag})`).trim().slice(0, 1500);
const outPath = args.out;
const prevPath = args.prev;
const bundleId = (args["bundle-id"] || "com.household.budgetapp").trim();
const minOSVersion = (args["min-ios"] || "16.4").trim();

if (!repo || !outPath || !Number.isFinite(size) || size <= 0) {
  console.error("Required: --repo <owner/repo> --size <positive-bytes> --out <path>");
  process.exit(1);
}

const owner = repo.split("/")[0] || "Budget App";
const iconURL = `https://raw.githubusercontent.com/${repo}/main/apps/mobile/assets/icon.png`;
const downloadURL = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(ipaName)}`;

const latestEntry = {
  version,
  buildVersion,
  date,
  localizedDescription: notes,
  downloadURL,
  size,
  minOSVersion,
};

let previousVersions = [];
if (prevPath && fs.existsSync(prevPath)) {
  try {
    const prev = JSON.parse(fs.readFileSync(prevPath, "utf8"));
    const prevApp = Array.isArray(prev?.apps)
      ? prev.apps.find((a) => a?.bundleIdentifier === bundleId) ?? prev.apps[0]
      : null;
    if (Array.isArray(prevApp?.versions)) {
      previousVersions = prevApp.versions.filter(
        (v) =>
          v &&
          typeof v === "object" &&
          !(v.version === version && String(v.buildVersion ?? "") === buildVersion),
      );
    }
  } catch {
    previousVersions = [];
  }
}

const versions = [latestEntry, ...previousVersions].slice(0, MAX_VERSION_HISTORY);

const source = {
  name: "Budget App",
  identifier: `${bundleId}.source`,
  subtitle: "Personal Apple Pay & Household Budget App",
  description:
    "Unsigned iOS releases for Budget App built automatically via GitHub Actions. Import this source URL in FlareStore, AltStore, SideStore, or Feather for one-tap updates.",
  iconURL,
  website: `https://github.com/${repo}`,
  tintColor: "#0066D6",
  apps: [
    {
      name: "Budget App",
      bundleIdentifier: bundleId,
      developerName: owner,
      subtitle: "Personal Transactions & Household Summary",
      localizedDescription:
        "Captures Apple Pay NFC taps via iOS Shortcuts, keeps Transactions personal, displays a shared household Summary with category budgets, and mirrors approved rows one-way to Google Sheets.",
      iconURL,
      tintColor: "#0066D6",
      category: "finance",
      version,
      buildVersion,
      versionDate: date,
      versionDescription: notes,
      downloadURL,
      size,
      versions,
      appPermissions: {
        entitlements: [],
        privacy: {},
      },
    },
  ],
};

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(source, null, 2)}\n`, "utf8");
console.log(`Generated FlareStore/AltStore source.json (${versions.length} version(s)) -> ${outPath}`);
