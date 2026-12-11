/**
 * ChatDeck Cross-Platform Multi-Workspace Electron Shell (Windows, Linux, macOS).
 *
 * Hosts three isolated views inside one unified application window:
 *   1. Workspace Switcher Rail (64px leftmost chrome: rail.html)
 *   2. LINE Workspace (WebContentsView: React UI + LINEJS Node Worker + SQLite)
 *   3. Facebook Messenger Workspace (WebContentsView: isolated persist:chatdeck-messenger session)
 */
import {
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  dialog,
  Notification,
  shell,
  clipboard,
  Menu,
  Tray,
  protocol,
  net,
  session,
} from "electron";
import { Worker } from "node:worker_threads";
import { randomUUID } from "node:crypto";
import { chmod, readFile, rename, writeFile, mkdir, stat } from "node:fs/promises";
import { createWriteStream, existsSync, readFileSync, statSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  EDIT_MENU_TEMPLATE,
  hasNativeEditShortcuts,
  installNativeEditShortcuts,
} from "./edit-menu.mjs";
import {
  isNewerVersion,
  isTrustedReleaseDownloadUrl,
  pickBestReleaseAsset,
  resolveUpdaterConfig,
} from "./updater-config.mjs";
import { channelFromManifest, resolveRuntimePaths } from "./runtime-paths.mjs";
import { isPermittedNavigation } from "./navigation.mjs";
import { CONTENT_SECURITY_POLICY } from "./csp.mjs";
import { normalizeExternalUrl } from "./external-links.mjs";
import { autostartEntry } from "./autostart.mjs";
import { handleLineyMediaRequest } from "./media-protocol.mjs";
import {
  MESSENGER_ENTRY_URL,
  MESSENGER_LOGIN_URL,
  cleanChromeUserAgent,
  isAllowedMessengerWorkspaceUrl,
  isFacebookFeedOrHomeUrl,
  isFacebookOrMessengerHost,
  isMessengerChatUrl,
  parseMessengerUnreadFromTitle,
  unwrapFacebookRedirect,
} from "./messenger-navigation.mjs";

const RAIL_WIDTH = 64;
const UPDATE_BANNER_HEIGHT = 48;
const SPLIT_GAP = 1;
const MESSENGER_PARTITION = "persist:chatdeck-messenger";
const MESSENGER_HOME_URL = MESSENGER_ENTRY_URL;
const VALID_MODES = new Set(["line", "messenger", "split"]);

const MESSENGER_ONLY_USER_CSS = `
  *, *::before, *::after {
    --header-height: 0px !important;
  }
  div[role="banner"] {
    display: none !important;
  }
`;

