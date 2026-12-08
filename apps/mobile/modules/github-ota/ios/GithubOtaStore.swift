import CryptoKit
import Foundation

struct OtaMetadata: Codable {
  let version: String
  let sha: String
  let message: String
  let publishedAt: String
  let installedAt: String
  let bundleSha256: String
  let bundleFileName: String
  let bundleSize: Int
  let format: String
  let runtimeKey: String
  let installedOnIpaVersion: String
  let installedOnIpaBuild: String
  var healthy: Bool
  var pendingAttempts: Int

  func toDictionary() -> [String: Any] {
    return [
      "version": version,
      "sha": sha,
      "message": message,
      "publishedAt": publishedAt,
      "installedAt": installedAt,
      "bundleSha256": bundleSha256,
      "bundleSize": bundleSize,
      "format": format,
      "runtimeKey": runtimeKey,
      "installedOnIpaVersion": installedOnIpaVersion,
      "installedOnIpaBuild": installedOnIpaBuild,
      "healthy": healthy,
      "pendingAttempts": pendingAttempts,
    ]
  }
}

struct OtaRollbackRecord: Codable {
  let sha: String
  let version: String
  let reason: String
  let at: String

  func toDictionary() -> [String: Any] {
    return [
      "sha": sha,
      "version": version,
      "reason": reason,
      "at": at,
    ]
  }
}

struct IncomingOtaMeta: Codable {
  let version: String
  let sha: String
  let message: String?
  let publishedAt: String?
  let runtimeKey: String
}

enum GithubOtaError: LocalizedError {
  case untrustedUrl(String)
  case invalidSha256
  case runtimeMismatch(expected: String, actual: String)
  case httpStatus(Int)
  case invalidBundle(String)
  case checksumMismatch
  case ioFailure(String)
  case busy

  var errorDescription: String? {
    switch self {
    case .untrustedUrl(let host):
      return "Blocked untrusted download URL (\(host)). Only GitHub Release HTTPS downloads for this repository are permitted."
    case .invalidSha256:
      return "Manifest is missing a valid 64-character SHA-256 checksum."
    case .runtimeMismatch(let expected, let actual):
      return "Update requires a newer .ipa binary (native runtime \(actual) != installed \(expected))."
    case .httpStatus(let code):
      return "GitHub download failed with HTTP \(code)."
    case .invalidBundle(let detail):
      return "Downloaded bundle failed validation: \(detail)"
    case .checksumMismatch:
      return "SHA-256 checksum mismatch — aborted update for safety."
    case .ioFailure(let detail):
      return "Could not save OTA bundle on device: \(detail)"
    case .busy:
      return "An update download is already in progress."
    }
  }
}

final class GithubOtaStore {
  static let shared = GithubOtaStore()

  private let lock = NSLock()
  private let maxBundleBytes = 45 * 1024 * 1024 // 45 MB safety cap
  private let minBundleBytes = 1024
  private let hermesMagic: [UInt8] = [0xC6, 0x1F, 0xBC, 0x03, 0xC1, 0x03, 0x19, 0x1F]
  private let allowedHosts: Set<String> = [
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
  ]
  private let maxBootAttempts = 2

  /// Ensures repeated `bundleURL()` queries inside a single boot/reload only
  /// increment `pendingAttempts` once per process launch or installed bundle.
  private var accountedAttemptSha: String?

  /// SHA-256 of the OTA bundle currently executing in this JS runtime, or `nil`
  /// when running the `.ipa`'s original embedded `main.jsbundle`.
  private var bootedBundleSha: String?

  private init() {}

