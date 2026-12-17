import Darwin
import ExpoModulesCore
import Foundation
import Security

private enum WalletShortcutKeys {
  static let keychainService = "com.household.budgetapp.wallet-shortcut"
  static let keychainTokenAccount = "ingest_token"
  static let keychainWebhookUrlAccount = "webhook_url"
  static let webhookUrl = "budgetapp.walletShortcut.webhookUrl"
  static let memberName = "budgetapp.walletShortcut.memberName"
  static let lastSavedAt = "budgetapp.walletShortcut.lastSavedAt"
  static let tokenHint = "budgetapp.walletShortcut.tokenHint"
  static let queueDirName = "BudgetWalletShortcut"
  static let queueFileName = "pending-taps.json"
  static let lockFileName = "pending-taps.lock"
}

private final class WalletShortcutException: GenericException<String> {
  override var reason: String { param }
}

private struct PendingWalletTapRecord: Codable, Sendable {
  let clientEventId: String
  let merchant: String
  let amount: String
  let occurredAt: String
  let timezone: String
  let cardLabel: String?
}

private struct FlushTapsResult: Sendable {
  let flushed: Int
  let dropped: Int
  let remaining: Int
  let unauthorized: Bool
  let configured: Bool

  func toDictionary() -> [String: Any] {
    return [
      "flushed": flushed,
      "dropped": dropped,
      "remaining": remaining,
      "unauthorized": unauthorized,
      "configured": configured,
    ]
  }
}

private final class StrictHttpsRedirectDelegate: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    // Never forward X-Ingest-Token across redirects or to non-HTTPS origins.
    completionHandler(nil)
  }
}

/// Reads and drains the shared Write-Ahead Log written by `LogApplePayTapIntent`.
private enum WalletPendingTapStore {
  private static func storageDirURL() -> URL? {
    let fm = FileManager.default
    guard let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      return nil
    }
    var dir = appSupport.appendingPathComponent(WalletShortcutKeys.queueDirName, isDirectory: true)
    if !fm.fileExists(atPath: dir.path) {
      do {
        try fm.createDirectory(
          at: dir,
          withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = true
        try? dir.setResourceValues(rv)
      } catch {
        return nil
      }
    }
    return dir
  }

  private static func queueFileURL() -> URL? {
    storageDirURL()?.appendingPathComponent(WalletShortcutKeys.queueFileName, isDirectory: false)
  }

  private static func lockFileURL() -> URL? {
    storageDirURL()?.appendingPathComponent(WalletShortcutKeys.lockFileName, isDirectory: false)
  }

  private static func withFileLock<T>(_ body: () -> T) -> T {
    guard let lockURL = lockFileURL() else {
      return body()
    }
    let fd = Darwin.open(lockURL.path, O_CREAT | O_RDWR, mode_t(0o600))
    if fd < 0 {
      return body()
    }
    try? FileManager.default.setAttributes(
      [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
      ofItemAtPath: lockURL.path
    )
    Darwin.flock(fd, LOCK_EX)
    defer {
      Darwin.flock(fd, LOCK_UN)
      Darwin.close(fd)
    }
    return body()
  }

  private static func readLocked() -> [PendingWalletTapRecord] {
    guard let fileURL = queueFileURL(),
          let data = try? Data(contentsOf: fileURL),
          !data.isEmpty,
          let decoded = try? JSONDecoder().decode([PendingWalletTapRecord].self, from: data) else {
      return []
    }
    return decoded
  }

  private static func writeLocked(_ items: [PendingWalletTapRecord]) {
    guard let fileURL = queueFileURL() else { return }
    if items.isEmpty {
      try? FileManager.default.removeItem(at: fileURL)
      return
    }
    guard let data = try? JSONEncoder().encode(items) else { return }
    do {
      try data.write(
        to: fileURL,
        options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
      )
      var mutableURL = fileURL
      var rv = URLResourceValues()
      rv.isExcludedFromBackup = true
      try? mutableURL.setResourceValues(rv)
    } catch {
      // Non-fatal; retry on next flush.
    }
  }

  static func count() -> Int {
    withFileLock {
      readLocked().count
    }
  }

  static func snapshot() -> [PendingWalletTapRecord] {
    withFileLock {
      readLocked()
    }
  }

  static func remove(clientEventIds: Set<String>) {
    guard !clientEventIds.isEmpty else { return }
    withFileLock {
      let current = readLocked()
      let next = current.filter { !clientEventIds.contains($0.clientEventId) }
      if next.count != current.count {
        writeLocked(next)
      }
    }
  }

  static func clearAll() {
    withFileLock {
      if let fileURL = queueFileURL() {
        try? FileManager.default.removeItem(at: fileURL)
      }
    }
  }
}

private enum WalletKeychainStore {
  static func hasToken() -> Bool {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: WalletShortcutKeys.keychainTokenAccount,
      kSecReturnData as String: false,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    let status = SecItemCopyMatching(query as CFDictionary, nil)
    return status == errSecSuccess
  }

