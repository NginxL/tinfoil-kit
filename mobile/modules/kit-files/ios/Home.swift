import CryptoKit
import ExpoModulesCore
import Foundation
import Network
import Security

// A kit found on this Wi-Fi, or a phone shared like one: its name, and where it answers
struct FoundKit: Sendable {
  let name: String
  let host: String
  let port: Int
  let phone: Bool
}

// The kits shared on this Wi-Fi. Each says it's there by Bonjour, as _tinfoilkit._tcp under its computer's name (the
// kit's gate.go), which app.json lists for iOS; a phone shared like one says kind=phone. The first search asks once to
// find devices on the local network.
final class KitFinder: @unchecked Sendable {  // its state is touched on its queue only
  private let queue = DispatchQueue(label: "com.tinfoilkit.kits")
  private var browser: NWBrowser?
  private var connections: [NWConnection] = []
  private var found: [String: FoundKit] = [:]
  private var done: CheckedContinuation<[FoundKit], Never>?

  // What it finds in that many seconds
  static func find(seconds: Double) async -> [FoundKit] {
    let finder = KitFinder()
    return await withCheckedContinuation { done in
      finder.queue.async { finder.start(done, seconds: seconds) }
    }
  }

  private func start(_ done: CheckedContinuation<[FoundKit], Never>, seconds: Double) {
    self.done = done
    let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_tinfoilkit._tcp", domain: "local."), using: .tcp)
    browser.browseResultsChangedHandler = { [self] results, _ in
      for result in results {
        guard case .service(let name, _, _, _) = result.endpoint else { continue }
        var phone = false
        if case .bonjour(let txt) = result.metadata { phone = txt["kind"] == "phone" }
        resolve(name, phone, result.endpoint)
      }
    }
    browser.stateUpdateHandler = { [self] state in
      if case .failed = state { finish() }  // as when the person doesn't allow the local network
    }
    self.browser = browser
    browser.start(queue: queue)
    queue.asyncAfter(deadline: .now() + seconds) { [self] in finish() }
  }

  // Its address, by connecting: the kit answers on IPv4 only
  private func resolve(_ name: String, _ phone: Bool, _ endpoint: NWEndpoint) {
    guard found[name] == nil, done != nil else { return }
    let params = NWParameters.tcp
    if let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
    let connection = NWConnection(to: endpoint, using: params)
    connection.stateUpdateHandler = { [self] state in
      switch state {
      case .ready:
        if case .hostPort(let host, let port)? = connection.currentPath?.remoteEndpoint, case .ipv4(let address) = host
        {
          let dotted = address.rawValue.map { String($0) }.joined(separator: ".")  // without the network's name
          found[name] = FoundKit(name: name, host: dotted, port: Int(port.rawValue), phone: phone)
        }
        connection.cancel()
      case .failed, .waiting:
        connection.cancel()
      default:
        break
      }
    }
    connections.append(connection)
    connection.start(queue: queue)
  }

  private func finish() {
    guard let done else { return }
    self.done = nil
    browser?.cancel()
    for connection in connections { connection.cancel() }
    done.resume(returning: found.values.sorted { $0.name < $1.name })
  }
}

// Encrypted connections to a kit at home (gate.go's TLS), held to the kit's own key: its pin, the SHA-256 of its public
// key as a certificate has it (SubjectPublicKeyInfo), in URL-safe base64 without padding, as the kit's QR code gives
// it. The kit's certificate is its own, signed by nobody else, so its key is all that's checked, and no other key gets
// through.
enum KitTLS {
  static let wrong =
    "The kit or phone it comes from can't prove it's the right one. Open it in Settings to connect again."

  // A P-256 key's SubjectPublicKeyInfo up to the key itself, which follows: a kit's key is always one, as is a phone's
  static let p256 = Data([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
    0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  ])

  // The pin of the key a server showed, if it's a P-256 key
  static func pin(_ trust: SecTrust) -> String? {
    guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let leaf = chain.first,
      let key = SecCertificateCopyKey(leaf)
    else { return nil }
    return pin(key)
  }

