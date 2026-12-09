import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GITHUB_REPO,
  checkForAppUpdate,
  compareAppVersions,
  formatByteSize,
  getFlareStoreSourceUrl,
  isAllowedGithubDownloadUrl,
  normalizeGithubRepo,
  parseVersionTag,
} from "../appUpdate";

describe("appUpdate version parsing & comparison", () => {
  it("parses plain semver, v-prefixed tags, and build-tagged releases", () => {
    expect(parseVersionTag("0.1.0")).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      build: 0,
    });
    expect(parseVersionTag("v1.2.3", "7")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      build: 7,
    });
    expect(parseVersionTag("v0.1.0-b14")).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      build: 14,
    });
    expect(parseVersionTag("v2.0.1+42")).toEqual({
      major: 2,
      minor: 0,
      patch: 1,
      build: 42,
    });
    expect(parseVersionTag("not-a-version")).toBeNull();
  });

  it("compares major, minor, patch, and numeric build accurately", () => {
    expect(
      compareAppVersions(
        parseVersionTag("0.1.0", "1")!,
        parseVersionTag("0.1.0", "1")!,
      ),
    ).toBe(0);
    expect(
      compareAppVersions(
        parseVersionTag("0.1.0", "10")!,
        parseVersionTag("0.1.0", "2")!,
      ),
    ).toBeGreaterThan(0);
    expect(
      compareAppVersions(
        parseVersionTag("0.2.0", "1")!,
        parseVersionTag("0.1.9", "99")!,
      ),
    ).toBeGreaterThan(0);
    expect(
      compareAppVersions(
        parseVersionTag("0.1.0", "1")!,
        parseVersionTag("1.0.0", "1")!,
      ),
    ).toBeLessThan(0);
  });

  it("formats byte sizes and validates trusted HTTPS GitHub download URLs", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(800)).toBe("800 B");
    expect(formatByteSize(24_576)).toBe("24.0 KB");
    expect(formatByteSize(19_293_798)).toBe("18.4 MB");

    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/AndyChenHub/budgetv2/releases/download/v0.1.0-b2/BudgetApp-unsigned.ipa",
      ),
    ).toBe(true);
    expect(
      isAllowedGithubDownloadUrl(
        "https://release-assets.githubusercontent.com/github-production-release-asset/123/app.ipa",
      ),
    ).toBe(true);
    expect(
      isAllowedGithubDownloadUrl("http://github.com/AndyChenHub/budgetv2/app.ipa"),
    ).toBe(false);
    expect(isAllowedGithubDownloadUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedGithubDownloadUrl("https://evil.example.com/app.ipa")).toBe(
      false,
    );
    // Scope github.com URLs strictly to /<repo>/releases and reject traversal (SD16).
    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/AndyChenHub/budgetv2/releases",
      ),
    ).toBe(true);
    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/evil/budgetv2/releases/download/v1.0.0/app.ipa",
      ),
    ).toBe(false);
    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/AndyChenHub/budgetv2/blob/main/app.ipa",
      ),
    ).toBe(false);
    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/AndyChenHub/budgetv2/releases/download/%2e%2e/app.ipa",
      ),
    ).toBe(false);
    expect(
      isAllowedGithubDownloadUrl(
        "https://raw.githubusercontent.com/evil/repo/main/app.ipa",
      ),
    ).toBe(false);
    expect(
      isAllowedGithubDownloadUrl(
        "https://github.com/other/app/releases/download/v1.0.0/app.ipa",
        "other/app",
      ),
    ).toBe(true);
  });

  it("normalizes GitHub repo slugs and builds FlareStore source.json URL", () => {
    expect(normalizeGithubRepo(undefined)).toBe(DEFAULT_GITHUB_REPO);
    expect(normalizeGithubRepo("  owner/repo-name ")).toBe("owner/repo-name");
    expect(normalizeGithubRepo("https://bad/url/extra")).toBe(
      DEFAULT_GITHUB_REPO,
    );
    expect(getFlareStoreSourceUrl("AndyChenHub/budgetv2")).toBe(
      "https://github.com/AndyChenHub/budgetv2/releases/latest/download/source.json",
    );
  });
});

describe("checkForAppUpdate", () => {
  it("detects an available update from FlareStore source.json without touching GitHub API quota", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          name: "Budget App",
          apps: [
            {
              bundleIdentifier: "com.household.budgetapp",
              version: "0.1.0",
              buildVersion: "5",
              versionDate: "2026-12-08T05:00:00Z",
              versionDescription: "Added single-user Transactions tab",
              downloadURL:
                "https://github.com/AndyChenHub/budgetv2/releases/download/v0.1.0-b5/BudgetApp-unsigned.ipa",
              size: 18_500_000,
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const res = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "1",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe("update_available");
    if (res.status === "update_available") {
      expect(res.latest.version).toBe("0.1.0");
      expect(res.latest.buildNumber).toBe("5");
      expect(res.latest.ipaSizeBytes).toBe(18_500_000);
      expect(res.latest.ipaDownloadUrl).toContain("BudgetApp-unsigned.ipa");
      expect(res.latest.notes).toContain("Transactions");
    }
  });

  it("reports up_to_date when installed version & build match or exceed source.json", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          apps: [
            {
              version: "0.1.0",
              buildVersion: "5",
              versionDate: "2026-12-08T05:00:00Z",
              downloadURL:
                "https://github.com/AndyChenHub/budgetv2/releases/download/v0.1.0-b5/BudgetApp-unsigned.ipa",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const res = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "5",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.status).toBe("up_to_date");
  });

  it("falls back to GitHub Releases API when source.json is absent (404)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            tag_name: "v0.2.0-b9",
            published_at: "2026-12-09T01:00:00Z",
            html_url:
              "https://github.com/AndyChenHub/budgetv2/releases/tag/v0.2.0-b9",
            body: "Release notes here",
            assets: [
              {
                name: "BudgetApp-unsigned.ipa",
                size: 20_000_000,
                browser_download_url:
                  "https://github.com/AndyChenHub/budgetv2/releases/download/v0.2.0-b9/BudgetApp-unsigned.ipa",
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const res = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "3",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.status).toBe("update_available");
    if (res.status === "update_available") {
      expect(res.latest.version).toBe("0.2.0");
      expect(res.latest.buildNumber).toBe("9");
      expect(res.latest.releaseUrl).toContain("v0.2.0-b9");
    }
  });

  it("returns no_releases when neither source.json nor a GitHub Release exists", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("", { status: 404 }));

    const res = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "1",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(res.status).toBe("no_releases");
  });

  it("returns error on rate limit or network failure and rejects untrusted downloadURLs", async () => {
    const rateLimited = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("rate limit", { status: 403 }));
    const rlRes = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "1",
      fetchImpl: rateLimited as unknown as typeof fetch,
    });
    expect(rlRes.status).toBe("error");

    const untrusted = vi.fn(async () =>
      new Response(
        JSON.stringify({
          apps: [
            {
              version: "9.9.9",
              buildVersion: "1",
              downloadURL: "https://evil.example.com/malware.ipa",
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const utRes = await checkForAppUpdate({
      currentVersion: "0.1.0",
      currentBuild: "1",
      fetchImpl: untrusted as unknown as typeof fetch,
    });
    expect(utRes.status).toBe("error");
  });
});
