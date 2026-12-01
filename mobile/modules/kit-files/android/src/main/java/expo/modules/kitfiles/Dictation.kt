package expo.modules.kitfiles

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.kotlin.Promise
import java.util.Locale

// Talk to type, on the phone alone: Android's on-device speech recognizer (Android 12 and later), never the default
// one, which may send what's said to Google. The words so far go to the app as they come (onWords, with an error code
// if it stops by itself), and stop() gives all of them. The recognizer ends at each pause, so it starts again until
// the person stops. Everything here runs on the main thread, as SpeechRecognizer needs.
class Dictation(private val context: () -> Context?, private val onWords: (String, String?) -> Unit) {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var language = Locale.getDefault().toLanguageTag() // the recognizer's nearest to the phone's
  private var sure = "" // the words of the parts that have ended
  private var stopping: Promise? = null
  private var retries = 0

  // "ready", "download" (Google downloads the language once asked), "downloading", or "none": Android 11 or older, or
  // no on-device recognizer for the phone's language. Before Android 13 it can't tell, so "ready", and starting finds
  // out.
  fun state(promise: Promise) {
    main.post {
      val c = context()
      if (c == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
        !SpeechRecognizer.isOnDeviceRecognitionAvailable(c)
      ) {
        return@post promise.resolve("none")
      }
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@post promise.resolve("ready")
      val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(c)
      var answered = false
      fun answer(state: String) {
        if (answered) return
        answered = true
        r.destroy()
        promise.resolve(state)
      }
      r.checkRecognitionSupport(
        intent(),
        c.mainExecutor,
        object : RecognitionSupportCallback {
          override fun onSupportResult(support: RecognitionSupport) {
            val installed = nearest(support.installedOnDeviceLanguages)
            val supported = nearest(support.supportedOnDeviceLanguages)
            when {
              installed != null -> language = installed
              supported != null -> language = supported
            }
            answer(
              when {
                installed != null -> "ready"
                nearest(support.pendingOnDeviceLanguages) != null -> "downloading"
                supported != null -> "download"
                else -> "none"
              },
            )
          }

          override fun onError(error: Int) = answer("ready") // it can't say: starting finds out
        },
      )
      main.postDelayed({ answer("ready") }, 3000) // nor if it doesn't answer
    }
  }

  // Asks Android for the phone's language, which it downloads by itself, saying so in a notification
  fun download() {
    main.post {
      val c = context() ?: return@post
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@post
      val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(c)
      r.triggerModelDownload(intent())
      main.postDelayed({ r.destroy() }, 10_000) // once the request has reached the recognizer
    }
  }

  fun start(promise: Promise) {
    main.post {
      val c = context()
      if (c == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
        !SpeechRecognizer.isOnDeviceRecognitionAvailable(c)
      ) {
        return@post promise.reject(Failure("ERR_DICTATION_NONE", "No talking to type on this phone"))
      }
      reset()
      recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(c).apply { setRecognitionListener(listener) }
      listen()
      promise.resolve(null)
    }
  }

  // Stops listening, and gives all the words once the last of what was said is written
  fun stop(promise: Promise) {
    main.post {
      val r = recognizer ?: return@post promise.resolve(sure)
      stopping?.resolve(sure)
      stopping = promise
      r.stopListening() // its last words come to onResults, or an error
      main.postDelayed({ if (stopping === promise) finish() }, 3000) // in case nothing comes
    }
  }

  // Stops at once, keeping nothing
  fun cancel() {
    main.post { reset() }
  }

  private fun listen() {
    recognizer?.startListening(intent())
  }

  private fun reset() {
    stopping?.resolve(sure)
    stopping = null
    recognizer?.destroy() // which cancels it, with nothing more to the listener
    recognizer = null
    sure = ""
    retries = 0
  }

  private fun finish() {
    val promise = stopping ?: return
    val words = sure
    reset()
    promise.resolve(words)
  }

  private fun fail(error: Int) {
    val words = sure
    reset()
    val code = when (error) {
      SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "ERR_DICTATION_DENIED"
      SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "ERR_DICTATION_NONE"
      else -> "ERR_DICTATION_FAILED"
    }
    onWords(words, code)
  }

  private val listener = object : RecognitionListener {
    override fun onReadyForSpeech(params: Bundle?) {
      retries = 0
    }

    override fun onPartialResults(results: Bundle) {
      first(results)?.let { onWords(joined(sure, it), null) }
    }

    override fun onResults(results: Bundle) {
      first(results)?.let { sure = joined(sure, it) }
      if (stopping != null) return finish()
      onWords(sure, null)
      main.post { listen() } // on after the pause, once this part has finished
    }

    override fun onError(error: Int) {
      if (stopping != null) return finish()
      when (error) {
        // A pause with nothing said ends a part too
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> main.post { listen() }
        // On some phones, still finishing the part before: again, shortly
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_CLIENT ->
          if (retries++ < 3) main.postDelayed({ listen() }, 300) else fail(error)
        else -> fail(error)
      }
    }

    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onEvent(eventType: Int, params: Bundle?) {}
  }

  // In the language, with punctuation where Android can add it
  private fun intent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
    putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
    }
  }

  // The phone's language as one of the recognizer's: the same, else the same language elsewhere
  private fun nearest(tags: List<String>): String? {
    val phone = Locale.getDefault()
    return tags.find { it.equals(phone.toLanguageTag(), ignoreCase = true) }
      ?: tags.find { Locale.forLanguageTag(it).language == phone.language }
  }

  private fun first(results: Bundle): String? =
    results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.takeIf { it.isNotBlank() }

  // One part after another, with a space between unless the language writes without them
  private fun joined(before: String, after: String): String {
    val next = after.trim()
    val first = next.firstOrNull() ?: return before
    if (before.isEmpty()) return next
    val unspaced = Character.UnicodeScript.of(first.code) in UNSPACED
    return if (unspaced || !first.isLetterOrDigit()) before + next else "$before $next"
  }

  private companion object {
    val UNSPACED = setOf(
      Character.UnicodeScript.HAN,
      Character.UnicodeScript.HIRAGANA,
      Character.UnicodeScript.KATAKANA,
      Character.UnicodeScript.THAI,
    )
  }
}