  // A P-256 public key's pin: the SHA-256 of its SubjectPublicKeyInfo, in URL-safe base64 without padding
  static func pin(_ key: SecKey) -> String? {
    guard let point = SecKeyCopyExternalRepresentation(key, nil) as Data?, point.count == 65, point.first == 0x04
    else { return nil }
    return Data(SHA256.hash(data: p256 + point)).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  // Answers a challenge to the server's key: the connection goes on if it's the pin's, or with no pin, whatever key it
  // is (kitRequest's first visit to a kit), and `shown` hears which key it was
  static func answer(
    _ challenge: URLAuthenticationChallenge, pin: String?, shown: (String?) -> Void = { _ in },
    _ completion: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trust = challenge.protectionSpace.serverTrust
    else { return completion(.performDefaultHandling, nil) }
    let key = Self.pin(trust)
    shown(key)
    if let key, pin == nil || key == pin {
      completion(.useCredential, URLCredential(trust: trust))
    } else {
      completion(.cancelAuthenticationChallenge, nil)
    }
  }
}

struct KitRequestOptions: Record {
  @Field var url: String = ""  // https://host:port/path
  @Field var method: String = "GET"
  @Field var headers: [String: String] = [:]
  @Field var body: String? = nil
  @Field var pin: String? = nil  // the kit's key, when known
  @Field var timeout: Double = 10  // seconds
}

// A request to a kit at home over TLS, as kitRequest in index.ts says: its answer, and the key the kit showed. Each has
// a session of its own, so a connection made for one key is never used for another.
final class KitRequest: NSObject, URLSessionDataDelegate, @unchecked Sendable {  // touched on its session's queue only
  private static let most = 16 << 20  // bytes: far past any kit's listing
  private let pin: String?
  private let promise: Promise
  private var shown: String?
  private var body = Data()
  private var failure: (code: String, message: String)?

  private init(pin: String?, promise: Promise) {
    self.pin = pin
    self.promise = promise
  }

  static func send(_ o: KitRequestOptions, promise: Promise) {
    guard let url = URL(string: o.url), url.scheme == "https" else {
      return promise.reject("ERR_REQUEST", "Not a kit's address: \(o.url)")
    }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: o.timeout)
    request.httpMethod = o.method
    for (name, value) in o.headers { request.setValue(value, forHTTPHeaderField: name) }
    if let body = o.body { request.httpBody = Data(body.utf8) }
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = o.timeout
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    let session = URLSession(
      configuration: config, delegate: KitRequest(pin: o.pin, promise: promise), delegateQueue: nil)
    session.dataTask(with: request).resume()
    session.finishTasksAndInvalidate()  // it lets go of its delegate once the request is done
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    KitTLS.answer(challenge, pin: pin, shown: { self.shown = $0 }, completionHandler)
  }

  // A kit never sends the phone elsewhere: an answer that does is the answer
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard failure == nil else { return }
    guard body.count + data.count <= Self.most else {
      failure = ("ERR_REQUEST", "The kit's answer is too big")
      return dataTask.cancel()
    }
    body.append(data)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let failure { return promise.reject(failure.code, failure.message) }
    if let shown, let pin, shown != pin { return promise.reject("ERR_PIN", KitTLS.wrong) }
    if let error = error as? URLError {
      switch error.code {
      case .timedOut, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed, .notConnectedToInternet:
        return promise.reject("ERR_OFFLINE", error.localizedDescription)
      default:
        return promise.reject("ERR_TLS", error.localizedDescription)  // something answers, but not as a kit over TLS
      }
    }
    if let error { return promise.reject("ERR_REQUEST", error.localizedDescription) }
    guard let http = task.response as? HTTPURLResponse, let shown else {
      return promise.reject("ERR_TLS", "No answer over TLS")
    }
    let answer: [String: Any] = [
      "status": http.statusCode, "body": String(decoding: body, as: UTF8.self), "pin": shown,
    ]
    promise.resolve(answer)
  }
}

struct ShareOptions: Record {
  @Field var name: String = ""
  @Field var code: String = ""
  @Field var listing: String = ""  // what /data/files answers: the books and the map, as a kit lists them
  @Field var files: [String: String] = [:]  // each file's path in the listing, and the file on this phone
  @Field var folders: [String: String] = [:]  // a folder's path in it (the map's fonts and icons), and this phone's
}

// This phone's own key for sharing, as a kit has its own: a P-256 key the keychain keeps, and a certificate for it
// made here once, so the key, and the pin other phones keep for it, stay the same from one time to the next. The other
// phone checks only the key, so the certificate only has to be well formed.
enum PhoneKey {
  private static let tag = Data("com.tinfoilkit.share".utf8)
  private static let label = "Tinfoil Kit sharing"

