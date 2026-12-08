import ExpoModulesCore
import Foundation

/// Hooks directly into `ExpoReactDelegate` (`EXReactRootViewFactory.bundleURL`)
/// so both cold launches and `reloadAppAsync()` load the verified GitHub OTA
/// Hermes bundle when present, falling back seamlessly to the bundled `.ipa`
/// `main.jsbundle` in Debug mode, on newer `.ipa` installs, or after rollback.
public final class GithubOtaReactDelegateHandler: ExpoReactDelegateHandler {
  public override func bundleURL(reactDelegate: ExpoReactDelegate) -> URL? {
    return GithubOtaStore.shared.resolveBootBundleURL()
  }
}
