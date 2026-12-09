export const DEFAULT_GITHUB_REPO = "AndyChenHub/budgetv2";

const REPO_SLUG_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VERSION_TAG_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:(?:-b|\+|[-.]build\.?)(\d+))?$/i;

const ALLOWED_CDN_DOWNLOAD_HOSTS = new Set([
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);
const UNSAFE_DOWNLOAD_PATH_PATTERN = /(?:%2e%2e|\.\.|%2e\.|\.%2e|%2f|%5c|\\)/i;

const REQUEST_TIMEOUT_MS = 10_000;

export interface ParsedAppVersion {
  major: number;
  minor: number;
  patch: number;
  build: number;
}

export interface AvailableReleaseInfo {
  version: string;
  buildNumber: string;
  tagName: string;
  publishedAt: string | null;
  notes: string;
  ipaDownloadUrl: string;
  ipaSizeBytes: number | null;
  releaseUrl: string;
  source: "source_json" | "github_api";
}

export type AppUpdateCheckResult =
  | {
      status: "update_available";
      currentLabel: string;
      latest: AvailableReleaseInfo;
      checkedAt: string;
    }
  | {
      status: "up_to_date";
      currentLabel: string;
      latest: AvailableReleaseInfo;
      checkedAt: string;
    }
  | {
      status: "no_releases";
      currentLabel: string;
      checkedAt: string;
    }
  | {
      status: "error";
      currentLabel: string;
      message: string;
      checkedAt: string;
    };

export function normalizeGithubRepo(raw: string | undefined | null): string {
  const trimmed = raw?.trim() ?? "";
  return REPO_SLUG_PATTERN.test(trimmed) ? trimmed : DEFAULT_GITHUB_REPO;
}

export function getFlareStoreSourceUrl(repo = DEFAULT_GITHUB_REPO): string {
  const slug = normalizeGithubRepo(repo);
  return `https://github.com/${slug}/releases/latest/download/source.json`;
}

export function getGithubReleasesPageUrl(repo = DEFAULT_GITHUB_REPO): string {
  const slug = normalizeGithubRepo(repo);
  return `https://github.com/${slug}/releases`;
}

export function isAllowedGithubDownloadUrl(
  rawUrl: string,
  expectedRepo = DEFAULT_GITHUB_REPO,
): boolean {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const afterScheme = trimmed.slice("https://".length);
    const pathStart = afterScheme.indexOf("/");
    if (pathStart === -1) return false;
    const rawPath = afterScheme.slice(pathStart).split(/[?#]/, 1)[0] ?? "";
    if (
      UNSAFE_DOWNLOAD_PATH_PATTERN.test(rawPath) ||
      UNSAFE_DOWNLOAD_PATH_PATTERN.test(parsed.pathname)
    ) {
      return false;
    }

    const host = parsed.hostname.toLowerCase();
    const slug = normalizeGithubRepo(expectedRepo).toLowerCase();
    const lowerPath = parsed.pathname.toLowerCase();

    if (host === "github.com") {
      return (
        lowerPath === `/${slug}/releases` ||
        lowerPath.startsWith(`/${slug}/releases/`)
      );
    }
    if (host === "raw.githubusercontent.com") {
      return lowerPath.startsWith(`/${slug}/`);
    }
    return ALLOWED_CDN_DOWNLOAD_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function parseVersionTag(
  versionStr: string,
  buildStr?: string | number | null,
): ParsedAppVersion | null {
  const match = VERSION_TAG_PATTERN.exec(versionStr.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const embeddedBuild = match[4] ? Number(match[4]) : 0;
  const explicitBuild =
    buildStr !== undefined && buildStr !== null && String(buildStr).trim() !== ""
      ? Number.parseInt(String(buildStr).trim(), 10)
      : Number.NaN;
  const build =
    Number.isFinite(explicitBuild) && explicitBuild >= 0
      ? explicitBuild
      : embeddedBuild;

  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch) ||
    !Number.isSafeInteger(build)
  ) {
    return null;
  }
  return { major, minor, patch, build };
}

export function compareAppVersions(
  a: ParsedAppVersion,
  b: ParsedAppVersion,
): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  return a.build - b.build;
}

export function formatVersionLabel(
  version: string,
  buildNumber?: string | null,
): string {
  const cleanVer = version.replace(/^v/i, "").trim() || "0.1.0";
  const cleanBuild = buildNumber?.trim();
  return cleanBuild && cleanBuild !== "0"
    ? `v${cleanVer} (build ${cleanBuild})`
    : `v${cleanVer}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseSourceJson(
  payload: unknown,
  repo: string,
  bundleId: string,
): { ok: true; info: AvailableReleaseInfo } | { ok: false; error: string } {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid FlareStore source.json format." };
  }
  const apps = (payload as { apps?: unknown }).apps;
  if (!Array.isArray(apps) || apps.length === 0) {
    return { ok: false, error: "No apps listed in source.json." };
  }
  const app =
    (apps.find(
      (a) =>
        a &&
        typeof a === "object" &&
        (a as { bundleIdentifier?: unknown }).bundleIdentifier === bundleId,
    ) as Record<string, unknown> | undefined) ??
    (apps[0] as Record<string, unknown>);

  const firstVer =
    Array.isArray(app.versions) && app.versions.length > 0
      ? (app.versions[0] as Record<string, unknown>)
      : null;

  const rawVersion = String(firstVer?.version ?? app.version ?? "").trim();
  const rawBuild = String(
    firstVer?.buildVersion ?? app.buildVersion ?? "0",
  ).trim();
  const rawDownload = String(
    firstVer?.downloadURL ?? app.downloadURL ?? "",
  ).trim();

  if (!rawVersion || !rawDownload) {
    return { ok: false, error: "Release metadata is incomplete in source.json." };
  }
  if (!isAllowedGithubDownloadUrl(rawDownload, repo)) {
    return {
      ok: false,
      error: "Blocked untrusted download URL in release metadata.",
    };
  }

  const parsed = parseVersionTag(rawVersion, rawBuild);
  if (!parsed) {
    return { ok: false, error: `Unrecognized version "${rawVersion}".` };
  }

  const rawSize = Number(firstVer?.size ?? app.size);
  const tagName =
    parsed.build > 0
      ? `v${parsed.major}.${parsed.minor}.${parsed.patch}-b${parsed.build}`
      : `v${parsed.major}.${parsed.minor}.${parsed.patch}`;

  return {
    ok: true,
    info: {
      version: `${parsed.major}.${parsed.minor}.${parsed.patch}`,
      buildNumber: String(parsed.build),
      tagName,
      publishedAt:
        typeof (firstVer?.date ?? app.versionDate) === "string"
          ? String(firstVer?.date ?? app.versionDate)
          : null,
      notes: String(
        firstVer?.localizedDescription ?? app.versionDescription ?? "",
      )
        .trim()
        .slice(0, 600),
      ipaDownloadUrl: rawDownload,
      ipaSizeBytes:
        Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : null,
      releaseUrl: getGithubReleasesPageUrl(repo),
      source: "source_json",
    },
  };
}

function parseGithubReleaseJson(
  payload: unknown,
  repo: string,
): { ok: true; info: AvailableReleaseInfo } | { ok: false; error: string } {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid GitHub release payload." };
  }
  const rel = payload as Record<string, unknown>;
  const tagName = String(rel.tag_name ?? "").trim();
  const parsed = parseVersionTag(tagName);
  if (!parsed) {
    return { ok: false, error: `Unrecognized release tag "${tagName}".` };
  }

  const assets = Array.isArray(rel.assets)
    ? (rel.assets as Array<Record<string, unknown>>)
    : [];
  const ipaAsset = assets.find(
    (a) =>
      typeof a.name === "string" && a.name.toLowerCase().endsWith(".ipa"),
  );
  const rawDownload = String(ipaAsset?.browser_download_url ?? "").trim();
  if (!rawDownload) {
    return {
      ok: false,
      error: `Latest release ${tagName} does not attach an .ipa file yet.`,
    };
  }
  if (!isAllowedGithubDownloadUrl(rawDownload, repo)) {
    return {
      ok: false,
      error: "Blocked untrusted download URL in GitHub release.",
    };
  }

  const rawHtml = String(rel.html_url ?? "").trim();
  const releaseUrl = isAllowedGithubDownloadUrl(rawHtml, repo)
    ? rawHtml
    : getGithubReleasesPageUrl(repo);
  const rawSize = Number(ipaAsset?.size);

  return {
    ok: true,
    info: {
      version: `${parsed.major}.${parsed.minor}.${parsed.patch}`,
      buildNumber: String(parsed.build),
      tagName,
      publishedAt:
        typeof rel.published_at === "string" ? rel.published_at : null,
      notes: String(rel.body ?? "").trim().slice(0, 600),
      ipaDownloadUrl: rawDownload,
      ipaSizeBytes:
        Number.isFinite(rawSize) && rawSize > 0 ? Math.round(rawSize) : null,
      releaseUrl,
      source: "github_api",
    },
  };
}

export interface CheckAppUpdateOptions {
  currentVersion: string;
  currentBuild?: string | null;
  bundleIdentifier?: string;
  repo?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Checks GitHub Releases for a newer `.ipa` build. Prefers the static
 * FlareStore/AltStore `source.json` release asset (avoids GitHub API rate
 * limits) and falls back to `/releases/latest` if `source.json` is absent.
 */
export async function checkForAppUpdate(
  options: CheckAppUpdateOptions,
): Promise<AppUpdateCheckResult> {
  const repo = normalizeGithubRepo(options.repo);
  const bundleId = options.bundleIdentifier ?? "com.household.budgetapp";
  const fetchImpl = options.fetchImpl ?? fetch;
  const checkedAt = new Date().toISOString();
  const currentLabel = formatVersionLabel(
    options.currentVersion,
    options.currentBuild,
  );
  const currentParsed = parseVersionTag(
    options.currentVersion,
    options.currentBuild,
  ) ?? { major: 0, minor: 0, patch: 0, build: 0 };

  let latest: AvailableReleaseInfo | null = null;

  try {
    // 1. Primary path: FlareStore/AltStore source.json asset (no API rate limit).
    const sourceRes = await fetchWithTimeout(
      fetchImpl,
      `${getFlareStoreSourceUrl(repo)}?t=${Date.now()}`,
      { Accept: "application/json" },
    );

    if (sourceRes.ok) {
      const parsed = parseSourceJson(await sourceRes.json(), repo, bundleId);
      if (!parsed.ok) {
        return {
          status: "error",
          currentLabel,
          message: parsed.error,
          checkedAt,
        };
      }
      latest = parsed.info;
    } else if (sourceRes.status !== 404) {
      await sourceRes.body?.cancel().catch(() => undefined);
    }

    // 2. Fallback path: GitHub Releases REST API.
    if (!latest) {
      const apiRes = await fetchWithTimeout(
        fetchImpl,
        `https://api.github.com/repos/${repo}/releases/latest`,
        { Accept: "application/vnd.github+json" },
      );

      if (apiRes.status === 404) {
        return { status: "no_releases", currentLabel, checkedAt };
      }
      if (apiRes.status === 403 || apiRes.status === 429) {
        return {
          status: "error",
          currentLabel,
          message: "GitHub rate limit reached. Try again in a few minutes.",
          checkedAt,
        };
      }
      if (!apiRes.ok) {
        return {
          status: "error",
          currentLabel,
          message: `GitHub update check failed (HTTP ${apiRes.status}).`,
          checkedAt,
        };
      }

      const parsed = parseGithubReleaseJson(await apiRes.json(), repo);
      if (!parsed.ok) {
        return {
          status: "error",
          currentLabel,
          message: parsed.error,
          checkedAt,
        };
      }
      latest = parsed.info;
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      status: "error",
      currentLabel,
      message: isAbort
        ? "Update check timed out. Check your internet connection."
        : err instanceof Error
          ? err.message
          : "Could not reach GitHub.",
      checkedAt,
    };
  }

  const latestParsed = parseVersionTag(latest.version, latest.buildNumber)!;
  const cmp = compareAppVersions(latestParsed, currentParsed);

  return {
    status: cmp > 0 ? "update_available" : "up_to_date",
    currentLabel,
    latest,
    checkedAt,
  };
}
