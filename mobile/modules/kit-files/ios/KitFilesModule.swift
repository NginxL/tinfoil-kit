import AVFoundation
import CoreLocation
import ExpoModulesCore
import Network
import WebKit

#if canImport(FoundationModels)
  import FoundationModels
#endif

public class KitFilesModule: Module {
  private let downloads = Downloads()
  private var paths: NWPathMonitor?

  public func definition() -> ModuleDefinition {
    Name("KitFiles")

    // A file, or part of one, into a file, while the app is open: see Downloads.swift
    AsyncFunction("download") { (o: DownloadOptions, promise: Promise) in
      self.downloads.start(o, promise: promise)
    }

    Function("stopDownloads") {
      self.downloads.stop()
    }

    // Whether the phone's connection costs money, as the downloads see it: mobile data, or a phone's hotspot, which
    // expo-network calls Wi-Fi. Books wait it out unless the person allows mobile data, and Library says so.
    Events("onMetered", "onAIText", "onDictation", "onFix", "onFollowEnd")

    OnStartObserving("onMetered") {
      self.paths?.cancel()
      let monitor = NWPathMonitor()
      monitor.pathUpdateHandler = { [weak self] path in
        self?.sendEvent("onMetered", ["metered": path.isExpensive])
      }
      monitor.start(queue: DispatchQueue(label: "com.tinfoilkit.metered"))
      self.paths = monitor
    }

    OnStopObserving("onMetered") {
      self.paths?.cancel()
      self.paths = nil
    }

    // Books stay out of iCloud and computer backups (Apple's rule for downloads that can be downloaded again).
    // On a folder, it covers everything in it.
    Function("excludeFromBackup") { (path: String) in
      var url = URL(fileURLWithPath: path)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }

    // Books download with the app closed, and are checked and filed in the library as they land: see Books.swift
    OnCreate {
      Books.shared.reconnect()
    }

    OnAppBecomesActive {
      Books.shared.reconnect()
    }

    Function("libraryPath") { () -> String in
      let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      let library = documents.appendingPathComponent("library", isDirectory: true)
      try? FileManager.default.createDirectory(at: library, withIntermediateDirectories: true)
      return library.path
    }

    AsyncFunction("startBook") { (o: BookOptions) in
      try Books.shared.start(o)
    }

    Function("stopBook") { (id: String) in
      Books.shared.stop(id)
    }

    Function("forgetBook") { (id: String) in
      Books.shared.forget(id)
    }

    AsyncFunction("books") { (promise: Promise) in
      Books.shared.list(promise)
    }

    // A book from a file, such as one sent with AirDrop: see Adding in Books.swift
    AsyncFunction("addBook") { (from: String, to: String, promise: Promise) in
      Adding.shared.add(from: from, to: to, promise: promise)
    }

    Function("adding") { () -> [String: Double] in
      Adding.shared.state()
    }

    Function("moveBook") { (from: String, to: String) in
      try Adding.move(from, to: to)
    }

    // A cluster of a book's pages, decompressed: see Clusters in Books.swift
    Function("unzstd") { (path: String, offset: Double, length: Double) throws -> Data in
      try Clusters.unzstd(path, offset: offset, length: length)
    }

    // An answer or directions on paper, on the phone's own print screen (Printer in BookView.swift)
    AsyncFunction("print") { (html: String, name: String) in
      MainActor.assumeIsolated { Printer.show(html: html, name: name) }
    }.runOnQueue(.main)

    // An answer, copied: plain text on the phone's clipboard
    AsyncFunction("copy") { (text: String) in
      MainActor.assumeIsolated { UIPasteboard.general.string = text }
    }.runOnQueue(.main)

    // What books' pages stored (BookView keeps it), gone, for Wipe all data
    AsyncFunction("forgetPages") { (promise: Promise) in
      WKWebsiteDataStore.default().removeData(
        ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast
      ) { promise.resolve() }
    }.runOnQueue(.main)

    // Directions and address search, from the region's road data: see Roads.swift
    AsyncFunction("roadsBuild") { (pbf: String, dir: String) async throws in
      try await Roads.shared.build(pbf: pbf, dir: dir)
    }

    Function("roadsBuilding") { () -> Double in
      Roads.shared.progress()
    }

    Function("stopRoads") {
      Roads.shared.stop()
    }

    AsyncFunction("closeRoads") { (promise: Promise) in
      Roads.shared.close(promise: promise)
    }

    AsyncFunction("roadsRoute") { (file: String, points: [Double], mode: String, heading: Double, promise: Promise) in
      Roads.shared.route(file, points, mode, heading, promise: promise)
    }

    AsyncFunction("roadsSearch") {
      (file: String, words: String, lat: Double, lon: Double, limit: Int, promise: Promise) in
      Roads.shared.search(file, words, lat, lon, limit, promise: promise)
    }

    AsyncFunction("roadsNearest") {
      (file: String, kind: String, lat: Double, lon: Double, limit: Int, promise: Promise) in
      Roads.shared.nearest(file, kind, lat, lon, limit, promise: promise)
    }

    // Speaking in the phone's own voice: see Voice.swift
    AsyncFunction("speak") { (text: String, language: String, promise: Promise) in
      Voice.shared.speak(text, language, promise: promise)
    }.runOnQueue(.main)

    AsyncFunction("stopSpeaking") {
      Voice.shared.stop()
    }.runOnQueue(.main)

    Function("isSpeaking") { () -> Bool in
      Voice.shared.speaking
    }

    // The phone's GPS while following directions, the screen on or off: see Following in Voice.swift. The title and
    // text are Android's notification's: iOS shows its blue pill.
    AsyncFunction("follow") { (mode: String, _: String, _: String) -> Bool in
      Following.shared.start(mode) { [weak self] fix in self?.sendEvent("onFix", fix) }
      return true
    }.runOnQueue(.main)

    AsyncFunction("stopFollowing") {
      Following.shared.stop()
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { Following.shared.stop() }
    }

    // Talk to type, on the phone alone, from iOS 26: see Dictation.swift. onDictation sends all the words so far as
    // they come, and an error code with them if it stops by itself.
    AsyncFunction("dictationState") { () async -> String in
      if #available(iOS 26.0, *) { return await Dictation.state() }
      return "none"
    }

    AsyncFunction("dictationDownload") { () async throws in
      if #available(iOS 26.0, *) { try await Dictation.download() }
    }

    // The microphone: the first time, iOS asks the person
    AsyncFunction("micAccess") { () async -> Bool in
      if #available(iOS 17.0, *) { return await AVAudioApplication.requestRecordPermission() }
      return false
    }

    // Whether iOS lets the app use the location, the microphone or the camera, without asking: "granted", "ask" (it
    // hasn't asked yet) or "off" (the person said no, or the phone doesn't allow it), so the app can say why first
    Function("permission") { (need: String) -> String in
      PermissionState.of(need)
    }

    AsyncFunction("dictationStart") { () async throws in
      guard #available(iOS 26.0, *) else {
        throw Exception(name: "Dictation", description: "No talking to type before iOS 26", code: "ERR_DICTATION_NONE")
      }
      try await Dictation.shared.start { words, error in
        self.sendEvent("onDictation", ["words": words, "error": error])
      }
    }

