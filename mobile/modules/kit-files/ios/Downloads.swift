import ExpoModulesCore
import Foundation

struct DownloadOptions: Record {
  @Field var url: String = ""
  @Field var path: String = ""
  @Field var cellular: Bool = false
  @Field var headers: [String: String] = [:]  // a kit at home's access code
  @Field var pin: String? = nil  // a kit's key, for an https address: no other is trusted (KitTLS in Home.swift)
  @Field var offset: Double? = nil
  @Field var length: Double? = nil
  @Field var at: Double? = nil
}

// Downloads while the app is open, written into a file as they come: a whole file, or one part of one. A part is taken
// only as asked for: a server that ignored the range would be sending the whole file, which for the world map is
// 120 GB, so anything but exactly those bytes stops at once. Over Wi-Fi only, unless mobile data is allowed. A kit's
// files come over TLS held to its key, in a session for that key alone, so a connection made for one key is never used
// for another.
final class Downloads: NSObject, URLSessionDataDelegate {
  private final class Job {
    let file: FileHandle
    let range: (from: Int64, to: Int64)?
    let pin: String?
    let promise: Promise
    var received: Int64 = 0
    var failure: (code: String, message: String)?

    init(file: FileHandle, range: (from: Int64, to: Int64)?, pin: String?, promise: Promise) {
      self.file = file
      self.range = range
      self.pin = pin
      self.promise = promise
    }
  }

  private let lock = NSLock()
  private var jobs: [ObjectIdentifier: Job] = [:]  // by task: each session numbers its own
  private var sessions: [String: URLSession] = [:]  // the internet's (""), and each kit key's
  private let queue: OperationQueue = {
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    return queue
  }()

  private func session(_ pin: String?) -> URLSession {
    lock.lock()
    defer { lock.unlock() }
    if let session = sessions[pin ?? ""] { return session }
    let config = URLSessionConfiguration.default
    config.timeoutIntervalForRequest = 30
    config.requestCachePolicy = .reloadIgnoringLocalCacheData
    config.urlCache = nil
    config.httpMaximumConnectionsPerHost = 6
    let session = URLSession(configuration: config, delegate: self, delegateQueue: queue)
    sessions[pin ?? ""] = session
    return session
  }

  func start(_ o: DownloadOptions, promise: Promise) {
    guard let url = URL(string: o.url) else {
      return promise.reject("ERR_URL", "Not a web address: \(o.url)")
    }
    var request = URLRequest(url: url)
    request.allowsCellularAccess = o.cellular
    request.allowsExpensiveNetworkAccess = o.cellular  // a phone's hotspot, too
    request.allowsConstrainedNetworkAccess = o.cellular  // Low Data Mode
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")  // the file's own bytes, never unzipped ones
    for (name, value) in o.headers { request.setValue(value, forHTTPHeaderField: name) }
    var range: (from: Int64, to: Int64)?
    if let offset = o.offset, let length = o.length, length > 0 {
      range = (Int64(offset), Int64(offset) + Int64(length) - 1)
      request.setValue("bytes=\(range!.from)-\(range!.to)", forHTTPHeaderField: "Range")
    }
    let fileURL = URL(fileURLWithPath: o.path)
    let file: FileHandle
    do {
      if let at = o.at {
        // into a file that's there already: one deleted since (its plan stopped) stays deleted
        guard let f = try? FileHandle(forWritingTo: fileURL) else {
          return promise.reject("ERR_GONE", "The file it was going into is gone")
        }
        try f.seek(toOffset: UInt64(at))
        file = f
      } else {
        try FileManager.default.createDirectory(
          at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: o.path, contents: nil)
        file = try FileHandle(forWritingTo: fileURL)
      }
    } catch {
      return promise.reject("ERR_FILE", error.localizedDescription)
    }
    let task = session(o.pin).dataTask(with: request)
    lock.lock()
    jobs[ObjectIdentifier(task)] = Job(file: file, range: range, pin: o.pin, promise: promise)
    lock.unlock()
    task.resume()
  }

  func stop() {
    lock.lock()
    let all = Array(sessions.values)
    lock.unlock()
    for session in all {
      session.getAllTasks { tasks in
        for task in tasks { task.cancel() }
      }
    }
  }

  private func job(_ task: URLSessionTask) -> Job? {
    lock.lock()
    defer { lock.unlock() }
    return jobs[ObjectIdentifier(task)]
  }

  // The internet's servers, as the phone trusts them; a kit's key, and no other
  func urlSession(
    _ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard let job = job(task), let pin = job.pin else { return completionHandler(.performDefaultHandling, nil) }
    KitTLS.answer(
      challenge, pin: pin,
      shown: { if $0 != pin { job.failure = ("ERR_PIN", KitTLS.wrong) } },
      completionHandler)
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    guard let job = job(dataTask), let http = response as? HTTPURLResponse else {
      return completionHandler(.cancel)
    }
    if let range = job.range {
      guard http.statusCode == 206 else {
        job.failure = (
          http.statusCode == 200 ? "ERR_NO_RANGE" : "ERR_HTTP_\(http.statusCode)", "The server said \(http.statusCode)"
        )
        return completionHandler(.cancel)
      }
      // bytes from-to/size: from where asked, to where asked or the file's end before it
      let parts = (http.value(forHTTPHeaderField: "Content-Range") ?? "")
        .replacingOccurrences(of: "bytes ", with: "").split(whereSeparator: { $0 == "-" || $0 == "/" })
        .compactMap { Int64($0) }
      guard parts.count == 3, parts[0] == range.from,
        parts[1] == range.to || (parts[1] < range.to && parts[1] == parts[2] - 1)
      else {
        job.failure = ("ERR_NO_RANGE", "The server sent other bytes than those asked for")
        return completionHandler(.cancel)
      }
    } else if http.statusCode != 200 {
      job.failure = ("ERR_HTTP_\(http.statusCode)", "The server said \(http.statusCode)")
      return completionHandler(.cancel)
    }
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let job = job(dataTask), job.failure == nil else { return }
    if let range = job.range, job.received + Int64(data.count) > range.to - range.from + 1 {
      job.failure = ("ERR_NO_RANGE", "The server sent more than was asked for")
      return dataTask.cancel()
    }
    do {
      try job.file.write(contentsOf: data)
      job.received += Int64(data.count)
    } catch {
      job.failure = ("ERR_FILE", error.localizedDescription)
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    lock.lock()
    let job = jobs.removeValue(forKey: ObjectIdentifier(task))
    lock.unlock()
    guard let job else { return }
    try? job.file.close()
    if let failure = job.failure {
      return job.promise.reject(failure.code, failure.message)
    }
    guard let error = error as? URLError else {
      if let error { return job.promise.reject("ERR_DOWNLOAD", error.localizedDescription) }
      return job.promise.resolve(Double(job.received))
    }
    switch error.code {
    case .cancelled:
      job.promise.reject("ERR_STOPPED", "Stopped")
    case _ where error.networkUnavailableReason != nil:
      job.promise.reject("ERR_NOT_ON_WIFI", "Waiting for Wi-Fi")  // only mobile data, a hotspot or Low Data Mode
    case .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotConnectToHost, .cannotFindHost,
      .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff, .secureConnectionFailed:
      job.promise.reject("ERR_OFFLINE", error.localizedDescription)
    default:
      job.promise.reject("ERR_DOWNLOAD", error.localizedDescription)
    }
  }
}
