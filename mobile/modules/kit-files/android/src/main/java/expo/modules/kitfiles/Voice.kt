package expo.modules.kitfiles

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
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