    AsyncFunction("dictationStop") { () async -> String in
      if #available(iOS 26.0, *) { return await Dictation.shared.stop() }
      return ""
    }

    AsyncFunction("dictationCancel") { () async in
      if #available(iOS 26.0, *) { await Dictation.shared.cancel() }
    }

    // The kits shared on this Wi-Fi, and phones shared like one: see Home.swift
    AsyncFunction("findKits") { (seconds: Double) async -> [[String: Any]] in
      await KitFinder.find(seconds: seconds).map {
        ["name": $0.name, "host": $0.host, "port": $0.port, "phone": $0.phone]
      }
    }

    // A request to a kit at home over TLS, held to the kit's key: see KitRequest in Home.swift
    AsyncFunction("kitRequest") { (o: KitRequestOptions, promise: Promise) in
      KitRequest.send(o, promise: promise)
    }

    // The camera, for a kit's QR code: see ScannerView.swift
    AsyncFunction("cameraAccess") { (promise: Promise) in
      ScannerView.access { promise.resolve($0) }
    }

    // This phone shared like a kit at home, for another phone to copy from: see Home.swift
    AsyncFunction("startSharing") { (o: ShareOptions, promise: Promise) in
      Sharing.shared.start(o, promise: promise)
    }

    Function("stopSharing") {
      Sharing.shared.stop()
    }