  static func readString(account: String) -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var result: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess,
          let data = result as? Data,
          let value = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
          !value.isEmpty else {
      return nil
    }
    return value
  }

  static func saveString(_ value: String, account: String) throws {
    guard let data = value.data(using: .utf8), !data.isEmpty else {
      throw WalletShortcutException("Keychain value cannot be empty.")
    }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)

    let attrs: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: account,
      kSecValueData as String: data,
      // Allows background Apple Pay NFC / Express Transit automations to read
      // credentials even while the screen is locked after initial device unlock.
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemAdd(attrs as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw WalletShortcutException("Keychain save failed (OSStatus \(status)).")
    }
  }

  static func deleteString(account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)
  }

  static func isAllowedWebhookURL(_ raw: String) -> Bool {
    guard let url = URL(string: raw),
          url.scheme?.lowercased() == "https",
          let host = url.host,
          !host.isEmpty else {
      return false
    }
    return true
  }

  static func readWebhookUrlString() -> String {
    let defaults = UserDefaults.standard
    let fromDefaults = (defaults.string(forKey: WalletShortcutKeys.webhookUrl) ?? "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if isAllowedWebhookURL(fromDefaults) {
      return fromDefaults
    }
    if let fromKeychain = readString(account: WalletShortcutKeys.keychainWebhookUrlAccount),
       isAllowedWebhookURL(fromKeychain) {
      defaults.set(fromKeychain, forKey: WalletShortcutKeys.webhookUrl)
      return fromKeychain
    }
    return ""
  }

  static func readAllowedWebhookURL() -> URL? {
    let raw = readWebhookUrlString()
    guard isAllowedWebhookURL(raw) else { return nil }
    return URL(string: raw)
  }

  static func maskHint(_ token: String) -> String {
    let clean = token.trimmingCharacters(in: .whitespacesAndNewlines)
    guard clean.count >= 8 else { return "••••" }
    return "••••\(clean.suffix(4))"
  }

  static func statusDictionary() -> [String: Any] {
    let defaults = UserDefaults.standard
    let webhookUrl = readWebhookUrlString()
    let memberName = defaults.string(forKey: WalletShortcutKeys.memberName) ?? ""
    let lastSavedAt = defaults.string(forKey: WalletShortcutKeys.lastSavedAt) ?? ""
    let tokenHint = defaults.string(forKey: WalletShortcutKeys.tokenHint) ?? ""
    let configured = hasToken() && isAllowedWebhookURL(webhookUrl)
    return [
      "supported": true,
      "configured": configured,
      "webhookUrl": configured ? webhookUrl : "",
      "memberName": configured ? memberName : "",
      "lastSavedAt": configured ? lastSavedAt : "",
      "tokenHint": configured ? tokenHint : "",
      "pendingTapCount": WalletPendingTapStore.count(),
    ]
  }
}

private enum FlushDeliveryOutcome {
  case delivered
  case permanentReject
  case unauthorized
  case retryableFailure
}

