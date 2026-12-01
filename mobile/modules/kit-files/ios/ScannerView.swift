import AVFoundation
import ExpoModulesCore

// The camera, reading a kit's QR code. iOS reads it on the phone, and no picture is kept or leaves it. Each code goes
// to the app once, when first read; the camera runs only while the view is on screen.
final class ScannerView: ExpoView, AVCaptureMetadataOutputObjectsDelegate {
  let onScan = EventDispatcher()

  private let session = AVCaptureSession()
  private let shown = AVCaptureVideoPreviewLayer()
  // Starting a camera takes a while: off the main thread
  private let queue = DispatchQueue(label: "com.tinfoilkit.scanner")
  private var seen = Set<String>()

  // Whether the app may use the camera: the first time, iOS asks the person
  static func access(_ done: @escaping (Bool) -> Void) {
    AVCaptureDevice.requestAccess(for: .video, completionHandler: done)
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    shown.session = session
    shown.videoGravity = .resizeAspectFill
    layer.addSublayer(shown)
    let output = AVCaptureMetadataOutput()
    output.setMetadataObjectsDelegate(self, queue: .main)
    queue.async { [session, weak self] in
      // no camera, as in the simulator: the view stays dark, and the address can be typed
      guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera),
        session.canAddInput(input), session.canAddOutput(output)
      else { return }
      session.beginConfiguration()
      session.addInput(input)
      session.addOutput(output)
      // what it can read depends on the camera, so only once that's in
      if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
      session.commitConfiguration()
      DispatchQueue.main.async { self?.setNeedsLayout() }  // the picture the right way up from the start
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    shown.frame = bounds
    // the picture the right way up, however the phone is held: iOS numbers the two ways alike
    if let connection = shown.connection, connection.isVideoOrientationSupported,
      let held = window?.windowScene?.interfaceOrientation,
      let way = AVCaptureVideoOrientation(rawValue: held.rawValue)
    {
      connection.videoOrientation = way
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    let on = window != nil
    queue.async { [session] in
      if on, !session.isRunning, !session.inputs.isEmpty { session.startRunning() }
      if !on, session.isRunning { session.stopRunning() }
    }
  }

  // On the main queue, as setMetadataObjectsDelegate asked
  nonisolated func metadataOutput(
    _ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection
  ) {
    let codes = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
    MainActor.assumeIsolated {
      for code in codes where seen.insert(code).inserted {
        onScan(["data": code])
      }
    }
  }
}
