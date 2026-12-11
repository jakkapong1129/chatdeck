import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const LINUX_CHANNEL_DIRS = {
  stable: "chatdeck",
  preview: "chatdeck-preview",
  dev: "chatdeck-dev",
};

const DESKTOP_CHANNEL_DIRS = {
  stable: "ChatDeck",
  preview: "ChatDeck-Preview",
  dev: "ChatDeck-Dev",
};

function canonicalPath(value) {
  const absolute = resolve(value);
  try {
    return join(realpathSync(dirname(absolute)), basename(absolute));
  } catch {
    return absolute;
  }
}

function customNamespace(explicitDataDir) {
  return "custom-" + createHash("sha256").update(canonicalPath(explicitDataDir)).digest("hex").slice(0, 12);
}

export function channelFromManifest(manifest) {
  const raw = manifest && (manifest.chatdeckChannel ?? manifest.lineyChannel);
  return raw === "stable" ? "stable" : "preview";
}

function resolvePlatformDataRoot({ platform, home, xdgDataHome, appDataDir, env }) {
  if (platform === "darwin") {
    return appDataDir || join(home, "Library", "Application Support");
  }
  if (platform === "win32") {
    return appDataDir || env.APPDATA || join(home, "AppData", "Roaming");
  }
  return xdgDataHome || join(home, ".local/share");
}

/**
 * Cross-platform runtime paths for ChatDeck (Windows, Linux, and macOS).
 * Isolates dev, preview, and stable channels so concurrent builds never race on
 * the same LINE refresh token or Messenger cookie jar.
 */
export function resolveRuntimePaths({
  isPackaged,
  env = {},
  home,
  xdgDataHome,
  appDataDir,
  platform = "linux",
  buildChannel,
}) {
  const explicitDataDir = String(env.CHATDECK_DATA_DIR || env.LINEY_DATA_DIR || "").trim();
  const stableFlag = env.CHATDECK_STABLE === "1" || env.LINEY_ELECTRON_STABLE === "1";
  const stable = !isPackaged
    ? false
    : buildChannel === undefined
      ? stableFlag
      : buildChannel === "stable";
  const channel = !isPackaged ? "dev" : stable ? "stable" : "preview";
  const dataRoot = resolvePlatformDataRoot({ platform, home, xdgDataHome, appDataDir, env });
  const dirMap = platform === "linux" ? LINUX_CHANNEL_DIRS : DESKTOP_CHANNEL_DIRS;
  const stateDir = explicitDataDir || join(dataRoot, dirMap[channel]);
  const credentialNamespace = explicitDataDir
    ? customNamespace(explicitDataDir)
    : channel === "preview"
      ? ""
      : channel;
  const userDataDir = explicitDataDir || channel !== "stable" ? stateDir : stateDir;

  return { channel, stateDir, userDataDir, credentialNamespace };
}
