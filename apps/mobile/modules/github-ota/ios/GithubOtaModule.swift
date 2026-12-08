import ExpoModulesCore
import Foundation

private let onDownloadProgressEvent = "onDownloadProgress"

private final class GithubOtaModuleException: GenericException<String> {
  override var reason: String { param }
}

public final class GithubOtaModule: Module {
  private let downloadLock = NSLock()
  private var activeDownloader: OtaBundleDownloader?

  public func definition() -> ModuleDefinition {
    Name("BudgetGithubOta")

    Events(onDownloadProgressEvent)

    AsyncFunction("getStateAsync") { () -> [String: Any] in
      return GithubOtaStore.shared.getStateDictionary()
    }

    AsyncFunction("markBootHealthyAsync") { () -> Bool in
      return GithubOtaStore.shared.markBootHealthy()
    }

    AsyncFunction("clearOtaAsync") { () -> Bool in
      GithubOtaStore.shared.clearOta()
      return true
    }

    AsyncFunction("downloadAndInstallAsync") { (
      bundleUrlString: String,
      expectedSha256: String,
      format: String,
      metaJson: String,
      promise: Promise
    ) in
      guard let url = URL(string: bundleUrlString.trimmingCharacters(in: .whitespacesAndNewlines)) else {
        promise.reject(GithubOtaModuleException("Invalid bundle URL."))
        return
      }
      guard let metaData = metaJson.data(using: .utf8),
            let incoming = try? JSONDecoder().decode(IncomingOtaMeta.self, from: metaData) else {
        promise.reject(GithubOtaModuleException("Invalid OTA manifest metadata."))
        return
      }

      self.downloadLock.lock()
      if self.activeDownloader != nil {
        self.downloadLock.unlock()
        promise.reject(GithubOtaModuleException(GithubOtaError.busy.localizedDescription))
        return
      }

      let downloader = OtaBundleDownloader(
        url: url,
        expectedSha256: expectedSha256,
        format: format,
        incoming: incoming,
        onProgress: { [weak self] percent, written, total, phase in
          self?.sendEvent(onDownloadProgressEvent, [
            "percent": percent,
            "bytesWritten": written,
            "totalBytes": total,
            "phase": phase,
          ])
        },
        onFinish: { [weak self] result in
          self?.downloadLock.lock()
          self?.activeDownloader = nil
          self?.downloadLock.unlock()

          switch result {
          case .success(let meta):
            promise.resolve(meta.toDictionary())
          case .failure(let error):
            promise.reject(GithubOtaModuleException(error.localizedDescription))
          }
        }
      )
      self.activeDownloader = downloader
      self.downloadLock.unlock()

      downloader.start()
    }
  }
}
