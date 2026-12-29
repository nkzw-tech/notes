import Darwin
import Foundation

struct Problem: LocalizedError {
  let text: String
  init(_ text: String) { self.text = text }
  var errorDescription: String? { text }
}

// The extension never receives bookmarks, workspace paths on disk or permission to edit notes.
struct ShareCatalog: Codable, Equatable {
  struct Note: Codable, Equatable, Identifiable {
    let path: String
    let hash: String
    let title: String
    let ending: String
    var id: String { path }
  }
  let workspace: String
  let name: String
  let notes: [Note]
}

struct SharedNote: Codable {
  private(set) var id = UUID()
  private(set) var created = Date()
  let workspace: String
  let text: String
  let hasImage: Bool
  var path: String?
  var baseHash: String?

  // Journal the exact planned write before touching the destination. A retry can
  // verify it even if the process was killed between writing and removing the request.
  var expectedHash: String?

  init(catalog: ShareCatalog, target: ShareCatalog.Note?, text: String, hasImage: Bool) throws {
    guard text.utf8.count <= 2 * 1024 * 1024, !text.contains("\0"),
      hasImage || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { throw Problem("Share an image or up to 2 MB of text.") }
    self.workspace = catalog.workspace
    self.text = text
    self.hasImage = hasImage
    path = target?.path
    baseHash = target?.hash
    guard
      appending(to: "", image: hasImage ? "assets/image-0000000000000000.jpeg" : nil).utf8.count
        <= 2 * 1024 * 1024
    else { throw Problem("Shorten this note to fit within 2 MB.") }
  }

  func appending(to current: String, image: String?) -> String {
    let newline = current.first(where: \.isNewline).map(String.init) ?? "\n"
    var result = current
    if !result.isEmpty {
      let existing = result.suffix(2).reversed().prefix(while: \.isNewline).count
      let leading = text.prefix(2).prefix(while: \.isNewline).count
      result += String(repeating: newline, count: max(0, 2 - existing - leading))
    }
    var addition = text.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
      .joined(separator: newline)
    if let image {
      if !addition.isEmpty { addition += newline + newline }
      addition += "![Image](\(image))"
    }
    result += addition
    if result.last?.isNewline != true { result += newline }
    return result
  }

  func newName(index: Int) -> String {
    let first = text.prefix { !$0.isNewline }
    let title = first.prefix(
      upTo: first.range(of: "https?://", options: [.regularExpression, .caseInsensitive])?
        .lowerBound ?? first.endIndex)
    let slug = title.lowercased().prefix(60).split { !$0.isLetter && !$0.isNumber }
      .joined(separator: "-")
    let name = slug.isEmpty || slug == "agents" || slug.utf8.count > 200 ? "shared-note" : slug
    return name + (index == 0 ? "" : " (\(index))") + ".md"
  }
}

struct ShareInbox {
  let root: URL

  static func shared() throws -> ShareInbox {
    guard let bundle = Bundle.main.bundleIdentifier else {
      throw Problem("Missing app identifier.")
    }
    #if SHARE_EXTENSION
      let host = String(bundle.dropLast(".share".count))
    #else
      let host = bundle
    #endif
    guard
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: "group." + host)
    else { throw Problem("Idee can’t access shared storage on this device.") }
    var url = container.appendingPathComponent("Shares", isDirectory: true)
    try FileManager.default.createDirectory(
      at: url, withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.complete])
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try url.setResourceValues(values)
    return ShareInbox(root: url)
  }

  var index: URL { root.appendingPathComponent("notes.json") }
  func catalog() throws -> ShareCatalog {
    guard FileManager.default.fileExists(atPath: index.path) else {
      throw Problem("Open a workspace in Idee before sharing.")
    }
    return try JSONDecoder().decode(ShareCatalog.self, from: Data(contentsOf: index))
  }

  func publish(_ catalog: ShareCatalog) throws {
    try JSONEncoder().encode(catalog).write(to: index, options: [.atomic, .completeFileProtection])
  }

  func directory(_ note: SharedNote) -> URL {
    root.appendingPathComponent(note.id.uuidString, isDirectory: true)
  }

  // The share extension can still be open while the app removes a workspace.
  // Serialize its final delivery with checking the queue and retiring the catalog.
  private func withInboxLock(_ body: () throws -> Void) throws {
    let lock = open(root.appendingPathComponent(".lock").path, O_CREAT | O_RDWR, 0o600)
    guard lock >= 0 else { throw Problem("Couldn’t access shared notes.") }
    defer { close(lock) }
    guard flock(lock, LOCK_EX) == 0 else { throw Problem("Couldn’t lock shared notes.") }
    try body()
  }

  func forget(_ workspace: String) throws {
    try withInboxLock {
      var unreadable = false
      let notes = try pending { unreadable = true }
      guard !unreadable, !notes.contains(where: { $0.workspace == workspace }) else {
        throw Problem("Finish saving shared notes before removing this workspace.")
      }
      if FileManager.default.fileExists(atPath: index.path), try catalog().workspace == workspace {
        try FileManager.default.removeItem(at: index)
      }
    }
  }

  func enqueue(_ note: SharedNote, image: Data?) throws {
    guard note.hasImage == (image != nil) else { throw Problem("Check the shared image.") }
    let files = FileManager.default
    let staging = root.appendingPathComponent("." + note.id.uuidString, isDirectory: true)
    try files.createDirectory(at: staging, withIntermediateDirectories: false)
    defer { try? files.removeItem(at: staging) }
    try image?.write(to: staging.appendingPathComponent("image"), options: .completeFileProtection)
    try JSONEncoder().encode(note).write(
      to: staging.appendingPathComponent("note.json"),
      options: .completeFileProtection)
    // This rename publishes the text and image as a single item.
    try withInboxLock {
      guard try catalog().workspace == note.workspace else {
        throw Problem("The workspace changed. Open it in Idee and share again.")
      }
      try files.moveItem(at: staging, to: directory(note))
    }
  }

  func update(_ note: SharedNote) throws {
    try JSONEncoder().encode(note).write(
      to: directory(note).appendingPathComponent("note.json"),
      options: [.atomic, .completeFileProtection])
  }

  func finish(_ note: SharedNote) throws {
    // Retire before deleting so interrupted cleanup never leaves a broken queue item.
    let retired = root.appendingPathComponent(".done-" + note.id.uuidString)
    try FileManager.default.moveItem(at: directory(note), to: retired)
    try? FileManager.default.removeItem(at: retired)
  }

  func pending(unreadable: () -> Void = {}) throws -> [SharedNote] {
    let dirs = try FileManager.default.contentsOfDirectory(
      at: root, includingPropertiesForKeys: nil,
      options: .skipsHiddenFiles)
    return dirs.compactMap { dir -> SharedNote? in
      guard let id = UUID(uuidString: dir.lastPathComponent) else { return nil }
      guard let bytes = try? Data(contentsOf: dir.appendingPathComponent("note.json")),
        let note = try? JSONDecoder().decode(SharedNote.self, from: bytes), note.id == id
      else {
        unreadable()
        return nil
      }
      return note
    }.sorted { $0.created < $1.created }
  }
}