    Function("sharing") { () -> [String: Any] in
      Sharing.shared.state()
    }

    // The code another phone types: 8 digits from the system's secure random numbers
    Function("newCode") { () -> String in
      (0..<8).map { _ in String(Int.random(in: 0...9)) }.joined()
    }

    // The AI built into the phone (Apple Intelligence, from iOS 26): whether it can answer now ("off" until the person
    // turns it on in Settings, "downloading" while its model comes, "none" on a phone it isn't on, "old" before iOS 26),
    // and its answer, at the kit page's temperature
    Function("aiState") { () -> String in
      #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          switch SystemLanguageModel.default.availability {
          case .available: return "ready"
          case .unavailable(.appleIntelligenceNotEnabled): return "off"
          case .unavailable(.modelNotReady): return "downloading"
          default: return "none"
          }
        }
      #endif
      return "old"
    }

    AsyncFunction("aiAnswer") { (instructions: String, prompt: String) async throws -> String in
      #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          let session = LanguageModelSession(instructions: instructions)
          return try await session.respond(to: prompt, options: GenerationOptions(temperature: 0.3)).content
        }
      #endif
      throw Exception(name: "NoAI", description: "This phone has no AI built in")
    }

    // On an iPhone or iPad without it, Google's open Gemma, which the app downloads: see Gemma.swift. Whether this one
    // can run it
    Function("aiFits") { () -> Bool in
      Gemma.fits
    }

    // Its answer as it's written, from the AI built in, or from the downloaded model's file: onAIText sends all of it so
    // far, with the app's id for it, as each part comes. aiStop ends it early.
    AsyncFunction("aiStream") {
      (id: String, instructions: String, prompt: String, model: String?) async throws -> String in
      if let model {
        return try await Gemma.shared.stream(id: id, path: model, instructions: instructions, prompt: prompt) {
          self.sendEvent("onAIText", ["id": id, "text": $0])
        }
      }
      #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
          let writing = Task { () async throws -> String in
            let session = LanguageModelSession(instructions: instructions)
            var text = ""
            for try await snapshot in session.streamResponse(to: prompt, options: GenerationOptions(temperature: 0.3)) {
              text = snapshot.content
              self.sendEvent("onAIText", ["id": id, "text": text])
            }
            return text
          }
          AIWriting.shared.add(id, writing)
          defer { AIWriting.shared.remove(id) }
          do {
            return try await writing.value
          } catch {
            throw AIWriting.failure(error)
          }
        }
      #endif
      throw Exception(name: "NoAI", description: "This phone has no AI built in")
    }

    Function("aiStop") { (id: String) in
      AIWriting.shared.stop(id)
      Gemma.shared.stop(id)
    }

    // Lets the model's file go, before it's deleted
    Function("aiRelease") {
      Gemma.shared.release()
    }

    // Tips through the App Store: see Tips.swift
    Function("settleTips") {
      Tips.shared.settle()
    }

    AsyncFunction("tipPrices") { (ids: [String]) async throws -> [[String: String]] in
      try await Tips.shared.prices(ids)
    }

    AsyncFunction("tip") { (id: String) async throws -> String in
      try await Tips.shared.tip(id)
    }

    AsyncFunction("back") { (id: String) async throws -> [String: String] in
      try await Tips.shared.back(id)
    }

    AsyncFunction("backed") { (ids: [String], restore: Bool) async -> [String: String] in
      await Tips.shared.backed(ids, restore: restore)
    }

    AsyncFunction("yearly") { (ids: [String]) async -> [String: String] in
      await Tips.shared.yearly(ids)
    }

    View(BookView.self) {
      Events("onAsk", "onPage", "onLeave", "onOpen")

      Prop("start") { (view: BookView, address: String) in
        view.start(address)
      }

      AsyncFunction("load") { (view: BookView, address: String) in
        if let url = URL(string: address) { view.load(url) }
      }.runOnQueue(.main)

      AsyncFunction("back") { (view: BookView) in
        view.back()
      }.runOnQueue(.main)

      AsyncFunction("forward") { (view: BookView) in
        view.forward()
      }.runOnQueue(.main)

      AsyncFunction("find") { (view: BookView) in
        view.find()
      }.runOnQueue(.main)

      AsyncFunction("print") { (view: BookView) in
        view.printPage()
      }.runOnQueue(.main)

      AsyncFunction("respond") { (view: BookView, id: Int, status: Int, mime: String, body: Data) in
        view.files.respond(id, status: status, mime: mime, body: body)
      }.runOnQueue(.main)

      AsyncFunction("respondFile") {
        (view: BookView, id: Int, status: Int, mime: String, path: String, offset: Double, length: Double) in
        view.files.respondFile(id, status: status, mime: mime, path: path, offset: UInt64(offset), length: Int(length))
      }.runOnQueue(.main)
    }

    View(ScannerView.self) {
      Events("onScan")
    }
  }
}

