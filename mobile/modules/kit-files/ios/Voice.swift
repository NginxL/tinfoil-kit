import AVFoundation
import CoreLocation
import ExpoModulesCore

// Speaking in the phone's own voice, which needs no internet: directions' turns, and an answer read aloud. Other apps'
// sound is lowered while it speaks, and it's heard with the ring switch on silent too, as directions must be. Words
// said before are cut short. With the app in the background, as when following directions with the screen off, it
// speaks too (UIBackgroundModes audio, in app.json).
final class Voice: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {  // touched on the main queue only
  static let shared = Voice()
  private let synthesizer = AVSpeechSynthesizer()
  private var saying: (words: AVSpeechUtterance, done: Promise)?

  override private init() {
    super.init()
    synthesizer.delegate = self
  }

  // The words in the language's voice, the phone's own choice of it; true once they're said
  func speak(_ text: String, _ language: String, promise: Promise) {
    cut()
    guard let voice = AVSpeechSynthesisVoice(language: language) ?? AVSpeechSynthesisVoice(language: "en-US") else {
      return promise.resolve(false)
    }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(
      .playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
    try? session.setActive(true)
    let words = AVSpeechUtterance(string: text)
    words.voice = voice
    saying = (words, promise)
    synthesizer.speak(words)
  }

  func stop() {
    cut()
  }

  var speaking: Bool { synthesizer.isSpeaking }

  // Words cut short, by newer ones or stop: their promise says so
  private func cut() {
    if let was = saying {
      saying = nil
      was.done.resolve(false)
    }
    if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish words: AVSpeechUtterance) {
    DispatchQueue.main.async { self.finished(words, said: true) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel words: AVSpeechUtterance) {
    DispatchQueue.main.async { self.finished(words, said: false) }
  }

  private func finished(_ words: AVSpeechUtterance, said: Bool) {
    if let now = saying, now.words === words {
      saying = nil
      now.done.resolve(said)
    }
    // Other apps' sound back up once nothing is being said
    if saying == nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
  }
}

// The phone's GPS while the person follows directions, which keeps coming with the screen off or another app open
// (UIBackgroundModes location, in app.json), for as long as they're on the way: iOS shows its blue pill meanwhile, as
// for any app that does, and needs no other permission than the map's. Touched on the main queue only.
final class Following: NSObject, CLLocationManagerDelegate, @unchecked Sendable {
  static let shared = Following()
  private var manager: CLLocationManager?
  private var send: (([String: Any?]) -> Void)?

  func start(_ mode: String, send: @escaping ([String: Any?]) -> Void) {
    stop()
    let m = CLLocationManager()
    m.delegate = self
    m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
    m.activityType = mode == "car" ? .automotiveNavigation : .fitness  // walking and cycling, to Apple
    m.pausesLocationUpdatesAutomatically = false
    // iOS stops an app that asks for this without the background mode
    let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String] ?? []
    if modes.contains("location") {
      m.allowsBackgroundLocationUpdates = true
      m.showsBackgroundLocationIndicator = true
    }
    self.send = send
    manager = m
    m.startUpdatingLocation()
  }

  func stop() {
    manager?.stopUpdatingLocation()
    manager?.delegate = nil
    manager = nil
    send = nil
  }

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    for l in locations where l.horizontalAccuracy >= 0 {
      send?([
        "lon": l.coordinate.longitude, "lat": l.coordinate.latitude, "accuracy": l.horizontalAccuracy,
        "heading": l.course, "speed": l.speed,
      ])
    }
  }
}
