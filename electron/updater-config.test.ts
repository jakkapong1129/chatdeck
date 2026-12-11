import { describe, expect, test } from "bun:test";
import {
  DEFAULT_OWNER,
  DEFAULT_REPO,
  isNewerVersion,
  isTrustedReleaseDownloadUrl,
  pickBestReleaseAsset,
  resolveUpdaterConfig,
} from "./updater-config.mjs";

const SAMPLE_ASSETS = [
  {
    name: "ChatDeck-0.1.2-mac-arm64.dmg",
    size: 135000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/ChatDeck-0.1.2-mac-arm64.dmg",
  },
  {
    name: "ChatDeck-0.1.2-mac-x64.dmg",
    size: 139000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/ChatDeck-0.1.2-mac-x64.dmg",
  },
  {
    name: "ChatDeck-Setup-0.1.2-x64.exe",
    size: 134000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/ChatDeck-Setup-0.1.2-x64.exe",
  },
  {
    name: "ChatDeck-Portable-0.1.2-x64.exe",
    size: 115000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/ChatDeck-Portable-0.1.2-x64.exe",
  },
  {
    name: "chatdeck_0.1.2_amd64.deb",
    size: 112000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/chatdeck_0.1.2_amd64.deb",
  },
  {
    name: "chatdeck-0.1.2.x86_64.rpm",
    size: 98000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/chatdeck-0.1.2.x86_64.rpm",
  },
  {
    name: "ChatDeck-0.1.2-linux-x86_64.AppImage",
    size: 145000000,
    browser_download_url: "https://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/ChatDeck-0.1.2-linux-x86_64.AppImage",
  },
];

describe("ChatDeck universal GitHub Releases updater", () => {
  test("compares semantic versions accurately", () => {
    expect(isNewerVersion("0.1.1", "v0.1.2")).toBe(true);
    expect(isNewerVersion("0.1.2", "v0.2.0")).toBe(true);
    expect(isNewerVersion("0.1.2", "v1.0.0")).toBe(true);
    expect(isNewerVersion("0.1.2", "v0.1.2")).toBe(false);
    expect(isNewerVersion("0.1.2", "v0.1.1")).toBe(false);
  });

  test("points to jakkapong1129/chatdeck GitHub Releases by default", () => {
    const cfg = resolveUpdaterConfig({ isPackaged: true });
    expect(cfg.configured).toBe(true);
    expect(cfg.owner).toBe(DEFAULT_OWNER);
    expect(cfg.repo).toBe(DEFAULT_REPO);
    expect(cfg.releasesApiUrl).toBe("https://api.github.com/repos/jakkapong1129/chatdeck/releases/latest");
  });

  test("selects exact installer asset for macOS arm64, macOS x64, Windows, and Linux formats", () => {
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "darwin", arch: "arm64" })?.name).toBe(
      "ChatDeck-0.1.2-mac-arm64.dmg",
    );
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "darwin", arch: "x64" })?.name).toBe(
      "ChatDeck-0.1.2-mac-x64.dmg",
    );
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "win32", arch: "x64" })?.name).toBe(
      "ChatDeck-Setup-0.1.2-x64.exe",
    );
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "linux", arch: "x64", hasDpkg: true })?.name).toBe(
      "chatdeck_0.1.2_amd64.deb",
    );
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "linux", arch: "x64", hasRpm: true })?.name).toBe(
      "chatdeck-0.1.2.x86_64.rpm",
    );
    expect(pickBestReleaseAsset(SAMPLE_ASSETS, { platform: "linux", arch: "x64", isAppImage: true })?.name).toBe(
      "ChatDeck-0.1.2-linux-x86_64.AppImage",
    );
  });

  test("rejects untrusted or non-HTTPS download URLs", () => {
    expect(isTrustedReleaseDownloadUrl("http://github.com/jakkapong1129/chatdeck/releases/download/v0.1.2/a.dmg")).toBe(
      false,
    );
    expect(isTrustedReleaseDownloadUrl("https://evil.example.com/ChatDeck.exe")).toBe(false);
    expect(
      pickBestReleaseAsset([
        { name: "ChatDeck.exe", browser_download_url: "https://evil.example.com/ChatDeck.exe" },
      ], { platform: "win32", arch: "x64" }),
    ).toBeNull();
  });
});
