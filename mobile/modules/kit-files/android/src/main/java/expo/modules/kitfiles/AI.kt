package expo.modules.kitfiles

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.util.Log
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

// Ask's answers on Android: Google's open Gemma model, which the app downloads once, as it does a book (src/kit/ai.ts),
// run on the phone by Google's LiteRT-LM, on its graphics chip where it can and else on its processor. Nothing leaves
// the phone.
class AI(private val context: () -> Context?) {
  private var engine: Engine? = null
  private var model: String? = null // the file the engine has open
  private var processor = false // the graphics chip failed on this phone: the processor from now on
  private var letGo = false // the engine closes once the answers being written stop: its file goes, or its chip failed
  private val writing = ConcurrentHashMap<String, Conversation>() // the answers being written, by the app's id for each
  private val closer = Executors.newSingleThreadExecutor() // closes each conversation once its last word is in

  // Whether this phone can run it: 64-bit, with about 6 GB of memory or more (Android counts a little less than the box
  // says), and not one Android itself calls short of memory
  fun fits(): Boolean {
    val manager = context()?.getSystemService(ActivityManager::class.java) ?: return false
    val memory = ActivityManager.MemoryInfo().also { manager.getMemoryInfo(it) }
    return Build.SUPPORTED_64_BIT_ABIS.isNotEmpty() && !manager.isLowRamDevice && memory.totalMem >= MEMORY
  }

  // The engine for the model's file, started once and kept: about 10 seconds the first time, less after, from what it
  // keeps in the app's cache. The graphics chip first, through OpenCL, and the processor where that fails.
  @Synchronized
  private fun engine(path: String): Engine {
    if (!letGo) engine?.let { if (model == path) return it }
    shut()
    val cache = context()?.cacheDir?.path
    val backends = if (processor) listOf(Backend.CPU()) else listOf(Backend.GPU(), Backend.CPU())
    for (backend in backends) {
      try {
        val started = Engine(EngineConfig(path, backend, maxNumTokens = TOKENS, cacheDir = cache))
        started.initialize()
        engine = started
        model = path
        processor = backend is Backend.CPU
        return started
      } catch (e: Exception) {
        Log.w("KitAI", "${backend.name} didn't start: ${e.message}")
      }
    }
    throw Failure("ERR_AI_FAILED", "The AI couldn't start on this phone")
  }

  // Its answer to the prompt, following the instructions, at the kit page's temperature and without thinking aloud, as
  // it's written: onText gets all of it so far after each part. stop(id) ends it early.
  suspend fun stream(id: String, path: String, instructions: String, prompt: String, onText: (String) -> Unit): String {
    val conversation = withContext(Dispatchers.IO) {
      engine(path).createConversation(
        ConversationConfig(
          systemInstruction = Contents.of(instructions),
          samplerConfig = SamplerConfig(topK = 40, topP = 0.95, temperature = 0.3),
          thinkingConfig = ThinkingConfig(enableThinking = false),
        ),
      )
    }
    writing[id] = conversation
    // Closed after its last callback, and not from inside one: the model's own thread is still in it
    val finish = {
      writing.remove(id)
      runCatching {
        closer.execute {
          runCatching { conversation.close() }
          synchronized(this@AI) { if (letGo && writing.isEmpty()) shut() }
        }
      }
    }
    return suspendCancellableCoroutine { done ->
      val text = StringBuilder()
      try {
        conversation.sendMessageAsync(
          Message.user(prompt),
          object : MessageCallback {
            override fun onMessage(message: Message) {
              text.append(message.toString())
              onText(text.toString())
            }

            override fun onDone() {
              finish()
              done.resume(text.toString())
            }

            override fun onError(throwable: Throwable) {
              finish()
              done.resumeWithException(failure(throwable))
            }
          },
        )
      } catch (e: Exception) {
        finish()
        done.resumeWithException(failure(e))
        return@suspendCancellableCoroutine
      }
      done.invokeOnCancellation { runCatching { conversation.cancelProcess() } }
    }
  }

  fun stop(id: String) {
    runCatching { writing[id]?.cancelProcess() }
  }

  // Its error, with a code the app can act on. The graphics chip failing part way means the processor next time.
  private fun failure(e: Throwable): Failure {
    if (e is CancellationException) return Failure("ERR_AI_STOPPED", "Stopped")
    val said = e.message.orEmpty()
    val long = said.contains("token", ignoreCase = true) &&
      Regex("exceed|too long|limit", RegexOption.IGNORE_CASE).containsMatchIn(said)
    if (!long && !processor) {
      processor = true
      synchronized(this) { letGo = true }
      runCatching { closer.execute { synchronized(this@AI) { if (letGo && writing.isEmpty()) shut() } } }
    }
    return Failure(if (long) "ERR_AI_TOO_LONG" else "ERR_AI_FAILED", said)
  }

  // Lets the model go, before its file is deleted (a file still open keeps its room on the phone): answers being
  // written stop, and the engine closes once they have
  @Synchronized
  fun release() {
    letGo = true
    writing.values.forEach { runCatching { it.cancelProcess() } }
    if (writing.isEmpty()) shut()
  }

  @Synchronized
  private fun shut() {
    runCatching { engine?.close() }
    engine = null
    model = null
    letGo = false
  }

  // As the app goes
  fun close() {
    synchronized(this) {
      writing.values.forEach { runCatching { it.cancelProcess() } }
      shut()
    }
    closer.shutdown()
  }

  companion object {
    const val MEMORY = 5_000_000_000L
    const val TOKENS = 4096 // as much as Apple's model holds, which Ask's prompts are cut to fit (answer.ts)
  }
}
