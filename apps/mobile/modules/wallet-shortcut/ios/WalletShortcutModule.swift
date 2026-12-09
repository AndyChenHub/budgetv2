import ExpoModulesCore
import Foundation
import Security

private enum WalletShortcutKeys {
  static let keychainService = "com.household.budgetapp.wallet-shortcut"
  static let keychainAccount = "ingest_token"
  static let webhookUrl = "budgetapp.walletShortcut.webhookUrl"
  static let memberName = "budgetapp.walletShortcut.memberName"
  static let lastSavedAt = "budgetapp.walletShortcut.lastSavedAt"
  static let tokenHint = "budgetapp.walletShortcut.tokenHint"
}

private final class WalletShortcutException: GenericException<String> {
  override var reason: String { param }
}

private enum WalletKeychainStore {
  static func hasToken() -> Bool {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: WalletShortcutKeys.keychainAccount,
      kSecReturnData as String: false,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    let status = SecItemCopyMatching(query as CFDictionary, nil)
    return status == errSecSuccess
  }

  static func saveToken(_ token: String) throws {
    guard let data = token.data(using: .utf8), !data.isEmpty else {
      throw WalletShortcutException("Ingest token cannot be empty.")
    }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: WalletShortcutKeys.keychainAccount,
    ]
    SecItemDelete(query as CFDictionary)

    let attrs: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: WalletShortcutKeys.keychainAccount,
      kSecValueData as String: data,
      // Allows background Apple Pay NFC / Express Transit automations to read
      // the token even while the screen is locked after initial device unlock.
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let status = SecItemAdd(attrs as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw WalletShortcutException("Keychain save failed (OSStatus \(status)).")
    }
  }

  static func deleteToken() {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: WalletShortcutKeys.keychainService,
      kSecAttrAccount as String: WalletShortcutKeys.keychainAccount,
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

  static func maskHint(_ token: String) -> String {
    let clean = token.trimmingCharacters(in: .whitespacesAndNewlines)
    guard clean.count >= 8 else { return "••••" }
    return "••••\(clean.suffix(4))"
  }

  static func statusDictionary() -> [String: Any] {
    let defaults = UserDefaults.standard
    let webhookUrl = defaults.string(forKey: WalletShortcutKeys.webhookUrl) ?? ""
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
    ]
  }
}

/// Write-only Keychain credential bridge for `LogApplePayTapIntent` (`AppIntents`).
/// Never returns the raw `X-Ingest-Token` back to JavaScript.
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

      try WalletKeychainStore.saveToken(cleanToken)

      let defaults = UserDefaults.standard
      defaults.set(cleanUrl, forKey: WalletShortcutKeys.webhookUrl)
      defaults.set(cleanName, forKey: WalletShortcutKeys.memberName)
      defaults.set(ISO8601DateFormatter().string(from: Date()), forKey: WalletShortcutKeys.lastSavedAt)
      defaults.set(WalletKeychainStore.maskHint(cleanToken), forKey: WalletShortcutKeys.tokenHint)

      return WalletKeychainStore.statusDictionary()
    }

    AsyncFunction("clearCredentialsAsync") { () -> Bool in
      WalletKeychainStore.deleteToken()
      let defaults = UserDefaults.standard
      defaults.removeObject(forKey: WalletShortcutKeys.webhookUrl)
      defaults.removeObject(forKey: WalletShortcutKeys.memberName)
      defaults.removeObject(forKey: WalletShortcutKeys.lastSavedAt)
      defaults.removeObject(forKey: WalletShortcutKeys.tokenHint)
      return true
    }
  }
}
