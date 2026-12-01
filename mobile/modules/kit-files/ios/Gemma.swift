import CLiteRTLM
import ExpoModulesCore
import Foundation
import os

private let logger = Logger(subsystem: "com.tinfoilkit.app", category: "gemma")

// Ask's answers on an iPhone or iPad without Apple Intelligence: Google's open Gemma model, which the app downloads once,
// as it does a book (src/kit/ai.ts), run on the phone by Google's LiteRT-LM through its C library (the
// CLiteRTLM.xcframework that KitFiles.podspec fetches), on its graphics chip where it can and else on its processor, as
// on Android (AI.kt). Nothing leaves the phone.
final class Gemma: @unchecked Sendable {  // its state is touched on its queue only
  static let shared = Gemma()
  // About 6 GB of memory or more, as on Android
  static var fits: Bool { ProcessInfo.processInfo.physicalMemory >= 5_000_000_000 }
  // As much as Apple's model holds, which Ask's prompts are cut to fit (answer.ts)
  private static let tokens: Int32 = 4096
  // Set while the graphics chip starts, as one that runs short of memory can take the app down with it: the processor
  // from then on
  private static let starting = "gemmaStartingOnGraphics"

  private let queue = DispatchQueue(label: "com.tinfoilkit.gemma", qos: .userInitiated)
  private var engine: OpaquePointer?
  private var model: String?  // the file the engine has open
  private var processor = UserDefaults.standard.bool(forKey: Gemma.starting)  // the graphics chip failed on this phone
  private var letGo = false  // the engine closes once the answers being written stop: its file goes, or its chip failed
  private var writing: [String: Writing] = [:]  // the answers being written, by the app's id for each

  // An answer being written: LiteRT-LM's callbacks add to its text, one at a time on its own threads, and the rest is
  // touched on the queue
  private final class Writing: @unchecked Sendable {
    let id: String
    let conversation: OpaquePointer
    let onText: @Sendable (String) -> Void
    let done: CheckedContinuation<String, Error>
    var text = ""
    var stopped = false
    var finished = false

    init(
      _ id: String, _ conversation: OpaquePointer, _ onText: @escaping @Sendable (String) -> Void,
      _ done: CheckedContinuation<String, Error>
    ) {
      self.id = id
      self.conversation = conversation
      self.onText = onText
      self.done = done
    }
  }

