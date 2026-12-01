import AVFoundation
import ExpoModulesCore
import Speech

// Talk to type, on the phone alone: Apple's dictation model, run through SpeechAnalyzer (iOS 26), which sends nothing
// anywhere. Apple downloads the model once, for every app to share, when the person first asks. The words so far go to
// the app as they come; stop() gives all of them once the last are written. Before iOS 26 there's no talking: the
// older recognizer's prompt says what's said may go to Apple.
@available(iOS 26.0, *)
@MainActor
final class Dictation {
  static let shared = Dictation()

  private struct Listening {
    let engine: AVAudioEngine
    let input: AsyncStream<AnalyzerInput>.Continuation
    let analyzer: SpeechAnalyzer
    let reading: Task<String, Never>
  }
  private var listening: Listening?

  // "ready", "download" (Apple downloads its model once asked), "downloading", or "none": no model for the phone's
  // language, or a phone it doesn't run on
  nonisolated static func state() async -> String {
    guard let transcriber = await Self.transcriber() else { return "none" }
    switch await AssetInventory.status(forModules: [transcriber]) {
    case .installed: return "ready"
    case .downloading: return "downloading"
    case .supported: return "download"
    default: return "none"
    }
  }

  nonisolated static func download() async throws {
    guard let transcriber = await Self.transcriber() else { throw unsupported() }
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      try await request.downloadAndInstall()
    }
  }

  // Listens until stop() or cancel(), sending all the words so far as each part comes, and an error code with them if
  // it stops by itself
  func start(_ send: @escaping (String, String?) -> Void) async throws {
    await cancel()
    guard let transcriber = await Self.transcriber() else { throw Self.unsupported() }
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
      try await request.downloadAndInstall()
    }
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else {
      throw Self.failed("Its model isn't on this phone")
    }
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.record, mode: .measurement, options: .duckOthers)
    try session.setActive(true, options: .notifyOthersOnDeactivation)
    let engine = AVAudioEngine()
    let mic = engine.inputNode.outputFormat(forBus: 0)
    guard mic.sampleRate > 0, mic.channelCount > 0, let converter = AVAudioConverter(from: mic, to: format) else {
      quiet()
      throw Self.failed("No microphone")
    }
    let (stream, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
    engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: mic, block: Self.tap(converter, format, input))
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let reading = Task { await Self.read(transcriber, send) }
    do {
      try await analyzer.start(inputSequence: stream)
      engine.prepare()
      try engine.start()
    } catch {
      engine.inputNode.removeTap(onBus: 0)
      input.finish()
      try? await analyzer.cancelAndFinishNow()
      reading.cancel()
      quiet()
      throw Self.failed(error.localizedDescription)
    }
    listening = Listening(engine: engine, input: input, analyzer: analyzer, reading: reading)
  }

  // Stops listening, and gives all the words once the last of what was said is written
  func stop() async -> String {
    guard let now = listening else { return "" }
    listening = nil
    now.engine.inputNode.removeTap(onBus: 0)
    now.engine.stop()
    now.input.finish()
    try? await now.analyzer.finalizeAndFinishThroughEndOfInput()
    let words = await now.reading.value
    quiet()
    return words
  }

  // Stops at once, keeping nothing
  func cancel() async {
    guard let now = listening else { return }
    listening = nil
    now.engine.inputNode.removeTap(onBus: 0)
    now.engine.stop()
    now.input.finish()
    try? await now.analyzer.cancelAndFinishNow()
    now.reading.cancel()
    quiet()
  }

  // Other apps' sound back, unless listening began again meanwhile
  private func quiet() {
    if listening == nil { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
  }

  // In the phone's language, with punctuation, each part written at once and again once it's sure
  nonisolated private static func transcriber() async -> DictationTranscriber? {
    guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: .current) else { return nil }
    return DictationTranscriber(locale: locale, preset: .progressiveLongDictation)
  }

  // Each piece of sound from the microphone, in the analyzer's format. It runs on the audio thread: nothing more.
  nonisolated private static func tap(
    _ converter: AVAudioConverter, _ format: AVAudioFormat, _ input: AsyncStream<AnalyzerInput>.Continuation
  ) -> AVAudioNodeTapBlock {
    return { buffer, _ in
      let frames = Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate
      guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames) + 1024) else {
        return
      }
      var given = false
      var error: NSError?
      let status = converter.convert(to: out, error: &error) { _, state in
        if given {
          state.pointee = .noDataNow
          return nil
        }
        given = true
        state.pointee = .haveData
        return buffer
      }
      if status != .error, out.frameLength > 0 { input.yield(AnalyzerInput(buffer: out)) }
    }
  }

  // All the words after each result: those it's sure of, then its guess at the rest. It ends when the analyzer
  // finishes, with all of them; on an error, the app hears why and listening stops.
  nonisolated private static func read(_ transcriber: DictationTranscriber, _ send: (String, String?) -> Void) async
    -> String
  {
    var sure = ""
    var guess = ""
    do {
      for try await result in transcriber.results {
        let words = String(result.text.characters)
        if result.isFinal {
          sure = joined(sure, words)
          guess = ""
        } else {
          guess = words
        }
        send(joined(sure, guess), nil)
      }
    } catch is CancellationError {
    } catch {
      send(joined(sure, guess), "ERR_DICTATION_FAILED")
      await shared.cancel()
    }
    return joined(sure, guess)
  }

  // One part after another, with a space between unless there is one, or the language writes without them
  nonisolated private static func joined(_ before: String, _ after: String) -> String {
    guard let last = before.last, let first = after.first else { return before + after }
    let unspaced = first.unicodeScalars.first.map {
      (0x0E00...0x0E7F).contains($0.value)  // Thai
        || (0x3000...0x30FF).contains($0.value)  // Japanese kana and the ideographs' punctuation
        || (0x3400...0x9FFF).contains($0.value)  // Chinese characters
    }
    let spaced = last.isWhitespace || first.isWhitespace || first.isPunctuation || unspaced == true
    return spaced ? before + after : before + " " + after
  }

  nonisolated private static func unsupported() -> Exception {
    Exception(name: "Dictation", description: "No talking to type in this phone's language", code: "ERR_DICTATION_NONE")
  }

  nonisolated private static func failed(_ why: String) -> Exception {
    Exception(name: "Dictation", description: why, code: "ERR_DICTATION_FAILED")
  }
}
