import { describe, expect, test } from "bun:test";
import {
  MESSENGER_ENTRY_URL,
  cleanChromeUserAgent,
  isAllowedMessengerWorkspaceUrl,
  isFacebookFeedOrHomeUrl,
  isMessengerAuthFlowUrl,
  isMessengerChatUrl,
  parseMessengerUnreadFromTitle,
  unwrapFacebookRedirect,
} from "./messenger-navigation.mjs";

describe("Messenger workspace strict Messenger-only URL rules", () => {
  test("allows Messenger chat/call and Facebook auth/2FA routes", () => {
    expect(isMessengerChatUrl(MESSENGER_ENTRY_URL)).toBe(true);
    expect(isMessengerChatUrl("https://www.facebook.com/messages/t/12345")).toBe(true);
    expect(isMessengerChatUrl("https://www.facebook.com/messages/e2ee/t/12345")).toBe(true);
    expect(isMessengerChatUrl("https://www.facebook.com/groupcall/ROOM123")).toBe(true);
    expect(isMessengerAuthFlowUrl("https://www.facebook.com/login/?next=messages")).toBe(true);
    expect(isMessengerAuthFlowUrl("https://www.facebook.com/checkpoint/?next")).toBe(true);
    expect(isMessengerAuthFlowUrl("https://www.facebook.com/two_step_verification/authentication")).toBe(true);
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/messages/t/12345")).toBe(true);
  });

  test("NEVER allows Facebook root News Feed (/ or /home.php) as a final workspace page", () => {
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/")).toBe(false);
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/?sk=welcome")).toBe(false);
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/home.php")).toBe(false);
    expect(isFacebookFeedOrHomeUrl("https://www.facebook.com/")).toBe(true);
    expect(isFacebookFeedOrHomeUrl("https://www.facebook.com/home.php")).toBe(true);
  });

  test("blocks non-chat Facebook sections and external URLs", () => {
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/marketplace/item/999")).toBe(false);
    expect(isAllowedMessengerWorkspaceUrl("https://www.facebook.com/watch")).toBe(false);
    expect(isAllowedMessengerWorkspaceUrl("https://github.com/Cytech-Team/Liney")).toBe(false);
    expect(isAllowedMessengerWorkspaceUrl("http://www.facebook.com/messages")).toBe(false);
  });

  test("unwraps l.facebook.com redirect links cleanly", () => {
    const wrapped = "https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com%2Freport.pdf&h=AT123";
    expect(unwrapFacebookRedirect(wrapped)).toBe("https://example.com/report.pdf");
    expect(isAllowedMessengerWorkspaceUrl(wrapped)).toBe(false);
  });

  test("parses unread count from Messenger/Facebook titles", () => {
    expect(parseMessengerUnreadFromTitle("(4) Messenger")).toBe(4);
    expect(parseMessengerUnreadFromTitle("(12+) Facebook")).toBe(12);
    expect(parseMessengerUnreadFromTitle("Messenger")).toBe(0);
  });

  test("strips Electron and app tokens from User-Agent for WebRTC compatibility", () => {
    const raw =
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ChatDeck/0.1.0 Chrome/136.0.0.0 Electron/45.1.0 Safari/537.36";
    const cleaned = cleanChromeUserAgent(raw);
    expect(cleaned).not.toContain("Electron/");
    expect(cleaned).not.toContain("ChatDeck/");
    expect(cleaned).toContain("Chrome/136.0.0.0");
  });
});
