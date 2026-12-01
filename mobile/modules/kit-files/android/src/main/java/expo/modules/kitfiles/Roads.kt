package expo.modules.kitfiles

import android.system.ErrnoException
import android.system.Os
import expo.modules.kotlin.Promise
import java.util.concurrent.Executors
import kotlin.concurrent.thread

// Directions and address search, by roads.c (in ios/, built for Android by CMakeLists.txt, with roads-jni.c between
// them): roads.bin built from the region's road data on a thread of its own, and questions answered from it one at a
// time on another, with the file kept open between them. A new roads.bin, or none, is noticed at the next question.
// Text crosses as UTF-8 bytes, since JNI's own strings are a variant of UTF-8 that names can break.
object Roads {
  init {
    System.loadLibrary("kitroads")
  }

  private val messages = mapOf(
    "damaged" to "The road data came through damaged",
    "unreadable" to "This version can't read the road data",
    "memory" to "There isn't enough memory",
    "room" to "There isn't enough room on the phone",
    "stopped" to "Stopped",
  )

  private val lock = Any()
  private var building = false
  @Volatile private var done = 0.0
  @Volatile private var stopping = false
  private val questions = Executors.newSingleThreadExecutor { Thread(it, "roads") }
  private var open = 0L // touched on the questions' thread only
  private var file = ""
  private var id = Pair(0L, 0L) // the open file's device and inode

  // roads.bin, into dir, from the road data at pbf: one file, or several side by side, a path on each line. Its errors'
  // codes: ERR_DAMAGED, ERR_UNREADABLE, ERR_MEMORY, ERR_ROOM, ERR_STOPPED, ERR_BUSY (another is being built)
  fun build(pbf: String, dir: String, promise: Promise) {
    synchronized(lock) {
      if (building) return promise.reject(Failure("ERR_BUSY", "Directions are being prepared already"))
      building = true
      done = 0.0
      stopping = false
    }
    thread(name = "roads-build") {
      val failed = try {
        nativeBuild(pbf.toByteArray(), dir.toByteArray())
      } catch (e: OutOfMemoryError) {
        "memory"
      } finally {
        synchronized(lock) { building = false }
      }
      if (failed ==
        null
      ) {
        promise.resolve(null)
      } else {
        promise.reject(Failure("ERR_${failed.uppercase()}", messages[failed] ?: failed))
      }
    }
  }

  // How far the build is, 0 to 1, or -1 with none going
  fun progress(): Double = synchronized(lock) { if (building) done else -1.0 }

  fun stop() {
    synchronized(lock) { stopping = building }
  }

  // roads-jni.c calls it now and then while roads.c builds: whether to stop
  @JvmStatic
  fun tick(done: Double): Boolean {
    this.done = done
    return stopping
  }

  // The fastest way from one point to another by "car", "bike" or on "foot", as JSON (see roads.c)
  fun route(file: String, points: List<Double>, mode: String, heading: Double, promise: Promise) {
    if (points.size != 4) return promise.reject(Failure("ERR_ROADS", "A route goes from one point to another"))
    ask(file, promise) { nativeRoute(it, points[0], points[1], points[2], points[3], mode.toByteArray(), heading) }
  }

  fun search(file: String, words: String, lat: Double, lon: Double, limit: Int, promise: Promise) {
    ask(file, promise) { nativeSearch(it, words.toByteArray(), lat, lon, limit) }
  }

  fun nearest(file: String, kind: String, lat: Double, lon: Double, limit: Int, promise: Promise) {
    ask(file, promise) { nativeNearest(it, kind.toByteArray(), lat, lon, limit) }
  }

  // Lets go of roads.bin, so that deleting it frees its room at once
  fun close(promise: Promise) {
    questions.execute {
      shut()
      promise.resolve(null)
    }
  }

  // Its errors' codes: ERR_NO_ROADS (no roads.bin there, or one this version doesn't read), ERR_MEMORY
  private fun ask(file: String, promise: Promise, question: (Long) -> ByteArray?) {
    questions.execute {
      val roads = handle(file)
      if (roads == 0L) return@execute promise.reject(Failure("ERR_NO_ROADS", "Directions aren't ready"))
      val json = try {
        question(roads)
      } catch (e: OutOfMemoryError) {
        null
      } ?: return@execute promise.reject(Failure("ERR_MEMORY", "There isn't enough memory"))
      promise.resolve(String(json))
    }
  }

  // roads.bin, open; opened again once a new one replaces it
  private fun handle(file: String): Long {
    val st = try {
      Os.stat(file)
    } catch (e: ErrnoException) {
      shut()
      return 0
    }
    val now = Pair(st.st_dev, st.st_ino)
    if (open == 0L || file != this.file || now != id) {
      shut()
      open = nativeOpen(file.toByteArray())
      this.file = file
      id = now
    }
    return open
  }

  private fun shut() {
    if (open != 0L) nativeClose(open)
    open = 0
  }

  // roads-jni.c: what went wrong, or null once roads.bin is there
  @JvmStatic private external fun nativeBuild(pbf: ByteArray, dir: ByteArray): String?

  @JvmStatic private external fun nativeOpen(file: ByteArray): Long

  @JvmStatic private external fun nativeClose(roads: Long)

  @JvmStatic private external fun nativeRoute(
    roads: Long,
    lat1: Double,
    lon1: Double,
    lat2: Double,
    lon2: Double,
    mode: ByteArray,
    heading: Double,
  ): ByteArray?

  @JvmStatic
  private external fun nativeSearch(roads: Long, words: ByteArray, lat: Double, lon: Double, limit: Int): ByteArray?

  @JvmStatic
  private external fun nativeNearest(roads: Long, kind: ByteArray, lat: Double, lon: Double, limit: Int): ByteArray?
}
