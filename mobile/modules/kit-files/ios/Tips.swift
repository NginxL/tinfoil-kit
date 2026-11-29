import ExpoModulesCore
import StoreKit
import UIKit

// Tips through the App Store: consumable products that unlock nothing, so there's nothing to restore or check later.
// A tip that goes through outside the purchase sheet (one a parent approves, or a payment that needed fixing) arrives
// as a transaction update, and finishing it is all there is to do.
final class Tips: @unchecked Sendable {
  static let shared = Tips()
  private var updates: Task<Void, Never>?

  func settle() {
    guard updates == nil else { return }
    updates = Task.detached(priority: .utility) {
      for await update in Transaction.updates {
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

  // A tip, through the App Store's own sheet: "done", "pending" (waiting for someone's approval) or "cancelled"
  func tip(_ id: String) async throws -> String {
    guard let product = try? await Product.products(for: [id]).first else {
      throw Exception(name: "TipUnavailable", description: "The App Store has no such tip", code: "ERR_TIP_UNAVAILABLE")
    }
    do {
      switch try await purchase(product) {
      case .success(let result):
        // A tip unlocks nothing, so one the App Store didn't sign is finished all the same
        await result.unsafePayloadValue.finish()
        return "done"
      case .pending:
        return "pending"
      case .userCancelled:
        return "cancelled"
      @unknown default:
        return "cancelled"
      }
    } catch {
      throw Exception(name: "TipFailed", description: error.localizedDescription, code: "ERR_TIP_FAILED")
    }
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
