import AppIntents
import Darwin
import Foundation
import Security

private enum BudgetWalletIntentKeys {
  static let keychainService = "com.household.budgetapp.wallet-shortcut"
  static let keychainTokenAccount = "ingest_token"
  static let keychainWebhookUrlAccount = "webhook_url"
  static let webhookUrl = "budgetapp.walletShortcut.webhookUrl"
  static let queueDirName = "BudgetWalletShortcut"
  static let queueFileName = "pending-taps.json"
  static let lockFileName = "pending-taps.lock"
  static let maxQueuedTaps = 500
}

@available(iOS 16.0, *)
private enum BudgetWalletIntentError: Swift.Error, CustomLocalizedStringResourceConvertible {
  case missingAmount
  case serverError(String)

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .missingAmount:
      return "Missing amount. Connect Shortcut Input -> Amount."
    case .serverError(let detail):
      return "Budget App could not log this tap: \(detail)"
    }
  }
}

private struct PendingWalletTapRecord: Codable, Sendable {
  let clientEventId: String
  let merchant: String
  let amount: String
  let occurredAt: String
  let timezone: String
  let cardLabel: String?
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

private func readKeychainString(account: String) -> String? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: BudgetWalletIntentKeys.keychainService,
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

private func parseAllowedHttpsURL(_ raw: String) -> URL? {
  let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard let url = URL(string: clean),
        url.scheme?.lowercased() == "https",
        let host = url.host,
        !host.isEmpty else {
    return nil
  }
  return url
}

private func readAllowedWebhookURL() -> URL? {
  if let defaultsRaw = UserDefaults.standard.string(forKey: BudgetWalletIntentKeys.webhookUrl),
     let url = parseAllowedHttpsURL(defaultsRaw) {
    return url
  }
  if let keychainRaw = readKeychainString(account: BudgetWalletIntentKeys.keychainWebhookUrlAccount),
     let url = parseAllowedHttpsURL(keychainRaw) {
    return url
  }
  return nil
}

private func formatLocalIso8601Timestamp(_ date: Date) -> String {
  let formatter = ISO8601DateFormatter()
  formatter.timeZone = TimeZone.current
  formatter.formatOptions = [.withInternetDateTime, .withTimeZone]
  return formatter.string(from: date)
}

/// Durable, cross-process file-locked Write-Ahead Log (WAL) for Apple Pay taps.
/// Shared with `WalletShortcutModule` via `Application Support/BudgetWalletShortcut/pending-taps.json`.
private enum WalletTapPendingQueue {
  private static func storageDirURL() -> URL? {
    let fm = FileManager.default
    guard let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
      return nil
    }
    var dir = appSupport.appendingPathComponent(BudgetWalletIntentKeys.queueDirName, isDirectory: true)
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
    storageDirURL()?.appendingPathComponent(BudgetWalletIntentKeys.queueFileName, isDirectory: false)
  }

  private static func lockFileURL() -> URL? {
    storageDirURL()?.appendingPathComponent(BudgetWalletIntentKeys.lockFileName, isDirectory: false)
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
      // Best-effort persistence; caller still attempts live delivery.
    }
  }

  static func enqueue(_ tap: PendingWalletTapRecord) {
    withFileLock {
      var items = readLocked()
      if !items.contains(where: { $0.clientEventId == tap.clientEventId }) {
        items.append(tap)
      }
      if items.count > BudgetWalletIntentKeys.maxQueuedTaps {
        items = Array(items.suffix(BudgetWalletIntentKeys.maxQueuedTaps))
      }
      writeLocked(items)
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
}

private enum TapDeliveryOutcome {
  case delivered
  case permanentReject(String)
  case unauthorized
  case retryableFailure
}

private func sendPendingTap(
  _ tap: PendingWalletTapRecord,
  to url: URL,
  token: String,
  session: URLSession
) async -> TapDeliveryOutcome {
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
    return .permanentReject("Could not encode tap payload.")
  }

  var request = URLRequest(url: url)
  request.httpMethod = "POST"
  request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  request.setValue(token, forHTTPHeaderField: "X-Ingest-Token")
  request.httpBody = bodyData
  request.cachePolicy = .reloadIgnoringLocalCacheData

  let data: Data
  let response: URLResponse
  do {
    (data, response) = try await session.data(for: request)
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
    var detail = "HTTP \(http.statusCode)"
    if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let serverMsg = json["error"] as? String,
       !serverMsg.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      detail = String(serverMsg.trimmingCharacters(in: .whitespacesAndNewlines).prefix(140))
    }
    return .permanentReject(detail)
  }
  return .retryableFailure
}