  var bundledVersion: String {
    (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? "0.0.0"
  }

  var bundledBuild: String {
    (Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? "0"
  }

  var runtimeKey: String {
    (Bundle.main.object(forInfoDictionaryKey: "BudgetOtaRuntimeKey") as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  var bundledCommitSha: String {
    (Bundle.main.object(forInfoDictionaryKey: "BudgetOtaBundledSha") as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  }

  var configuredRepo: String {
    let raw = (Bundle.main.object(forInfoDictionaryKey: "BudgetOtaGithubRepo") as? String)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return raw.isEmpty ? "AndyChenHub/budgetv2" : raw
  }

  var isDebugBuild: Bool {
    #if DEBUG
    return true
    #else
    return false
    #endif
  }

  private func storageDirURL() throws -> URL {
    let fm = FileManager.default
    guard let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      throw GithubOtaError.ioFailure("Application Support directory unavailable")
    }
    var dir = appSupport.appendingPathComponent("BudgetAppOTA", isDirectory: true)
    if !fm.fileExists(atPath: dir.path) {
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      var rv = URLResourceValues()
      rv.isExcludedFromBackup = true
      try? dir.setResourceValues(rv)
    }
    return dir
  }

  private func metaFileURL() throws -> URL {
    try storageDirURL().appendingPathComponent("meta.json", isDirectory: false)
  }

  private func rollbackFileURL() throws -> URL {
    try storageDirURL().appendingPathComponent("rollback.json", isDirectory: false)
  }

  private func isSafeFileName(_ name: String) -> Bool {
    guard !name.isEmpty, !name.contains("/"), !name.contains("\\"), !name.contains("..") else {
      return false
    }
    return name.hasPrefix("bundle-") && (name.hasSuffix(".hbc") || name.hasSuffix(".jsbundle"))
  }

  /// Initial OTA downloads must originate strictly from this repository's GitHub Releases path.
  func isAllowedInitialDownloadURL(_ url: URL) -> Bool {
    guard url.scheme?.lowercased() == "https",
          url.host?.lowercased() == "github.com" else {
      return false
    }
    let expectedPrefix = "/\(configuredRepo.lowercased())/releases/download/"
    return url.path.lowercased().hasPrefix(expectedPrefix)
  }

  /// GitHub Releases 302-redirects asset downloads to `objects.githubusercontent.com`
  /// or `release-assets.githubusercontent.com`.
  func isAllowedRedirectURL(_ url: URL) -> Bool {
    guard url.scheme?.lowercased() == "https",
          let host = url.host?.lowercased(),
          allowedHosts.contains(host) else {
      return false
    }
    if host == "github.com" {
      let expectedPrefix = "/\(configuredRepo.lowercased())/"
      return url.path.lowercased().hasPrefix(expectedPrefix)
    }
    return true
  }

  func isValidSha256Hex(_ raw: String) -> Bool {
    let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard clean.count == 64 else { return false }
    for scalar in clean.unicodeScalars {
      let isDigit = scalar.value >= 48 && scalar.value <= 57
      let isLowerHex = scalar.value >= 97 && scalar.value <= 102
      if !isDigit && !isLowerHex { return false }
    }
    return true
  }

  private func parseVersionTuple(_ version: String, build: String) -> (Int, Int, Int, Int) {
    let cleaned = version.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "^v", with: "", options: .regularExpression)
    let parts = cleaned.split(separator: ".").map { Int($0) ?? 0 }
    let major = parts.count > 0 ? parts[0] : 0
    let minor = parts.count > 1 ? parts[1] : 0
    let patch = parts.count > 2 ? parts[2] : 0
    let buildNum = Int(build.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    return (major, minor, patch, buildNum)
  }

  private func isInstalledIpaNewerThan(version: String, build: String) -> Bool {
    let cur = parseVersionTuple(bundledVersion, build: bundledBuild)
    let prev = parseVersionTuple(version, build: build)
    return cur > prev
  }

  private func readMetaLocked() -> OtaMetadata? {
    guard let url = try? metaFileURL(),
          let data = try? Data(contentsOf: url) else {
      return nil
    }
    return try? JSONDecoder().decode(OtaMetadata.self, from: data)
  }

  private func writeMetaLocked(_ meta: OtaMetadata) throws {
    let url = try metaFileURL()
    let data = try JSONEncoder().encode(meta)
    try data.write(to: url, options: .atomic)
  }

  private func readRollbackLocked() -> OtaRollbackRecord? {
    guard let url = try? rollbackFileURL(),
          let data = try? Data(contentsOf: url) else {
      return nil
    }
    return try? JSONDecoder().decode(OtaRollbackRecord.self, from: data)
  }

  private func writeRollbackLocked(_ record: OtaRollbackRecord) {
    guard let url = try? rollbackFileURL(),
          let data = try? JSONEncoder().encode(record) else {
      return
    }
    try? data.write(to: url, options: .atomic)
  }

  private func removeBundleFilesLocked(keeping keepName: String?) {
    guard let dir = try? storageDirURL(),
          let items = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else {
      return
    }
    for item in items {
      let name = item.lastPathComponent
      if name.hasPrefix("bundle-") && name != keepName {
        try? FileManager.default.removeItem(at: item)
      }
    }
  }

  private func clearOtaLocked(clearRollback: Bool) {
    removeBundleFilesLocked(keeping: nil)
    if let metaUrl = try? metaFileURL() {
      try? FileManager.default.removeItem(at: metaUrl)
    }
    if clearRollback, let rbUrl = try? rollbackFileURL() {
      try? FileManager.default.removeItem(at: rbUrl)
    }
    accountedAttemptSha = nil
  }

  /// Called by `GithubOtaReactDelegateHandler` during cold start and `reloadAppAsync()`.
  /// Returns `nil` to fall back cleanly to the `.ipa`'s bundled `main.jsbundle`.
  func resolveBootBundleURL() -> URL? {
    #if DEBUG
    return nil
    #else
    lock.lock()
    defer { lock.unlock() }

    guard var meta = readMetaLocked() else {
      bootedBundleSha = nil
      return nil
    }

    // If the user sideloaded a newer .ipa, automatically drop any older OTA cache.
    if isInstalledIpaNewerThan(version: meta.installedOnIpaVersion, build: meta.installedOnIpaBuild) {
      clearOtaLocked(clearRollback: true)
      bootedBundleSha = nil
      return nil
    }

    // Never boot a bundle compiled for a different native runtime fingerprint.
    let localRuntime = runtimeKey
    if !localRuntime.isEmpty && meta.runtimeKey != localRuntime {
      clearOtaLocked(clearRollback: false)
      bootedBundleSha = nil
      return nil
    }

    guard isSafeFileName(meta.bundleFileName),
          let dir = try? storageDirURL() else {
      clearOtaLocked(clearRollback: false)
      bootedBundleSha = nil
      return nil
    }
    let fileURL = dir.appendingPathComponent(meta.bundleFileName, isDirectory: false)
    guard let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
          let fileSize = attrs[.size] as? Int,
          fileSize >= minBundleBytes else {
      clearOtaLocked(clearRollback: false)
      bootedBundleSha = nil
      return nil
    }

    if !meta.healthy {
      if accountedAttemptSha != meta.bundleSha256 {
        if meta.pendingAttempts >= maxBootAttempts {
          let record = OtaRollbackRecord(
            sha: meta.sha,
            version: meta.version,
            reason: "Reverted to original bundled IPA after the OTA update failed to finish starting.",
            at: ISO8601DateFormatter().string(from: Date())
          )
          writeRollbackLocked(record)
          clearOtaLocked(clearRollback: false)
          bootedBundleSha = nil
          return nil
        }
        meta.pendingAttempts += 1
        accountedAttemptSha = meta.bundleSha256
        try? writeMetaLocked(meta)
      }
    }

    bootedBundleSha = meta.bundleSha256
    return fileURL
    #endif
  }

  func markBootHealthy() -> Bool {
    lock.lock()
    defer { lock.unlock() }

    guard let bootedSha = bootedBundleSha,
          var meta = readMetaLocked(),
          meta.bundleSha256 == bootedSha else {
      return false
    }
    if meta.healthy && meta.pendingAttempts == 0 {
      return true
    }
    meta.healthy = true
    meta.pendingAttempts = 0
    try? writeMetaLocked(meta)
    return true
  }

  func clearOta() {
    lock.lock()
    defer { lock.unlock() }
    clearOtaLocked(clearRollback: true)
  }

  func getStateDictionary() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }

    var dict: [String: Any] = [
      "supported": true,
      "isDebug": isDebugBuild,
      "bundledVersion": bundledVersion,
      "bundledBuild": bundledBuild,
      "bundledCommitSha": bundledCommitSha,
      "runtimeKey": runtimeKey,
      "githubRepo": configuredRepo,
      "bootedFromOta": bootedBundleSha != nil,
      "bootedBundleSha": bootedBundleSha ?? "",
    ]
    if let meta = readMetaLocked() {
      dict["activeOta"] = meta.toDictionary()
    } else {
      dict["activeOta"] = NSNull()
    }
    if let rollback = readRollbackLocked() {
      dict["rollback"] = rollback.toDictionary()
    } else {
      dict["rollback"] = NSNull()
    }
    return dict
  }

  func verifyAndInstallDownloadedFile(
    tempURL: URL,
    expectedSha256: String,
    format: String,
    incoming: IncomingOtaMeta
  ) throws -> OtaMetadata {
    let cleanExpected = expectedSha256.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard isValidSha256Hex(cleanExpected) else {
      throw GithubOtaError.invalidSha256
    }

    let localRuntime = runtimeKey
    if !localRuntime.isEmpty && incoming.runtimeKey != localRuntime {
      throw GithubOtaError.runtimeMismatch(expected: localRuntime, actual: incoming.runtimeKey)
    }

    let fm = FileManager.default
    let attrs = try fm.attributesOfItem(atPath: tempURL.path)
    let fileSize = (attrs[.size] as? NSNumber)?.intValue ?? 0
    if fileSize < minBundleBytes {
      throw GithubOtaError.invalidBundle("file too small (\(fileSize) bytes)")
    }
    if fileSize > maxBundleBytes {
      throw GithubOtaError.invalidBundle("file exceeds 45 MB safety limit")
    }

    // Validate header magic bytes before hashing full payload.
    let handle = try FileHandle(forReadingFrom: tempURL)
    defer { try? handle.close() }

    let headerData = try handle.read(upToCount: 16) ?? Data()
    let headerBytes = [UInt8](headerData)
    if headerBytes.first == UInt8(ascii: "<") {
      throw GithubOtaError.invalidBundle("received HTML instead of JS/Hermes bundle")
    }
    let cleanFormat = format.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if cleanFormat == "hbc" {
      guard headerBytes.count >= hermesMagic.count,
            Array(headerBytes.prefix(hermesMagic.count)) == hermesMagic else {
        throw GithubOtaError.invalidBundle("invalid Hermes bytecode header")
      }
    }

    // Stream SHA-256 in 64 KB chunks so peak RAM stays minimal.
    var hasher = SHA256()
    hasher.update(data: headerData)
    while let chunk = try handle.read(upToCount: 65_536), !chunk.isEmpty {
      hasher.update(data: chunk)
    }
    let digest = hasher.finalize()
    let actualSha = digest.map { String(format: "%02x", $0) }.joined()
    guard actualSha == cleanExpected else {
      throw GithubOtaError.checksumMismatch
    }

    lock.lock()
    defer { lock.unlock() }

    let dir = try storageDirURL()
    let ext = cleanFormat == "js" ? "jsbundle" : "hbc"
    let fileName = "bundle-\(cleanExpected.prefix(12)).\(ext)"
    let destURL = dir.appendingPathComponent(fileName, isDirectory: false)

    if fm.fileExists(atPath: destURL.path) {
      try fm.removeItem(at: destURL)
    }
    do {
      try fm.moveItem(at: tempURL, to: destURL)
    } catch {
      try fm.copyItem(at: tempURL, to: destURL)
    }

    var rv = URLResourceValues()
    rv.isExcludedFromBackup = true
    var mutableDest = destURL
    try? mutableDest.setResourceValues(rv)

    let meta = OtaMetadata(
      version: incoming.version,
      sha: incoming.sha,
      message: incoming.message ?? "",
      publishedAt: incoming.publishedAt ?? "",
      installedAt: ISO8601DateFormatter().string(from: Date()),
      bundleSha256: cleanExpected,
      bundleFileName: fileName,
      bundleSize: fileSize,
      format: cleanFormat == "js" ? "js" : "hbc",
      runtimeKey: incoming.runtimeKey,
      installedOnIpaVersion: bundledVersion,
      installedOnIpaBuild: bundledBuild,
      healthy: false,
      pendingAttempts: 0
    )

    try writeMetaLocked(meta)
    if let rbUrl = try? rollbackFileURL() {
      try? fm.removeItem(at: rbUrl)
    }
    removeBundleFilesLocked(keeping: fileName)
    accountedAttemptSha = nil
    return meta
  }
}

final class OtaBundleDownloader: NSObject, URLSessionDownloadDelegate {
  private let url: URL
  private let expectedSha256: String
  private let format: String
  private let incoming: IncomingOtaMeta
  private let onProgress: (Int, Int64, Int64, String) -> Void
  private let onFinish: (Result<OtaMetadata, Error>) -> Void

  private var session: URLSession?
  private var lastReportedPct = -1
  private var completed = false
  private let completionLock = NSLock()

  init(
    url: URL,
    expectedSha256: String,
    format: String,
    incoming: IncomingOtaMeta,
    onProgress: @escaping (Int, Int64, Int64, String) -> Void,
    onFinish: @escaping (Result<OtaMetadata, Error>) -> Void
  ) {
    self.url = url
    self.expectedSha256 = expectedSha256
    self.format = format
    self.incoming = incoming
    self.onProgress = onProgress
    self.onFinish = onFinish
    super.init()
  }

  func start() {
    guard GithubOtaStore.shared.isAllowedInitialDownloadURL(url) else {
      finish(.failure(GithubOtaError.untrustedUrl(url.host ?? "unknown")))
      return
    }
    let config = URLSessionConfiguration.ephemeral
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.urlCache = nil
    config.timeoutIntervalForRequest = 30
    config.timeoutIntervalForResource = 120

    let sess = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    self.session = sess

    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    request.setValue("application/octet-stream", forHTTPHeaderField: "Accept")
    onProgress(2, 0, 0, "downloading")
    sess.downloadTask(with: request).resume()
  }

  private func finish(_ result: Result<OtaMetadata, Error>) {
    completionLock.lock()
    if completed {
      completionLock.unlock()
      return
    }
    completed = true
    let sess = session
    session = nil
    completionLock.unlock()

    sess?.finishTasksAndInvalidate()
    onFinish(result)
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    if let nextUrl = request.url, GithubOtaStore.shared.isAllowedRedirectURL(nextUrl) {
      completionHandler(request)
    } else {
      completionHandler(nil)
      finish(.failure(GithubOtaError.untrustedUrl(request.url?.host ?? "redirect")))
    }
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    if totalBytesExpectedToWrite > 0 {
      let raw = Int((Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)) * 90.0)
      let pct = max(2, min(90, raw))
      if pct != lastReportedPct && (pct - lastReportedPct >= 3 || pct == 90) {
        lastReportedPct = pct
        onProgress(pct, totalBytesWritten, totalBytesExpectedToWrite, "downloading")
      }
    }
  }

  func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
      finish(.failure(GithubOtaError.httpStatus(http.statusCode)))
      return
    }

    onProgress(95, 0, 0, "verifying")
    do {
      let meta = try GithubOtaStore.shared.verifyAndInstallDownloadedFile(
        tempURL: location,
        expectedSha256: expectedSha256,
        format: format,
        incoming: incoming
      )
      onProgress(100, Int64(meta.bundleSize), Int64(meta.bundleSize), "installed")
      finish(.success(meta))
    } catch {
      finish(.failure(error))
    }
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didCompleteWithError error: Error?
  ) {
    if let error = error {
      finish(.failure(error))
    }
  }
}
