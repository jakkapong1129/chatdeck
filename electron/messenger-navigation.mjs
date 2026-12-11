/**
 * URL and navigation rules for ChatDeck's isolated Facebook Messenger workspace.
 *
 * Guarantees:
 *   1. First-time logged-out users NEVER get kicked to an external browser:
 *      `/login.php`, `/login/*`, `/checkpoint/*`, `/two_step_verification/*`, Passkey,
 *      and all Facebook authentication redirects stay 100% inside ChatDeck.
 *   2. Once authenticated (`c_user` cookie present), Facebook News Feed (`/`, `/home.php`)
 *      is bounced internally to `https://www.facebook.com/messages/`.
 *   3. Shared external links clicked inside chats (including `l.facebook.com/l.php?u=...`)
 *      open cleanly in the user's OS default browser.
 */

export const MESSENGER_ENTRY_URL = "https://www.facebook.com/messages/";
export const MESSENGER_LOGIN_URL =
  "https://www.facebook.com/login.php?next=" + encodeURIComponent(MESSENGER_ENTRY_URL);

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

function matchesRoutePrefix(pathname, prefixes) {
  return prefixes.some(
    (prefix) =>
      pathname === prefix ||
      pathname.startsWith(prefix + "/") ||
      pathname.startsWith(prefix + ".php") ||
      pathname.startsWith(prefix + "_"),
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

export function isFacebookOrMessengerHost(rawUrl) {
  if (unwrapFacebookRedirect(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    return parsed.protocol === "https:" && MESSENGER_ALLOWED_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * True ONLY for actual Messenger chat/call views (/messages/*, /groupcall/*, messenger.com).
 */
export function isMessengerChatUrl(rawUrl) {
  if (!isFacebookOrMessengerHost(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    if (parsed.hostname.endsWith("messenger.com")) return true;
    return matchesRoutePrefix(parsed.pathname || "/", STRICT_MESSENGER_CHAT_PREFIXES);
  } catch {
    return false;
  }
}

/**
 * True for Facebook login (.php or directory), 2FA, passkey, and checkpoint screens.
 */
export function isMessengerAuthFlowUrl(rawUrl) {
  if (!isFacebookOrMessengerHost(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
    return matchesRoutePrefix(parsed.pathname || "/", FACEBOOK_AUTH_FLOW_PREFIXES);
  } catch {
    return false;
  }
}

export function isFacebookFeedOrHomeUrl(rawUrl) {
  if (!isFacebookOrMessengerHost(rawUrl)) return false;
  try {
    const parsed = new URL(String(rawUrl || ""));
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
