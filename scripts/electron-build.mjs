import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function resolveTargetFlag(explicitTarget) {
  const normalized = String(explicitTarget || "").toLowerCase();
  if (normalized === "linux" || normalized === "--linux") return "--linux";
  if (normalized === "mac" || normalized === "macos" || normalized === "--mac") return "--mac";
  if (normalized === "win" || normalized === "windows" || normalized === "--win") return "--win";
  if (process.platform === "darwin") return "--mac";
  if (process.platform === "win32") return "--win";
  return "--linux";
}

export function buildArgs(channel = "stable", explicitTarget = "") {
  const targetFlag = resolveTargetFlag(explicitTarget);
  const args = [targetFlag, "--publish", "never"];

  if (channel === "stable") {
    args.push(
      "--config.appId=dev.chatdeck.app",
      "--config.productName=ChatDeck",
      "--config.extraMetadata.chatdeckChannel=stable",
      "--config.extraMetadata.desktopName=dev.chatdeck.app",
      "--config.linux.desktop.entry.StartupWMClass=dev.chatdeck.app",
    );
  } else {
    args.push(
      "--config.appId=dev.chatdeck.app.preview",
      "--config.productName=ChatDeckPreview",
      "--config.extraMetadata.name=chatdeck-preview",
      "--config.extraMetadata.chatdeckChannel=preview",
      "--config.extraMetadata.desktopName=dev.chatdeck.app.preview",
      "--config.linux.executableName=chatdeck-preview",
      "--config.deb.packageName=chatdeck-preview",
      "--config.rpm.packageName=chatdeck-preview",
    );
  }
  return args;
}

function runNpm(scriptName) {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npmCmd, ["run", scriptName], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runElectronBuilder(args) {
  const cliJs = join(root, "node_modules", "electron-builder", "cli.js");
  const result = spawnSync(process.execPath, [cliJs, ...args], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      CSC_IDENTITY_AUTO_DISCOVERY: process.env.CSC_IDENTITY_AUTO_DISCOVERY ?? "false",
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  const channel = process.argv[2] === "preview" ? "preview" : "stable";
  const target = process.argv[3] || "";
  const targetFlag = resolveTargetFlag(target);
  console.log(`Building ChatDeck (${channel}) for ${targetFlag.replace(/^--/, "")}...`);
  runNpm("electron:engine");
  runNpm("electron:web");
  if (targetFlag === "--linux" && process.platform === "linux") {
    runNpm("electron:helpers");
  }
  runElectronBuilder(buildArgs(channel, target));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