  // The identity TLS answers with, and its pin: made the first time
  static func load() -> (identity: SecIdentity, pin: String)? {
    guard let key = privateKey(), let pub = SecKeyCopyPublicKey(key), let pin = KitTLS.pin(pub) else { return nil }
    if let found = identity(pin) { return (identity: found, pin: pin) }
    guard let cert = certificate(key, pub) else { return nil }
    let older: [CFString: Any] = [kSecClass: kSecClassCertificate, kSecAttrLabel: label]  // an older key's
    SecItemDelete(older as CFDictionary)
    let item: [CFString: Any] = [kSecClass: kSecClassCertificate, kSecValueRef: cert, kSecAttrLabel: label]
    SecItemAdd(item as CFDictionary, nil)
    guard let found = identity(pin) else { return nil }
    return (identity: found, pin: pin)
  }

  // The key in the keychain, or a new one put there
  private static func privateKey() -> SecKey? {
    var found: CFTypeRef?
    let query: [CFString: Any] = [
      kSecClass: kSecClassKey, kSecAttrApplicationTag: tag, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass: kSecAttrKeyClassPrivate, kSecReturnRef: true,
    ]
    if SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let found {
      return (found as! SecKey)
    }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits: 256,
      kSecPrivateKeyAttrs: [kSecAttrIsPermanent: true, kSecAttrApplicationTag: tag] as [CFString: Any],
    ]
    return SecKeyCreateRandomKey(attributes as CFDictionary, nil)
  }

  // The keychain pairs a certificate with the key it's for: the identity whose certificate has this key
  private static func identity(_ pin: String) -> SecIdentity? {
    var found: CFTypeRef?
    let query: [CFString: Any] = [kSecClass: kSecClassIdentity, kSecMatchLimit: kSecMatchLimitAll, kSecReturnRef: true]
    guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let all = found as? [SecIdentity]
    else { return nil }
    return all.first { identity in
      var cert: SecCertificate?
      guard SecIdentityCopyCertificate(identity, &cert) == errSecSuccess, let cert,
        let key = SecCertificateCopyKey(cert)
      else { return false }
      return KitTLS.pin(key) == pin
    }
  }

  // A certificate for the key, signed with it, in DER: X.509 version 3, named Tinfoil Kit, for 20 years
  private static func certificate(_ key: SecKey, _ pub: SecKey) -> SecCertificate? {
    guard let point = SecKeyCopyExternalRepresentation(pub, nil) as Data? else { return nil }
    let ecdsaSHA256 = der(0x30, Data([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]))
    let commonName = Data([0x06, 0x03, 0x55, 0x04, 0x03])
    let name = der(0x30, der(0x31, der(0x30, commonName, der(0x0c, Data("Tinfoil Kit".utf8)))))
    let time = DateFormatter()
    time.locale = Locale(identifier: "en_US_POSIX")
    time.timeZone = TimeZone(identifier: "UTC")
    time.dateFormat = "yyMMddHHmmss'Z'"
    let now = Date()
    let from = der(0x17, Data(time.string(from: now - 86400).utf8))
    let until = der(0x17, Data(time.string(from: now + 20 * 365 * 86400).utf8))
    var serial = [UInt8](repeating: 0, count: 8)
    guard SecRandomCopyBytes(kSecRandomDefault, serial.count, &serial) == errSecSuccess else { return nil }
    serial[0] = serial[0] & 0x7f | 0x40  // positive, and no shorter than 8 bytes
    let version = Data([0xa0, 0x03, 0x02, 0x01, 0x02])
    let body = der(
      0x30, version, der(0x02, Data(serial)), ecdsaSHA256, name, der(0x30, from, until), name, KitTLS.p256, point)
    guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, body as CFData, nil) as Data?
    else { return nil }
    return SecCertificateCreateWithData(nil, der(0x30, body, ecdsaSHA256, der(0x03, Data([0]), signature)) as CFData)
  }

  // One DER element: its tag, its length, then its contents, one part after another
  private static func der(_ tag: UInt8, _ parts: Data...) -> Data {
    var contents = Data()
    for part in parts { contents.append(part) }
    let n = contents.count
    let length: [UInt8] =
      n < 0x80 ? [UInt8(n)] : n < 0x100 ? [0x81, UInt8(n)] : [0x82, UInt8(n >> 8), UInt8(n & 0xff)]
    var element = Data([tag] + length)
    element.append(contents)
    return element
  }
}

