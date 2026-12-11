/**
 * URL and navigation rules for ChatDeck's isolated Facebook Messenger workspace.
 * Enforces strictly Messenger-only UI (/messages & /groupcall) once authenticated,
 * never allowing Facebook's News Feed (/), Reels, Watch, or Marketplace to render.
 */

export const MESSENGER_ENTRY_URL = "https://www.facebook.com/messages/";
export const MESSENGER_LOGIN_URL =
  "https://www.facebook.com/login/?next=" + encodeURIComponent(MESSENGER_ENTRY_URL);

const MESSENGER_ALLOWED_HOSTS = new Set([
  "www.facebook.com",
  "facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "www.messenger.com",
  "messenger.com",
]);

const STRICT_MESSENGER_CHAT_PREFIXES = [
  "/messages",
  "/groupcall",
];

const FACEBOOK_AUTH_FLOW_PREFIXES = [
  "/login",
  "/checkpoint",
  "/two_step_verification",
  "/two_factor",
  "/recover",
  "/security",
  "/privacy/consent",
  "/cookie/consent",
  "/dialog",
  "/v",
  "/ajax",
];

function matchesPrefix(pathname, prefixes) {
  return prefixes.some(
    (prefix) =>
      pathname === prefix ||
      pathname.startsWith(prefix + "/") ||
      pathname.startsWith(prefix + "?"),
  );
}

export function unwrapFacebookRedirect(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (
      (parsed.hostname === "l.facebook.com" ||
        parsed.hostname === "lm.facebook.com" ||
        parsed.hostname === "l.messenger.com") &&
      parsed.pathname === "/l.php"
    ) {
      const target = parsed.searchParams.get("u");
      if (target && /^https?:\/\//i.test(target)) {
        return target;
      }
    }
  } catch {
    // Fall through
  }
  return null;
}

/**
 * True ONLY for actual Messenger chat/call views (/messages/*, /groupcall/*, messenger.com).
 */
export function isMessengerChatUrl(rawUrl) {
  if (unwrapFacebookRedirect(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.protocol !== "https:") return false;
    if (!MESSENGER_ALLOWED_HOSTS.has(parsed.hostname)) return false;
    if (parsed.hostname.endsWith("messenger.com")) return true;
    return matchesPrefix(parsed.pathname || "/", STRICT_MESSENGER_CHAT_PREFIXES);
  } catch {
    return false;
  }
}

/**
 * True for Facebook login, 2FA, and checkpoint screens required to sign in.
 */
export function isMessengerAuthFlowUrl(rawUrl) {
  if (unwrapFacebookRedirect(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.protocol !== "https:") return false;
    if (!MESSENGER_ALLOWED_HOSTS.has(parsed.hostname)) return false;
    return matchesPrefix(parsed.pathname || "/", FACEBOOK_AUTH_FLOW_PREFIXES);
  } catch {
    return false;
  }
}

/**
 * True if the URL is a Facebook surface that is NOT Messenger and NOT auth
 * (for example "/", "/home.php", "/watch", "/marketplace", "/reel", "/groups")
 * and should be bounced back to /messages/ instead of opened in an external browser
 * when it was triggered by Facebook's post-login redirect.
 */
export function isFacebookFeedOrHomeUrl(rawUrl) {
  if (unwrapFacebookRedirect(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.protocol !== "https:") return false;
    if (!MESSENGER_ALLOWED_HOSTS.has(parsed.hostname)) return false;
    const pathname = parsed.pathname || "/";
    return pathname === "/" || pathname === "/home.php" || pathname === "/index.php";
  } catch {
    return false;
  }
}

export function isAllowedMessengerWorkspaceUrl(rawUrl) {
  return isMessengerChatUrl(rawUrl) || isMessengerAuthFlowUrl(rawUrl);
}

export function parseMessengerUnreadFromTitle(title) {
  const match = /^\((\d+)\+?\)/.exec(String(title || "").trim());
  if (!match) return 0;
  const count = Number.parseInt(match[1], 10);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

export function cleanChromeUserAgent(electronUserAgent) {
  return String(electronUserAgent || "")
    .replace(/\s+Electron\/[^\s]+/gi, "")
    .replace(/\s+ChatDeck\/[^\s]+/gi, "")
    .replace(/\s+liney\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
