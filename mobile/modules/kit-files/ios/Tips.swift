import CryptoKit
import ExpoModulesCore
import StoreKit
import UIKit

// Tips through the App Store. The tips given once are consumables that unlock nothing, so there's nothing to restore or
// check later. The yearly ones are auto-renewable subscriptions, all in one subscription group, so an Apple Account
// gives one at a time and buying another amount changes it; the App Store renews and cancels them, and the phone only
// asks which one is given. The founding backer's tier is a non-consumable, which the App Store keeps for the person's
// Apple Account, so the phone finds it again after a reinstall; its receipt, the JWS Apple signs, proves the purchase
// to whoever reads the backer's card, offline, against Apple's root certificate. A purchase that goes through outside
// the sheet (one a parent approves, a payment that needed fixing, or a yearly tip renewing) arrives as a transaction
// update, and finishing it is all there is to do. It says StoreKit.Transaction because another module in the app
// has a Transaction of its own.
final class Tips: @unchecked Sendable {
  static let shared = Tips()
  private var updates: Task<Void, Never>?

  func settle() {
    guard updates == nil else { return }
    updates = Task.detached(priority: .utility) {
      for await update in StoreKit.Transaction.updates {
        await update.unsafePayloadValue.finish()
      }
    }
  }

  // Each product's price as the App Store shows it, in the person's own currency
  func prices(_ ids: [String]) async throws -> [[String: String]] {
    do {
      return try await Product.products(for: ids).map { ["id": $0.id, "price": $0.displayPrice] }
    } catch {
      throw Exception(name: "TipUnavailable", description: error.localizedDescription, code: "ERR_TIP_UNAVAILABLE")
    }
  }

  func tip(_ id: String) async throws -> String {
    try await buy(id)["state"] ?? "cancelled"
  }

  // The founding backer's purchase: its state and, once it's done, what proves it
  func back(_ id: String) async throws -> [String: String] {
    try await buy(id)
  }

  // The founding backer's purchase this Apple Account owns, if any. To restore, the App Store is asked first, which
  // can ask the person to sign in; whatever it answers, the phone's own record of what's owned is read after.
  func backed(_ ids: [String], restore: Bool) async -> [String: String] {
    if restore { try? await AppStore.sync() }
    for await owned in StoreKit.Transaction.currentEntitlements {
      let t = owned.unsafePayloadValue
      if ids.contains(t.productID) && t.revocationDate == nil { return proof(owned) }
    }
    return [:]
  }

  // The yearly tip this Apple Account gives, if any, of these products, and whether it renews: it doesn't once it's
  // cancelled, until its year is up. What renews is the subscription group's, so the product's own status says.
  func yearly(_ ids: [String]) async -> [String: String] {
    for await owned in StoreKit.Transaction.currentEntitlements {
      let t = owned.unsafePayloadValue
      guard ids.contains(t.productID), t.revocationDate == nil else { continue }
      let statuses = (try? await Product.products(for: [t.productID]).first?.subscription?.status) ?? []
      let mine = statuses.first { $0.transaction.unsafePayloadValue.originalID == t.originalID }
      let renews = mine?.renewalInfo.unsafePayloadValue.willAutoRenew ?? true
      return ["product": t.productID, "renews": renews ? "yes" : "no"]
    }
    return [:]
  }

  // A purchase through the App Store's own sheet: "done", "pending" (waiting for someone's approval) or "cancelled",
  // with the proof once it's done. A tip unlocks nothing, so one the App Store didn't sign is finished all the same;
  // a backer's receipt says whether Apple signed it, and whoever reads the card checks.
  private func buy(_ id: String) async throws -> [String: String] {
    guard let product = try? await Product.products(for: [id]).first else {
      throw Exception(
        name: "TipUnavailable", description: "The App Store has no such product", code: "ERR_TIP_UNAVAILABLE")
    }
    do {
      switch try await purchase(product) {
      case .success(let result):
        await result.unsafePayloadValue.finish()
        return proof(result).merging(["state": "done"]) { $1 }
      case .pending:
        return ["state": "pending"]
      case .userCancelled:
        return ["state": "cancelled"]
      @unknown default:
        return ["state": "cancelled"]
      }
    } catch {
      throw Exception(name: "TipFailed", description: error.localizedDescription, code: "ERR_TIP_FAILED")
    }
  }

  // The receipt, and the key that finds the backer's spot among the Supporters: the first 16 hex digits of the SHA-256
  // of the purchase's original transaction ID, the same for every copy of the purchase
  private func proof(_ result: VerificationResult<StoreKit.Transaction>) -> [String: String] {
    let t = result.unsafePayloadValue
    let key = SHA256.hash(data: Data(String(t.originalID).utf8)).map { String(format: "%02x", $0) }.joined()
    return [
      "product": t.productID,
      "date": String(Int64(t.purchaseDate.timeIntervalSince1970 * 1000)),
      "key": String(key.prefix(16)),
      "receipt": result.jwsRepresentation,
      "store": "apple",
    ]
  }

  // From iOS 17 the sheet goes over the app's own window; before, the App Store finds it
  private func purchase(_ product: Product) async throws -> Product.PurchaseResult {
    if #available(iOS 17.0, *), let scene = await foreground() {
      return try await product.purchase(confirmIn: scene)
    }
    return try await product.purchase()
  }

  @MainActor private func foreground() -> UIScene? {
    UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive }
  }
}