protocol.registerSchemesAsPrivileged([
  { scheme: "lineyapp", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: "liney-media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const base = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(base, "..");
const bundled = app.isPackaged;

function packagedBuildChannel() {
  if (!bundled) return "preview";
  try {
    const manifest = JSON.parse(readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
    return channelFromManifest(manifest);
  } catch (error) {
    console.error("ChatDeck manifest is unreadable; using isolated stable channel:", error?.message || error);
    return "stable";
  }
}

const runtime = resolveRuntimePaths({
  isPackaged: bundled,
  buildChannel: packagedBuildChannel(),
  platform: process.platform,
  env: process.env,
  home: app.getPath("home"),
  appDataDir: app.getPath("appData"),
  xdgDataHome: process.env.XDG_DATA_HOME,
});

app.setName("ChatDeck");
const stateDir = runtime.stateDir;
if (runtime.userDataDir) app.setPath("userData", stateDir);
try { process.umask(0o077); } catch { /* ignore if restricted */ }

const icon = path.join(
  root,
  process.platform === "win32"
    ? "branding/icons/icon.ico"
    : "branding/icons/icon.png",
);
const railFileUrl = pathToFileURL(path.join(base, "rail.html")).toString();

const smokeMode = process.env.CHATDECK_ELECTRON_SMOKE === "1" || process.env.LINEY_ELECTRON_SMOKE === "1";
const primaryInstance = smokeMode ? true : app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

const nativeRoot = bundled && root.endsWith(".asar")
  ? root.slice(0, -5) + ".asar.unpacked"
  : root;
const nativeDir = path.join(nativeRoot, "electron/native");
const helperNames = ["liney-media", "liney-audio", "liney-screen", "liney-screen-wayland", "liney-screen-x11"];
const helperVariables = {
  "liney-media": "LINEY_MEDIA_BINARY",
  "liney-audio": "LINEY_AUDIO_BINARY",
  "liney-screen": "LINEY_SCREEN_BINARY",
  "liney-screen-wayland": "LINEY_SCREEN_WAYLAND_BINARY",
  "liney-screen-x11": "LINEY_SCREEN_X11_BINARY",
};

/**
 * Populate optional Linux ELF sidecars only on Linux when present and executable.
 * On Windows, macOS, ARM64 Linux, or dev runs without staged ELF helpers, returns
 * available helpers without throwing so ChatDeck runs cleanly across all 3 OSes.
 */
function bundledHelperEnvironment() {
  if (process.platform !== "linux") return {};
  const env = {};
  for (const name of helperNames) {
    const filename = path.join(nativeDir, name);
    try {
      const details = statSync(filename);
      if (details.isFile() && details.size >= 100000 && (details.mode & 0o111)) {
        env[helperVariables[name]] = filename;
      }
    } catch {
      // Optional on non-x86_64 or unpackaged dev runs
    }
  }
  return env;
}

const uiStatePath = path.join(stateDir, "chatdeck-ui-state.json");
function loadInitialMode() {
  if (smokeMode) return "line";
  try {
    const saved = JSON.parse(readFileSync(uiStatePath, "utf8"));
    if (VALID_MODES.has(saved?.activeMode)) return saved.activeMode;
  } catch {
    // Default to LINE workspace on first launch
  }
  return "line";
}

function saveUiState(mode) {
  if (smokeMode) return;
  try {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    writeFileSync(uiStatePath, JSON.stringify({ activeMode: mode }, null, 2), { mode: 0o600 });
  } catch {
    // Best effort UI preference persistence
  }
}

const windows = new Map();
let mainWindow = null;
let lineView = null;
let messengerView = null;
let messengerLoaded = false;

const deckState = {
  activeMode: loadInitialMode(),
  lineUnread: 0,
  messengerUnread: 0,
  platform: process.platform,
};

let engine = null;
let engineStarting = null;
const pending = new Map();
let quitting = false;
let tray = null;
let closeToTray = false;

const updaterConfig = resolveUpdaterConfig({
  isPackaged: app.isPackaged,
  appImagePath: process.env.APPIMAGE,
  feedUrlEnv: process.env.CHATDECK_UPDATE_FEED_URL || process.env.LINEY_UPDATE_FEED_URL,
  updateChannelEnv: process.env.CHATDECK_UPDATE_CHANNEL || process.env.LINEY_UPDATE_CHANNEL || runtime.channel,
});
const updateChannel = updaterConfig.displayChannel;
let updateState = {
  status: "idle",
  channel: updateChannel,
  version: app.getVersion(),
  availableVersion: null,
  releaseNotes: "",
  releasePageUrl: updaterConfig.releasesPageUrl,
  assetName: null,
  assetUrl: null,
  assetSize: 0,
  downloadedPath: null,
  percent: 0,
  error: null,
};
let updateConfigured = false;
let updateDismissedThisSession = false;
let manualBannerPreviewActive = false;
let manualBannerTimer = null;
let downloadInFlight = null;

function isUpdateBannerVisible() {
  if (smokeMode) return false;
  const st = updateState.status;
  if ((st === "available" || st === "downloading" || st === "downloaded") && !updateDismissedThisSession) {
    return true;
  }
  return manualBannerPreviewActive;
}

function lineTargets() {
  const targets = [];
  if (lineView && !lineView.webContents.isDestroyed()) {
    targets.push(lineView.webContents);
  }
  for (const [label, win] of windows.entries()) {
    if (label !== "main" && win && !win.isDestroyed()) {
      targets.push(win.webContents);
    }
  }
  return targets;
}

function broadcast(type, payload) {
  for (const wc of lineTargets()) {
    wc.send(type, payload);
  }
}

function publishDeckState() {
  const totalUnread = Math.max(0, deckState.lineUnread) + Math.max(0, deckState.messengerUnread);
  const updateBannerVisible = isUpdateBannerVisible();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("chatdeck:rail:state", {
      ...deckState,
      messengerLoaded,
      update: updateState,
      updateBannerVisible,
    });
    const modeLabel =
      deckState.activeMode === "messenger"
        ? "Messenger Workspace"
        : deckState.activeMode === "split"
          ? "Split View (LINE + Messenger)"
          : "LINE Workspace";
    const prefix = totalUnread > 0 ? `(${totalUnread > 99 ? "99+" : totalUnread}) ` : "";
    mainWindow.setTitle(`${prefix}ChatDeck — ${modeLabel}`);
  }
  try {
    app.setBadgeCount(totalUnread);
    if (process.platform === "darwin" && app.dock) {
      app.dock.setBadge(totalUnread > 0 ? (totalUnread > 99 ? "99+" : String(totalUnread)) : "");
    }
  } catch {
    // Badge support varies by Linux desktop environment
  }
  refreshTrayMenu();
}

function ensureMessengerLoaded() {
  if (!messengerView || messengerView.webContents.isDestroyed()) return;
  if (!messengerLoaded) {
    messengerLoaded = true;
    if (smokeMode) {
      void messengerView.webContents.loadURL("data:text/html;charset=utf-8,<html><head><title>(2) Messenger</title></head><body>Messenger Smoke Stub</body></html>");
    } else {
      void messengerView.webContents.loadURL(MESSENGER_HOME_URL);
    }
  }
}

function layoutDeckViews() {
  if (!mainWindow || mainWindow.isDestroyed() || !lineView || !messengerView) return;
  const [contentW, contentH] = mainWindow.getContentSize();
  const topOffset = isUpdateBannerVisible() ? UPDATE_BANNER_HEIGHT : 0;
  const stageW = Math.max(120, contentW - RAIL_WIDTH);
  const stageH = Math.max(120, contentH - topOffset);
  const mode = deckState.activeMode;

  if (mode === "line") {
    lineView.setBounds({ x: RAIL_WIDTH, y: topOffset, width: stageW, height: stageH });
    lineView.setVisible(true);
    messengerView.setVisible(false);
    messengerView.setBounds({ x: RAIL_WIDTH, y: topOffset, width: 0, height: 0 });
  } else if (mode === "messenger") {
    ensureMessengerLoaded();
    messengerView.setBounds({ x: RAIL_WIDTH, y: topOffset, width: stageW, height: stageH });
    messengerView.setVisible(true);
    lineView.setVisible(false);
    lineView.setBounds({ x: RAIL_WIDTH, y: topOffset, width: 0, height: 0 });
  } else {
    ensureMessengerLoaded();
    const leftW = Math.floor((stageW - SPLIT_GAP) / 2);
    const rightW = Math.max(100, stageW - leftW - SPLIT_GAP);
    lineView.setBounds({ x: RAIL_WIDTH, y: topOffset, width: leftW, height: stageH });
    lineView.setVisible(true);
    messengerView.setBounds({ x: RAIL_WIDTH + leftW + SPLIT_GAP, y: topOffset, width: rightW, height: stageH });
    messengerView.setVisible(true);
  }
}

function switchWorkspaceMode(nextMode) {
  if (!VALID_MODES.has(nextMode)) return deckState;
  deckState.activeMode = nextMode;
  saveUiState(nextMode);
  layoutDeckViews();
  publishDeckState();
  if (nextMode === "line" && lineView && !lineView.webContents.isDestroyed()) {
    lineView.webContents.focus();
  } else if (nextMode === "messenger" && messengerView && !messengerView.webContents.isDestroyed()) {
    messengerView.webContents.focus();
  }
  return { ...deckState, messengerLoaded };
}

function activeWorkspaceWebContents() {
  if (deckState.activeMode === "messenger" && messengerView && !messengerView.webContents.isDestroyed()) {
    return messengerView.webContents;
  }
  if (lineView && !lineView.webContents.isDestroyed()) {
    return lineView.webContents;
  }
  return null;
}

function adjustActiveViewZoom(delta, reset = false) {
  const target =
    (messengerView && !messengerView.webContents.isDestroyed() && messengerView.webContents.isFocused()
      ? messengerView.webContents
      : null) || activeWorkspaceWebContents();
  if (!target) return;
  if (reset) {
    target.setZoomFactor(1.0);
    return;
  }
  const next = Math.min(1.6, Math.max(0.6, Math.round((target.getZoomFactor() + delta) * 100) / 100));
  target.setZoomFactor(next);
}

function installWorkspaceShortcuts(webContents) {
  webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.alt || (!input.control && !input.meta)) return;
    if (!input.shift && input.code === "Digit1") {
      event.preventDefault();
      switchWorkspaceMode("line");
    } else if (!input.shift && input.code === "Digit2") {
      event.preventDefault();
      switchWorkspaceMode("messenger");
    } else if (!input.shift && input.code === "Backslash") {
      event.preventDefault();
      switchWorkspaceMode(deckState.activeMode === "split" ? "line" : "split");
    } else if (input.shift && input.code === "KeyD") {
      event.preventDefault();
      void shell.openPath(app.getPath("downloads"));
    }
  });
}

