/**
 * Universal GitHub Releases update configuration, semver comparison,
 * and OS/CPU-aware installer asset selection for ChatDeck.
 */

export const DEFAULT_OWNER = "jakkapong1129";
export const DEFAULT_REPO = "chatdeck";

export function parseVersionTuple(raw) {
  const cleaned = String(raw || "").trim().replace(/^v/i, "").split("-")[0];
  const parts = cleaned.split(".");
  if (parts.length < 2 || parts.length > 4) return null;
  const nums = parts.map((p) => {
    if (!/^\d+$/.test(p)) return NaN;
    return Number.parseInt(p, 10);
  });
  if (nums.some((n) => !Number.isFinite(n))) return null;
  while (nums.length < 3) nums.push(0);
  return nums.slice(0, 3);
}

export function isNewerVersion(currentVersion, candidateTag) {
  const cur = parseVersionTuple(currentVersion);
  const next = parseVersionTuple(candidateTag);
  if (!cur || !next) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i] > cur[i]) return true;
    if (next[i] < cur[i]) return false;
  }
  return false;
}

export function isTrustedReleaseDownloadUrl(rawUrl, owner = DEFAULT_OWNER, repo = DEFAULT_REPO) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname === "github.com") {
      const expectedPrefix = `/${owner}/${repo}/releases/`;
      return parsed.pathname.toLowerCase().startsWith(expectedPrefix.toLowerCase());
    }
    return parsed.hostname.endsWith(".githubusercontent.com");
  } catch {
    return false;
  }
}

/**
 * Picks the best matching installer asset for the user's OS, CPU architecture,
 * and Linux package format (.deb, .rpm, or .AppImage).
 */
export function pickBestReleaseAsset(
  assets,
  {
    platform = process.platform,
    arch = process.arch,
    isAppImage = false,
    hasDpkg = false,
    hasRpm = false,
    owner = DEFAULT_OWNER,
    repo = DEFAULT_REPO,
  } = {},
) {
  const valid = (Array.isArray(assets) ? assets : []).filter(
    (a) =>
      a &&
      typeof a.name === "string" &&
      isTrustedReleaseDownloadUrl(a.browser_download_url, owner, repo),
  );
  if (valid.length === 0) return null;

  const findBy = (predicate) => valid.find((a) => predicate(a.name.toLowerCase()));

  if (platform === "darwin") {
    if (arch === "arm64") {
      return (
        findBy((n) => n.endsWith(".dmg") && n.includes("arm64")) ||
        findBy((n) => n.endsWith(".dmg")) ||
        findBy((n) => n.endsWith(".zip") && n.includes("arm64")) ||
        null
      );
    }
    return (
      findBy((n) => n.endsWith(".dmg") && n.includes("x64")) ||
      findBy((n) => n.endsWith(".dmg") && !n.includes("arm64")) ||
      findBy((n) => n.endsWith(".zip") && !n.includes("arm64")) ||
      null
    );
  }

  if (platform === "win32") {
    return (
      findBy((n) => n.endsWith(".exe") && n.includes("setup")) ||
      findBy((n) => n.endsWith(".exe")) ||
      null
    );
  }

  // Linux
  if (isAppImage) {
    return findBy((n) => n.endsWith(".appimage")) || null;
  }
  if (hasDpkg) {
    return (
      findBy((n) => n.endsWith(".deb")) ||
      findBy((n) => n.endsWith(".appimage")) ||
      null
    );
  }
  if (hasRpm) {
    return (
      findBy((n) => n.endsWith(".rpm")) ||
      findBy((n) => n.endsWith(".appimage")) ||
      null
    );
  }
  return (
    findBy((n) => n.endsWith(".appimage")) ||
    findBy((n) => n.endsWith(".deb")) ||
    findBy((n) => n.endsWith(".rpm")) ||
    null
  );
}

export function resolveUpdaterConfig({
  isPackaged,
  appImagePath,
  feedUrlEnv,
  updateChannelEnv,
  owner = DEFAULT_OWNER,
  repo = DEFAULT_REPO,
}) {
  const displayChannel = updateChannelEnv === "preview" ? "preview" : "stable";
  const allowPrerelease = displayChannel === "preview";
  const feedBase = String(feedUrlEnv || "").trim().replace(/\/+$/, "");

  return {
    configured: true,
    isPackaged: Boolean(isPackaged),
    isAppImage: Boolean(appImagePath),
    provider: feedBase ? "generic" : "github",
    owner,
    repo,
    releasesApiUrl: `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
    releasesPageUrl: `https://github.com/${owner}/${repo}/releases/latest`,
    url: feedBase ? `${feedBase}/${displayChannel}/` : null,
    displayChannel,
    allowPrerelease,
    autoUpdaterChannel: null,
    reason: null,
  };
}