// The answers being written, by the app's id for each, so that aiStop can end one
final class AIWriting {
  static let shared = AIWriting()
  private var tasks: [String: Task<String, Error>] = [:]
  private let lock = NSLock()

  func add(_ id: String, _ task: Task<String, Error>) {
    lock.lock()
    defer { lock.unlock() }
    tasks[id] = task
  }

  func remove(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    tasks[id] = nil
  }

  func stop(_ id: String) {
    lock.lock()
    let task = tasks[id]
    lock.unlock()
    task?.cancel()
  }

  // Its error, with a code the app can act on. Matched by the case's name: iOS 27 moved them from GenerationError to
  // LanguageModelError, which iOS 26 lacks, with the same names or close.
  static func failure(_ error: Error) -> Exception {
    if error is CancellationError { return Exception(name: "AI", description: "Stopped", code: "ERR_AI_STOPPED") }
    let said = String(describing: error).lowercased()
    let code =
      said.contains("guardrailviolation") || said.contains("refusal")
      ? "ERR_AI_REFUSED"
      : said.contains("exceededcontextwindowsize") || said.contains("contextsizeexceeded")
        ? "ERR_AI_TOO_LONG"
        : said.contains("ratelimited") || said.contains("concurrentrequests") ? "ERR_AI_BUSY" : "ERR_AI_FAILED"
    return Exception(name: "AI", description: error.localizedDescription, code: code)
  }
}

// What iOS says of each permission the app asks for, without asking (src/kit/permissions.ts)
enum PermissionState {
  static func of(_ need: String) -> String {
    switch need {
    case "location":
      switch CLLocationManager().authorizationStatus {
      case .notDetermined: return "ask"
      case .authorizedWhenInUse, .authorizedAlways: return "granted"
      default: return "off"
      }
    case "camera":
      switch AVCaptureDevice.authorizationStatus(for: .video) {
      case .notDetermined: return "ask"
      case .authorized: return "granted"
      default: return "off"
      }
    case "microphone":
      guard #available(iOS 17.0, *) else { return "off" }  // talking to type needs iOS 26
      switch AVAudioApplication.shared.recordPermission {
      case .undetermined: return "ask"
      case .granted: return "granted"
      default: return "off"
      }
    default:
      return "granted"
    }
  }
}
