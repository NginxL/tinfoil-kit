#!/usr/bin/env bash
# Type-checks the phone app's native Android code (modules/*/android) in about a minute, without an Android build: a
# few lines below stand in for the Expo types the code uses, for Google's LiteRT-LM and Play Billing as their sources
# and references describe them, which cloud machines can't download, and for the one class of zstd-jni the code uses. It only compiles, and leaves the
# files in Expo's module and view DSL (KitFilesModule.kt, BookView.kt, ScannerView.kt) to CI's build. Needs a JDK, and Gradle or the
# app's packages (React Native's Gradle downloads itself). The first run downloads the Kotlin compiler and, without the
# Android SDK, Robolectric's copy of Android's classes: up to 300 MB.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${TMPDIR:-/tmp}/tinfoilkit-check-android"
expo="$work/stubs/expo/modules/kotlin"
litertlm="$work/stubs/com/google/ai/edge/litertlm"
zstd="$work/stubs/com/github/luben/zstd"
billing="$work/stubs/com/android/billingclient/api"
rm -rf "$work/stubs" # none left over from libraries the app no longer uses
mkdir -p "$expo/exception" "$expo/records" "$litertlm" "$zstd" "$billing"

# Google's copy of Maven Central first: Maven Central itself often answers cloud machines with 429
repos='maven("https://maven-central.storage-download.googleapis.com/maven2"); mavenCentral()'
# Android's classes: from the Android SDK where there is one, as on GitHub's runners, else Robolectric's copy, which
# also has the ones Android hides from apps
jar="$(ls "${ANDROID_HOME:-/none}"/platforms/android-*/android.jar 2> /dev/null | sort -V | tail -1 || true)"
android='"org.robolectric:android-all:16-robolectric-13921718"'
if [ -n "$jar" ]; then android="files(\"$jar\")"; fi
cat > "$work/settings.gradle.kts" << EOF
pluginManagement { repositories { $repos; gradlePluginPortal() } }
rootProject.name = "check-android"
EOF
cat > "$work/build.gradle.kts" << EOF
plugins { kotlin("jvm") version "2.3.0" } // app.json's kotlinVersion
repositories { $repos }
dependencies { compileOnly($android); compileOnly("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0") }
sourceSets["main"].kotlin.setSrcDirs(listOf("stubs", "$here/modules"))
sourceSets["main"].kotlin.exclude("**/KitFilesModule.kt", "**/BookView.kt", "**/ScannerView.kt")
// Android's target, whatever JDK runs this: Java and Kotlin must agree, and this Kotlin can't target the newest JDKs
java { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) } }
EOF
cat > "$expo/Promise.kt" << 'EOF'
package expo.modules.kotlin
import expo.modules.kotlin.exception.CodedException
interface Promise {
  fun resolve(value: Any?)
  fun resolve() = resolve(null)
  fun resolve(result: Double) = resolve(result as Any?)
  fun resolve(result: String) = resolve(result as Any?)
  fun resolve(result: Collection<Any?>) = resolve(result as Any?)
  fun resolve(result: Map<String, Any?>) = resolve(result as Any?)
  fun reject(code: String?, message: String?, cause: Throwable?)
  fun reject(exception: CodedException) = reject(exception.code, exception.message, exception.cause)
}
EOF
cat > "$expo/exception/CodedException.kt" << 'EOF'
package expo.modules.kotlin.exception
open class CodedException(message: String?, cause: Throwable? = null) : Exception(message, cause) {
  open val code: String = "ERR_UNKNOWN"
  constructor(code: String?, message: String?, cause: Throwable?) : this(message, cause)
}
EOF
cat > "$expo/records/Record.kt" << 'EOF'
package expo.modules.kotlin.records
interface Record
annotation class Field(val key: String = "")
EOF
cat > "$litertlm/LiteRtLm.kt" << 'EOF'
package com.google.ai.edge.litertlm
sealed class Backend(val name: String) {
  data class CPU(val threadCount: Int? = null) : Backend("CPU")
  class GPU : Backend("GPU")
}
data class EngineConfig(val modelPath: String, val backend: Backend = Backend.CPU(), val maxNumTokens: Int? = null, val cacheDir: String? = null)
data class SamplerConfig(val topK: Int, val topP: Double, val temperature: Double, val seed: Int = 0)
data class ThinkingConfig(val enableThinking: Boolean = true, val thinkingTokenBudget: Int = -1)
data class ConversationConfig(val systemInstruction: Contents? = null, val samplerConfig: SamplerConfig? = null, val thinkingConfig: ThinkingConfig? = null)
class Contents private constructor(val text: String) {
  companion object { fun of(text: String) = Contents(text) }
}
class Message private constructor(val contents: Contents) {
  companion object { fun user(text: String) = Message(Contents.of(text)) }
}
interface MessageCallback {
  fun onMessage(message: Message)
  fun onDone()
  fun onError(throwable: Throwable)
}
class Conversation : AutoCloseable {
  fun sendMessageAsync(message: Message, callback: MessageCallback): Unit = throw NotImplementedError()
  fun cancelProcess(): Unit = throw NotImplementedError()
  override fun close() {}
}
class Engine(val engineConfig: EngineConfig) : AutoCloseable {
  fun initialize(): Unit = throw NotImplementedError()
  fun createConversation(conversationConfig: ConversationConfig = ConversationConfig()): Conversation = throw NotImplementedError()
  override fun close() {}
}
EOF
cat > "$zstd/ZstdInputStreamNoFinalizer.kt" << 'EOF'
package com.github.luben.zstd
open class ZstdInputStreamNoFinalizer(input: java.io.InputStream) : java.io.FilterInputStream(input)
EOF
cat > "$billing/Billing.kt" << 'EOF'
package com.android.billingclient.api
import android.app.Activity
import android.content.Context
class BillingResult(val responseCode: Int, val debugMessage: String)
abstract class BillingClient {
  annotation class BillingResponseCode { companion object { const val OK = 0; const val USER_CANCELED = 1; const val ITEM_ALREADY_OWNED = 7 } }
  annotation class ProductType { companion object { const val INAPP = "inapp"; const val SUBS = "subs" } }
  class Builder {
    fun setListener(listener: PurchasesUpdatedListener) = this
    fun enablePendingPurchases(params: PendingPurchasesParams) = this
    fun enableAutoServiceReconnection() = this
    fun build(): BillingClient = throw NotImplementedError()
  }
  abstract val isReady: Boolean
  abstract fun startConnection(listener: BillingClientStateListener)
  abstract fun endConnection()
  abstract fun queryProductDetailsAsync(params: QueryProductDetailsParams, listener: ProductDetailsResponseListener)
  abstract fun launchBillingFlow(activity: Activity, params: BillingFlowParams): BillingResult
  abstract fun consumeAsync(params: ConsumeParams, listener: ConsumeResponseListener)
  abstract fun acknowledgePurchase(params: AcknowledgePurchaseParams, listener: AcknowledgePurchaseResponseListener)
  abstract fun queryPurchasesAsync(params: QueryPurchasesParams, listener: PurchasesResponseListener)
  companion object { fun newBuilder(context: Context) = Builder() }
}
interface BillingClientStateListener {
  fun onBillingSetupFinished(result: BillingResult)
  fun onBillingServiceDisconnected()
}
interface PurchasesUpdatedListener { fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>?) }
fun interface ProductDetailsResponseListener { fun onProductDetailsResponse(result: BillingResult, found: QueryProductDetailsResult) }
fun interface ConsumeResponseListener { fun onConsumeResponse(result: BillingResult, token: String) }
fun interface AcknowledgePurchaseResponseListener { fun onAcknowledgePurchaseResponse(result: BillingResult) }
fun interface PurchasesResponseListener { fun onQueryPurchasesResponse(result: BillingResult, purchases: List<Purchase>) }
class Purchase(
  val purchaseState: Int,
  val purchaseToken: String,
  val products: List<String>,
  val isAcknowledged: Boolean,
  val purchaseTime: Long,
  val originalJson: String,
  val signature: String,
  val isAutoRenewing: Boolean,
) {
  annotation class PurchaseState { companion object { const val PURCHASED = 1; const val PENDING = 2 } }
}
class ProductDetails(
  val productId: String,
  val oneTimePurchaseOfferDetails: OneTimePurchaseOfferDetails?,
  val subscriptionOfferDetails: List<SubscriptionOfferDetails>?,
) {
  class OneTimePurchaseOfferDetails(val formattedPrice: String, val offerToken: String)
  class SubscriptionOfferDetails(val offerId: String?, val offerToken: String, val pricingPhases: PricingPhases)
  class PricingPhases(val pricingPhaseList: List<PricingPhase>)
  class PricingPhase(val formattedPrice: String, val billingPeriod: String)
}
class QueryProductDetailsResult(val productDetailsList: List<ProductDetails>)
class QueryProductDetailsParams {
  class Product {
    class Builder { fun setProductId(id: String) = this; fun setProductType(type: String) = this; fun build() = Product() }
    companion object { fun newBuilder() = Builder() }
  }
  class Builder { fun setProductList(list: List<Product>) = this; fun build() = QueryProductDetailsParams() }
  companion object { fun newBuilder() = Builder() }
}
class BillingFlowParams {
  class ProductDetailsParams {
    class Builder { fun setProductDetails(d: ProductDetails) = this; fun setOfferToken(token: String) = this; fun build() = ProductDetailsParams() }
    companion object { fun newBuilder() = Builder() }
  }
  class SubscriptionUpdateParams {
    class Builder { fun setOldPurchaseToken(token: String) = this; fun build() = SubscriptionUpdateParams() }
    companion object { fun newBuilder() = Builder() }
  }
  class Builder {
    fun setProductDetailsParamsList(list: List<ProductDetailsParams>) = this
    fun setSubscriptionUpdateParams(params: SubscriptionUpdateParams) = this
    fun build() = BillingFlowParams()
  }
  companion object { fun newBuilder() = Builder() }
}
class PendingPurchasesParams {
  class Builder { fun enableOneTimeProducts() = this; fun build() = PendingPurchasesParams() }
  companion object { fun newBuilder() = Builder() }
}
class QueryPurchasesParams {
  class Builder { fun setProductType(type: String) = this; fun build() = QueryPurchasesParams() }
  companion object { fun newBuilder() = Builder() }
}
class ConsumeParams {
  class Builder { fun setPurchaseToken(token: String) = this; fun build() = ConsumeParams() }
  companion object { fun newBuilder() = Builder() }
}
class AcknowledgePurchaseParams {
  class Builder { fun setPurchaseToken(token: String) = this; fun build() = AcknowledgePurchaseParams() }
  companion object { fun newBuilder() = Builder() }
}
EOF
gradle=gradle
command -v gradle > /dev/null || gradle="$here/node_modules/@react-native/gradle-plugin/gradlew"
cd "$work"
status=0
"$gradle" -q --no-daemon compileKotlin > out.log 2>&1 || status=$?
grep -v "^Picked up\|is deprecated\. Deprecated in Java" out.log || true # the JDK's own deprecations, not Android's
[ "$status" -eq 0 ] && echo "The Android code type-checks"
exit "$status"
