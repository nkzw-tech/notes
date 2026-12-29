import CryptoKit
import Foundation

typealias Object = [String: Any]

// Forget only the device's references, even when the original folder is unavailable.
func forgetWorkspace(_ id: String, defaults: UserDefaults, inbox: ShareInbox) throws {
  guard var bookmarks = defaults.dictionary(forKey: "bookmarks") as? [String: Data],
    bookmarks.removeValue(forKey: id) != nil
  else { throw Problem("Choose a saved workspace.") }
  try inbox.forget(id)
  if defaults.string(forKey: "active") == id { defaults.removeObject(forKey: "active") }
  defaults.removeObject(forKey: "settings." + id)
  defaults.set(bookmarks, forKey: "bookmarks")
}

// Mutations are serialized. Coordinated reads can run independently of directory scans.
final class Folder {
  let url: URL
  let scoped: Bool
  let fileName: String?
  let files = FileManager.default
  let limit = 2 * 1024 * 1024
  init(_ url: URL, singleFile: Bool = false) throws {
    fileName = singleFile ? url.lastPathComponent : nil
    self.url = url
    scoped = url.startAccessingSecurityScopedResource()
    guard FileManager.default.isReadableFile(atPath: url.path) else {
      throw Problem("Open the folder again in Files.")
    }
  }
  deinit { if scoped { url.stopAccessingSecurityScopedResource() } }
  func file(_ path: String) throws -> URL {
    let parts = path.components(separatedBy: "/")
    guard let name = parts.last, !name.hasPrefix("_"), path.lowercased() != "agents.md",
      ["md", "markdown"].contains((name as NSString).pathExtension.lowercased()),
      !path.contains("\\"), !path.contains(":"), !path.contains("\0"),
      parts.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") && $0 != "node_modules" })
    else { throw Problem("Invalid Markdown path.") }
    if let fileName {
      guard fileName == path, (try? files.destinationOfSymbolicLink(atPath: url.path)) == nil else {
        throw Problem("Open that file separately.")
      }
      return url
    }
    var dest = url
    for part in parts {
      dest = dest.appendingPathComponent(part)
      if (try? files.destinationOfSymbolicLink(atPath: dest.path)) != nil {
        throw Problem("Linked files cannot be opened.")
      }
    }
    return dest
  }
  func record(_ item: URL, _ path: String) throws -> Object {
    let values = try item.resourceValues(forKeys: [
      .isRegularFileKey, .fileSizeKey, .contentModificationDateKey,
    ])
    guard values.isRegularFile == true, (values.fileSize ?? 0) <= limit else {
      throw Problem("Choose a Markdown file under 2 MB.")
    }
    let bytes = try Data(contentsOf: item)
    guard let content = String(data: bytes, encoding: .utf8) else {
      throw Problem("Idee requires UTF-8 text.")
    }
    let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    return [
      "content": content, "path": path, "hash": hash,
      "mtimeMs": (values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000,
    ]
  }
  func read(_ path: String) throws -> Object {
    let item = try file(path)
    if IdeeCloudState(item)["missing"] as? Bool == true { throw Problem("Download the note first.") }
    var error: NSError?
    var result: Result<Object, Error>?
    NSFileCoordinator().coordinate(readingItemAt: item, options: [], error: &error) { source in
      result = Result {
        guard source.standardizedFileURL == (try self.file(path)).standardizedFileURL else {
          throw Problem("The file moved. Open it again.")
        }
        return try self.record(source, path)
      }
    }
    if let error { throw error }
    guard let result else { throw Problem("The note is unavailable.") }
    return try result.get()
  }

  private func markdownFiles(onFolder: (String) -> Void = { _ in }) throws -> [(String, URL)] {
    if let fileName { return [(fileName, try file(fileName))] }
    var results = [(String, URL)]()
    func visit(_ directory: URL, prefix: String) throws {
      let keys: Set<URLResourceKey> = [
        .isDirectoryKey, .isSymbolicLinkKey, .isRegularFileKey, .isPackageKey,
      ]
      let entries = try files.contentsOfDirectory(
        at: directory, includingPropertiesForKeys: Array(keys), options: .skipsHiddenFiles)
      for item in entries {
        let name = item.lastPathComponent
        guard !name.hasPrefix("."), name != "node_modules" else { continue }
        let values = try item.resourceValues(forKeys: keys)
        if values.isSymbolicLink == true { continue }
        let path = prefix + name
        if values.isDirectory == true && values.isPackage != true {
          guard !name.contains("\\"), !name.contains(":") else { continue }
          onFolder(path)
          try visit(item, prefix: path + "/")
        } else if values.isRegularFile == true, (try? file(path)) != nil {
          results.append((path, item))
        }
      }
    }
    try visit(url, prefix: "")
    return results.sorted { $0.0 < $1.0 }
  }
  func preview() throws -> (paths: [String], populated: Bool) {
    let entries = try files.contentsOfDirectory(atPath: url.path)
    return (try markdownFiles().map { $0.0 }, entries.contains { $0 != ".DS_Store" })
  }

  private func move(_ from: URL, _ to: URL, expected: String? = nil, content: String? = nil) throws {
    var error: NSError?
    var result: Result<Void, Error>?
    let coordinator = NSFileCoordinator()
    coordinator.coordinate(
      writingItemAt: from, options: .forMoving, writingItemAt: to, options: [], error: &error
    ) { source, target in
      result = Result {
        guard source.standardizedFileURL == from.standardizedFileURL,
          target.standardizedFileURL == to.standardizedFileURL
        else { throw Problem("Review the folder again.") }
        if let expected, try self.record(source, source.lastPathComponent)["hash"] as? String != expected {
          throw Problem("The file changed on disk. Review it first.")
        }
        if let content, content.utf8.count > self.limit { throw Problem("The note exceeds 2 MB.") }
        try self.files.moveItem(at: source, to: target)
        if let content {
          do {
            try Data(content.utf8).write(to: target, options: .atomic)
          } catch {
            try self.files.moveItem(at: target, to: source)
            throw error
          }
        }
        coordinator.item(at: source, didMoveTo: target)
      }
    }
    if let error { throw error }
    guard let result else { throw Problem("The file is unavailable.") }
    try result.get()
  }
  func organize(_ plan: Object, paths: [String]) throws {
    let allowed: Set<String> = ["docs", "meetings", "interviews", "people", "reports"]
    guard fileName == nil, let directories = plan["directories"] as? [String],
      directories.contains("docs"), allowed.isSuperset(of: directories),
      let moves = plan["moves"] as? [[String: String]]
    else { throw Problem("Review the folders again.") }
    var known = Set(paths)
    var destinations = Set<String>()
    var pending = [(URL, URL)]()
    for request in moves {
      guard let path = request["path"], known.remove(path) != nil,
        let directory = request["directory"], directories.contains(directory)
      else { throw Problem("Review the selected files again.") }
      let source = try file(path)
      let target = try file(directory + "/" + source.lastPathComponent)
      guard try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true,
        destinations.insert(target.path.lowercased()).inserted,
        !files.fileExists(atPath: target.path)
      else { throw Problem("Check for missing or duplicate files before organizing.") }
      pending.append((source, target))
    }
    var completed = [(URL, URL)]()
    var created = [URL]()
    do {
      for name in directories {
        let directory = try file(name + "/note.md").deletingLastPathComponent()
        var isFolder: ObjCBool = false
        if files.fileExists(atPath: directory.path, isDirectory: &isFolder) {
          guard isFolder.boolValue else { throw Problem("A file has the same name as a folder.") }
        } else {
          try files.createDirectory(at: directory, withIntermediateDirectories: false)
          created.append(directory)
        }
      }
      for (source, target) in pending {
        try move(source, target)
        completed.append((source, target))
      }
    } catch {
      for (source, target) in completed.reversed() { try? move(target, source) }
      for directory in created {
        _ = directory.withUnsafeFileSystemRepresentation { path in path.map { rmdir($0) } }
      }
      throw error
    }
  }
  func snapshot() throws -> Object {
    var docs = [Object]()
    var folders = [String]()
    for (path, item) in try markdownFiles(onFolder: { folders.append($0) }) {
      if IdeeCloudState(item)["missing"] as? Bool == true {
        docs.append(["path": path, "hash": "cloud-only", "content": "", "mtimeMs": 0])
        continue
      }
      var error: NSError?
      var result: Result<Object, Error>?
      NSFileCoordinator().coordinate(readingItemAt: item, options: [], error: &error) {
        coordinated in
        result = Result { try self.record(coordinated, path) }
      }
      if let error { throw error }
      if let result { docs.append(try result.get()) }
    }
    return ["documents": docs, "folders": folders.sorted()]
  }
  private func deleteFolder(_ folder: String, _ args: Object) throws -> Object {
    guard !folder.isEmpty, let listed = args["folders"] as? [String],
      let docs = args["documents"] as? [[String: String]]
    else { throw Problem("Choose a folder.") }
    let target = try file(folder + "/note.md").deletingLastPathComponent()
    let changed = Problem("The folder changed. Review its contents before deleting it.")
    var hashes = [String: String]()
    for doc in docs {
      guard let path = doc["path"], path.hasPrefix(folder + "/"), let hash = doc["hash"]
      else { throw changed }
      hashes[path] = hash
    }
    if !hashes.isEmpty {
      let names = hashes.keys.map { ($0 as NSString).lastPathComponent }
      for (other, item) in try markdownFiles() where !other.hasPrefix(folder + "/") {
        if IdeeCloudState(item)["missing"] as? Bool == true {
          throw Problem("Download all notes before checking references for deletion.")
        }
        let content = try String(contentsOf: item, encoding: .utf8)
        if names.contains(where: { content.contains($0) }) {
          throw Problem("Remove references in other notes first.")
        }
      }
    }
    var error: NSError?
    var result: Result<Void, Error>?
    NSFileCoordinator().coordinate(writingItemAt: target, options: .forDeleting, error: &error) {
      coordinated in
      result = Result {
        guard coordinated.standardizedFileURL == target.standardizedFileURL else { throw changed }
        var remaining = Set(listed)
        func verify(_ directory: URL, _ path: String) throws {
          guard remaining.remove(path) != nil else { throw changed }
          let keys: Set<URLResourceKey> = [.isSymbolicLinkKey, .isDirectoryKey, .isPackageKey, .isRegularFileKey]
          for item in try self.files.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys)) {
            let child = path + "/" + item.lastPathComponent
            let info = try item.resourceValues(forKeys: keys)
            guard info.isSymbolicLink != true else { throw changed }
            if info.isDirectory == true && info.isPackage != true {
              _ = try self.file(child + "/note.md")
              try verify(item, child)
            } else if info.isRegularFile == true && item.lastPathComponent == ".DS_Store" {
              continue
            } else {
              guard info.isRegularFile == true, let hash = hashes.removeValue(forKey: child) else {
                throw Problem("This folder contains items outside Idee. Move those items first.")
              }
              _ = try self.file(child)
              guard IdeeWriteBlock(IdeeCloudState(item)) == nil, try self.record(item, child)["hash"] as? String == hash else { throw changed }
            }
          }
        }
        try verify(coordinated, folder)
        guard remaining.isEmpty, hashes.isEmpty else { throw changed }
        try self.files.trashItem(at: coordinated, resultingItemURL: nil)
      }
    }
    if let error { throw error }
    guard let result else { throw Problem("The folder is unavailable.") }
    try result.get()
    return ["folder": folder]
  }

  private func manage(_ args: Object) throws -> Object {
    let type = args["type"] as? String
    let name = args["name"] as? String ?? ""
    let folder = args["folder"] as? String ?? ""
    let prefix = folder.isEmpty ? "" : folder + "/"
    if type == "folder" || type == "rename" || type == "renameFolder" {
      guard !name.isEmpty, !name.hasPrefix("."), !name.hasSuffix("."), !name.contains("/"),
        name == name.trimmingCharacters(in: .whitespacesAndNewlines),
        name.rangeOfCharacter(from: .controlCharacters) == nil
      else { throw Problem("Choose a visible name without slashes or surrounding spaces.") }
    }
    switch type {
    case "deleteFolder":
      return try deleteFolder(folder, args)
    case "renameFolder":
      guard !folder.isEmpty else { throw Problem("Choose a folder inside this workspace.") }
      let parent = folder.range(of: "/", options: .backwards)?.upperBound ?? folder.startIndex
      let next = String(folder[..<parent]) + name
      let source = try file(folder + "/note.md").deletingLastPathComponent()
      let target = try file(next + "/note.md").deletingLastPathComponent()
      guard try source.resourceValues(forKeys: [.isDirectoryKey]).isDirectory == true else {
        throw Problem("Choose an existing folder.")
      }
      if next != folder { try move(source, target) }
      return ["folder": next]
    case "folder":
      let path = prefix + name
      let destination = try file(path + "/note.md").deletingLastPathComponent()
      try files.createDirectory(at: destination, withIntermediateDirectories: false)
      return ["folder": path]
    case "create":
      var index = 0
      while true {
        let path = prefix + (index == 0 ? "untitled.md" : "untitled (\(index)).md")
        do {
          return ["document": try perform("restore", ["path": path, "content": args["content"] as? String ?? ""])]
        } catch CocoaError.fileWriteFileExists {
          index += 1
        }
      }
    case "rename", "move":
      guard let path = args["path"] as? String, let hash = args["baseHash"] as? String
      else { throw Problem("Choose a Markdown file.") }
      let split = path.range(of: "/", options: .backwards)?.upperBound ?? path.startIndex
      let next = type == "rename" ? String(path[..<split]) + name : prefix + String(path[split...])
      let source = try file(path)
      if let reason = IdeeWriteBlock(IdeeCloudState(source)) { throw Problem(reason) }
      let target = try file(next)
      if next != path { try move(source, target, expected: hash, content: type == "move" ? args["content"] as? String : nil) }
      return ["document": try record(target, next)]
    default:
      throw Problem("Unknown file action.")
    }
  }

  func perform(_ method: String, _ args: Object) throws -> Object {
    if fileName != nil && !["save", "restore"].contains(method) {
      throw Problem("Open a workspace to use this action.")
    }
    if method == "manage" { return try manage(args) }
    var path = args["path"] as? String ?? ""
    var content = args["content"] as? String ?? ""
    if method == "create" {
      guard let title = args["title"] as? String, let kind = args["kind"] as? String,
        let directory = [
          "doc": "docs", "person": "people", "report": "reports", "interview": "interviews",
          "meeting": "meetings",
        ][kind], !title.contains("\n"), title.count <= 120
      else { throw Problem("Check the note title.") }
      let slug = title.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).joined(
        separator: "-")
      guard !slug.isEmpty else { throw Problem("Choose a title with letters or numbers.") }
      if kind == "doc" && args["organized"] as? Bool != true {
        path = slug == "agents" ? "agents-note.md" : slug + ".md"
      } else {
        let parent = try file(directory + "/note.md").deletingLastPathComponent()
        try files.createDirectory(at: parent, withIntermediateDirectories: true)
        path = directory + "/" + slug + ".md"
      }
      content = "# " + title + "\n"
      if kind == "meeting" { content += "\n## Agenda\n\n- \n\n## Follow-ups\n\n- [ ] \n" }
      if ["person", "interview", "report"].contains(kind) {
        func template(_ name: String) throws -> String {
          let relative = directory + "/" + name + ".md"
          let custom = url.appendingPathComponent(relative)
          let original = Bundle.main.bundleURL.appendingPathComponent(
            "workspace-starter/" + relative)
          let source =
            files.fileExists(atPath: custom.path)
              && custom.resolvingSymlinksInPath().path.hasPrefix(
                url.resolvingSymlinksInPath().path + "/")
            ? custom : original
          return try String(contentsOf: source, encoding: .utf8)
        }
        content += try template("_template").split(
          separator: "\n", omittingEmptySubsequences: false
        ).dropFirst().joined(separator: "\n")
        if kind == "interview" { content += "\n" + (try template("_behavioral")) }
      }
    }
    if method == "create" {
      var details = [String]()
      if let name = args["person"] as? String, !name.isEmpty, !name.contains("\n") {
        details.append("**With:** " + name)
      }
      if let day = args["when"] as? String, !day.isEmpty {
        details.append("**When:** " + day.replacingOccurrences(of: "T", with: " "))
      }
      if !details.isEmpty, let index = content.firstIndex(of: "\n") {
        content.insert(contentsOf: "\n\n" + details.joined(separator: "\n\n"), at: index)
      }
    }
    let item = try file(path)
    guard content.utf8.count <= limit else { throw Problem("The note exceeds 2 MB.") }
    var error: NSError?
    var result: Result<Object, Error>?
    let remove = method == "delete" || method == "complete"
    if method == "save", let reason = IdeePrepareNoteWrite(item) { throw Problem(reason) }
    if remove && (args["baseHash"] as? String == "cloud-only" || IdeeCloudState(item)["missing"] as? Bool == true) {
      throw Problem("Download the note before deleting it.")
    }
    NSFileCoordinator().coordinate(
      writingItemAt: item, options: remove ? .forDeleting : [], error: &error
    ) { coordinated in
      result = Result {
        guard coordinated.standardizedFileURL == (try self.file(path)).standardizedFileURL else {
          throw Problem("The file moved. Reopen it before editing.")
        }
        if remove || method == "save", let reason = IdeeWriteBlock(IdeeCloudState(coordinated)) {
          throw Problem(reason)
        }
        if remove {
          let allowOffline = method == "delete" && args["allowOffline"] as? Bool == true
            && args["baseHash"] is String
          let docs = try self.snapshotForLinks(excluding: path, allowOffline: allowOffline)
          guard !docs.contains(where: { $0.contains(item.lastPathComponent) }) else {
            throw Problem("Remove references in other notes first.")
          }
          if let expected = args["baseHash"] as? String, try self.record(coordinated, path)["hash"] as? String != expected {
            throw Problem("The file changed on disk. Review it first.")
          }
          try self.files.removeItem(at: coordinated)
          return ["path": path]
        }
        if method == "save" {
          let old = try self.record(coordinated, path)
          if old["hash"] as? String != args["baseHash"] as? String {
            return ["status": "conflict", "document": old]
          }
          try Data(content.utf8).write(to: coordinated, options: .atomic)
          return ["status": "saved", "document": try self.record(coordinated, path)]
        }
        try Data(content.utf8).write(to: coordinated, options: .withoutOverwriting)
        return try self.record(coordinated, path)
      }
    }
    if let error { throw error }
    guard let result else { throw Problem("The folder is unavailable.") }
    return try result.get()
  }
  private func snapshotForLinks(excluding: String, allowOffline: Bool) throws -> [String] {
    var texts = [String]()
    for (other, item) in try markdownFiles() where other != excluding {
      if IdeeCloudState(item)["missing"] as? Bool == true {
        if allowOffline { continue }
        throw Problem("Download all notes before checking references for deletion.")
      }
      texts.append(try String(contentsOf: item, encoding: .utf8))
    }
    return texts
  }
}
