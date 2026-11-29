package expo.modules.kitfiles

import android.app.Activity
import android.content.Context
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
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// Tips through Google Play: one-time products that unlock nothing. Google refunds a purchase the app hasn't consumed
// within three days, and nobody can buy the same product again until it's consumed, so each tip is consumed as soon as
// it goes through, and any left over (a pending payment that went through with the app closed) when the app starts.
class Tips(private val context: () -> Context?) : PurchasesUpdatedListener {
  private var client: BillingClient? = null
  private var waiting: CompletableDeferred<String>? = null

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

  // A tip, through Google Play's own sheet: "done", "pending" (a payment that goes through later) or "cancelled"
  suspend fun tip(id: String, activity: Activity?, again: Boolean = true): String {
    val product = details(listOf(id)).firstOrNull() ?: throw Failure("ERR_TIP_UNAVAILABLE", "Google Play has no such tip")
    val on = activity ?: throw Failure("ERR_TIP_FAILED", "The app isn't on screen")
    val item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
    product.oneTimePurchaseOfferDetails?.offerToken?.let { item.setOfferToken(it) }
    val flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(item.build())).build()
    val done = CompletableDeferred<String>()
    waiting?.cancel()
    waiting = done
    val started = withContext(Dispatchers.Main) { ready().launchBillingFlow(on, flow) }
    if (started.responseCode == BillingResponseCode.OK) return done.await()
    waiting = null
    return when (started.responseCode) {
      BillingResponseCode.USER_CANCELED -> "cancelled"
      // The last tip of this amount isn't consumed yet: consumed now, and asked once more
      BillingResponseCode.ITEM_ALREADY_OWNED -> if (again) settle().let { tip(id, activity, false) } else throw refused(started, "ERR_TIP_FAILED")
      else -> throw refused(started, "ERR_TIP_FAILED")
    }
  }

  override fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>?) {
    val done = waiting
    waiting = null
    when (result.responseCode) {
      BillingResponseCode.OK -> {
        val list = purchases.orEmpty()
        list.forEach(::consume)
        done?.complete(if (list.any { it.purchaseState == Purchase.PurchaseState.PURCHASED }) "done" else "pending")
      }
      BillingResponseCode.USER_CANCELED -> done?.complete("cancelled")
      else -> done?.completeExceptionally(refused(result, "ERR_TIP_FAILED"))
    }
  }

  private fun consume(p: Purchase) {
    if (p.purchaseState != Purchase.PurchaseState.PURCHASED) return
    client?.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) { _, _ -> }
  }

  // Tips that went through while the app was closed, consumed
  suspend fun settle() {
    val c = ready()
    val params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build()
    val owned = suspendCancellableCoroutine { cont ->
      c.queryPurchasesAsync(params) { _, list -> if (cont.isActive) cont.resume(list) }
    }
    owned.forEach(::consume)
  }

  fun close() {
    client?.endConnection()
    client = null
  }
}
