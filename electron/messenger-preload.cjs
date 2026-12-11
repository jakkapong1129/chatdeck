// Isolated preload for the Facebook Messenger WebContentsView.
// Preserves Facebook Messenger's native rounded two-card layout 100% untouched,
// only hiding the 56px top Facebook navigation bar (--header-height: 0px)
// and bouncing non-Messenger Facebook News Feed routes back to /messages/.
const { ipcRenderer } = require("electron");

const MESSENGER_URL = "https://www.facebook.com/messages/";
const AUTH_PREFIXES = [
  "/login",
  "/checkpoint",
  "/two_step_verification",
  "/two_factor",
  "/authn",
  "/passkey",
  "/recover",
  "/confirm",
  "/security",
  "/privacy",
  "/cookie",
  "/consent",
  "/dialog",
  "/v",
  "/ajax",
  "/intern",
];

let lastReportedUnread = -1;
let redirectingToMessages = false;

function isMessagesOrCallPath(pathname) {
  return (
    pathname === "/messages" ||
    pathname.startsWith("/messages/") ||
    pathname === "/groupcall" ||
    pathname.startsWith("/groupcall/")
  );
}

function isAuthPath(pathname) {
  return AUTH_PREFIXES.some(
    (p) =>
      pathname === p ||
      pathname.startsWith(p + "/") ||
      pathname.startsWith(p + ".php") ||
      pathname.startsWith(p + "_"),
  );
}

function hasLoginForm() {
  return Boolean(
    document.querySelector(
      'input[name="email"], input[name="pass"], form[action*="/login"]',
    ),
  );
}

function enforceMessengerOnlyRoute() {
  const host = window.location.hostname || "";
  if (!host.endsWith("facebook.com")) return;

  const pathname = window.location.pathname || "/";
  const onMessages = isMessagesOrCallPath(pathname);
  const onAuth = isAuthPath(pathname);

  if (!onMessages && !onAuth) {
    if (document.readyState !== "loading" && hasLoginForm()) {
      return;
    }
    if (!redirectingToMessages) {
      redirectingToMessages = true;
      window.location.replace(MESSENGER_URL);
    }
  } else {
    redirectingToMessages = false;
  }
}

function parseTitleUnread() {
  const pathname = window.location.pathname || "/";
  if (window.location.hostname.endsWith("facebook.com") && !isMessagesOrCallPath(pathname)) {
    return lastReportedUnread >= 0 ? lastReportedUnread : 0;
  }
  const match = /^\((\d+)\+?\)/.exec(String(document.title || "").trim());
  if (!match) return 0;
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function reportUnreadIfChanged() {
  const unread = parseTitleUnread();
  if (unread !== lastReportedUnread) {
    lastReportedUnread = unread;
    ipcRenderer.send("chatdeck:messenger:unread", unread);
  }
}

enforceMessengerOnlyRoute();

window.addEventListener("DOMContentLoaded", () => {
  enforceMessengerOnlyRoute();
  reportUnreadIfChanged();

  const titleEl = document.querySelector("title");
  if (titleEl) {
    new MutationObserver(() => {
      enforceMessengerOnlyRoute();
      reportUnreadIfChanged();
    }).observe(titleEl, { childList: true, characterData: true, subtree: true });
  }

  window.addEventListener("popstate", enforceMessengerOnlyRoute);

  setInterval(() => {
    enforceMessengerOnlyRoute();
    reportUnreadIfChanged();
  }, 1000);
});
