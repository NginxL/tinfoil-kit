package expo.modules.kitfiles

import android.annotation.SuppressLint
import android.content.Context
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.lifecycle.LifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

// The camera, reading a kit's QR code. ZXing reads it on the phone, so no picture is kept or leaves it: Google's
// readers send Google metrics. Each code goes to the app once, when first read; the camera runs only while the view is
// on screen.
@SuppressLint("ViewConstructor")
class ScannerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onScan by EventDispatcher()

  private val shown = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE // drawn like any view, so it scrolls with the page
  }
  private val reader = MultiFormatReader().apply {
    setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE), DecodeHintType.TRY_HARDER to true))
  }
  private val seen = mutableSetOf<String>()
  private val main = Executor { post(it) }
  private var worker: ExecutorService? = null // reads the pictures, one at a time
  private var camera: ProcessCameraProvider? = null
  private var using: Array<UseCase> = emptyArray()

  // The camera's picture sizes itself, which React Native leaves to Android
  override val shouldUseAndroidLayout = true

  init {
    addView(shown, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val owner = appContext.currentActivity as? LifecycleOwner ?: return
    val worker = Executors.newSingleThreadExecutor().also { this.worker = it }
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      if (this.worker !== worker) return@addListener // off the screen since
      val provider = runCatching { future.get() }.getOrNull() ?: return@addListener
      val preview = Preview.Builder().build()
      preview.setSurfaceProvider(shown.surfaceProvider)
      val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
      analysis.setAnalyzer(worker) { image -> image.use { read(it) } }
      try {
        // with the app's own lifecycle, so the camera stops while the app's away
        provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
        camera = provider
        using = arrayOf(preview, analysis)
      } catch (e: Exception) {
        // no camera on the back, or another app has it: the view stays dark, and the address can be typed
      }
    }, main)
  }

  override fun onDetachedFromWindow() {
    camera?.unbind(*using)
    camera = null
    using = emptyArray()
    worker?.shutdown()
    worker = null
    super.onDetachedFromWindow()
  }

  private fun read(image: ImageProxy) {
    val plane = image.planes[0] // brightness, all a QR code needs
    val bytes = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }
    val source = PlanarYUVLuminanceSource(bytes, plane.rowStride, image.height, 0, 0, image.width, image.height, false)
    val text = try {
      reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
    } catch (e: ReaderException) {
      null // no code in this picture
    } finally {
      reader.reset()
    }
    if (text != null) post { if (seen.add(text)) onScan(mapOf("data" to text)) }
  }
}
