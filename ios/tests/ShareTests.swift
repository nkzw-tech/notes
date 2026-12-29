import CryptoKit
import Foundation

@main
struct ShareTests {
  static func main() throws {
    precondition(IdeeWriteBlock(["cloud": true, "stale": true]) != nil)
    precondition(IdeeWriteBlock(["cloud": true, "downloading": true]) != nil)
    precondition(IdeeWriteBlock(["cloud": true, "pending": true, "uploading": true]) == nil)
    let files = FileManager.default
    let temp = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let inbox = ShareInbox(root: temp.appendingPathComponent("inbox"))
    let workspace = temp.appendingPathComponent("workspace")
    try files.createDirectory(at: inbox.root, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: temp) }
    try files.createDirectory(at: workspace, withIntermediateDirectories: true)
    let folder = try Folder(workspace)
    let receiver = ShareReceiver()
    var blocked = [SharedNote]()
    var saved = [String]()
    func load(_ id: String = "current", draft: String? = nil) throws {
      var data = try folder.snapshot()
      try receiver.receive(
        inbox, folder: folder, workspace: id, draft: draft,
        snapshot: &data, saved: { _, path in saved.append(path) },
        blocked: { note, _ in blocked.append(note) })
    }
    func contents(_ path: String) throws -> String { try folder.read(path)["content"] as! String }
    func equal<T: Equatable>(_ a: T, _ b: T, line: UInt = #line) {
      precondition(a == b, "Failed at line \(line)")
    }
    func rejects(_ body: () throws -> Void) {
      do {
        try body()
        fatalError("Unexpected success")
      } catch {}
    }

    let initial = "# Journal\r\n\r\nText   \r\n"
    let path = "journal.md"
    let file = try folder.file(path)
    try Data(initial.utf8).write(to: file)
    try load()
    let catalog = try inbox.catalog()
    equal(catalog.notes.first?.title, "Journal")
    var first = try SharedNote(
      catalog: catalog, target: catalog.notes.first, text: "One\nTwo", hasImage: false)
    try inbox.enqueue(first, image: nil)
    try load("another")
    try load(draft: path)
    try equal(contents(path), initial)
    try equal(inbox.pending().first?.id, first.id)
    try load()
    let appended = initial + "\r\nOne\r\nTwo\r\n"
    try equal(contents(path), appended)
    equal(saved, [path])
    try equal(inbox.pending().count, 0)

    // Simulate termination between the verified write and removing its journal.
    first.expectedHash = try folder.read(path)["hash"] as? String
    try inbox.enqueue(first, image: nil)
    try load()
    try equal(contents(path), appended)
    try equal(inbox.pending().count, 0)

    let second = try SharedNote(
      catalog: catalog, target: catalog.notes.first, text: "Stale", hasImage: false)
    try inbox.enqueue(second, image: nil)
    try load()
    try load()
    equal(blocked.map(\.id), [second.id])
    // Revisit a deferred conflict after foregrounding or switching folders.
    receiver.resumeAlerts()
    try load()
    try load()
    equal(blocked.map(\.id), [second.id, second.id])
    try load("another")
    equal(blocked.count, 2)
    try load()
    try load()
    equal(blocked.map(\.id), [second.id, second.id, second.id])
    try equal(contents(path), appended)
    try equal(inbox.pending().count, 1)
    try receiver.makeCopy(second, in: inbox)
    try load()
    try equal(contents("stale.md"), "Stale\n")
    try equal(contents(path), appended)
    try equal(inbox.pending().count, 0)

