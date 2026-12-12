import CryptoKit
import Foundation
import UniformTypeIdentifiers

struct Media: Codable, Sendable {
  let name: String
  let mime: String
  let data: Data
  let hash: String

  init(_ data: Data, name: String, mime: String) {
    self.name = name
    self.mime = mime
    self.data = data
    hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }
}

struct Upload: Codable, Sendable, Identifiable {
  var id = UUID().uuidString.lowercased()
  var createdAt = Int(Date().timeIntervalSince1970 * 1000)
  var text = ""
  var context = ""
  var files: [Media] = []
}

struct Suggestion: Codable, Identifiable, Sendable {
  let id, name, kind, reason, group, mention: String
}
struct Fields: Codable, Sendable {
  var title = "", body = "", summary = ""
  var topics: [String] = [], selected: [String] = [], remember: [String] = []
}
struct Review: Codable, Sendable {
  let id, status, raw: String
  let revision: Int
  let fields: Fields
  let suggestions: [Suggestion]
  let dates, urls: [String]
  let error: String?
}
struct Decision: Codable, Sendable {
  let action, id: String
  let revision: Int
  let fields: Fields
}
struct Receipt: Identifiable, Sendable {
  let id: String
  let title: String
  let time: Date
  let status: String
  let review: Review?
  let pending: Decision?
  let conflict: String?
}

struct CaptureFailure: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