// This phone shared like a kit at home, for another phone on the Wi-Fi to copy its books and map: it says it's there
// by Bonjour as a kit does, with kind=phone, and answers as a kit's gate does, only with the code, over TLS with this
// phone's own key (PhoneKey), which its QR code names. A small HTTP/1.1 server: GET and HEAD, one range at a time, one
// request a connection, and nothing but the listing and the files it names. On IPv4, never over mobile data. iOS stops
// it once the app is in the background, so the share screen keeps the phone awake, and starts it again when the app
// is back.
final class Sharing: @unchecked Sendable {  // its state is touched on its queue only
  static let shared = Sharing()
  private static let kitPort: UInt16 = 8000  // a kit's, so a typed address needs none
  private static let tries = 10  // wrong codes, then it stops: as many as a kit allows from one address in 10 minutes
  private static let most = 16  // connections at once
  private static let chunk = 256 << 10
  private static let allowed = CharacterSet(
    charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ._@,+-")
  private static let dates: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = TimeZone(identifier: "GMT")
    f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss 'GMT'"
    return f
  }()

  private let queue = DispatchQueue(label: "com.tinfoilkit.sharing")
  private var listener: NWListener?
  private var starting: Promise?
  private var options = ShareOptions()
  private var open: [ObjectIdentifier: NWConnection] = [:]
  private var waiting = Set<ObjectIdentifier>()  // connections that haven't asked for anything yet
  private var port: UInt16 = 0
  private var wrong = 0
  private var sent: Int64 = 0
  private var stopped = ""  // why it stopped by itself: "tries" (too many wrong codes) or "failed"
  private var key: (identity: SecIdentity, pin: String)?  // this phone's own, once loaded

  // Resolves with the port it listens on: a kit's, or any other if something else has that one
  func start(_ o: ShareOptions, promise: Promise) {
    queue.async { [self] in
      halt()
      options = o
      wrong = 0
      sent = 0
      stopped = ""
      key = key ?? PhoneKey.load()
      guard key != nil else { return promise.reject("ERR_SHARE", "This phone can't make its key for sharing") }
      listen(Self.kitPort, promise)
    }
  }

  func stop() {
    queue.async { [self] in halt() }
  }

  func state() -> [String: Any] {
    let addresses = Self.addresses()
    return queue.sync { () -> [String: Any] in
      [
        "on": listener != nil, "port": Int(port), "addresses": addresses, "sent": Double(sent),
        "copying": open.count - waiting.count, "stopped": stopped, "pin": key?.pin ?? "",
      ]
    }
  }

  private func listen(_ port: UInt16, _ promise: Promise) {
    let tls = NWProtocolTLS.Options()
    if let key, let identity = sec_identity_create(key.identity) {
      sec_protocol_options_set_local_identity(tls.securityProtocolOptions, identity)
    }
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
    let params = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
    params.allowLocalEndpointReuse = true  // started again at once, on the same port
    params.prohibitedInterfaceTypes = [.cellular]
    if let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
    let listener: NWListener
    do {
      listener = try NWListener(using: params, on: NWEndpoint.Port(rawValue: port) ?? .any)
    } catch {
      return promise.reject("ERR_SHARE", error.localizedDescription)
    }
    listener.service = NWListener.Service(
      name: options.name, type: "_tinfoilkit._tcp", domain: nil, txtRecord: NWTXTRecord(["v": "1", "kind": "phone"]))
    listener.stateUpdateHandler = { [self, weak listener] state in
      guard let listener, listener === self.listener else { return }
      switch state {
      case .ready:
        self.port = listener.port?.rawValue ?? port
        starting?.resolve(Int(self.port))
        starting = nil
      case .failed(let error):
        let first = starting
        starting = nil
        halt()
        guard let first else {
          stopped = "failed"
          return
        }
        if port != 0, case .posix(.EADDRINUSE) = error { return listen(0, first) }
        first.reject("ERR_SHARE", error.localizedDescription)
      default:
        break
      }
    }
    listener.newConnectionHandler = { [self] connection in accept(connection) }
    starting = promise
    self.listener = listener
    listener.start(queue: queue)
  }

  private func halt() {
    listener?.cancel()
    listener = nil
    for connection in open.values { connection.cancel() }
    open = [:]
    waiting = []
    starting?.reject("ERR_STOPPED", "Sharing stopped")
    starting = nil
  }