  // Its answer to the prompt, following the instructions, at the kit page's temperature and without thinking aloud, as
  // it's written: onText gets all of it so far after each part. stop(id) ends it early.
  func stream(
    id: String, path: String, instructions: String, prompt: String, onText: @escaping @Sendable (String) -> Void
  ) async throws -> String {
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<String, Error>) in
      queue.async { [self] in
        let conversation: OpaquePointer
        do {
          conversation = try chat(start(path), instructions)
        } catch {
          return done.resume(throwing: error)
        }
        let answer = Writing(id, conversation, onText, done)
        writing[id] = answer
        let message = Gemma.json(["role": "user", "content": [["type": "text", "text": prompt]]])
        let context = Unmanaged.passRetained(answer).toOpaque()
        let status = litert_lm_conversation_send_message_stream(
          conversation, message, nil, nil, { data, chunk in Gemma.shared.streamed(data, chunk) }, context)
        if status != kLiteRtLmStatusOk {
          Unmanaged<Writing>.fromOpaque(context).release()
          finish(answer, failed: Gemma.lastError())
        }
      }
    }
  }

  // Ends an answer early: it fails with ERR_AI_STOPPED once LiteRT-LM has stopped
  func stop(_ id: String) {
    queue.async { [self] in
      guard let answer = writing[id], !answer.finished else { return }
      answer.stopped = true
      _ = litert_lm_conversation_cancel_process(answer.conversation)
    }
  }

  // Lets the model go, before its file is deleted (a file still open keeps its room on the phone): answers being written
  // stop, and the engine closes once they have
  func release() {
    queue.async { [self] in
      letGo = true
      for answer in writing.values where !answer.finished {
        answer.stopped = true
        _ = litert_lm_conversation_cancel_process(answer.conversation)
      }
      if writing.isEmpty { shut() }
    }
  }

  // The engine for the model's file, started once and kept: some seconds the first time, less after, from what it keeps
  // in the app's caches. The graphics chip first, and the processor where that fails.
  private func start(_ path: String) throws -> OpaquePointer {
    if !letGo, let engine, model == path { return engine }
    // Another answer still holds the engine that's going
    guard writing.isEmpty else { throw Exception(name: "AI", description: "The AI is busy", code: "ERR_AI_BUSY") }
    shut()
    let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.path
    for backend in processor ? ["cpu"] : ["gpu", "cpu"] {
      var settings: OpaquePointer?
      guard litert_lm_engine_settings_create(path, backend, nil, nil, &settings) == kLiteRtLmStatusOk, let settings
      else {
        let said = Gemma.lastError()
        logger.error("No settings for \(backend, privacy: .public): \(said, privacy: .public)")
        continue
      }
      defer { litert_lm_engine_settings_delete(settings) }
      _ = litert_lm_engine_settings_set_max_num_tokens(settings, Gemma.tokens)
      if let cache { _ = litert_lm_engine_settings_set_cache_dir(settings, cache) }
      let graphics = backend == "gpu"
      if graphics { UserDefaults.standard.set(true, forKey: Gemma.starting) }
      var started: OpaquePointer?
      let status = litert_lm_engine_create(settings, &started)
      if graphics { UserDefaults.standard.set(false, forKey: Gemma.starting) }
      if status == kLiteRtLmStatusOk, let started {
        engine = started
        model = path
        processor = !graphics
        return started
      }
      let said = Gemma.lastError()
      logger.error("The \(backend, privacy: .public) didn't start it: \(said, privacy: .public)")
    }
    throw Exception(name: "AI", description: "The AI couldn't start on this phone", code: "ERR_AI_FAILED")
  }

  // A conversation that follows the instructions, at the kit page's temperature and without thinking aloud
  private func chat(_ engine: OpaquePointer, _ instructions: String) throws -> OpaquePointer {
    var sampler: OpaquePointer?
    var session: OpaquePointer?
    var thinking: OpaquePointer?
    var config: OpaquePointer?
    var conversation: OpaquePointer?
    defer {
      litert_lm_sampler_params_delete(sampler)
      litert_lm_session_config_delete(session)
      litert_lm_thinking_config_delete(thinking)
      litert_lm_conversation_config_delete(config)
    }
    let ok = kLiteRtLmStatusOk
    let system = Gemma.json([["type": "text", "text": instructions]])
    guard litert_lm_sampler_params_create(kLiteRtLmSamplerTypeTopP, &sampler) == ok,
      litert_lm_sampler_params_set_top_k(sampler, 40) == ok,
      litert_lm_sampler_params_set_top_p(sampler, 0.95) == ok,
      litert_lm_sampler_params_set_temperature(sampler, 0.3) == ok,
      litert_lm_session_config_create(&session) == ok,
      litert_lm_session_config_set_sampler_params(session, sampler) == ok,
      litert_lm_thinking_config_create(&thinking) == ok,
      litert_lm_thinking_config_set_enable_thinking(thinking, false) == ok,
      litert_lm_conversation_config_create(&config) == ok,
      litert_lm_conversation_config_set_session_config(config, session) == ok,
      litert_lm_conversation_config_set_system_message(config, system) == ok,
      litert_lm_conversation_config_set_thinking_config(config, thinking) == ok,
      litert_lm_conversation_create(engine, config, &conversation) == ok,
      let conversation
    else { throw failure(Gemma.lastError(), stopped: false) }
    return conversation
  }

  // Each part of an answer, on one of LiteRT-LM's threads, where nothing but reading the part may call LiteRT-LM: the
  // end goes to the queue
  private func streamed(_ data: UnsafeMutableRawPointer?, _ chunk: OpaquePointer?) {
    guard let data else { return }
    let answer = Unmanaged<Writing>.fromOpaque(data).takeUnretainedValue()
    var error: UnsafePointer<CChar>?
    var last = false
    var part: UnsafePointer<CChar>?
    _ = litert_lm_stream_chunk_get_error(chunk, &error)
    _ = litert_lm_stream_chunk_is_final(chunk, &last)
    _ = litert_lm_stream_chunk_get_text(chunk, &part)
    if let part {
      let words = Gemma.words(String(cString: part))
      if !words.isEmpty {
        answer.text += words
        answer.onText(answer.text)
      }
    }
    guard error != nil || last else { return }
    let failed = error.map { String(cString: $0) }
    Unmanaged<Writing>.fromOpaque(data).release()
    queue.async { [self] in finish(answer, failed: failed) }
  }

  // An answer's end: its conversation goes, now that LiteRT-LM is done with it, and the engine too once it's been let go
  // and nothing else is being written
  private func finish(_ answer: Writing, failed: String?) {
    guard !answer.finished else { return }
    answer.finished = true
    if writing[answer.id] === answer { writing[answer.id] = nil }
    litert_lm_conversation_delete(answer.conversation)
    if let failed {
      answer.done.resume(throwing: failure(failed, stopped: answer.stopped))
    } else {
      answer.done.resume(returning: answer.text)
    }
    if letGo && writing.isEmpty { shut() }
  }

  // Its error, with a code the app can act on. The graphics chip failing means the processor next time.
  private func failure(_ said: String, stopped: Bool) -> Exception {
    if stopped || said.hasPrefix("CANCELLED") {
      return Exception(name: "AI", description: "Stopped", code: "ERR_AI_STOPPED")
    }
    let lower = said.lowercased()
    let long = lower.contains("token") && ["exceed", "too long", "limit"].contains { lower.contains($0) }
    if !long && !processor {
      processor = true
      letGo = true
    }
    return Exception(name: "AI", description: said, code: long ? "ERR_AI_TOO_LONG" : "ERR_AI_FAILED")
  }

  private func shut() {
    litert_lm_engine_delete(engine)
    engine = nil
    model = nil
    letGo = false
  }

  // The words in a part of an answer: a message, in JSON, with them in its text items
  private static func words(_ part: String) -> String {
    guard let message = try? JSONSerialization.jsonObject(with: Data(part.utf8)) as? [String: Any] else { return "" }
    if let text = message["content"] as? String { return text }
    let items = message["content"] as? [[String: Any]] ?? []
    return items.filter { $0["type"] as? String == "text" }.compactMap { $0["text"] as? String }.joined()
  }

  // A message or the instructions in JSON, as LiteRT-LM takes them
  private static func json(_ value: Any) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: value) else { return "" }
    return String(decoding: data, as: UTF8.self)
  }

  // What LiteRT-LM said went wrong last, on this thread
  private static func lastError() -> String {
    defer { litert_lm_clear_last_error() }
    guard let said = litert_lm_get_last_error_message() else { return "" }
    return String(cString: said)
  }
}
