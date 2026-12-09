const fs = require("node:fs");
const path = require("node:path");
const { IOSConfig, withXcodeProject } = require("expo/config-plugins");

const INTENT_FILES = ["LogApplePayTapIntent.swift"];

/**
 * Copies `LogApplePayTapIntent.swift` into the generated iOS app directory and
 * registers it in the main application target's Compile Sources phase using
 * Expo's `IOSConfig.XcodeUtils.addBuildSourceFileToGroup` (matching Expo's own
 * `PrivacyInfo.js` plugin) so Xcode's `appintentsmetadataprocessor` exposes
 * `Log Apple Pay Tap` inside Apple Shortcuts.
 */
module.exports = function withWalletAppIntent(config) {
  return withXcodeProject(config, (mod) => {
    const { projectRoot, platformProjectRoot } = mod.modRequest;
    const projectName =
      mod.modRequest.projectName ||
      IOSConfig.XcodeUtils.getProjectName(projectRoot);
    const sourceDir = path.join(projectRoot, "plugins", "wallet-intent");
    const destDir = path.join(platformProjectRoot, projectName);

    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    for (const fileName of INTENT_FILES) {
      const src = path.join(sourceDir, fileName);
      if (!fs.existsSync(src)) {
        throw new Error(
          `withWalletAppIntent: missing Swift intent source at ${src}`,
        );
      }
      const destPath = path.join(destDir, fileName);
      fs.copyFileSync(src, destPath);

      const relPath = path.posix.join(projectName, fileName);
      if (!mod.modResults.hasFile(destPath) && !mod.modResults.hasFile(relPath)) {
        mod.modResults = IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
          filepath: path.join(projectName, fileName),
          groupName: projectName,
          project: mod.modResults,
          verbose: true,
        });
      }
    }

    return mod;
  });
};
