import ExpoModulesCore
import Foundation
import UIKit

// Directions and address search, by roads.c: roads.bin built from the region's road data on a queue of its own, and
// questions answered from it one at a time on another, with the file kept open between them. A new roads.bin, or none,
// is noticed at the next question.
final class Roads: @unchecked Sendable {  // its state is behind its lock, or touched on its queue only
  static let shared = Roads()
  private let lock = NSLock()
  private var building = false
  private var done = 0.0
  private var stopping = false
  private let builds = DispatchQueue(label: "com.tinfoilkit.roads.build", qos: .userInitiated)
  private let queue = DispatchQueue(label: "com.tinfoilkit.roads", qos: .userInitiated)
  private var open: OpaquePointer?
  private var file = ""
  private var dev: dev_t = 0
  private var ino: ino_t = 0

  private static let messages = [
    "damaged": "The road data came through damaged",
    "unreadable": "This version can't read the road data",
    "memory": "There isn't enough memory",
    "room": "There isn't enough room on the phone",
    "stopped": "Stopped",
  ]

  // roads.bin, into dir, from the road data at pbf: one file, or several side by side, a path on each line. Its errors'
  // codes: ERR_DAMAGED, ERR_UNREADABLE, ERR_MEMORY, ERR_ROOM, ERR_STOPPED, ERR_BUSY (another is being built)
  func build(pbf: String, dir: String) async throws {
    try claim()
    await Self.awake(true)
    let failed: String? = await withCheckedContinuation { finished in
      builds.async {
        let failed = roads_build(pbf, dir, { _, done in Roads.shared.tick(done) }, nil)
        finished.resume(returning: failed.map { String(cString: $0) })
      }
    }
    await Self.awake(false)
    lock.lock()
    building = false
    lock.unlock()
    if let failed {
      throw Exception(name: "Roads", description: Self.messages[failed] ?? failed, code: "ERR_\(failed.uppercased())")
    }
  }

  private func claim() throws {
    lock.lock()
    defer { lock.unlock() }
    if building {
      throw Exception(name: "Roads", description: "Directions are being prepared already", code: "ERR_BUSY")
    }
    (building, done, stopping) = (true, 0, false)
  }

  // How far the build is, 0 to 1, or -1 with none going
  func progress() -> Double {
    lock.lock()
    defer { lock.unlock() }
    return building ? done : -1
  }

  func stop() {
    lock.lock()
    stopping = building
    lock.unlock()
  }

  // roads.c asks now and then while it builds: whether to stop
  private func tick(_ done: Double) -> Int32 {
    lock.lock()
    defer { lock.unlock() }
    self.done = done
    return stopping ? 1 : 0
  }

  // A few more seconds to finish when the person leaves the app, after which iOS pauses it until they're back
  @MainActor private static var task = UIBackgroundTaskIdentifier.invalid

  @MainActor private static func awake(_ on: Bool) {
    if on, task == .invalid {
      task = UIApplication.shared.beginBackgroundTask(withName: "roads") { awake(false) }
    } else if !on, task != .invalid {
      UIApplication.shared.endBackgroundTask(task)
      task = .invalid
    }
  }

  // The fastest way from one point to another by "car", "bike" or on "foot", as JSON (see roads.c)
  func route(_ file: String, _ points: [Double], _ mode: String, _ heading: Double, promise: Promise) {
    guard points.count == 4 else { return promise.reject("ERR_ROADS", "A route goes from one point to another") }
    ask(file, promise) { roads_route($0, points[0], points[1], points[2], points[3], mode, heading) }
  }

  func search(_ file: String, _ words: String, _ lat: Double, _ lon: Double, _ limit: Int, promise: Promise) {
    ask(file, promise) { roads_search($0, words, lat, lon, Int32(clamping: limit)) }
  }

  func nearest(_ file: String, _ kind: String, _ lat: Double, _ lon: Double, _ limit: Int, promise: Promise) {
    ask(file, promise) { roads_nearest($0, kind, lat, lon, Int32(clamping: limit)) }
  }

  // Lets go of roads.bin, so that deleting it frees its room at once
  func close(promise: Promise) {
    queue.async {
      self.shut()
      promise.resolve()
    }
  }

  // Its errors' codes: ERR_NO_ROADS (no roads.bin there, or one this version doesn't read), ERR_MEMORY
  private func ask(
    _ file: String, _ promise: Promise, _ question: @escaping (OpaquePointer) -> UnsafeMutablePointer<CChar>?
  ) {
    queue.async {
      guard let roads = self.handle(file) else { return promise.reject("ERR_NO_ROADS", "Directions aren't ready") }
      guard let json = question(roads) else { return promise.reject("ERR_MEMORY", "There isn't enough memory") }
      defer { free(json) }
      promise.resolve(String(cString: json))
    }
  }

  // roads.bin, open; opened again once a new one replaces it
  private func handle(_ file: String) -> OpaquePointer? {
    var st = stat()
    guard stat(file, &st) == 0 else {
      shut()
      return nil
    }
    if open == nil || file != self.file || st.st_dev != dev || st.st_ino != ino {
      shut()
      open = roads_open(file)
      (self.file, dev, ino) = (file, st.st_dev, st.st_ino)
    }
    return open
  }

  private func shut() {
    if let open { roads_close(open) }
    open = nil
  }
}