function installChatDeckMenu() {
  const template = [
    ...(process.platform === "darwin"
      ? [
          {
            label: "ChatDeck",
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    ...EDIT_MENU_TEMPLATE,
    {
      label: "Workspaces",
      submenu: [
        {
          label: "LINE Workspace",
          accelerator: "CommandOrControl+1",
          registerAccelerator: true,
          click: () => switchWorkspaceMode("line"),
        },
        {
          label: "Messenger Workspace",
          accelerator: "CommandOrControl+2",
          registerAccelerator: true,
          click: () => switchWorkspaceMode("messenger"),
        },
        {
          label: "Toggle Split View (LINE + Messenger)",
          accelerator: "CommandOrControl+\\",
          registerAccelerator: true,
          click: () => switchWorkspaceMode(deckState.activeMode === "split" ? "line" : "split"),
        },
        { type: "separator" },
        {
          label: "Open Downloads Folder",
          accelerator: "CommandOrControl+Shift+D",
          registerAccelerator: true,
          click: () => { void shell.openPath(app.getPath("downloads")); },
        },
        { type: "separator" },
        {
          label: "Check for Updates…",
          click: () => { void checkForUpdates({ manual: true }); },
        },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Zoom In",
          accelerator: "CommandOrControl+Plus",
          registerAccelerator: true,
          click: () => adjustActiveViewZoom(0.1),
        },
        {
          label: "Zoom In (Equals)",
          accelerator: "CommandOrControl+=",
          registerAccelerator: true,
          visible: false,
          click: () => adjustActiveViewZoom(0.1),
        },
        {
          label: "Zoom Out",
          accelerator: "CommandOrControl+-",
          registerAccelerator: true,
          click: () => adjustActiveViewZoom(-0.1),
        },
        {
          label: "Actual Size",
          accelerator: "CommandOrControl+0",
          registerAccelerator: true,
          click: () => adjustActiveViewZoom(0, true),
        },
      ],
    },
  ];
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  return menu;
}

function focusMainWindow(mode) {
  if (mode && VALID_MODES.has(mode)) switchWorkspaceMode(mode);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function destroyTray() {
  if (!tray) return;
  try { tray.destroy(); } catch (error) {
    console.warn("Unable to destroy ChatDeck system tray:", error?.message || error);
  } finally {
    tray = null;
  }
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const total = deckState.lineUnread + deckState.messengerUnread;
  tray.setToolTip(
    total > 0
      ? `ChatDeck — LINE: ${deckState.lineUnread}, Messenger: ${deckState.messengerUnread}`
      : "ChatDeck — LINE & Messenger",
  );
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: `LINE Workspace${deckState.lineUnread > 0 ? ` (${deckState.lineUnread})` : ""}`,
        click: () => focusMainWindow("line"),
      },
      {
        label: `Messenger Workspace${deckState.messengerUnread > 0 ? ` (${deckState.messengerUnread})` : ""}`,
        click: () => focusMainWindow("messenger"),
      },
      {
        label: "Split View (LINE + Messenger)",
        click: () => focusMainWindow("split"),
      },
      { type: "separator" },
      {
        label: "Check for Updates…",
        click: () => {
          focusMainWindow();
          void checkForUpdates({ manual: true });
        },
      },
      {
        label: "Open Downloads Folder",
        click: () => { void shell.openPath(app.getPath("downloads")); },
      },
      { type: "separator" },
      {
        label: "Quit ChatDeck",
        click: () => {
          closeToTray = false;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  if (tray && !tray.isDestroyed()) return true;
  try {
    const trayIcon = path.join(root, "branding/icons/32x32.png");
    const nextTray = new Tray(existsSync(trayIcon) ? trayIcon : icon);
    nextTray.on("click", () => focusMainWindow());
    nextTray.on("double-click", () => focusMainWindow());
    tray = nextTray;
    refreshTrayMenu();
    return true;
  } catch (error) {
    tray = null;
    console.error("ChatDeck system tray is unavailable:", error?.message || error);
    return false;
  }
}

function clearManualBannerTimer() {
  if (manualBannerTimer) {
    clearTimeout(manualBannerTimer);
    manualBannerTimer = null;
  }
}

function publishUpdateState(patch) {
  updateState = { ...updateState, ...patch, channel: updateChannel, version: app.getVersion() };
  layoutDeckViews();
  publishDeckState();
  broadcast("liney:desktop:event", { name: "liney:updater:event", payload: updateState });
}

function dismissUpdateBannerForSession() {
  clearManualBannerTimer();
  manualBannerPreviewActive = false;
  if (
    updateState.status === "available" ||
    updateState.status === "downloading" ||
    updateState.status === "downloaded"
  ) {
    // Only hide for the current app session: closing and reopening ChatDeck
    // will show the update notification banner again on next launch.
    updateDismissedThisSession = true;
  }
  layoutDeckViews();
  publishDeckState();
  return { ok: true };
}

function configureUpdater() {
  updateConfigured = Boolean(updaterConfig.configured);
  return updateConfigured;
}

async function checkForUpdates({ manual = false } = {}) {
  // If an update was already found or downloaded and user clicks the rail button, re-open the banner immediately
  if (
    manual &&
    (updateState.status === "available" || updateState.status === "downloading" || updateState.status === "downloaded")
  ) {
    clearManualBannerTimer();
    updateDismissedThisSession = false;
    manualBannerPreviewActive = true;
    layoutDeckViews();
    publishDeckState();
    return updateState;
  }

  clearManualBannerTimer();
  if (manual) {
    updateDismissedThisSession = false;
    manualBannerPreviewActive = true;
  }
  publishUpdateState({ status: "checking", error: null });

  try {
    const response = await net.fetch(updaterConfig.releasesApiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `ChatDeck/${app.getVersion()}`,
      },
    });
    if (!response.ok) {
      throw new Error(`GitHub API HTTP ${response.status}`);
    }
    const release = await response.json();
    const rawTag = String(release?.tag_name || "").trim();
    const cleanVer = rawTag.replace(/^v/i, "");
    const releasePageUrl = String(release?.html_url || updaterConfig.releasesPageUrl);

    if (cleanVer && isNewerVersion(app.getVersion(), rawTag)) {
      const matched = pickBestReleaseAsset(release?.assets, {
        platform: process.platform,
        arch: process.arch,
        isAppImage: Boolean(process.env.APPIMAGE),
        hasDpkg: process.platform === "linux" && existsSync("/usr/bin/dpkg"),
        hasRpm: process.platform === "linux" && existsSync("/usr/bin/rpm"),
        owner: updaterConfig.owner,
        repo: updaterConfig.repo,
      });

      const isNewDiscovery = updateState.availableVersion !== cleanVer;
      if (isNewDiscovery) {
        updateDismissedThisSession = false;
      }
      manualBannerPreviewActive = false;

      publishUpdateState({
        status: "available",
        availableVersion: cleanVer,
        releaseNotes: String(release?.body || ""),
        releasePageUrl,
        assetName: matched?.name || null,
        assetUrl: matched?.browser_download_url || null,
        assetSize: Number(matched?.size || 0),
        downloadedPath: null,
        percent: 0,
        error: null,
      });

      if (isNewDiscovery && !manual && Notification.isSupported()) {
        const toast = new Notification({
          title: `มีอัปเดตใหม่ ChatDeck v${cleanVer}`,
          body: "คลิกเพื่อเปิดดูและดาวน์โหลดเวอร์ชันล่าสุด",
        });
        toast.on("click", () => {
          updateDismissedThisSession = false;
          focusMainWindow();
          layoutDeckViews();
          publishDeckState();
        });
        toast.show();
      }
      return updateState;
    }

    publishUpdateState({
      status: "current",
      availableVersion: null,
      releaseNotes: "",
      releasePageUrl,
      assetName: null,
      assetUrl: null,
      assetSize: 0,
      percent: 0,
      error: null,
    });

    if (manual) {
      manualBannerTimer = setTimeout(() => {
        manualBannerPreviewActive = false;
        layoutDeckViews();
        publishDeckState();
      }, 4500);
    }
    return updateState;
  } catch (error) {
    publishUpdateState({
      status: "error",
      error: String(error?.message || error).slice(0, 240),
    });
    if (manual) {
      manualBannerTimer = setTimeout(() => {
        manualBannerPreviewActive = false;
        layoutDeckViews();
        publishDeckState();
      }, 7000);
    } else {
      manualBannerPreviewActive = false;
      layoutDeckViews();
      publishDeckState();
    }
    return updateState;
  }
}

async function downloadUpdateInstaller() {
  if (downloadInFlight) return downloadInFlight;
  if (!updateState.assetUrl || !isTrustedReleaseDownloadUrl(updateState.assetUrl, updaterConfig.owner, updaterConfig.repo)) {
    await shell.openExternal(updateState.releasePageUrl || updaterConfig.releasesPageUrl);
    return updateState;
  }

  downloadInFlight = (async () => {
    clearManualBannerTimer();
    updateDismissedThisSession = false;
    manualBannerPreviewActive = false;
    const downloadsDir = app.getPath("downloads");
    await mkdir(downloadsDir, { recursive: true });
    const safeName = path.basename(String(updateState.assetName || `ChatDeck-${updateState.availableVersion || "latest"}`));
    const finalPath = path.join(downloadsDir, safeName);
    const partPath = `${finalPath}.part-${process.pid}`;

    publishUpdateState({ status: "downloading", percent: 1, error: null });

    try {
      const response = await net.fetch(updateState.assetUrl, {
        headers: { "User-Agent": `ChatDeck/${app.getVersion()}` },
      });
      if (!response.ok || !response.body) {
        throw new Error(`Download failed (HTTP ${response.status})`);
      }
      const totalBytes = Number(response.headers.get("content-length") || updateState.assetSize || 0);
      let received = 0;
      let lastPercent = 1;

      await new Promise((resolve, reject) => {
        const out = createWriteStream(partPath, { mode: 0o644 });
        const reader = response.body.getReader();
        out.on("error", reject);

        const pump = () => {
          reader.read().then(({ done, value }) => {
            if (done) {
              out.end(() => resolve());
              return;
            }
            received += value.byteLength;
            if (totalBytes > 0) {
              const pct = Math.max(1, Math.min(99, Math.round((received / totalBytes) * 100)));
              if (pct !== lastPercent) {
                lastPercent = pct;
                publishUpdateState({ status: "downloading", percent: pct });
              }
            }
            if (!out.write(Buffer.from(value))) {
              out.once("drain", pump);
            } else {
              pump();
            }
          }).catch((err) => {
            out.destroy();
            reject(err);
          });
        };
        pump();
      });

      await rename(partPath, finalPath);
      if (process.platform === "linux" && finalPath.toLowerCase().endsWith(".appimage")) {
        try { await chmod(finalPath, 0o755); } catch {}
      }

      publishUpdateState({
        status: "downloaded",
        downloadedPath: finalPath,
        percent: 100,
        error: null,
      });
      return updateState;
    } catch (error) {
      try { unlinkSync(partPath); } catch {}
      publishUpdateState({
        status: "error",
        percent: 0,
        error: String(error?.message || error).slice(0, 240),
      });
      return updateState;
    }
  })().finally(() => {
    downloadInFlight = null;
  });

  return downloadInFlight;
}

async function installDownloadedUpdate() {
  const target = updateState.downloadedPath;
  if (!target || !existsSync(target)) {
    await shell.openExternal(updateState.releasePageUrl || updaterConfig.releasesPageUrl);
    return true;
  }
  if (process.platform === "linux" && target.toLowerCase().endsWith(".appimage")) {
    shell.showItemInFolder(target);
    return true;
  }
  const failure = await shell.openPath(target);
  if (failure) {
    shell.showItemInFolder(target);
  }
  return true;
}

function engineRejectAll(reason) {
  for (const entry of pending.values()) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pending.clear();
}

async function ensureEngine() {
  if (engine && engine.threadId !== -1) return;
  if (engineStarting) return engineStarting;
  engineStarting = (async () => {
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    const location = path.join(nativeRoot, "electron/dist/engine.mjs");
    if (!existsSync(location)) throw new Error("LINEJS Engine bundle missing. Run npm run electron:engine");
    const worker = new Worker(location, {
      env: {
        ...process.env,
        ...bundledHelperEnvironment(),
        LINEY_DATA_DIR: stateDir,
        LINEY_CONFIG_DIR: stateDir,
        CHATDECK_DATA_DIR: stateDir,
        LINEY_CREDENTIAL_NAMESPACE: runtime.credentialNamespace,
      },
    });
    engine = worker;
    worker.on("message", (packet) => {
      if (packet && typeof packet.type === "string" && !packet.id) broadcast("liney:engine:event", packet);
      if (!packet || typeof packet.id !== "string") return;
      const entry = pending.get(packet.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(packet.id);
      if (packet.ok === false) {
        const error = new Error(String(packet.error?.message || "LINE engine rejected request"));
        error.code = String(packet.error?.code || "ENGINE_ERROR");
        entry.reject(error);
      } else {
        entry.resolve(packet.result);
      }
    });
    worker.on("error", (error) => {
      console.error("LINEJS worker startup/runtime error:", error?.stack || error);
      broadcast("liney:engine:event", { type: "engine.error", message: String(error.message) });
      engineRejectAll("LINEJS worker failed");
    });
    worker.on("exit", (code) => {
      if (engine === worker) engine = null;
      engineRejectAll("LINEJS worker exited (" + code + ")");
      if (!quitting) broadcast("liney:engine:event", { type: "engine.closed", code });
    });
    await requestEngine("ping", {}, 12000);
  })().finally(() => {
    engineStarting = null;
  });
  return engineStarting;
}

function requestEngine(method, params = {}, timeout = 15000) {
  if (!engine || engine.threadId === -1) return Promise.reject(new Error("LINEJS worker unavailable"));
  if (typeof method !== "string" || method.length > 100 || !/^[a-z0-9_.-]+$/i.test(method)) {
    return Promise.reject(new Error("Invalid LINEJS method"));
  }
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("LINEJS request timed out: " + method));
    }, Math.min(Math.max(timeout, 1000), 900000));
    pending.set(id, { resolve, reject, timer });
    try {
      engine.postMessage({ id, version: 1, method, params });
    } catch (error) {
      clearTimeout(timer);
      pending.delete(id);
      reject(error);
    }
  });
}

