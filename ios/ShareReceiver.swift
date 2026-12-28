import CryptoKit
import Foundation

// Runs on the same serial queue as autosave. Only the workspace that provided
// the chosen preview can deliver a request. A different folder is never a fallback.
final class ShareReceiver {
  private var published: ShareCatalog?
  private var reported = Set<UUID>()
  private var workspaceID: String?

  // Keep queued silences repeat polls only for this visit to the workspace.
  func resumeAlerts() {
    reported.removeAll()
  }

  func receive(
    _ inbox: ShareInbox, folder: Folder, workspace: String, draft: String?,
    snapshot: inout Object, saved: (UUID, String) -> Void, blocked: (SharedNote, String) -> Void
  ) throws {
    if workspaceID != workspace {
      workspaceID = workspace
      resumeAlerts()
    }
    guard folder.fileName == nil, var docs = snapshot["documents"] as? [Object] else { return }
    var chained = [String: (original: String, current: String)]()
    var unreadable = false
    let requests = try inbox.pending(unreadable: { unreadable = true })
    for var note in requests where note.workspace == workspace {
      if let path = note.path, path == draft { continue }
      do {
        if let base = note.baseHash, let path = note.path,
          let previous = chained[path], previous.original == base, note.expectedHash == nil
        {
          note.baseHash = previous.current
        }
        let result = try deliver(&note, from: inbox, to: folder)
        guard let path = result["path"] as? String, let hash = result["hash"] as? String else {
          throw Problem("Check the saved note.")
        }
        if let base = note.baseHash {
          chained[path] = (chained[path]?.original ?? base, hash)
        }
        if let index = docs.firstIndex(where: { $0["path"] as? String == path }) {
          docs[index] = result
        } else {
          docs.append(result)
        }
        try inbox.finish(note)
        reported.remove(note.id)
        saved(note.id, path)
      } catch {
        if reported.insert(note.id).inserted { blocked(note, error.localizedDescription) }
      }
    }
    snapshot["documents"] = docs

    let notes = docs.sorted { ($0["mtimeMs"] as? Double ?? 0) > ($1["mtimeMs"] as? Double ?? 0) }
      .compactMap { doc -> ShareCatalog.Note? in
        guard let path = doc["path"] as? String, let hash = doc["hash"] as? String,
          hash != "cloud-only", let text = doc["content"] as? String
        else { return nil }
        let title =
          text.hasPrefix("# ") ? String(text.dropFirst(2).prefix(80).prefix { !$0.isNewline }) : ""
        return .init(path: path, hash: hash, title: title, ending: String(text.suffix(180)))
      }
    let catalog = ShareCatalog(
      workspace: workspace, name: folder.files.displayName(atPath: folder.url.path),
      notes: notes)
    if catalog != published {
      try inbox.publish(catalog)
      published = catalog
    }
    if unreadable { throw Problem("A shared note couldn’t be read.") }
  }

  // A user may request a separate copy after a conflict. Never recreate a
  // request which a subsequent poll has already delivered.
  func makeCopy(_ request: SharedNote, in inbox: ShareInbox) throws {
    guard var note = try inbox.pending().first(where: { $0.id == request.id }) else { return }
    note.baseHash = nil
    note.path = nil
    note.expectedHash = nil
    try inbox.update(note)
    reported.remove(request.id)
  }

  private func deliver(_ note: inout SharedNote, from inbox: ShareInbox, to folder: Folder) throws
    -> Object
  {
    let changed = Problem("The destination changed since you shared this.")
    var current = ""
    if let path = note.path {
      let item = try folder.file(path)
      if let reason = IdeeWriteBlock(IdeeCloudState(item)) { throw Problem(reason) }
      if note.baseHash != nil || folder.files.fileExists(atPath: item.path) {
        let document = try folder.read(path)
        if let expected = note.expectedHash, expected == document["hash"] as? String {
          return document
        }
        guard let hash = note.baseHash, document["hash"] as? String == hash,
          let content = document["content"] as? String
        else { throw changed }
        current = content
      }
    } else {
      var index = 0
      while folder.files.fileExists(atPath: try folder.file(note.newName(index: index)).path) {
        index += 1
      }
      note.path = note.newName(index: index)
    }
    guard let path = note.path else { throw changed }
    var image: String?
    if note.hasImage {
      let bytes = try Data(contentsOf: inbox.directory(note).appendingPathComponent("image"))
      image = try folder.storeImage(bytes, note: path)
    }
    let content = note.appending(to: current, image: image)
    let hash = SHA256.hash(data: Data(content.utf8)).map { String(format: "%02x", $0) }.joined()
    if let expected = note.expectedHash, expected != hash { throw changed }
    note.expectedHash = hash
    try inbox.update(note)
    var args: Object = ["content": content, "path": path]
    let record: Object
    if let base = note.baseHash {
      args["baseHash"] = base
      let saved = try folder.perform("save", args)
      guard saved["status"] as? String == "saved", let result = saved["document"] as? Object
      else { throw changed }
      record = result
    } else {
      record = try folder.perform("restore", args)
    }
    guard record["hash"] as? String == hash else { throw changed }
    return record
  }
}
