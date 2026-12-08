import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildChangelogEntry,
  bumpSemver,
  categorizeCommits,
  extractChangelogSection,
  insertChangelogEntry,
  parseSemver,
  validateManifestVersions,
  writeManifestVersions,
} from "../../scripts/version.mjs";

function makeTempRepo(versions: {
  root?: string;
  mobile?: string;
  shared?: string;
  expo?: string;
  build?: string;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "budget-ver-"));
  fs.mkdirSync(path.join(dir, "apps/mobile"), { recursive: true });
  fs.mkdirSync(path.join(dir, "packages/shared"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "budget-app", version: versions.root ?? "1.0.0" }),
  );
  fs.writeFileSync(
    path.join(dir, "apps/mobile/package.json"),
    JSON.stringify({ name: "@budget-app/mobile", version: versions.mobile ?? "1.0.0" }),
  );
  fs.writeFileSync(
    path.join(dir, "packages/shared/package.json"),
    JSON.stringify({ name: "@budget-app/shared", version: versions.shared ?? "1.0.0" }),
  );
  fs.writeFileSync(
    path.join(dir, "apps/mobile/app.json"),
    JSON.stringify({
      expo: {
        name: "Budget App",
        version: versions.expo ?? "1.0.0",
        ios: { buildNumber: versions.build ?? "1" },
      },
    }),
  );
  return dir;
}

describe("scripts/version.mjs", () => {
  it("parses and bumps strict SemVer strings and blocks downgrades", () => {
    expect(parseSemver("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseSemver("v0.1.0")).toEqual({ major: 0, minor: 1, patch: 0 });
    expect(parseSemver("1.2")).toBeNull();
    expect(parseSemver("1.2.3-beta.1")).toBeNull();

    expect(bumpSemver("0.1.0", "patch")).toBe("0.1.1");
    expect(bumpSemver("0.1.9", "minor")).toBe("0.2.0");
    expect(bumpSemver("0.9.4", "major")).toBe("1.0.0");
    expect(bumpSemver("0.1.0", "v1.0.0")).toBe("1.0.0");
    expect(() => bumpSemver("1.2.0", "1.1.9")).toThrow(/downgrade/i);
    expect(() => bumpSemver("1.2.0", "bad")).toThrow(/invalid bump/i);
  });

  it("validates synchronized manifests, catches drift, and checks release tags", () => {
    const clean = makeTempRepo({});
    try {
      expect(validateManifestVersions(clean)).toMatchObject({
        ok: true,
        version: "1.0.0",
      });
      expect(validateManifestVersions(clean, { tag: "v1.0.0" }).ok).toBe(true);
      expect(validateManifestVersions(clean, { tag: "v1.1.0" }).ok).toBe(false);
      expect(validateManifestVersions(clean, { tag: "1.0.0" }).ok).toBe(false);

      writeManifestVersions(clean, "1.2.0", { build: "42" });
      expect(validateManifestVersions(clean, { tag: "v1.2.0" }).ok).toBe(true);
      const appCfg = JSON.parse(
        fs.readFileSync(path.join(clean, "apps/mobile/app.json"), "utf8"),
      );
      expect(appCfg.expo.ios.buildNumber).toBe("42");
    } finally {
      fs.rmSync(clean, { recursive: true, force: true });
    }

    const drifted = makeTempRepo({ expo: "0.9.0" });
    try {
      const res = validateManifestVersions(drifted);
      expect(res.ok).toBe(false);
      expect(res.errors[0]).toContain("mismatch");
    } finally {
      fs.rmSync(drifted, { recursive: true, force: true });
    }
  });

  it("categorizes commits and inserts/extracts CHANGELOG.md sections idempotently", () => {
    const grouped = categorizeCommits([
      "feat(mobile): add card triage (abc1234)",
      "fix(edge): parse private key (def5678)",
      "style(mobile): polish shadows (111aaaa)",
      "chore(release): v1.0.0",
      "docs: update setup guide (222bbbb)",
    ]);
    expect(grouped.features).toHaveLength(1);
    expect(grouped.fixes).toHaveLength(1);
    expect(grouped.ui).toHaveLength(1);
    expect(grouped.other).toEqual(["docs: update setup guide (222bbbb)"]);

    const entry = buildChangelogEntry({
      version: "1.1.0",
      dateIso: "2026-12-15",
      highlight: "Improved sync reliability.",
      commits: ["feat: add export (abc1234)"],
    });
    const base =
      "# Changelog\n\n## [1.0.0] - 2026-12-08\n\n- Initial release.\n";
    const updated = insertChangelogEntry(base, "1.1.0", entry);
    expect(updated.indexOf("## [1.1.0]")).toBeLessThan(
      updated.indexOf("## [1.0.0]"),
    );
    // Re-inserting same version is idempotent
    expect(insertChangelogEntry(updated, "1.1.0", entry)).toBe(updated);

    const extracted = extractChangelogSection(updated, "v1.1.0");
    expect(extracted).toContain("Improved sync reliability.");
    expect(extracted).toContain("feat: add export (abc1234)");
    expect(extracted).not.toContain("Initial release.");
    expect(extractChangelogSection(updated, "9.9.9")).toBeNull();
  });
});
