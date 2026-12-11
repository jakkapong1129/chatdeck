# Attribution & Modification Notice — ChatDeck

**ChatDeck** is an independent, cross-platform unified workspace desktop application (Windows, Linux, and macOS) that provides isolated workspaces for **LINE** and **Facebook Messenger** inside a single application window.

## Upstream Attribution (TLL-1.0 Compliance)

The LINE workspace engine and React chat UI components in ChatDeck are derived from **Liney** (`https://github.com/Cytech-Team/Liney`), originally created by **Cytech Team Development and Liney contributors**, and distributed under **The Liney License 1.0 (`LicenseRef-TLL-1.0`)** — see [LICENSE](./LICENSE) for full license terms.

- ChatDeck is an **independent fork and modified work**. It is **not** an official Liney release, is **not** maintained by Cytech Team Development, and is **not** endorsed by the Liney Maintainers.
- ChatDeck is **not** affiliated with, authorized by, endorsed by, or officially associated with **LY Corporation (LINE)** or **Meta Platforms, Inc. (Facebook / Messenger)**.

## Summary of Material Changes Made in ChatDeck

1. **Rebranding & Original Artwork:** Replaced all Liney project identifiers, wordmarks, and mascot/icon assets with original **ChatDeck** branding (`dev.chatdeck.app`).
2. **Cross-Platform Desktop Runtime (Windows, Linux, macOS):**
   - Unlocked `electron/main.mjs` and `electron/runtime-paths.mjs` from Linux-only XDG/ELF helper guards so the application runs natively on Windows, Linux, and macOS using OS-standard `userData` directories.
   - Added Electron `safeStorage` OS keychain integration (Windows DPAPI, macOS Keychain, Linux Secret Service / KWallet) to protect local vault encryption keys.
3. **Multi-Workspace Architecture (`WebContentsView`):**
   - Added a dedicated leftmost **ChatDeck Workspace Switcher Rail** (`electron/rail.html` & `electron/rail-preload.cjs`) supporting instant switching between **LINE**, **Facebook Messenger**, and side-by-side **Split View**, plus keyboard shortcuts (`Cmd/Ctrl+1`, `Cmd/Ctrl+2`, `Cmd/Ctrl+\`).
   - Added an isolated **Facebook Messenger Workspace** (`persist:chatdeck-messenger` session partition + `electron/messenger-preload.cjs`) wrapping official `https://www.facebook.com/messages` with clean UI CSS, unread badge extraction, media permissions, and unified `Downloads` integration.
4. **Unified Cross-Platform Packaging:** Added `electron-builder` targets and CI workflow configuration for Windows (`.exe`), Linux (`.AppImage`, `.deb`, `.rpm`), and macOS (`.dmg`, `.zip`).
