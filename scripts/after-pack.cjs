const { execFileSync } = require("node:child_process");
const path = require("node:path");

/**
 * electron-builder afterPack hook:
 * Ensures macOS .app bundles (especially on Apple Silicon arm64) receive a clean,
 * consistent ad-hoc signature (`codesign --force --deep --sign -`) before being
 * wrapped into .dmg / .zip archives when no paid Developer ID cert is present.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  console.log(`  • ad-hoc signing macOS bundle: ${appPath}`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], {
    stdio: "inherit",
  });
  execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], {
    stdio: "inherit",
  });
};
