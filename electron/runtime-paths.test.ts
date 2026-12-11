import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { channelFromManifest, resolveRuntimePaths } from "./runtime-paths.mjs";

describe("channelFromManifest", () => {
  test("accepts explicit stable markers for ChatDeck or legacy manifests", () => {
    expect(channelFromManifest({ chatdeckChannel: "stable" })).toBe("stable");
    expect(channelFromManifest({ lineyChannel: "stable" })).toBe("stable");
  });

  test("falls back to preview for missing, unknown or broken manifests", () => {
    expect(channelFromManifest({})).toBe("preview");
    expect(channelFromManifest({ chatdeckChannel: "stable-ish" })).toBe("preview");
    expect(channelFromManifest(null)).toBe("preview");
    expect(channelFromManifest(undefined)).toBe("preview");
  });
});

describe("resolveRuntimePaths", () => {
  test("uses an isolated dev data dir on Linux, macOS, and Windows", () => {
    const linux = resolveRuntimePaths({
      isPackaged: false,
      platform: "linux",
      env: {},
      home: "/home/alex",
    });
    expect(linux.channel).toBe("dev");
    expect(linux.stateDir).toBe("/home/alex/.local/share/chatdeck-dev");
    expect(linux.credentialNamespace).toBe("dev");

    const mac = resolveRuntimePaths({
      isPackaged: false,
      platform: "darwin",
      env: {},
      home: "/Users/alex",
    });
    expect(mac.stateDir).toBe(join("/Users/alex", "Library", "Application Support", "ChatDeck-Dev"));

    const win = resolveRuntimePaths({
      isPackaged: false,
      platform: "win32",
      env: { APPDATA: "C:\\Users\\alex\\AppData\\Roaming" },
      home: "C:\\Users\\alex",
    });
    expect(win.stateDir).toBe(join("C:\\Users\\alex\\AppData\\Roaming", "ChatDeck-Dev"));
  });

  test("keeps the preview data dir and credential namespace", () => {
    const paths = resolveRuntimePaths({
      isPackaged: true,
      platform: "linux",
      env: {},
      home: "/home/alex",
    });

    expect(paths.channel).toBe("preview");
    expect(paths.stateDir).toBe("/home/alex/.local/share/chatdeck-preview");
    expect(paths.credentialNamespace).toBe("");
    expect(paths.userDataDir).toBe(paths.stateDir);
  });

  test("uses the stable data dir and namespaced credentials", () => {
    const paths = resolveRuntimePaths({
      isPackaged: true,
      platform: "linux",
      env: { CHATDECK_STABLE: "1" },
      home: "/home/alex",
      xdgDataHome: "/data",
    });

    expect(paths.channel).toBe("stable");
    expect(paths.stateDir).toBe(join("/data", "chatdeck"));
    expect(paths.credentialNamespace).toBe("stable");
  });

  test("treats symlinked data-dir parents as one namespace", () => {
    const root = mkdtempSync(join(tmpdir(), "chatdeck-paths-test-"));
    const realParent = join(root, "real");
    const linkParent = join(root, "link");
    mkdirSync(realParent);
    symlinkSync(realParent, linkParent);

    const direct = resolveRuntimePaths({
      isPackaged: true,
      env: { CHATDECK_DATA_DIR: join(realParent, "data") },
      home: "/home/alex",
    });
    const linked = resolveRuntimePaths({
      isPackaged: true,
      env: { CHATDECK_DATA_DIR: join(linkParent, "data") },
      home: "/home/alex",
    });

    expect(linked.credentialNamespace).toBe(direct.credentialNamespace);
  });

  test("honors an explicit data dir and isolates its keyring namespace", () => {
    const first = resolveRuntimePaths({
      isPackaged: true,
      env: { CHATDECK_DATA_DIR: "/tmp/chatdeck-test" },
      home: "/home/alex",
    });
    const other = resolveRuntimePaths({
      isPackaged: true,
      env: { CHATDECK_DATA_DIR: "/tmp/chatdeck-other" },
      home: "/home/alex",
    });

    expect(first.stateDir).toBe("/tmp/chatdeck-test");
    expect(first.credentialNamespace).toMatch(/^custom-[0-9a-f]{12}$/);
    expect(first.credentialNamespace).not.toBe(other.credentialNamespace);
  });
});
