package expo.modules.kitfiles

import android.app.Activity
import android.content.Context
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import java.security.MessageDigest
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONObject
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// Tips through Google Play. Google refunds a purchase the app hasn't consumed or acknowledged within three days. The
// tips unlock nothing, and nobody can buy the same product again until it's consumed, so each is consumed as soon as it
// goes through. The founding backer's tier (products named backer.*) is acknowledged and never consumed, so Google
// keeps it for the person's account and the phone finds it again after a reinstall; its purchase JSON and Google's
// signature prove it to whoever reads the backer's card, offline, against the app's public key in Play Console.
// Purchases left over (a pending payment that went through with the app closed) are settled when the app starts.
class Tips(private val context: () -> Context?) : PurchasesUpdatedListener {
  private var client: BillingClient? = null
  private var waiting: CompletableDeferred<Pair<String, Purchase?>>? = null

  @Synchronized
  private fun billing(): BillingClient = client ?: BillingClient
    .newBuilder(context() ?: throw Failure("ERR_TIP_UNAVAILABLE", "The app isn't running"))
    .setListener(this)
    .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
    .enableAutoServiceReconnection()
    .build()
    .also { client = it }

  private fun refused(r: BillingResult, code: String) =
    Failure(code, r.debugMessage.ifEmpty { "Google Play said ${r.responseCode}" })

  // Connected to Google Play, or ERR_TIP_UNAVAILABLE: no Play Store, or one that's signed out or blocked
  private suspend fun ready(): BillingClient {
    val c = billing()
    if (c.isReady) return c
    val result = suspendCancellableCoroutine { cont ->
      c.startConnection(object : BillingClientStateListener {
        override fun onBillingSetupFinished(result: BillingResult) {
          if (cont.isActive) cont.resume(result)
        }

        override fun onBillingServiceDisconnected() {} // it connects again by itself when next asked
      })
    }
    if (result.responseCode != BillingResponseCode.OK) throw refused(result, "ERR_TIP_UNAVAILABLE")
    return c
  }

  private suspend fun details(ids: List<String>): List<ProductDetails> {
    val c = ready()
    val products = ids.map {
      QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(BillingClient.ProductType.INAPP).build()
    }
    val params = QueryProductDetailsParams.newBuilder().setProductList(products).build()
    return suspendCancellableCoroutine { cont ->
      c.queryProductDetailsAsync(params) { result, found ->
        if (!cont.isActive) return@queryProductDetailsAsync
        if (result.responseCode == BillingResponseCode.OK) cont.resume(found.productDetailsList)
        else cont.resumeWithException(refused(result, "ERR_TIP_UNAVAILABLE"))
      }
    }
  }

  // Each product's price as Google Play shows it, in the person's own currency
  suspend fun prices(ids: List<String>): List<Map<String, String>> = details(ids).mapNotNull { d ->
    d.oneTimePurchaseOfferDetails?.let { mapOf("id" to d.productId, "price" to it.formattedPrice) }
  }

  // A tip: "done", "pending" (a payment that goes through later) or "cancelled"
  suspend fun tip(id: String, activity: Activity?): String = buy(id, activity).first

  // The founding backer's purchase: its state and, once it's done, what proves it
  suspend fun back(id: String, activity: Activity?): Map<String, String> {
    val (state, bought) = buy(id, activity)
    return bought?.let(::proof).orEmpty() + ("state" to state)
  }

  // The founding backer's purchase this Google account owns, if any
  suspend fun backed(ids: List<String>): Map<String, String> = owned(ids)?.let { settle(it); proof(it) }.orEmpty()

  // A purchase through Google Play's own sheet, with the purchase once it's paid for
  private suspend fun buy(id: String, activity: Activity?, again: Boolean = true): Pair<String, Purchase?> {
    val product = details(listOf(id)).firstOrNull() ?: throw Failure("ERR_TIP_UNAVAILABLE", "Google Play has no such product")
    val on = activity ?: throw Failure("ERR_TIP_FAILED", "The app isn't on screen")
    val item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
    product.oneTimePurchaseOfferDetails?.offerToken?.let { item.setOfferToken(it) }
    val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(item.build())).build()
    val done = CompletableDeferred<Pair<String, Purchase?>>()
    waiting?.cancel()
    waiting = done
    val started = withContext(Dispatchers.Main) { ready().launchBillingFlow(on, flow) }
    if (started.responseCode == BillingResponseCode.OK) return done.await()
    waiting = null
    if (started.responseCode == BillingResponseCode.USER_CANCELED) return "cancelled" to null
    if (started.responseCode != BillingResponseCode.ITEM_ALREADY_OWNED) throw refused(started, "ERR_TIP_FAILED")
    // A backer's purchase is theirs already. The last tip of this amount isn't consumed yet: consumed now, and asked once more.
    if (id.startsWith(BACKER)) owned(listOf(id))?.let { return "done" to it }
    if (!again) throw refused(started, "ERR_TIP_FAILED")
    settle()
    return buy(id, activity, false)
  }

  override fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>?) {
    val done = waiting
    waiting = null
    when (result.responseCode) {
      BillingResponseCode.OK -> {
        val list = purchases.orEmpty()
        list.forEach(::settle)
        val bought = list.firstOrNull { it.purchaseState == Purchase.PurchaseState.PURCHASED }
        done?.complete(if (bought != null) "done" to bought else "pending" to null)
      }
      BillingResponseCode.USER_CANCELED -> done?.complete("cancelled" to null)
      else -> done?.completeExceptionally(refused(result, "ERR_TIP_FAILED"))
    }
  }

  // Once it's paid for: a tip consumed, a backer's purchase acknowledged
  private fun settle(p: Purchase) {
    if (p.purchaseState != Purchase.PurchaseState.PURCHASED) return
    val c = client ?: return
    if (p.products.none { it.startsWith(BACKER) }) {
      c.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) { _, _ -> }
    } else if (!p.isAcknowledged) {
      c.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) { _ -> }
    }
  }

  private suspend fun purchases(): List<Purchase> {
    val c = ready()
    val params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()
    return suspendCancellableCoroutine { cont ->
      c.queryPurchasesAsync(params) { _, list -> if (cont.isActive) cont.resume(list) }
    }
  }

  private suspend fun owned(ids: List<String>): Purchase? = purchases().firstOrNull { p ->
    p.purchaseState == Purchase.PurchaseState.PURCHASED && p.products.any { it in ids }
  }

  // Purchases that went through while the app was closed
  suspend fun settle() = purchases().forEach(::settle)

  // The receipt, and the key that finds the backer's spot among the Supporters: the first 16 hex digits of the SHA-256
  // of the purchase token, the same for every copy of the purchase
  private fun proof(p: Purchase): Map<String, String> {
    val key = MessageDigest.getInstance("SHA-256").digest(p.purchaseToken.toByteArray()).joinToString("") { "%02x".format(it) }
    return mapOf(
      "product" to p.products.first(),
      "date" to p.purchaseTime.toString(),
      "key" to key.take(16),
      "receipt" to JSONObject().put("json", p.originalJson).put("signature", p.signature).toString(),
      "store" to "google",
    )
  }

  fun close() {
    client?.endConnection()
    client = null
  }

  private companion object {
    const val BACKER = "backer."
  }
}