/// Native Apple Shortcuts action exposed directly under **Budget App** inside
/// iOS Shortcuts (`Automation -> Transaction -> New Blank Automation -> Add Action`).
///
/// Uses a Write-Ahead Log (`pending-taps.json`) so every Apple Pay tap is saved
/// durably on-device BEFORE network transmission:
/// - Works regardless of whether the user is signed into the app (Keychain key
///   persists across sign-out and locked screen after first unlock).
/// - Survives offline taps, timeouts, server restarts, and temporary key errors
///   without losing transactions; queued taps flush automatically on the next tap
///   or whenever Budget App opens, deduplicated via `client_event_id`.
/// - Amounts are forwarded as raw strings (never IEEE-754 floats) so the server's
///   `parseCurrencyToCents` stores exact integer minor units (`BIGINT`).
@available(iOS 16.0, *)
struct LogApplePayTapIntent: AppIntent {
  static var title: LocalizedStringResource = "Log Apple Pay Tap"
  static var description = IntentDescription(
    "Sends an Apple Pay transaction straight to your Budget App sorting inbox — works signed out and queues offline taps automatically."
  )
  static var openAppWhenRun: Bool = false

  @Parameter(
    title: "Amount",
    description: "Connect Shortcut Input -> Amount (e.g. $14.50)."
  )
  var amount: String

  @Parameter(
    title: "Merchant",
    description: "Connect Shortcut Input -> Merchant."
  )
  var merchant: String?

  @Parameter(
    title: "Card or Pass",
    description: "Optional: connect Shortcut Input -> Card or Pass."
  )
  var cardLabel: String?

  @Parameter(
    title: "Name (Fallback)",
    description: "Optional: connect Shortcut Input -> Name when Merchant is empty."
  )
  var nameFallback: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Log \(\.$amount) at \(\.$merchant)") {
      \.$cardLabel
      \.$nameFallback
    }
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let cleanAmount = amount.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanAmount.isEmpty else {
      throw BudgetWalletIntentError.missingAmount
    }

    let cleanMerchant = (merchant ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanFallback = (nameFallback ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanCard = (cardLabel ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let effectiveMerchant: String
    if !cleanMerchant.isEmpty {
      effectiveMerchant = cleanMerchant
    } else if !cleanFallback.isEmpty {
      effectiveMerchant = cleanFallback
    } else if !cleanCard.isEmpty {
      effectiveMerchant = "Apple Pay (\(cleanCard))"
    } else {
      effectiveMerchant = "Apple Pay Tap"
    }

    let newTap = PendingWalletTapRecord(
      clientEventId: "tap-\(UUID().uuidString.lowercased())",
      merchant: String(effectiveMerchant.prefix(200)),
      amount: String(cleanAmount.prefix(40)),
      occurredAt: formatLocalIso8601Timestamp(Date()),
      timezone: TimeZone.current.identifier,
      cardLabel: cleanCard.isEmpty ? nil : String(cleanCard.prefix(100))
    )

    // Persist first (Write-Ahead Log) so the tap can never be lost if offline,
    // signed out, unconfigured, or terminated by iOS mid-request.
    WalletTapPendingQueue.enqueue(newTap)

    guard let url = readAllowedWebhookURL(),
          let token = readKeychainString(account: BudgetWalletIntentKeys.keychainTokenAccount) else {
      return .result(
        dialog: "Saved \(cleanAmount) at \(effectiveMerchant) on this iPhone. Open Budget App → Settings → Apple Pay to finish connecting so it syncs."
      )
    }

    var pending = WalletTapPendingQueue.snapshot()
    if !pending.contains(where: { $0.clientEventId == newTap.clientEventId }) {
      pending.append(newTap)
    }

    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 12
    config.timeoutIntervalForResource = 18
    config.urlCache = nil

    let delegate = StrictHttpsRedirectDelegate()
    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }

    var deliveredCount = 0
    var currentDelivered = false
    var currentRejectedDetail: String?
    var hitUnauthorized = false

    for tap in pending {
      let outcome = await sendPendingTap(tap, to: url, token: token, session: session)
      switch outcome {
      case .delivered:
        WalletTapPendingQueue.remove(clientEventIds: [tap.clientEventId])
        deliveredCount += 1
        if tap.clientEventId == newTap.clientEventId {
          currentDelivered = true
        }
      case .permanentReject(let detail):
        WalletTapPendingQueue.remove(clientEventIds: [tap.clientEventId])
        if tap.clientEventId == newTap.clientEventId {
          currentRejectedDetail = detail
        }
      case .unauthorized:
        hitUnauthorized = true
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

    if currentDelivered {
      let extraSynced = max(0, deliveredCount - 1)
      if extraSynced > 0 {
        return .result(
          dialog: "Logged \(cleanAmount) at \(effectiveMerchant) to Budget App (+\(extraSynced) queued)."
        )
      }
      return .result(dialog: "Logged \(cleanAmount) at \(effectiveMerchant) to Budget App.")
    }

    if let detail = currentRejectedDetail {
      throw BudgetWalletIntentError.serverError(detail)
    }

    if hitUnauthorized {
      return .result(
        dialog: "Saved \(cleanAmount) at \(effectiveMerchant) on this iPhone. Open Budget App → Settings → Apple Pay to reconnect your key and sync."
      )
    }

    return .result(
      dialog: "Saved \(cleanAmount) at \(effectiveMerchant) offline — will sync automatically."
    )
  }
}
