import AppIntents
import Foundation
import Security

private enum BudgetWalletIntentKeys {
  static let keychainService = "com.household.budgetapp.wallet-shortcut"
  static let keychainAccount = "ingest_token"
  static let webhookUrl = "budgetapp.walletShortcut.webhookUrl"
}

@available(iOS 16.0, *)
private enum BudgetWalletIntentError: Swift.Error, CustomLocalizedStringResourceConvertible {
  case notConfigured
  case missingMerchant
  case missingAmount
  case unauthorized
  case serverError(String)
  case networkError

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .notConfigured:
      return "Open Budget App -> Settings -> Apple Wallet & Shortcuts and generate your token first."
    case .missingMerchant:
      return "Missing merchant name. Connect Shortcut Input -> Merchant (or Name)."
    case .missingAmount:
      return "Missing amount. Connect Shortcut Input -> Amount."
    case .unauthorized:
      return "Your Apple Wallet key was rejected (401). Open Budget App -> Settings -> Apple Wallet & Shortcuts to refresh it."
    case .serverError(let detail):
      return "Budget App could not log this tap: \(detail)"
    case .networkError:
      return "Could not reach Budget App webhook. Check your internet connection."
    }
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

private func readKeychainIngestToken() -> String? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: BudgetWalletIntentKeys.keychainService,
    kSecAttrAccount as String: BudgetWalletIntentKeys.keychainAccount,
    kSecReturnData as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
  ]
  var result: AnyObject?
  let status = SecItemCopyMatching(query as CFDictionary, &result)
  guard status == errSecSuccess,
        let data = result as? Data,
        let token = String(data: data, encoding: .utf8)?
          .trimmingCharacters(in: .whitespacesAndNewlines),
        !token.isEmpty else {
    return nil
  }
  return token
}

private func formatLocalIso8601Timestamp(_ date: Date) -> String {
  let formatter = ISO8601DateFormatter()
  formatter.timeZone = TimeZone.current
  formatter.formatOptions = [.withInternetDateTime, .withTimeZone]
  return formatter.string(from: date)
}

/// Native Apple Shortcuts action exposed directly under **Budget App** inside
/// iOS Shortcuts (`Automation -> Transaction -> New Blank Automation -> Add Action`).
///
/// Reads the member's webhook URL (`UserDefaults`) and `X-Ingest-Token` (`Keychain`)
/// written automatically when the user sets up Apple Wallet inside Budget App —
/// zero URL, token, header, or JSON editing inside Shortcuts.
///
/// Amounts are forwarded as raw strings (never IEEE-754 floats) so the server's
/// `parseCurrencyToCents` stores exact integer minor units (`BIGINT`).
@available(iOS 16.0, *)
struct LogApplePayTapIntent: AppIntent {
  static var title: LocalizedStringResource = "Log Apple Pay Tap"
  static var description = IntentDescription(
    "Sends an Apple Pay transaction straight to your Budget App sorting inbox — no URL, token, headers, or JSON needed."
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
    let rawUrl = (UserDefaults.standard.string(forKey: BudgetWalletIntentKeys.webhookUrl) ?? "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: rawUrl),
          url.scheme?.lowercased() == "https",
          let host = url.host,
          !host.isEmpty,
          let token = readKeychainIngestToken() else {
      throw BudgetWalletIntentError.notConfigured
    }

    let cleanAmount = amount.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanAmount.isEmpty else {
      throw BudgetWalletIntentError.missingAmount
    }

    let cleanMerchant = (merchant ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanFallback = (nameFallback ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let effectiveMerchant = !cleanMerchant.isEmpty ? cleanMerchant : cleanFallback
    guard !effectiveMerchant.isEmpty else {
      throw BudgetWalletIntentError.missingMerchant
    }

    var payload: [String: String] = [
      "merchant": String(effectiveMerchant.prefix(200)),
      "amount": String(cleanAmount.prefix(40)),
      "occurred_at": formatLocalIso8601Timestamp(Date()),
      "timezone": TimeZone.current.identifier,
    ]
    if let rawCard = cardLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !rawCard.isEmpty {
      payload["card_label"] = String(rawCard.prefix(100))
    }

    let bodyData = try JSONSerialization.data(withJSONObject: payload, options: [])

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(token, forHTTPHeaderField: "X-Ingest-Token")
    request.httpBody = bodyData
    request.cachePolicy = .reloadIgnoringLocalCacheData

    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 20
    config.timeoutIntervalForResource = 30
    config.urlCache = nil

    let delegate = StrictHttpsRedirectDelegate()
    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await session.data(for: request)
    } catch {
      throw BudgetWalletIntentError.networkError
    }

    guard let http = response as? HTTPURLResponse else {
      throw BudgetWalletIntentError.networkError
    }

    if http.statusCode == 200 || http.statusCode == 201 {
      return .result(dialog: "Logged \(cleanAmount) at \(effectiveMerchant) to Budget App.")
    }
    if http.statusCode == 401 {
      throw BudgetWalletIntentError.unauthorized
    }

    var detail = "HTTP \(http.statusCode)"
    if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let serverMsg = json["error"] as? String,
       !serverMsg.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      detail = String(serverMsg.trimmingCharacters(in: .whitespacesAndNewlines).prefix(140))
    }
    throw BudgetWalletIntentError.serverError(detail)
  }
}
