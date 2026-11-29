import AVFoundation
import ExpoModulesCore

// Speaking in the phone's own voice, which needs no internet: directions' turns, and an answer read aloud. Other apps'
// sound is lowered while it speaks, and it's heard with the ring switch on silent too, as directions must be. Words
// said before are cut short.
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
