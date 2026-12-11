#!/usr/bin/env bash
set -euo pipefail

REPO="jakkapong1129/chatdeck"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then
  PATTERN="mac-arm64.dmg"
else
  PATTERN="mac-x64.dmg"
fi

echo "==> Fetching latest ChatDeck release for macOS ($ARCH)..."
DMG_URL="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" \
  | grep -Eo "https://github.com/${REPO}/releases/download/[^\"]*${PATTERN}" \
  | head -n 1)"

if [ -z "$DMG_URL" ]; then
  echo "Error: Could not find ${PATTERN} in latest release." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
MOUNT_DIR="${TMP_DIR}/mnt"
DMG_FILE="${TMP_DIR}/ChatDeck.dmg"
cleanup() {
  hdiutil detach "$MOUNT_DIR" -quiet 2>/dev/null || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "==> Downloading $(basename "$DMG_URL")..."
curl -fL --progress-bar "$DMG_URL" -o "$DMG_FILE"

mkdir -p "$MOUNT_DIR"
echo "==> Mounting disk image and installing to /Applications/ChatDeck.app..."
hdiutil attach "$DMG_FILE" -nobrowse -quiet -mountpoint "$MOUNT_DIR"
rm -rf "/Applications/ChatDeck.app"
cp -R "${MOUNT_DIR}/ChatDeck.app" "/Applications/ChatDeck.app"
xattr -cr "/Applications/ChatDeck.app" 2>/dev/null || true

echo "==> ChatDeck installed successfully! Launching..."
open -a "/Applications/ChatDeck.app"