private actor WalletPendingTapFlusher {
  static let shared = WalletPendingTapFlusher()
  private var activeTask: Task<FlushTapsResult, Never>?

  func flush() async -> FlushTapsResult {
    if let existing = activeTask {
      return await existing.value
    }
    let task = Task<FlushTapsResult, Never> {
      await Self.performFlush()
    }
    activeTask = task
    let result = await task.value
    activeTask = nil
    return result
  }

  private static func sendTap(
    _ tap: PendingWalletTapRecord,
    to url: URL,
    token: String,
    session: URLSession
  ) async -> FlushDeliveryOutcome {
    var payload: [String: String] = [
      "merchant": String(tap.merchant.prefix(200)),
      "amount": String(tap.amount.prefix(40)),
      "occurred_at": tap.occurredAt,
      "timezone": tap.timezone,
      "client_event_id": String(tap.clientEventId.prefix(128)),
    ]
    if let rawCard = tap.cardLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !rawCard.isEmpty {
      payload["card_label"] = String(rawCard.prefix(100))
    }

    guard let bodyData = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
      return .permanentReject
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(token, forHTTPHeaderField: "X-Ingest-Token")
    request.httpBody = bodyData
    request.cachePolicy = .reloadIgnoringLocalCacheData

    let response: URLResponse
    do {
      (_, response) = try await session.data(for: request)
    } catch {
      return .retryableFailure
    }

    guard let http = response as? HTTPURLResponse else {
      return .retryableFailure
    }
    if http.statusCode == 200 || http.statusCode == 201 {
      return .delivered
    }
    if http.statusCode == 401 {
      return .unauthorized
    }
    if http.statusCode == 400 || http.statusCode == 405 || http.statusCode == 413 {
      return .permanentReject
    }
    return .retryableFailure
  }

  private static func performFlush() async -> FlushTapsResult {
    let pending = WalletPendingTapStore.snapshot()
    let webhookUrl = WalletKeychainStore.readAllowedWebhookURL()
    let token = WalletKeychainStore.readString(account: WalletShortcutKeys.keychainTokenAccount)
    let configured = webhookUrl != nil && token != nil

    guard !pending.isEmpty else {
      return FlushTapsResult(
        flushed: 0,
        dropped: 0,
        remaining: 0,
        unauthorized: false,
        configured: configured
      )
    }

    guard let url = webhookUrl, let ingestToken = token else {
      return FlushTapsResult(
        flushed: 0,
        dropped: 0,
        remaining: pending.count,
        unauthorized: false,
        configured: false
      )
    }

    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 15
    config.timeoutIntervalForResource = 25
    config.urlCache = nil

    let delegate = StrictHttpsRedirectDelegate()
    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }

    var flushed = 0
    var dropped = 0
    var unauthorized = false

    for tap in pending {
      let outcome = await sendTap(tap, to: url, token: ingestToken, session: session)
      switch outcome {
      case .delivered:
        WalletPendingTapStore.remove(clientEventIds: [tap.clientEventId])
        flushed += 1
      case .permanentReject:
        WalletPendingTapStore.remove(clientEventIds: [tap.clientEventId])
        dropped += 1
      case .unauthorized:
        unauthorized = true
      case .retryableFailure:
        break
      }

      if case .unauthorized = outcome {
        break
      }
      if case .retryableFailure = outcome {
        break
      }
    }

    return FlushTapsResult(
      flushed: flushed,
      dropped: dropped,
      remaining: WalletPendingTapStore.count(),
      unauthorized: unauthorized,
      configured: true
    )
  }
}

/// Write-only Keychain credential bridge and offline tap flusher for
/// `LogApplePayTapIntent` (`AppIntents`). Never returns the raw `X-Ingest-Token`
/// back to JavaScript.
public final class WalletShortcutModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BudgetWalletShortcut")

    AsyncFunction("getStatusAsync") { () -> [String: Any] in
      return WalletKeychainStore.statusDictionary()
    }

    AsyncFunction("saveCredentialsAsync") { (
      webhookUrl: String,
      token: String,
      memberName: String
    ) -> [String: Any] in
      let cleanUrl = webhookUrl.trimmingCharacters(in: .whitespacesAndNewlines)
      let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
      let cleanName = String(memberName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))

      guard WalletKeychainStore.isAllowedWebhookURL(cleanUrl) else {
        throw WalletShortcutException("Webhook URL must use HTTPS.")
      }
      guard !cleanToken.isEmpty, cleanToken.count <= 256 else {
        throw WalletShortcutException("Ingest token must be between 1 and 256 characters.")
      }

      try WalletKeychainStore.saveString(cleanToken, account: WalletShortcutKeys.keychainTokenAccount)
      try? WalletKeychainStore.saveString(cleanUrl, account: WalletShortcutKeys.keychainWebhookUrlAccount)

      let defaults = UserDefaults.standard
      defaults.set(cleanUrl, forKey: WalletShortcutKeys.webhookUrl)
      defaults.set(cleanName, forKey: WalletShortcutKeys.memberName)
      defaults.set(ISO8601DateFormatter().string(from: Date()), forKey: WalletShortcutKeys.lastSavedAt)
      defaults.set(WalletKeychainStore.maskHint(cleanToken), forKey: WalletShortcutKeys.tokenHint)

      return WalletKeychainStore.statusDictionary()
    }

    AsyncFunction("flushPendingTapsAsync") { (promise: Promise) in
      Task {
        let result = await WalletPendingTapFlusher.shared.flush()
        promise.resolve(result.toDictionary())
      }
    }

    AsyncFunction("clearCredentialsAsync") { () -> Bool in
      WalletKeychainStore.deleteString(account: WalletShortcutKeys.keychainTokenAccount)
      WalletKeychainStore.deleteString(account: WalletShortcutKeys.keychainWebhookUrlAccount)
      WalletPendingTapStore.clearAll()
      let defaults = UserDefaults.standard
      defaults.removeObject(forKey: WalletShortcutKeys.webhookUrl)
      defaults.removeObject(forKey: WalletShortcutKeys.memberName)
      defaults.removeObject(forKey: WalletShortcutKeys.lastSavedAt)
      defaults.removeObject(forKey: WalletShortcutKeys.tokenHint)
      return true
    }
  }
}
