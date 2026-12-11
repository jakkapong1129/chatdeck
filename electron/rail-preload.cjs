// Sandboxed preload bridge exclusively for the ChatDeck Workspace Switcher Rail & Top Update Banner.
const { contextBridge, ipcRenderer } = require("electron");

function listen(channel, listener) {
  if (typeof listener !== "function") throw new TypeError("Listener required");
  const cb = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, cb);
  return () => ipcRenderer.removeListener(channel, cb);
}

contextBridge.exposeInMainWorld("chatdeckRail", Object.freeze({
  getState: () => ipcRenderer.invoke("chatdeck:rail:get-state"),
  switchMode: (mode) => ipcRenderer.invoke("chatdeck:rail:switch-mode", mode),
  openDownloads: () => ipcRenderer.invoke("chatdeck:rail:open-downloads"),
  reloadMessenger: () => ipcRenderer.invoke("chatdeck:rail:reload-messenger"),
  checkForUpdates: () => ipcRenderer.invoke("chatdeck:rail:check-updates"),
  downloadUpdate: () => ipcRenderer.invoke("chatdeck:rail:download-update"),
  installUpdate: () => ipcRenderer.invoke("chatdeck:rail:install-update"),
  openReleasesPage: () => ipcRenderer.invoke("chatdeck:rail:open-releases"),
  dismissUpdateBanner: () => ipcRenderer.invoke("chatdeck:rail:dismiss-update"),
  onState: (listener) => listen("chatdeck:rail:state", listener),
}));