async function stopEngine() {
  if (!engine || engine.threadId === -1) return;
  const current = engine;
  engine = null;
  current.postMessage({ type: "liney:shutdown" });
  await Promise.race([
    new Promise((resolve) => current.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
  if (current.threadId !== -1) await current.terminate();
}

function loadLineUrl(webContents, pathQuery = "") {
  const file = path.join(root, "dist/index.html");
  const dev = process.env.LINEY_ELECTRON_DEV_URL;
  if (dev) return webContents.loadURL(dev + (pathQuery || ""));
  if (!existsSync(file)) throw new Error("React production build missing; run npm run electron:web");
  return webContents.loadURL("lineyapp://app/index.html" + (pathQuery ? "?" + pathQuery.replace(/^\?/, "") : ""));
}

function installNonClobberingDownloads(targetSession, defaultPrefix = "chatdeck") {
  targetSession.on("will-download", (_event, item) => {
    const suggested = String(item.getFilename() || `${defaultPrefix}-${Date.now()}`);
    const folder = app.getPath("downloads");
    const extension = path.extname(suggested);
    const baseName = path.basename(suggested, extension);
    let target = path.join(folder, suggested);
    let index = 1;
    while (existsSync(target)) {
      target = path.join(folder, `${baseName}-${index}${extension}`);
      index += 1;
    }
    item.setSavePath(target);
  });
}

async function hasFacebookAuthCookie(messengerSession) {
  try {
    const cookies = await messengerSession.cookies.get({ name: "c_user" });
    return cookies.some((c) => String(c.domain || "").endsWith("facebook.com") && Boolean(c.value));
  } catch {
    return false;
  }
}

function configureMessengerSession() {
  const messengerSession = session.fromPartition(MESSENGER_PARTITION);
  const cleanedUA = cleanChromeUserAgent(messengerSession.getUserAgent());
  if (cleanedUA) messengerSession.setUserAgent(cleanedUA);

  installNonClobberingDownloads(messengerSession, "messenger");

  const allowedPermissions = new Set([
    "media",
    "notifications",
    "clipboard-read",
    "clipboard-sanitized-write",
    "fullscreen",
  ]);

  messengerSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    try {
      const originHost = new URL(details?.requestingUrl || "").hostname;
      const trustedHost =
        originHost.endsWith("facebook.com") ||
        originHost.endsWith("messenger.com");
      callback(Boolean(trustedHost && allowedPermissions.has(permission)));
    } catch {
      callback(false);
    }
  });

  return messengerSession;
}

function createMainDeckWindow() {
  const win = new BrowserWindow({
    autoHideMenuBar: true,
    width: 1260,
    height: 800,
    minWidth: 820,
    minHeight: 540,
    title: "ChatDeck — LINE Workspace",
    icon,
    backgroundColor: "#11141a",
    show: false,
    webPreferences: {
      preload: path.join(base, "rail-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !bundled,
    },
  });

  if (process.platform !== "darwin") {
    win.setMenuBarVisibility(false);
  }
  installWorkspaceShortcuts(win.webContents);

  // Child View 1: LINE Workspace
  lineView = new WebContentsView({
    webPreferences: {
      preload: path.join(base, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !bundled,
    },
  });
  installNativeEditShortcuts(lineView.webContents);
  installWorkspaceShortcuts(lineView.webContents);
  lineView.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  lineView.webContents.on("will-navigate", (event, url) => {
    if (!isPermittedNavigation(url, process.env.LINEY_ELECTRON_DEV_URL)) event.preventDefault();
  });

  // Child View 2: Isolated Facebook Messenger Workspace (Strictly Messenger-only, no News Feed)
  const messengerSession = configureMessengerSession();
  messengerView = new WebContentsView({
    webPreferences: {
      preload: path.join(base, "messenger-preload.cjs"),
      partition: MESSENGER_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !bundled,
    },
  });
  installNativeEditShortcuts(messengerView.webContents);
  installWorkspaceShortcuts(messengerView.webContents);

  let messengerCssKey = null;
  const syncMessengerUserCss = async (targetUrl) => {
    if (!messengerView || messengerView.webContents.isDestroyed()) return;
    const onChat = isMessengerChatUrl(targetUrl);
    try {
      if (onChat && !messengerCssKey) {
        messengerCssKey = await messengerView.webContents.insertCSS(MESSENGER_ONLY_USER_CSS, {
          cssOrigin: "user",
        });
      } else if (!onChat && messengerCssKey) {
        await messengerView.webContents.removeInsertedCSS(messengerCssKey);
        messengerCssKey = null;
      }
    } catch {
      // Ignore transient navigation race
    }
  };

  const bounceFeedToMessenger = async () => {
    if (!messengerView || messengerView.webContents.isDestroyed()) return;
    const loggedIn = await hasFacebookAuthCookie(messengerSession);
    const destination = loggedIn ? MESSENGER_ENTRY_URL : MESSENGER_LOGIN_URL;
    if (!messengerView.webContents.isDestroyed()) {
      void messengerView.webContents.loadURL(destination);
    }
  };

  messengerView.webContents.on("dom-ready", () => {
    if (!messengerView || messengerView.webContents.isDestroyed()) return;
    messengerCssKey = null;
    const currentUrl = messengerView.webContents.getURL();
    void syncMessengerUserCss(currentUrl);
    if (!smokeMode && isFacebookFeedOrHomeUrl(currentUrl)) {
      void bounceFeedToMessenger();
    }
  });

  messengerView.webContents.on("did-navigate", (_event, url) => {
    messengerCssKey = null;
    void syncMessengerUserCss(url);
    if (!smokeMode && isFacebookFeedOrHomeUrl(url)) {
      void bounceFeedToMessenger();
    }
  });

  messengerView.webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (!isMainFrame) return;
    void syncMessengerUserCss(url);
    if (!smokeMode && !isAllowedMessengerWorkspaceUrl(url)) {
      void bounceFeedToMessenger();
    }
  });

  messengerView.webContents.on("page-title-updated", (_event, title) => {
    const currentUrl = messengerView?.webContents?.getURL() || "";
    if (!smokeMode && !isMessengerChatUrl(currentUrl)) return;
    const nextUnread = parseMessengerUnreadFromTitle(title);
    if (nextUnread !== deckState.messengerUnread) {
      deckState.messengerUnread = nextUnread;
      publishDeckState();
    }
  });

  messengerView.webContents.setWindowOpenHandler(({ url }) => {
    const unwrapped = unwrapFacebookRedirect(url) || url;
    if (isFacebookFeedOrHomeUrl(unwrapped)) {
      void bounceFeedToMessenger();
    } else if (isAllowedMessengerWorkspaceUrl(unwrapped)) {
      void messengerView.webContents.loadURL(unwrapped);
    } else if (/^https?:\/\//i.test(unwrapped)) {
      void shell.openExternal(unwrapped);
    }
    return { action: "deny" };
  });

  // Server HTTP 301/302/307 redirects must NEVER pop open an external browser
  // for facebook.com/messenger.com login or checkpoint chains!
  messengerView.webContents.on("will-redirect", (event, url) => {
    if (smokeMode && url.startsWith("data:")) return;
    const unwrapped = unwrapFacebookRedirect(url);
    if (unwrapped) {
      event.preventDefault();
      void shell.openExternal(unwrapped);
      return;
    }
    if (isFacebookFeedOrHomeUrl(url)) {
      event.preventDefault();
      void bounceFeedToMessenger();
      return;
    }
    if (!isFacebookOrMessengerHost(url) && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  messengerView.webContents.on("will-navigate", (event, url) => {
    if (smokeMode && url.startsWith("data:")) return;
    const unwrapped = unwrapFacebookRedirect(url);
    if (unwrapped) {
      event.preventDefault();
      void shell.openExternal(unwrapped);
      return;
    }
    if (!isFacebookOrMessengerHost(url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return;
    }
    if (isFacebookFeedOrHomeUrl(url)) {
      event.preventDefault();
      void bounceFeedToMessenger();
      return;
    }
    const currentlyInChat = isMessengerChatUrl(messengerView?.webContents?.getURL() || "");
    if (currentlyInChat && !isAllowedMessengerWorkspaceUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  win.contentView.addChildView(lineView);
  win.contentView.addChildView(messengerView);

  mainWindow = win;
  windows.set("main", win);

  const relayout = () => layoutDeckViews();
  win.on("resize", relayout);
  win.on("maximize", relayout);
  win.on("unmaximize", relayout);
  win.on("enter-full-screen", relayout);
  win.on("leave-full-screen", relayout);

  win.on("close", (event) => {
    if (closeToTray && !quitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("closed", () => {
    windows.delete("main");
    mainWindow = null;
    lineView = null;
    messengerView = null;
  });

  win.once("ready-to-show", () => {
    layoutDeckViews();
    if (!smokeMode) win.show();
    publishDeckState();
    if (lineView && !lineView.webContents.isDestroyed()) {
      lineView.webContents.send("liney:desktop:event", {
        name: "liney:window-created",
        payload: { label: "main" },
      });
    }
  });

  const cspViolations = [];
  if (smokeMode) {
    lineView.webContents.on("console-message", (event) => {
      const text = String(event?.message ?? "");
      if (/content security policy/i.test(text)) cspViolations.push(text.slice(0, 300));
    });
  }

  void win.loadFile(path.join(base, "rail.html"));
  loadLineUrl(lineView.webContents).catch((error) => {
    console.error("LINE Workspace UI load failed:", error.message);
  });

  if (deckState.activeMode === "messenger" || deckState.activeMode === "split") {
    ensureMessengerLoaded();
  }
  layoutDeckViews();

  if (smokeMode) {
    runSmokeVerification(win, cspViolations);
  }

  return win;
}

function createAuxiliaryWindow(label, opts = {}) {
  const win = new BrowserWindow({
    autoHideMenuBar: true,
    width: opts.width || 960,
    height: opts.height || 700,
    minWidth: opts.minWidth || 480,
    minHeight: opts.minHeight || 360,
    title: opts.title || "ChatDeck",
    icon,
    backgroundColor: "#101318",
    show: false,
    webPreferences: {
      preload: path.join(base, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !bundled,
    },
  });
  if (process.platform !== "darwin") {
    win.setMenuBarVisibility(false);
    win.setMenu(null);
  }
  installNativeEditShortcuts(win.webContents);
  windows.set(label, win);
  win.on("closed", () => windows.delete(label));
  win.once("ready-to-show", () => {
    win.show();
    win.webContents.send("liney:desktop:event", { name: "liney:window-created", payload: { label } });
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isPermittedNavigation(url, process.env.LINEY_ELECTRON_DEV_URL)) event.preventDefault();
  });
  loadLineUrl(win.webContents, opts.query || "").catch((error) => {
    console.error("Auxiliary window load failed:", error.message);
  });
  return win;
}

function runSmokeVerification(win, cspViolations) {
  let railDone = false;
  let lineDone = false;
  const checkBothLoaded = () => {
    if (!railDone || !lineDone) return;
    setTimeout(async () => {
      try {
        const railChecks = await win.webContents.executeJavaScript(`({
          railBridge: Boolean(window.chatdeckRail),
          btnLine: Boolean(document.getElementById("btn-line")),
          btnMessenger: Boolean(document.getElementById("btn-messenger")),
          btnSplit: Boolean(document.getElementById("btn-split")),
        })`);
        const lineChecks = await lineView.webContents.executeJavaScript(`({
          authDialog: Boolean(document.querySelector(".auth-modal")),
          logoLoaded: Boolean(document.querySelector(".auth-brand img")?.naturalWidth),
          bridge: Boolean(window.lineyDesktop),
        })`);

        await ensureEngine();
        const pong = await requestEngine("ping");

        // Verify Multi-View workspace switching & geometry bounds
        const [contentW] = win.getContentSize();
        const expectedStageW = contentW - RAIL_WIDTH;

        const lineBoundsInitial = lineView.getBounds();
        switchWorkspaceMode("messenger");
        const messengerBoundsSingle = messengerView.getBounds();
        const lineHiddenInMessenger = lineView.getBounds().width === 0;

        switchWorkspaceMode("split");
        const lineBoundsSplit = lineView.getBounds();
        const messengerBoundsSplit = messengerView.getBounds();

        switchWorkspaceMode("line");

        const messengerSessionIsolated =
          messengerView.webContents.session !== session.defaultSession &&
          messengerView.webContents.session !== lineView.webContents.session;
        const messengerUA = messengerView.webContents.session.getUserAgent();
        const uaClean = !/Electron\//i.test(messengerUA);

        const appMenu = Menu.getApplicationMenu();
        const outcome = {
          platform: process.platform,
          ...railChecks,
          ...lineChecks,
          enginePong: Boolean(pong),
          nativeEditMenu: hasNativeEditShortcuts(appMenu),
          cspViolations: cspViolations.length,
          messengerSessionIsolated,
          uaClean,
          boundsOk:
            lineBoundsInitial.x === RAIL_WIDTH &&
            lineBoundsInitial.width === expectedStageW &&
            messengerBoundsSingle.x === RAIL_WIDTH &&
            messengerBoundsSingle.width === expectedStageW &&
            lineHiddenInMessenger &&
            lineBoundsSplit.width > 100 &&
            messengerBoundsSplit.width > 100 &&
            messengerBoundsSplit.x === RAIL_WIDTH + lineBoundsSplit.width + SPLIT_GAP,
        };
        console.log("CHATDECK_SMOKE_RESULT=" + JSON.stringify(outcome));
        const passed =
          outcome.railBridge &&
          outcome.btnLine &&
          outcome.btnMessenger &&
          outcome.btnSplit &&
          outcome.authDialog &&
          outcome.logoLoaded &&
          outcome.bridge &&
          outcome.enginePong &&
          outcome.nativeEditMenu &&
          outcome.cspViolations === 0 &&
          outcome.messengerSessionIsolated &&
          outcome.uaClean &&
          outcome.boundsOk;
        app.exit(passed ? 0 : 3);
      } catch (error) {
        console.error("CHATDECK_SMOKE_ERROR=" + (error?.stack || String(error)));
        app.exit(4);
      }
    }, 900);
  };

  win.webContents.once("did-finish-load", () => {
    railDone = true;
    checkBothLoaded();
  });
  lineView.webContents.once("did-finish-load", () => {
    lineDone = true;
    checkBothLoaded();
  });
}

const avatarFolder = path.join(stateDir, "notification-avatars");
const avatarPath = (key) => path.join(avatarFolder, key + ".png");
const approvedPickedPaths = new Set();
const IMAGE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

function isTrustedLineSender(event) {
  const frameUrl = event?.senderFrame?.url || "";
  return isPermittedNavigation(frameUrl, process.env.LINEY_ELECTRON_DEV_URL);
}

function isTrustedRailSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  return event.sender === mainWindow.webContents && (event?.senderFrame?.url || "").startsWith(railFileUrl);
}

function handleLineIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedLineSender(event)) throw new Error("Untrusted LINE renderer sender");
    return handler(event, ...args);
  });
}

function handleRailIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedRailSender(event)) throw new Error("Untrusted ChatDeck rail sender");
    return handler(event, ...args);
  });
}

async function runDesktopCommand(command, args = {}) {
  switch (command) {
    case "report_line_unread": {
      const next = Math.max(0, Number(args?.count || 0) || 0);
      if (next !== deckState.lineUnread) {
        deckState.lineUnread = next;
        publishDeckState();
      }
      return { ok: true };
    }
    case "updater_state":
      return updateState;
    case "check_for_updates":
      return checkForUpdates({ manual: true });
    case "download_update":
      if (updateState.status !== "available") {
        throw new Error("No verified update is available to download");
      }
      return downloadUpdateInstaller();
    case "install_update":
      if (updateState.status !== "downloaded") {
        throw new Error("Update has not been downloaded yet");
      }
      return installDownloadedUpdate();
    case "open_path": {
      const target = path.resolve(String(args.path || ""));
      const cacheRoot = path.resolve(stateDir, "file-cache") + path.sep;
      if (!target.startsWith(cacheRoot)) throw new Error("Path is outside the ChatDeck file cache");
      const failure = await shell.openPath(target);
      if (failure) throw new Error(failure);
      return true;
    }
    case "set_close_to_tray": {
      if (args.enabled) {
        closeToTray = createTray();
      } else {
        closeToTray = false;
        destroyTray();
      }
      return { enabled: closeToTray };
    }
    case "set_autostart": {
      const enabled = Boolean(args.enabled);
      if (process.platform === "darwin" || process.platform === "win32") {
        if (!app.isPackaged) return { enabled: false };
        app.setLoginItemSettings({ openAtLogin: enabled });
        return { enabled };
      }
      const autostartDir = path.join(app.getPath("home"), ".config", "autostart");
      const autostartFile = path.join(autostartDir, "dev.chatdeck.app.desktop");
      if (!enabled) {
        try { unlinkSync(autostartFile); } catch { /* already absent */ }
        return { enabled: false };
      }
      const target = String(process.env.APPIMAGE || process.execPath || "").trim();
      if (!target || !existsSync(target)) throw new Error("ChatDeck executable path is unavailable for autostart");
      await mkdir(autostartDir, { recursive: true, mode: 0o700 });
      await writeFile(autostartFile, autostartEntry(target), { mode: 0o600 });
      return { enabled: true };
    }
    case "notify_message":
    case "notify_call": {
      const isCall = command === "notify_call";
      const target = isCall
        ? { peer: String(args.peer || ""), callId: String(args.callId || "") }
        : { chatId: String(args.chatId || ""), messageId: String(args.messageId || "") };
      const hasTarget = Object.values(target).every((value) => value.length > 0 && value.length <= 256);
      const eventName = isCall ? "liney://call-notification-open" : "liney://notification-open";
      if (Notification.isSupported()) {
        const options = {
          title: String(args.title || "ChatDeck — LINE").slice(0, 150),
          body: String(args.body || "").slice(0, 1000),
        };
        if (typeof args.sound === "boolean") options.silent = !args.sound;
        const avatarKey = String(args.avatarKey || "");
        if (!isCall && /^[a-f0-9]{64}$/.test(avatarKey)) {
          const cached = avatarPath(avatarKey);
          try {
            if (existsSync(cached)) options.icon = cached;
          } catch { /* fall back to default app icon */ }
        }
        const toast = new Notification(options);
        toast.on("click", () => {
          if (deckState.activeMode === "messenger") switchWorkspaceMode("line");
          focusMainWindow();
          if (hasTarget && lineView && !lineView.webContents.isDestroyed()) {
            lineView.webContents.send("liney:desktop:event", { name: eventName, payload: target });
          }
        });
        toast.show();
      }
      return null;
    }
    case "open_external_url": {
      const href = normalizeExternalUrl(args.url);
      await shell.openExternal(href);
      return null;
    }
    case "read_clipboard_image": {
      const im = clipboard.readImage();
      if (im.isEmpty()) return { base64: "", mime: "image/png", filename: "clipboard.png" };
      return { base64: im.toPNG().toString("base64"), mime: "image/png", filename: "clipboard.png" };
    }
    case "read_picked_file_preview": {
      const target = path.resolve(String(args?.path || ""));
      if (!approvedPickedPaths.has(target)) return { dataUrl: "", sizeBytes: 0 };
      try {
        const info = await stat(target);
        if (!info.isFile()) return { dataUrl: "", sizeBytes: 0 };
        const ext = path.extname(target).toLowerCase();
        const mime = IMAGE_MIME_BY_EXT[ext];
        if (!mime || info.size > 15 * 1024 * 1024) {
          return { dataUrl: "", sizeBytes: info.size };
        }
        const buf = await readFile(target);
        return {
          dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
          sizeBytes: info.size,
        };
      } catch {
        return { dataUrl: "", sizeBytes: 0 };
      }
    }
    case "notification_avatar_cached": {
      const key = String(args.key || "");
      if (!/^[a-f0-9]{64}$/.test(key)) return false;
      try { await stat(avatarPath(key)); return true; } catch { return false; }
    }
    case "store_notification_avatar": {
      const key = String(args.key || "");
      const data = String(args.dataUrl || "");
      if (!/^[a-f0-9]{64}$/.test(key) || !/^data:image\/(?:png|jpeg|webp);base64,/.test(data) || data.length > 4200000) {
        throw new Error("Invalid avatar");
      }
      const bytes = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
      if (bytes.length > 3100000) throw new Error("Avatar too large");
      await mkdir(avatarFolder, { recursive: true, mode: 0o700 });
      await writeFile(avatarPath(key), bytes, { mode: 0o600 });
      return null;
    }
    case "start_call_tone":
    case "stop_call_tone":
      return null;
    default:
      throw new Error("Unsupported desktop command: " + command);
  }
}

app.whenReady().then(async () => {
  if (!primaryInstance) return;
  if (process.platform === "darwin" && app.dock && existsSync(icon)) {
    try { app.dock.setIcon(icon); } catch { /* best effort in dev */ }
  }
  installChatDeckMenu();
  installNonClobberingDownloads(session.defaultSession, "chatdeck");

  protocol.handle("lineyapp", async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== "app") return new Response("Unknown app host", { status: 403 });
    let urlPath;
    try { urlPath = decodeURIComponent(url.pathname); } catch { return new Response("Invalid path", { status: 400 }); }
    const filename = path.resolve(root, "dist", "." + urlPath);
    const folder = path.resolve(root, "dist") + path.sep;
    if (filename !== path.resolve(root, "dist/index.html") && !filename.startsWith(folder)) {
      return new Response("Forbidden", { status: 403 });
    }
    const response = await net.fetch(pathToFileURL(filename).toString());
    const headers = new Headers(response.headers);
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Referrer-Policy", "no-referrer");
    if (filename === path.resolve(root, "dist/index.html")) {
      headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });

  protocol.handle("liney-media", (request) =>
    handleLineyMediaRequest({
      request,
      folder: path.join(stateDir, "video-cache"),
    }),
  );

  // Rail IPC handlers
  handleRailIpc("chatdeck:rail:get-state", () => ({
    ...deckState,
    messengerLoaded,
    update: updateState,
    updateBannerVisible: isUpdateBannerVisible(),
  }));
  handleRailIpc("chatdeck:rail:switch-mode", (_event, mode) => switchWorkspaceMode(String(mode || "line")));
  handleRailIpc("chatdeck:rail:open-downloads", async () => {
    const failure = await shell.openPath(app.getPath("downloads"));
    return { ok: !failure, error: failure || null };
  });
  handleRailIpc("chatdeck:rail:check-updates", () => checkForUpdates({ manual: true }));
  handleRailIpc("chatdeck:rail:download-update", () => downloadUpdateInstaller());
  handleRailIpc("chatdeck:rail:install-update", () => installDownloadedUpdate());
  handleRailIpc("chatdeck:rail:open-releases", async () => {
    await shell.openExternal(updateState.releasePageUrl || updaterConfig.releasesPageUrl);
    return { ok: true };
  });
  handleRailIpc("chatdeck:rail:dismiss-update", () => dismissUpdateBannerForSession());
  handleRailIpc("chatdeck:rail:reload-messenger", () => {
    if (messengerView && !messengerView.webContents.isDestroyed()) {
      ensureMessengerLoaded();
      const currentUrl = messengerView.webContents.getURL();
      if (isMessengerChatUrl(currentUrl)) {
        messengerView.webContents.reload();
      } else {
        void messengerView.webContents.loadURL(MESSENGER_ENTRY_URL);
      }
    }
    return { ok: true };
  });

  // Messenger Preload IPC (one-way unread integer update strictly from messengerView)
  ipcMain.on("chatdeck:messenger:unread", (event, count) => {
    if (!messengerView || messengerView.webContents.isDestroyed() || event.sender !== messengerView.webContents) {
      return;
    }
    const parsed = Math.max(0, Math.min(9999, Number.parseInt(String(count || 0), 10) || 0));
    if (parsed !== deckState.messengerUnread) {
      deckState.messengerUnread = parsed;
      publishDeckState();
    }
  });

  // LINE Workspace IPC handlers
  handleLineIpc("liney:engine:start", async () => {
    await ensureEngine();
    return true;
  });
  handleLineIpc("liney:engine:request", async (_event, method, params, timeout) => {
    await ensureEngine();
    return requestEngine(method, params, timeout);
  });
  handleLineIpc("liney:engine:stop", () => stopEngine());
  handleLineIpc("liney:desktop:command", (_event, command, args) => runDesktopCommand(command, args));
  handleLineIpc("liney:desktop:dialog", async (event, options = {}) => {
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const opts = { properties: options.multiple ? ["openFile", "multiSelections"] : ["openFile"] };
    if (options.directory) opts.properties = ["openDirectory"];
    const result = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts);
    if (result.canceled) return null;
    for (const picked of result.filePaths) {
      approvedPickedPaths.add(path.resolve(picked));
    }
    return options.multiple ? result.filePaths : result.filePaths[0] || null;
  });
  handleLineIpc("liney:desktop:window", async (_event, cmd, label, options) => {
    if (label === "main") {
      if (cmd === "exists") return Boolean(mainWindow && !mainWindow.isDestroyed());
      if (cmd === "show" || cmd === "focus") {
        focusMainWindow();
        return true;
      }
      return false;
    }
    if (cmd === "exists") {
      const existing = windows.get(label);
      return Boolean(existing && !existing.isDestroyed());
    }
    if (cmd === "create") {
      if (windows.has(label)) return true;
      createAuxiliaryWindow(label, options);
      return true;
    }
    const win = windows.get(label);
    if (!win) return false;
    if (cmd === "show") { win.show(); return true; }
    if (cmd === "focus") { win.focus(); return true; }
    if (cmd === "close") { win.close(); return true; }
    return false;
  });
  handleLineIpc("liney:desktop:emit", (_event, label, name, payload) => {
    if (label === "main") {
      if (lineView && !lineView.webContents.isDestroyed()) {
        lineView.webContents.send("liney:desktop:event", { name, payload });
        return true;
      }
      return false;
    }
    const win = windows.get(label);
    if (win && !win.isDestroyed()) win.webContents.send("liney:desktop:event", { name, payload });
    return Boolean(win);
  });

  configureUpdater();
  createMainDeckWindow();
  if (updateConfigured && !smokeMode) {
    // Check GitHub Releases automatically on every app startup (after 3.5s) and every 4 hours.
    setTimeout(() => { void checkForUpdates({ manual: false }).catch(() => {}); }, 3500);
    setInterval(() => { void checkForUpdates({ manual: false }).catch(() => {}); }, 4 * 60 * 60 * 1000);
  }
});

app.on("activate", () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainDeckWindow();
  } else {
    focusMainWindow();
  }
});

app.on("second-instance", () => {
  if (!primaryInstance) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    focusMainWindow();
  } else if (app.isReady()) {
    createMainDeckWindow();
  }
});

app.on("window-all-closed", () => {
  if (!closeToTray && process.platform !== "darwin") app.quit();
});
app.on("before-quit", () => {
  quitting = true;
  closeToTray = false;
  destroyTray();
});
app.on("will-quit", () => {
  if (engine) void stopEngine();
});
