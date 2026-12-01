package expo.modules.kitfiles

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.WebStorage
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.SecureRandom
import kotlin.concurrent.thread

class KitFilesModule : Module() {
  private val downloads = Downloads { appContext.reactContext }
  private val ai = AI { appContext.reactContext }
  private val tips = Tips { appContext.reactContext }
  private val voice = Voice { appContext.reactContext }
  private val dictation = Dictation({ appContext.reactContext }) { words, error ->
    sendEvent("onDictation", mapOf("words" to words, "error" to error))
  }
  private var watching: ConnectivityManager.NetworkCallback? = null

  private fun connectivity() = appContext.reactContext?.getSystemService(ConnectivityManager::class.java)

  private fun books() = Books.get(appContext.reactContext ?: throw IllegalStateException("The app isn't running"))

  override fun definition() = ModuleDefinition {
    Name("KitFiles")

    // A file, or part of one, into a file, while the app is open: see Downloads.kt
    AsyncFunction("download") { o: DownloadOptions, promise: Promise ->
      downloads.start(o, promise)
    }

    AsyncFunction("look") { o: DownloadOptions, promise: Promise ->
      downloads.look(o, promise)
    }

    Function("stopDownloads") {
      downloads.stop()
    }

    // Whether the phone's connection costs money, as the downloads see it: mobile data, or a phone's hotspot, which
    // expo-network calls Wi-Fi. Books wait it out unless the person allows mobile data, and Library says so.
    Events("onMetered", "onAIText", "onDictation", "onFix", "onFollowEnd")

    OnStartObserving("onMetered") {
      val cm = connectivity() ?: return@OnStartObserving
      if (watching != null) return@OnStartObserving
      val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
          sendEvent(
            "onMetered",
            mapOf("metered" to !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)),
          )
        }
      }
      cm.registerDefaultNetworkCallback(callback) // it answers at once for the network there is
      watching = callback
    }

    OnStopObserving("onMetered") {
      watching?.let { connectivity()?.unregisterNetworkCallback(it) }
      watching = null
    }

    // Books download with the app closed, and are checked and filed in the library as they land: see Books.kt
    // Made here: outside the app's private folders, Expo's file system writes only where something already is
    Function("libraryPath") {
      books().library.apply { mkdirs() }.path
    }

    AsyncFunction("startBook") { o: BookOptions ->
      books().start(o)
    }

    Function("stopBook") { id: String ->
      books().stop(id)
    }

    Function("forgetBook") { id: String ->
      books().forget(id)
    }

    AsyncFunction("books") {
      books().list()
    }

    // A book from a file, such as one sent with Quick Share: see Adding in Books.kt
    AsyncFunction("addBook") { from: String, to: String, promise: Promise ->
      val context = appContext.reactContext ?: throw IllegalStateException("The app isn't running")
      thread(name = "adding") {
        try {
          promise.resolve(Adding.add(context, from, File(to)))
        } catch (e: Failure) {
          promise.reject(e)
        } catch (e: Exception) { // such as a file Android no longer lets the app read
          promise.reject(Failure("ERR_FILE", e.message ?: e.toString()))
        }
      }
    }

    Function("adding") {
      mapOf("done" to Adding.done.toDouble(), "total" to Adding.total.toDouble())
    }

    Function("moveBook") { from: String, to: String ->
      Adding.move(from, to)
    }

    // A cluster of a book's pages, decompressed: see Clusters in Books.kt
    Function("unzstd") { path: String, offset: Double, length: Double ->
      Clusters.unzstd(path, offset, length)
    }

    // An answer or directions on paper, on the phone's own print screen (Printer in BookView.kt)
    AsyncFunction("print") { html: String, name: String ->
      appContext.currentActivity?.let { Printer.show(it, html, name) }
    }.runOnQueue(Queues.MAIN)

    // An answer, copied: plain text on the phone's clipboard, which Android 13 and later say they have
    Function("copy") { text: String ->
      val context = appContext.reactContext ?: return@Function
      context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Tinfoil Kit", text))
    }

    // What books' pages stored (BookView keeps it), gone, for Wipe all data
    AsyncFunction("forgetPages") { promise: Promise ->
      WebStorage.getInstance().deleteAllData()
      CookieManager.getInstance().removeAllCookies { promise.resolve(null) }
    }.runOnQueue(Queues.MAIN)

    // Directions and address search, from the region's road data: see Roads.kt
    AsyncFunction("roadsBuild") { pbf: String, dir: String, promise: Promise ->
      Roads.build(pbf, dir, promise)
    }

    Function("roadsBuilding") {
      Roads.progress()
    }

    Function("stopRoads") {
      Roads.stop()
    }

    AsyncFunction("closeRoads") { promise: Promise ->
      Roads.close(promise)
    }

    AsyncFunction("roadsRoute") { file: String, points: List<Double>, mode: String, heading: Double, promise: Promise ->
      Roads.route(file, points, mode, heading, promise)
    }

    AsyncFunction("roadsSearch") { file: String, words: String, lat: Double, lon: Double, limit: Int, p: Promise ->
      Roads.search(file, words, lat, lon, limit, p)
    }

    AsyncFunction("roadsNearest") { file: String, kind: String, lat: Double, lon: Double, limit: Int, p: Promise ->
      Roads.nearest(file, kind, lat, lon, limit, p)
    }

    // Speaking in the phone's own voice: see Voice.kt
    AsyncFunction("speak") { text: String, language: String, promise: Promise ->
      voice.speak(text, language, promise)
    }

    Function("stopSpeaking") {
      voice.stop()
    }

    Function("isSpeaking") {
      voice.speaking()
    }

    // The phone's GPS while following directions, the screen on or off, with the next turn in a notification: see
    // Following in Voice.kt. onFollowEnd: End, tapped in the notification.
    AsyncFunction("follow") { _: String, title: String, text: String ->
      val context = appContext.reactContext ?: return@AsyncFunction false
      Following.fixes = { sendEvent("onFix", it) }
      Following.ended = { sendEvent("onFollowEnd") }
      Following.start(context, title, text)
    }

    Function("followNote") { title: String, text: String ->
      val context = appContext.reactContext ?: return@Function
      Following.note(context, title, text)
    }

    Function("stopFollowing") {
      Following.fixes = null
      Following.ended = null
      appContext.reactContext?.let { Following.stop(it) } // with no arguments, Expo takes () -> Any?: no bare return
    }

    // Talk to type, on the phone alone: see Dictation.kt. onDictation sends all the words so far as they come, and an
    // error code with them if it stops by itself.
    AsyncFunction("dictationState") { promise: Promise ->
      dictation.state(promise)
    }

    AsyncFunction("dictationDownload") {
      dictation.download()
    }

    // The microphone: the first time, Android asks the person
    AsyncFunction("micAccess") { promise: Promise ->
      val permissions = appContext.permissions ?: return@AsyncFunction promise.resolve(false)
      permissions.askForPermissions(
        { result -> promise.resolve(result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED) },
        Manifest.permission.RECORD_AUDIO,
      )
    }

    AsyncFunction("dictationStart") { promise: Promise ->
      dictation.start(promise)
    }

    AsyncFunction("dictationStop") { promise: Promise ->
      dictation.stop(promise)
    }

    AsyncFunction("dictationCancel") {
      dictation.cancel()
    }

    // The kits shared on this Wi-Fi, and phones shared like one: see Home.kt
    AsyncFunction("findKits") { seconds: Double, promise: Promise ->
      val context = appContext.reactContext ?: return@AsyncFunction promise.resolve(emptyList<Any>())
      KitFinder(context).find(seconds) { promise.resolve(it) }
    }

    // A request to a kit at home over TLS, held to the kit's key: see KitTLS in Home.kt
    AsyncFunction("kitRequest") { o: KitRequestOptions, promise: Promise ->
      val context = appContext.reactContext ?: throw IllegalStateException("The app isn't running")
      thread(name = "kit") {
        try {
          promise.resolve(KitTLS.request(context, o))
        } catch (e: Failure) {
          promise.reject(e)
        } catch (e: Exception) {
          promise.reject(Failure("ERR_REQUEST", e.message ?: e.toString()))
        }
      }
    }

    // The camera, for a kit's QR code: see ScannerView.kt. The first time, Android asks the person
    AsyncFunction("cameraAccess") { promise: Promise ->
      val permissions = appContext.permissions ?: return@AsyncFunction promise.resolve(false)
      permissions.askForPermissions(
        { result -> promise.resolve(result[Manifest.permission.CAMERA]?.status == PermissionsStatus.GRANTED) },
        Manifest.permission.CAMERA,
      )
    }

    // This phone shared like a kit at home, for another phone to copy from: see Home.kt
    AsyncFunction("startSharing") { o: ShareOptions ->
      Sharing.start(appContext.reactContext ?: throw IllegalStateException("The app isn't running"), o)
    }

    Function("stopSharing") {
      Sharing.stop()
    }

    Function("sharing") {
      Sharing.state(appContext.reactContext ?: throw IllegalStateException("The app isn't running"))
    }

    // What other phones see this one as: the name the person gave it in Settings (About phone), else its model, which
    // on many phones is a code like SM-S918B
    Function("phoneName") {
      val resolver = appContext.reactContext?.contentResolver
      val given = resolver?.let { Settings.Global.getString(it, Settings.Global.DEVICE_NAME) }?.trim()
      if (given.isNullOrEmpty()) Build.MODEL else given
    }

    // The code another phone types: 8 digits from the system's secure random numbers
    Function("newCode") {
      val random = SecureRandom()
      (1..8).joinToString("") { random.nextInt(10).toString() }
    }

    // Ask's AI, Google's open Gemma, run on the phone: see AI.kt. Whether this phone can run it
    Function("aiFits") {
      ai.fits()
    }

    // Its answer as it's written, from the model's file, each time all of it so far, as onAIText with the app's id for it
    AsyncFunction("aiStream") Coroutine { id: String, instructions: String, prompt: String, model: String ->
      ai.stream(id, model, instructions, prompt) { text -> sendEvent("onAIText", mapOf("id" to id, "text" to text)) }
    }

    Function("aiStop") { id: String ->
      ai.stop(id)
    }

    // Lets the model's file go, before it's deleted
    Function("aiRelease") {
      ai.release()
    }

    // Tips through Google Play: see Tips.kt
    AsyncFunction("settleTips") Coroutine { ->
      tips.settle()
    }

    AsyncFunction("tipPrices") Coroutine { ids: List<String> ->
      tips.prices(ids)
    }

    AsyncFunction("tip") Coroutine { id: String ->
      tips.tip(id, appContext.currentActivity)
    }

    AsyncFunction("back") Coroutine { id: String ->
      tips.back(id, appContext.currentActivity)
    }

    // Google Play keeps what's owned up to date by itself, so there's nothing to restore first
    AsyncFunction("backed") Coroutine { ids: List<String>, _: Boolean ->
      tips.backed(ids)
    }

    AsyncFunction("yearly") Coroutine { ids: List<String> ->
      tips.yearly(ids)
    }

    OnDestroy {
      ai.close()
      tips.close()
      voice.close()
      dictation.cancel()
      appContext.reactContext?.let { Following.stop(it) }
    }

    // A view's functions run on the main thread
    View(BookView::class) {
      Events("onAsk", "onPage", "onLeave", "onOpen")

      Prop("start") { view: BookView, address: String ->
        view.start(address)
      }

      AsyncFunction("load") { view: BookView, address: String ->
        view.load(address)
      }

      AsyncFunction("back") { view: BookView ->
        view.back()
      }

      AsyncFunction("forward") { view: BookView ->
        view.forward()
      }

      AsyncFunction("print") { view: BookView ->
        view.printPage()
      }

      // The web view's own threads wait for these
      AsyncFunction("respond") { view: BookView, id: Int, status: Int, mime: String, body: ByteArray ->
        view.respond(id, status, mime, body)
      }

      AsyncFunction(
        "respondFile",
      ) { view: BookView, id: Int, status: Int, mime: String, path: String, offset: Double, length: Double ->
        view.respondFile(id, status, mime, path, offset.toLong(), length.toLong())
      }

      OnViewDestroys { view: BookView ->
        view.destroy()
      }
    }

    View(ScannerView::class) {
      Events("onScan")
    }
  }
}