// App and share extension both write immutable requests. The Mac is the only
// writer of numbered review states. Keep local originals even after upload.
actor Exchange {
  static let shared = Exchange()
  static let group = "group.com.worldview.Capture"
  static let container = "iCloud.com.worldview.Capture"
  private let fm = FileManager.default
  private let decoder = JSONDecoder()

  private func local() throws -> URL {
    guard let root = fm.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else {
      throw CaptureFailure("Check the Worldview app group in Signing & Capabilities.")
    }
    let folder = root.appendingPathComponent("Inbox", isDirectory: true)
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }

  private func write<T: Encodable>(_ value: T, to url: URL) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    try encoder.encode(value).write(
      to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
  private func read<T: Decodable>(_ type: T.Type, from url: URL) throws -> T {
    try decoder.decode(type, from: Data(contentsOf: url))
  }
  func enqueue(_ upload: Upload) throws {
    guard upload.files.count <= 30,
      upload.files.reduce(0, { $0 + $1.data.count }) <= 64 * 1024 * 1024,
      upload.text.utf16.count <= 500000, upload.context.utf16.count <= 4000
    else {
      throw CaptureFailure(
        "Split this note into smaller parts. Each can include 30 files and 64 MB.")
    }
    guard
      !upload.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !upload.files.isEmpty
    else {
      throw CaptureFailure("Add text or an attachment first.")
    }
    try write(upload, to: local().appendingPathComponent(upload.id + ".upload.json"))
  }

  func original(_ id: String) throws -> Upload {
    let root = try local()
    let upload = root.appendingPathComponent(id + ".upload.json")
    return try read(
      Upload.self,
      from: fm.fileExists(atPath: upload.path)
        ? upload : root.appendingPathComponent(id + ".mac.json"))
  }

  func submit(_ decision: Decision) throws {
    let root = try local()
    let name = UUID().uuidString.lowercased() + ".decision.json"
    try write(decision, to: root.appendingPathComponent(name))
  }

  func code() -> String {
    (try? read(String.self, from: local().appendingPathComponent("channel"))) ?? ""
  }
  func pair(_ code: String) throws {
    guard code.isEmpty || code.range(of: "^[0-9a-f]{12}$", options: .regularExpression) != nil
    else {
      throw CaptureFailure("Enter the 12 characters shown in Inbox on your Mac.")
    }
    try write(code, to: local().appendingPathComponent("channel"))
  }

  private struct Ack: Codable { let error: String }
  private struct Summary: Decodable {
    let id: String
    let text: String
    let createdAt: Int
    struct Name: Decodable { let name: String }
    let files: [Name]
  }
  private var summaries: [String: Summary] = [:]
  private func summary(file: URL) throws -> Summary {
    if let saved = summaries[file.lastPathComponent] { return saved }
    let value = try read(Summary.self, from: file)
    summaries[file.lastPathComponent] = value
    return value
  }
  private func folder(_ code: String) throws -> URL {
    guard fm.ubiquityIdentityToken != nil,
      let url = fm.url(forUbiquityContainerIdentifier: Self.container)
    else {
      throw CaptureFailure("Saved on iPhone. Check iCloud Drive and your Apple Account.")
    }
    let dir = url.appendingPathComponent("Exchange", isDirectory: true).appendingPathComponent(
      code, isDirectory: true)
    try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  // Pin each upload to one pairing. Changing the Mac must never silently
  // forward the history of a previous workspace.
  func sync() throws {
    let channel = code()
    guard !channel.isEmpty else { return }
    let root = try local()
    let remote = try folder(channel)
    let localNames = try fm.contentsOfDirectory(atPath: root.path)
    for name in localNames where name.hasSuffix(".upload.json") || name.hasSuffix(".decision.json")
    {
      if localNames.contains(name + ".sent") { continue }
      let file = root.appendingPathComponent(name)
      let id =
        name.hasSuffix(".upload.json")
        ? String(name.prefix(36)) : try read(Decision.self, from: file).id
      let binding = root.appendingPathComponent(id + ".pair")
      if fm.fileExists(atPath: binding.path) {
        guard try read(String.self, from: binding) == channel else { continue }
      } else {
        try write(channel, to: binding)
      }
      let destination = remote.appendingPathComponent(name)
      if !fm.fileExists(atPath: destination.path) {
        try Data(contentsOf: file, options: .mappedIfSafe).write(to: destination, options: .atomic)
      }
      if (try? destination.resourceValues(forKeys: [.ubiquitousItemIsUploadedKey])
        .ubiquitousItemIsUploaded) == true
      {
        try write(true, to: root.appendingPathComponent(name + ".sent"))
      }
    }
    for name in try fm.contentsOfDirectory(atPath: remote.path) {
      guard
        name.range(
          of: "^[a-f0-9-]{36}\\.(ack|mac|[0-9]+\\.state)\\.json$", options: .regularExpression)
          != nil
      else { continue }
      let file = remote.appendingPathComponent(name)
      let copy = root.appendingPathComponent(name)
      guard !fm.fileExists(atPath: copy.path) else { continue }
      if (try? file.resourceValues(forKeys: [.ubiquitousItemDownloadingStatusKey])
        .ubiquitousItemDownloadingStatus) == .notDownloaded
      {
        try fm.startDownloadingUbiquitousItem(at: file)
        continue
      }
      let data = try Data(contentsOf: file)
      if name.hasSuffix("state.json") {
        let state = try decoder.decode(Review.self, from: data)
        guard name == state.id + "." + String(state.revision) + ".state.json" else { continue }
      } else if name.hasSuffix(".mac.json") {
        let upload = try decoder.decode(Upload.self, from: data)
        guard name == upload.id + ".mac.json",
          upload.files.allSatisfy({ file in
            SHA256.hash(data: file.data).map { String(format: "%02x", $0) }.joined() == file.hash
          })
        else { throw CaptureFailure("Waiting for a complete Mac original.") }
        try write(channel, to: root.appendingPathComponent(upload.id + ".pair"))
      } else {
        _ = try decoder.decode(Ack.self, from: data)
      }
      try data.write(to: copy, options: .atomic)
    }
  }

  func receipts() throws -> [Receipt] {
    let root = try local()
    let names = try fm.contentsOfDirectory(atPath: root.path)
    var states: [String: Review] = [:]
    var pending: [String: Decision] = [:]
    var conflicts: [String: String] = [:]
    for name in names where name.hasSuffix(".state.json") {
      let state = try read(Review.self, from: root.appendingPathComponent(name))
      if (states[state.id]?.revision ?? 0) < state.revision { states[state.id] = state }
    }
    for name in names where name.hasSuffix(".decision.json") {
      let decision = try read(Decision.self, from: root.appendingPathComponent(name))
      let ack = try? read(
        Ack.self, from: root.appendingPathComponent(String(name.prefix(36)) + ".ack.json"))
      if let ack, !ack.error.isEmpty {
        if decision.revision + 1 >= (states[decision.id]?.revision ?? 0) {
          conflicts[decision.id] = ack.error
        }
      } else if (states[decision.id]?.revision ?? 0) <= decision.revision {
        pending[decision.id] = decision
      }
    }
    return try names.filter { $0.hasSuffix(".upload.json") || $0.hasSuffix(".mac.json") }.map {
      name in
      let upload = try summary(file: root.appendingPathComponent(name))
      let review = states[upload.id]
      let status = review?.status ?? (names.contains(name + ".sent") ? "synced" : "local")
      let title = review?.fields.title ?? ""
      return Receipt(
        id: upload.id,
        title: title.isEmpty ? (upload.files.first?.name ?? String(upload.text.prefix(80))) : title,
        time: Date(timeIntervalSince1970: Double(upload.createdAt) / 1000), status: status,
        review: review, pending: pending[upload.id], conflict: conflicts[upload.id])
    }.sorted { $0.time > $1.time }
  }
}