  private func accept(_ c: NWConnection) {
    guard open.count < Self.most else { return c.cancel() }
    let id = ObjectIdentifier(c)
    open[id] = c
    waiting.insert(id)
    c.stateUpdateHandler = { [self] state in
      switch state {
      case .ready:
        if c.currentPath?.usesInterfaceType(.cellular) == true { c.cancel() }
      case .failed, .cancelled:
        open[id] = nil
        waiting.remove(id)
      default:
        break
      }
    }
    c.start(queue: queue)
    receive(c, Data())
    // one that asks for nothing goes, so it can't keep others out
    queue.asyncAfter(deadline: .now() + 10) { [self] in
      if waiting.contains(id) { c.cancel() }
    }
  }

  // The request's head, up to the blank line
  private func receive(_ c: NWConnection, _ head: Data) {
    c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [self] data, _, done, error in
      var head = head
      if let data { head.append(data) }
      if let end = head.range(of: Data("\r\n\r\n".utf8)) {
        waiting.remove(ObjectIdentifier(c))
        answer(c, String(decoding: head[..<end.lowerBound], as: UTF8.self))
      } else if error != nil || done || head.count > 8192 {
        c.cancel()
      } else {
        receive(c, head)
      }
    }
  }

  private func answer(_ c: NWConnection, _ head: String) {
    let lines = head.components(separatedBy: "\r\n")
    let request = lines[0].split(separator: " ")
    var fields: [String: String] = [:]
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else { continue }
      fields[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    guard request.count == 3, request[0] == "GET" || request[0] == "HEAD" else {
      return reply(c, 405, #"{"error": "only GET and HEAD"}"#)
    }
    let bare = request[0] == "HEAD"
    let auth = fields["authorization"] ?? ""
    var given = ""
    if auth.lowercased().hasPrefix("bearer ") {
      given = String(auth.dropFirst(7)).filter { $0.isLetter || $0.isNumber }
    }
    guard !given.isEmpty, Self.same(given, options.code) else {
      if !given.isEmpty {
        wrong += 1
        if wrong >= Self.tries, listener != nil {
          stopped = "tries"  // no more tries: the person starts again, with a new code
          listener?.cancel()
          listener = nil
        }
      }
      return reply(c, 401, #"{"error": "this needs the phone's code"}"#, bare: bare)
    }
    var path = String(request[1])
    if let query = path.firstIndex(of: "?") { path = String(path[..<query]) }
    let top = "/data/files"
    if path == top { return reply(c, 200, options.listing, bare: bare) }
    guard path.hasPrefix(top + "/"), let file = local(String(path.dropFirst(top.count + 1))) else {
      return reply(c, 404, #"{"error": "not shared"}"#, bare: bare)
    }
    serve(c, file, fields, bare)
  }

  // The file on this phone that a path in the listing names: one of its files, or one in a folder it names
  private func local(_ encoded: String) -> String? {
    guard let path = encoded.removingPercentEncoding else { return nil }
    if let file = options.files[path] { return file }
    for (folder, dir) in options.folders where path.hasPrefix(folder + "/") {
      let rest = String(path.dropFirst(folder.count + 1))
      let plain = rest.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { part in
        !part.isEmpty && !part.hasPrefix(".") && part.unicodeScalars.allSatisfy { Self.allowed.contains($0) }
      }
      return plain ? "\(dir)/\(rest)" : nil
    }
    return nil
  }

  private func serve(_ c: NWConnection, _ path: String, _ fields: [String: String], _ bare: Bool) {
    guard let info = try? FileManager.default.attributesOfItem(atPath: path),
      (info[.type] as? FileAttributeType) == .typeRegular,
      let size = (info[.size] as? NSNumber)?.int64Value,
      let file = FileHandle(forReadingAtPath: path)
    else { return reply(c, 404, #"{"error": "not on this phone"}"#, bare: bare) }
    let modified = (info[.modificationDate] as? Date) ?? Date(timeIntervalSince1970: 0)
    let tag = "\"\(size)-\(Int64(modified.timeIntervalSince1970))\""
    let date = Self.dates.string(from: modified)
    var from: Int64 = 0
    var to = size - 1
    var status = 200
    // a range, unless it's of another version of the file than this
    if let range = fields["range"], fields["if-range"].map({ $0 == tag || $0 == date }) ?? true {
      guard let r = Self.range(range, size) else {
        try? file.close()
        return reply(c, 416, "", bare: bare, extra: ["Content-Range": "bytes */\(size)"])
      }
      (from, to, status) = (r.from, r.to, 206)
    }
    var extra = ["Accept-Ranges": "bytes", "ETag": tag, "Last-Modified": date]
    if status == 206 { extra["Content-Range"] = "bytes \(from)-\(to)/\(size)" }
    guard (try? file.seek(toOffset: UInt64(from))) != nil else {
      try? file.close()
      return c.cancel()
    }
    let length = to - from + 1
    c.send(
      content: Self.head(status, "application/octet-stream", length, extra),
      completion: .contentProcessed { [self] error in
        guard error == nil, !bare else {
          try? file.close()
          return error == nil ? finish(c) : c.cancel()
        }
        stream(c, file, length)
      })
  }

  private func stream(_ c: NWConnection, _ file: FileHandle, _ left: Int64) {
    guard left > 0 else {
      try? file.close()
      return finish(c)
    }
    guard let bytes = try? file.read(upToCount: Int(min(left, Int64(Self.chunk)))), !bytes.isEmpty else {
      try? file.close()
      return c.cancel()  // shorter than it was: the other phone sees its copy end early
    }
    c.send(
      content: bytes,
      completion: .contentProcessed { [self] error in
        guard error == nil else {
          try? file.close()
          return c.cancel()
        }
        sent += Int64(bytes.count)
        stream(c, file, left - Int64(bytes.count))
      })
  }

  private func reply(
    _ c: NWConnection, _ status: Int, _ body: String, bare: Bool = false, extra: [String: String] = [:]
  ) {
    let bytes = Data(body.utf8)
    var data = Self.head(status, "application/json", Int64(bytes.count), extra)
    if !bare { data.append(bytes) }
    c.send(content: data, completion: .contentProcessed { [self] _ in finish(c) })
  }

  private func finish(_ c: NWConnection) {
    c.send(
      content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
  }

  private static func head(_ status: Int, _ type: String, _ length: Int64, _ extra: [String: String]) -> Data {
    let reasons = [
      200: "OK", 206: "Partial Content", 401: "Unauthorized", 404: "Not Found", 405: "Method Not Allowed",
      416: "Range Not Satisfiable",
    ]
    var s = "HTTP/1.1 \(status) \(reasons[status] ?? "")\r\nContent-Type: \(type)\r\nContent-Length: \(length)\r\n"
    for (name, value) in extra { s += "\(name): \(value)\r\n" }
    s += "Cache-Control: no-store\r\nConnection: close\r\n\r\n"
    return Data(s.utf8)
  }

  // A Range header's one range in a file of that size, or nil when it asks for none this answers
  private static func range(_ header: String, _ size: Int64) -> (from: Int64, to: Int64)? {
    guard header.hasPrefix("bytes="), !header.contains(",") else { return nil }
    let ends = header.dropFirst(6).split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
      .map { $0.trimmingCharacters(in: .whitespaces) }
    guard ends.count == 2 else { return nil }
    if ends[0].isEmpty {  // the last n bytes
      guard let n = Int64(ends[1]), n > 0, size > 0 else { return nil }
      return (max(0, size - n), size - 1)
    }
    guard let from = Int64(ends[0]), from >= 0, from < size else { return nil }
    guard !ends[1].isEmpty else { return (from, size - 1) }
    guard let to = Int64(ends[1]), to >= from else { return nil }
    return (from, min(to, size - 1))
  }

  // The same code, in the same time whatever it starts with
  private static func same(_ a: String, _ b: String) -> Bool {
    let x = Array(a.utf8)
    let y = Array(b.utf8)
    guard x.count == y.count else { return false }
    return zip(x, y).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
  }

  // This phone's addresses on the Wi-Fi, or on its own hotspot
  private static func addresses() -> [String] {
    var list: [String] = []
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0 else { return [] }
    defer { freeifaddrs(first) }
    var at = first
    while let a = at?.pointee {
      at = a.ifa_next
      let name = String(cString: a.ifa_name)
      guard let address = a.ifa_addr, address.pointee.sa_family == UInt8(AF_INET),
        a.ifa_flags & UInt32(IFF_UP) != 0, name.hasPrefix("en") || name.hasPrefix("bridge")
      else { continue }
      var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      let length = socklen_t(address.pointee.sa_len)
      if getnameinfo(address, length, &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
        list.append(host.withUnsafeBufferPointer { String(cString: $0.baseAddress!) })
      }
    }
    return list
  }
}