    let image = Data(
      base64Encoded:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )!
    let third = try SharedNote(catalog: catalog, target: nil, text: "Journal", hasImage: true)
    try inbox.enqueue(third, image: image)
    try load()
    equal(saved.last, "journal (1).md")
    let url = try folder.storeImage(image, note: path)
    try equal(contents("journal (1).md"), "Journal\n\n![Image](\(url))\n")
    let dataURL = "data:image/png;base64," + image.base64EncodedString()
    try equal(folder.image(["path": path, "href": url]), dataURL)
    try equal(folder.image(["path": path, "href": url + "?v=1#asset"]), dataURL)
    try equal(folder.image(["path": "moved/journal.md", "href": "../" + url]), dataURL)
    rejects { _ = try folder.storeImage(Data("invalid".utf8), note: path) }
    for invalid in ["../bad.png", "%2e%2e/bad.png", "/bad.png", "https://example.org/img.png"] {
      rejects { _ = try folder.image(["path": path, "href": invalid]) }
    }
    try files.createSymbolicLink(
      at: workspace.appendingPathComponent("alias"),
      withDestinationURL: workspace.appendingPathComponent("assets"))
    rejects {
      _ = try folder.image([
        "path": path, "href": url.replacingOccurrences(of: "assets", with: "alias"),
      ])
    }
    try files.createDirectory(
      at: workspace.appendingPathComponent("moved"), withIntermediateDirectories: false)
    let source = try folder.read("journal (1).md")
    let moved = "Journal\n\n![Image](../\(url))\n"
    let args: Object = [
      "type": "move", "folder": "moved", "path": "journal (1).md",
      "content": moved, "baseHash": source["hash"]!,
    ]
    rejects {
      _ = try folder.perform("manage", args.merging(["baseHash": "changed"]) { _, new in new })
    }
    _ = try folder.perform("manage", args)
    try equal(contents("moved/journal (1).md"), moved)
    let updated = try inbox.catalog()
    let target = updated.notes.first { $0.path == path }!
    let a = try SharedNote(catalog: updated, target: target, text: "Three", hasImage: false)
    let b = try SharedNote(catalog: updated, target: target, text: "\nFour", hasImage: false)
    try inbox.enqueue(a, image: nil)
    try inbox.enqueue(b, image: nil)
    try load()
    try equal(contents(path), appended + "\r\nThree\r\n\r\nFour\r\n")
    try equal(inbox.pending().count, 0)
    rejects {
      _ = try SharedNote(
        catalog: updated, target: nil, text: String(repeating: "a", count: 2 * 1024 * 1024),
        hasImage: false)
    }
    let suite = "workspace-test-" + UUID().uuidString
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let bookmark = Data("bookmark".utf8)
    defaults.set(["current": bookmark, "other": bookmark], forKey: "bookmarks")
    defaults.set(bookmark, forKey: "settings.current")
    defaults.set("current", forKey: "active")
    func forget(_ id: String) throws {
      try forgetWorkspace(id, defaults: defaults, inbox: inbox)
    }
    rejects { try forget("unknown") }
    try forget("other")
    equal(defaults.string(forKey: "active"), "current")
    equal(defaults.dictionary(forKey: "bookmarks") as? [String: Data], ["current": bookmark])
    try equal(inbox.catalog().workspace, "current")
    try inbox.enqueue(a, image: nil)
    rejects { try forget("current") }
    equal(defaults.data(forKey: "settings.current"), bookmark)
    try equal(inbox.pending().first?.id, a.id)
    try inbox.finish(a)
    let original = try contents(path)
    try forget("current")
    equal(defaults.string(forKey: "active"), nil)
    equal(defaults.data(forKey: "settings.current"), nil)
    equal(defaults.dictionary(forKey: "bookmarks")?.count, 0)
    try equal(contents(path), original)
    rejects { _ = try inbox.catalog() }
    rejects { try inbox.enqueue(a, image: nil) }
    try inbox.publish(updated)

    let broken = inbox.root.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: broken, withIntermediateDirectories: false)
    try inbox.enqueue(
      try SharedNote(catalog: updated, target: nil, text: "Separate", hasImage: false), image: nil)
    rejects { try load() }
    try equal(contents("separate.md"), "Separate\n")
    print("Verified share delivery, conflict recovery, relative images and coordinated moves.")
  }
}
