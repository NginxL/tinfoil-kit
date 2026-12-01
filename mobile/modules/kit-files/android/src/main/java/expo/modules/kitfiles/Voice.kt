package expo.modules.kitfiles

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import expo.modules.kotlin.Promise
import java.util.Locale

// Speaking in the phone's own voice, one that needs no internet: directions' turns, and an answer read aloud. Other
// apps' sound is lowered while it speaks. Words said before are cut short.
class Voice(private val context: () -> Context?) {
  private var tts: TextToSpeech? = null
  private var ready = false
  private var waiting: (() -> Unit)? = null // the words to say once the phone's voice has started
  private val saying = HashMap<String, Promise>()
  private var count = 0
  private var audio: AudioManager? = null
  private val attributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()
  private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
    .setAudioAttributes(attributes)
    .build()

  // The words in the language's voice; true once they're said
  @Synchronized
  fun speak(text: String, language: String, promise: Promise) {
    cut()
    val id = "words-${++count}"
    saying[id] = promise
    if (ready) return say(text, language, id)
    waiting = { say(text, language, id) }
    if (tts != null) return
    val c = context() ?: return done(id, false)
    audio = c.getSystemService(AudioManager::class.java)
    tts = TextToSpeech(c) { status -> started(status == TextToSpeech.SUCCESS) }
  }

  @Synchronized
  fun stop() {
    tts?.stop()
    cut()
  }

  @Synchronized
  fun speaking() = ready && tts?.isSpeaking == true

  @Synchronized
  fun close() {
    cut()
    tts?.shutdown()
    tts = null
    ready = false
  }

  @Synchronized
  private fun started(ok: Boolean) {
    val t = tts ?: return
    if (!ok) { // no voice on the phone: these words aren't said, and the next try starts it again
      t.shutdown()
      tts = null
      waiting = null
      return cut()
    }
    t.setAudioAttributes(attributes)
    t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(id: String?) {}
      override fun onDone(id: String?) = done(id, true)
      override fun onStop(id: String?, interrupted: Boolean) = done(id, false)
      override fun onError(id: String?, errorCode: Int) = done(id, false)

      @Deprecated("Deprecated in Java")
      override fun onError(id: String?) = done(id, false)
    })
    ready = true
    waiting?.invoke()
    waiting = null
  }

  // In the phone's best voice for the language that needs no internet, one of its country first
  private fun say(text: String, language: String, id: String) {
    val t = tts ?: return done(id, false)
    val want = Locale.forLanguageTag(language)
    val voice = try {
      t.voices?.filter {
        it.locale.language == want.language && !it.isNetworkConnectionRequired &&
          TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features
      }?.maxByOrNull { (if (it.locale.country == want.country) 1000 else 0) + it.quality }
    } catch (e: Exception) {
      null
    } ?: return done(id, false)
    t.voice = voice
    audio?.requestAudioFocus(focus)
    if (t.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) done(id, false)
  }

  // Words cut short, by newer ones or stop: their promises say so
  private fun cut() {
    val was = saying.values.toList()
    saying.clear()
    was.forEach { it.resolve(false) }
    audio?.abandonAudioFocusRequest(focus)
  }

  @Synchronized
  private fun done(id: String?, said: Boolean) {
    saying.remove(id)?.resolve(said)
    if (saying.isEmpty()) audio?.abandonAudioFocusRequest(focus)
  }
}

// The phone's GPS while the person follows directions, which keeps coming with the screen off or another app open, for
// as long as they're on the way: a foreground service, which Android shows as a notification with the next turn, that
// opens the app, and End. It starts while the app is on screen, as Android requires, with the map's location
// permission; on Android 13 and later its notification shows once notifications are allowed, and it follows either way.
class Following :
  Service(),
  LocationListener {
  companion object {
    private const val CHANNEL = "directions"
    private const val NOTE = 7
    private const val END = "expo.modules.kitfiles.END"

    @Volatile var fixes: ((Map<String, Any?>) -> Unit)? = null
    @Volatile var ended: (() -> Unit)? = null
    @Volatile private var title = ""
    @Volatile private var text = ""
    @Volatile private var running = false

    // false without the location permission, or with the app off screen
    fun start(context: Context, title: String, text: String): Boolean {
      val allowed = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
      if (!allowed) return false
      this.title = title
      this.text = text
      return try {
        context.startForegroundService(Intent(context, Following::class.java))
        true
      } catch (e: Exception) {
        false
      }
    }

    // The notification's words, which say the next turn
    fun note(context: Context, title: String, text: String) {
      this.title = title
      this.text = text
      if (running) context.getSystemService(NotificationManager::class.java)?.notify(NOTE, notification(context))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, Following::class.java))
    }

    private fun notification(context: Context): Notification {
      context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
        NotificationChannel(CHANNEL, "Directions", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
      )
      val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?.let { PendingIntent.getActivity(context, 0, it, flags) }
      val end = PendingIntent.getService(context, 1, Intent(context, Following::class.java).setAction(END), flags)
      val icon = android.R.drawable.ic_menu_directions
      return Notification.Builder(context, CHANNEL)
        .setSmallIcon(icon)
        .setColor(0xFFD9531E.toInt())
        .setContentTitle(title)
        .setContentText(text)
        .setCategory(Notification.CATEGORY_NAVIGATION)
        .setVisibility(Notification.VISIBILITY_PUBLIC) // turns and street names, on the lock screen too
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(open)
        .addAction(Notification.Action.Builder(Icon.createWithResource(context, icon), "End", end).build())
        .apply {
          if (Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        .build()
    }
  }

  private var gpsAt = 0L // when the GPS last had a fix, on the phone's clock since it started

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == END) {
      ended?.invoke()
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTE, notification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
      } else {
        startForeground(NOTE, notification(this))
      }
    } catch (e: Exception) { // location no longer allowed
      stopSelf()
      return START_NOT_STICKY
    }
    if (!running) {
      running = true
      // The GPS, and the phone's rougher fix from its networks while the GPS has none, as MapLibre's map has them
      val where = getSystemService(LocationManager::class.java)
      for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
        try {
          if (provider !in where.allProviders) continue
          where.requestLocationUpdates(provider, 1000L, 0f, this, Looper.getMainLooper())
        } catch (e: Exception) { // not on this phone, or not allowed: no fixes from it
        }
      }
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    getSystemService(LocationManager::class.java)?.removeUpdates(this)
    super.onDestroy()
  }

  override fun onLocationChanged(l: Location) {
    val now = SystemClock.elapsedRealtime()
    if (l.provider == LocationManager.GPS_PROVIDER) {
      gpsAt = now
    } else if (gpsAt > 0 && now - gpsAt < 10_000) {
      return
    }
    fixes?.invoke(
      mapOf(
        "lon" to l.longitude,
        "lat" to l.latitude,
        "accuracy" to (if (l.hasAccuracy()) l.accuracy.toDouble() else -1.0),
        "heading" to (if (l.hasBearing()) l.bearing.toDouble() else -1.0),
        "speed" to (if (l.hasSpeed()) l.speed.toDouble() else -1.0),
      ),
    )
  }

  // Android before 11 has no defaults for these, and calls them
  @Deprecated("Deprecated in Java")
  override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

  override fun onProviderEnabled(provider: String) {}

  override fun onProviderDisabled(provider: String) {}
}
