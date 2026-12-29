import UIKit
import UniformTypeIdentifiers
import UserNotifications
import WebKit

@main
final class Application: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Cancel requests left on this device by earlier versions of Notes.
    UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = SceneDelegate.self
    return configuration
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func sceneDidEnterBackground(_ scene: UIScene) {
    (window?.rootViewController as? IdeeController)?.presentNote(false)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    (window?.rootViewController as? IdeeController)?.presentNote(true)
    (window?.rootViewController as? IdeeController)?.resumeShareAlerts()
  }

  func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = IdeeController()
    self.window = window
    window.makeKeyAndVisible()
  }
}

final class Resources: NSObject, WKURLSchemeHandler {
  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    do {
      guard let url = task.request.url, url.host == "app" else {
        throw Problem("Invalid resource.")
      }
      // On device the bundle may be under /private/var while Foundation
      // returns /var for a standardized child. Compare canonical paths.
      let dist = Bundle.main.bundleURL.appendingPathComponent("dist", isDirectory: true)
        .resolvingSymlinksInPath()
      let item = dist.appendingPathComponent(url.path).resolvingSymlinksInPath()
      guard item.path.hasPrefix(dist.path + "/") else { throw Problem("Invalid resource.") }
      let bytes = try Data(contentsOf: item)
      let mime =
        [
          "js": "text/javascript", "css": "text/css", "html": "text/html", "woff2": "font/woff2",
          "svg": "image/svg+xml",
        ][item.pathExtension] ?? "application/octet-stream"
      task.didReceive(
        URLResponse(
          url: url, mimeType: mime, expectedContentLength: bytes.count, textEncodingName: nil))
      task.didReceive(bytes)
      task.didFinish()
    } catch { task.didFailWithError(error) }
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
typealias Reply = (Any?, String?) -> Void

// A presenter only signals a change. Reads run on the file queue after
// coordination completes, never synchronously in the presenter callback.
final class ActiveNotePresenter: NSObject, NSFilePresenter {
  let presentedItemURL: URL?
  let presentedItemOperationQueue = OperationQueue.main
  weak var web: WKWebView?

  init(_ url: URL, web: WKWebView?) {
    presentedItemURL = url
    self.web = web
  }

  func presentedItemDidChange() {
    web?.evaluateJavaScript("window.dispatchEvent(new Event('idee-note-change'))")
  }
  func presentedItemDidMove(to newURL: URL) { presentedItemDidChange() }
  func presentedItemDidGain(_ version: NSFileVersion) { presentedItemDidChange() }
}

final class IdeeController: UIViewController, WKScriptMessageHandlerWithReply,
  UIDocumentPickerDelegate, WKNavigationDelegate, WKUIDelegate, UIGestureRecognizerDelegate
{
  var web: WKWebView?
  private var watchedURL: URL?
  private var presenter: ActiveNotePresenter?
  func presentNote(_ active: Bool) {
    if let presenter { NSFileCoordinator.removeFilePresenter(presenter) }
    presenter = nil
    if active, let watchedURL {
      let next = ActiveNotePresenter(watchedURL, web: web)
      NSFileCoordinator.addFilePresenter(next)
      presenter = next
    }
  }
  private let sidebarPan = UIPanGestureRecognizer()
  private var sidebarOpen = false
  let defaults = UserDefaults.standard
  let queue = DispatchQueue(label: "notes.files")
  // A foreground read should not sit behind a full workspace inventory.
  let activeReads = DispatchQueue(label: "notes.active", qos: .userInitiated)
  private let receiver = ShareReceiver()
  private lazy var inbox = try? ShareInbox.shared()
  private var shareMessage: UIView?
  private var shareAlerts = [(SharedNote, String)]()
  private var activeShareAlert: UUID?
  private var reportedStorageError = false
  var folder: Folder?
  var pickerReply: Reply?
  var pickingMarkdown = false
  var pickingSettings = false
  var fileID: String?
  var currentRoot: String { fileID ?? active }
  var picked: (id: String, bookmark: Data, paths: [String])?
  var bookmarks: [String: Data] {
    defaults.dictionary(forKey: "bookmarks") as? [String: Data] ?? [:]
  }
  var active: String { defaults.string(forKey: "active") ?? "" }
  override func viewDidLoad() {
    super.viewDidLoad()
    let configuration = WKWebViewConfiguration()
    configuration.ignoresViewportScaleLimits = false
    configuration.setURLSchemeHandler(Resources(), forURLScheme: "notes")
    configuration.userContentController.addScriptMessageHandler(
      self, contentWorld: .page, name: "notes")
    let browser = WKWebView(frame: view.bounds, configuration: configuration)
    browser.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    browser.navigationDelegate = self
    browser.uiDelegate = self
    browser.scrollView.pinchGestureRecognizer?.isEnabled = false
    browser.scrollView.contentInsetAdjustmentBehavior = .never
    view.addSubview(browser)
    sidebarPan.addTarget(self, action: #selector(panSidebar))
    sidebarPan.delegate = self
    sidebarPan.maximumNumberOfTouches = 1
    sidebarPan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    sidebarPan.isEnabled = false
    browser.addGestureRecognizer(sidebarPan)
    web = browser
    browser.load(URLRequest(url: URL(string: "notes://app/index.html")!))
  }
  // Gate on the initial touch, before the pan threshold moves it out of the leading quarter.
  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard let web, web.bounds.width <= 780, web.scrollView.zoomScale == 1,
      presentedViewController == nil else { return false }
    return sidebarOpen || touch.location(in: web).x <= min(112, web.bounds.width / 4)
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    let velocity = sidebarPan.velocity(in: web)
    return (sidebarOpen ? -velocity.x : velocity.x) > abs(velocity.y)
  }

  // Let vertical drags through to the nested WebKit scroll views as soon as direction is known.
  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    other === (other.view as? UIScrollView)?.panGestureRecognizer
  }

  @objc private func panSidebar() {
    let phase: String
    switch sidebarPan.state {
    case .began: phase = "start"
    case .changed: phase = "move"
    case .ended: phase = "end"
    default: phase = "cancel"
    }
    let distance = sidebarPan.translation(in: web).x
    let velocity = sidebarPan.velocity(in: web).x
    web?.evaluateJavaScript("window.ideeSidebarPan?.('\(phase)', \(distance), \(velocity))")
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    if url.scheme == "notes" && url.host == "app" {
      decisionHandler(.allow)
      return
    }
    if action.navigationType == .linkActivated, ["https", "http"].contains(url.scheme) {
      UIApplication.shared.open(url)
    }
    decisionHandler(.cancel)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
  func open(_ id: String) throws {
    guard let data = bookmarks[id] else { throw Problem("Choose the workspace again.") }
    var stale = false
    let url = try URL(
      resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
    let next = try Folder(url)
    if stale {
      var updated = bookmarks
      updated[id] = try url.bookmarkData(options: .minimalBookmark)
      defaults.set(updated, forKey: "bookmarks")
    }
    folder = next
    fileID = nil
    defaults.removeObject(forKey: "openFile")
    defaults.set(id, forKey: "active")
  }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    pickingSettings = false
    pickerReply?(["canceled": true], nil)
    pickerReply = nil
  }
  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL])
  {
    defer { pickerReply = nil }
    do {
      guard let url = urls.first else { throw Problem("Choose a folder.") }
      if pickingSettings {
        pickingSettings = false
        let chosen = try Folder(url)
        if let root = folder?.url.resolvingSymlinksInPath().path {
          let path = url.resolvingSymlinksInPath().path
          guard path != root && !path.hasPrefix(root + "/") else {
            throw Problem("Choose a private folder outside this workspace.")
          }
        }
        let data = try chosen.url.bookmarkData(options: .minimalBookmark)
        let key = "settings." + active
        let reply = pickerReply
        queue.async {
          let result = IdeeCloudRequest(chosen.url, "settings:{}")
          if result["error"] == nil { self.defaults.set(data, forKey: key) }
          DispatchQueue.main.async { reply?(result, nil) }
        }
        return
      }
      if pickingMarkdown {
        let next = try Folder(url, singleFile: true)
        _ = try next.file(url.lastPathComponent)
        let bookmark = try next.url.bookmarkData(options: .minimalBookmark)
        defaults.set(["id": UUID().uuidString, "bookmark": bookmark], forKey: "openFile")
        pickerReply?(["canceled": false], nil)
        return
      }
      let next = try Folder(url)
      let all = bookmarks
      let data = try next.url.bookmarkData(options: .minimalBookmark)
      let id =
        all.first(where: { _, value in
          var stale = false
          return
            (try? URL(
              resolvingBookmarkData: value, options: [], relativeTo: nil,
              bookmarkDataIsStale: &stale)) == url
        })?.key ?? UUID().uuidString + "/" + url.lastPathComponent
      let callback = pickerReply
      queue.async {
        do {
          let preview = try next.preview()
          // Files lets people switch providers after the picker opens.
          let files = FileManager.default
          let storage: String
          if files.isUbiquitousItem(at: next.url) {
            storage = "cloud"
          } else {
            var relationship = FileManager.URLRelationship.other
            try? files.getRelationship(
              &relationship, of: .documentDirectory, in: .userDomainMask, toItemAt: next.url)
            storage = relationship == .other ? "files" : "local"
          }
          DispatchQueue.main.async {
            self.picked = (id, data, preview.paths)
            callback?(
              [
                "canceled": false, "workspacePath": id, "paths": preview.paths,
                "displayName": FileManager.default.displayName(atPath: next.url.path),
                "populated": preview.populated, "storage": storage,
              ], nil)
          }
        } catch { DispatchQueue.main.async { callback?(nil, error.localizedDescription) } }
      }
    } catch { pickerReply?(nil, error.localizedDescription) }
  }
  func share(_ file: URL, temporary: Bool = false) {
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.popoverPresentationController?.sourceView = view
    sheet.popoverPresentationController?.sourceRect = CGRect(
      x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
    if temporary {
      sheet.completionWithItemsHandler = { _, _, _, _ in
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
      }
    }
    present(sheet, animated: true)
  }
  private func showMessage(_ text: String) {
    shareMessage?.removeFromSuperview()
    let pill = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
    pill.layer.cornerRadius = 18
    pill.layer.cornerCurve = .continuous
    pill.clipsToBounds = true
    pill.isUserInteractionEnabled = false
    let label = UILabel()
    label.font = .preferredFont(forTextStyle: .subheadline)
    label.lineBreakMode = .byTruncatingMiddle
    label.text = text
    label.translatesAutoresizingMaskIntoConstraints = false
    pill.translatesAutoresizingMaskIntoConstraints = false
    pill.contentView.addSubview(label)
    view.addSubview(pill)
    NSLayoutConstraint.activate([
      label.leadingAnchor.constraint(equalTo: pill.leadingAnchor, constant: 16),
      label.trailingAnchor.constraint(equalTo: pill.trailingAnchor, constant: -16),
      label.topAnchor.constraint(equalTo: pill.topAnchor, constant: 10),
      label.bottomAnchor.constraint(equalTo: pill.bottomAnchor, constant: -10),
      pill.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      pill.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor, constant: -32),
      pill.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
    ])
    shareMessage = pill
    UIAccessibility.post(notification: .announcement, argument: text)
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { pill.removeFromSuperview() }
  }

  func resumeShareAlerts() {
    queue.async { self.receiver.resumeAlerts() }
  }

  private func presentShareAlert() {
    guard presentedViewController == nil, let inbox,
      view.window?.windowScene?.activationState == .foregroundActive,
      let index = shareAlerts.firstIndex(where: { $0.0.workspace == currentRoot })
    else { return }
    let (note, reason) = shareAlerts.remove(at: index)
    activeShareAlert = note.id
    let alert = UIAlertController(title: "Shared note still queued",
      message: [note.path, reason].compactMap { $0 }.joined(separator: "\n"), preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Keep queued", style: .cancel) { _ in
      self.activeShareAlert = nil
    })
    alert.addAction(UIAlertAction(title: "Save as new note", style: .default) { _ in
      self.activeShareAlert = nil
      self.queue.async {
        do { try self.receiver.makeCopy(note, in: inbox) }
        catch { DispatchQueue.main.async { self.showMessage("Couldn’t update the queued note.") } }
      }
    })
    present(alert, animated: true)
  }

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler reply: @escaping Reply
  ) {
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.host == "app",
      let args = message.body as? Object, let method = args["method"] as? String
    else {
      reply(nil, "Invalid request")
      return
    }
    do {
      switch method {
      case "sidebar":
        sidebarOpen = args["open"] as? Bool ?? false
        sidebarPan.isEnabled = args["open"] is Bool
        reply(true, nil)
      case "theme":
        let theme = args["theme"] as? String
        view.window?.overrideUserInterfaceStyle =
          theme == "light" ? .light : theme == "dark" ? .dark : .unspecified
        reply(true, nil)
      case "bootstrap":
        sidebarPan.isEnabled = false
        folder = nil
        fileID = nil
        if let file = defaults.dictionary(forKey: "openFile"), let data = file["bookmark"] as? Data,
          let id = file["id"] as? String
        {
          var stale = false
          if let url = try? URL(
            resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale),
            let next = try? Folder(url, singleFile: true)
          {
            folder = next
            fileID = id
          }
        }
        if folder == nil && !active.isEmpty { do { try open(active) } catch { folder = nil } }
        var config: Object = [
          "root": currentRoot, "workspaces": Array(bookmarks.keys).sorted(),
          "isIPad": UIDevice.current.userInterfaceIdiom == .pad,
        ]
        if let name = folder?.fileName {
          config["fileName"] = name
        } else if let folder {
          config["workspaceNames"] = [currentRoot: FileManager.default.displayName(atPath: folder.url.path)]
        }
        reply(config, nil)
      case "closeFile":
        defaults.removeObject(forKey: "openFile")
        reply(true, nil)
      case "openFile":
        guard pickerReply == nil else { throw Problem("Finish choosing a file first.") }
        pickingMarkdown = true
        pickerReply = reply
        let types = ["md", "markdown"].compactMap {
          UTType(filenameExtension: $0, conformingTo: .plainText)
        }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
        picker.delegate = self
        present(picker, animated: true)
      case "forgetWorkspace":
        guard fileID == nil, pickerReply == nil, let id = args["id"] as? String else {
          throw Problem("Finish choosing a folder first.")
        }
        let wasActive = active == id
        let storage = try ShareInbox.shared()
        queue.async {
          do {
            try forgetWorkspace(id, defaults: self.defaults, inbox: storage)
            DispatchQueue.main.async {
              if wasActive { self.folder = nil }
              if self.picked?.id == id { self.picked = nil }
              self.shareAlerts.removeAll { $0.0.workspace == id }
              reply(true, nil)
            }
          } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
        }
      case "choose":
        if args["confirm"] as? Bool == true {
          guard let picked else { throw Problem("Choose the folder again.") }
          var stale = false
          let url = try URL(
            resolvingBookmarkData: picked.bookmark, options: [], relativeTo: nil,
            bookmarkDataIsStale: &stale)
          let next = try Folder(url)
          let saved = try next.url.bookmarkData(options: .minimalBookmark)
          let plan = args["plan"] as? Object
          if picked.id == active, let moves = plan?["moves"] as? [Object], !moves.isEmpty {
            throw Problem("Close this folder before moving its files.")
          }
          queue.async {
            do {
              if let plan { try next.organize(plan, paths: picked.paths) }
              DispatchQueue.main.async {
                var all = self.bookmarks
                all[picked.id] = saved
                self.defaults.set(all, forKey: "bookmarks")
                self.defaults.set(picked.id, forKey: "active")
                self.folder = next
                self.picked = nil
                reply(["workspacePath": picked.id, "canceled": false], nil)
              }
            } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
          }
        } else if let id = args["path"] as? String {
          try open(id)
          reply(["workspacePath": id, "canceled": false], nil)
        } else {
          guard pickerReply == nil else { throw Problem("Finish choosing a folder first.") }
          pickingMarkdown = false
          pickerReply = reply
          let picker = UIDocumentPickerViewController(
            forOpeningContentTypes: [.folder], asCopy: false)
          picker.delegate = self
          if args["cloud"] as? Bool != true {
            picker.directoryURL =
              FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
          }
          present(picker, animated: true)
        }
      case "copy":
        UIPasteboard.general.string = args["content"] as? String
        reply(true, nil)
      case "pdf":
        guard let base64 = args["data"] as? String, let bytes = Data(base64Encoded: base64),
          let name = args["name"] as? String
        else { throw Problem("Choose a PDF.") }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent((name as NSString).lastPathComponent)
        try bytes.write(to: dest, options: .atomic)
        share(dest, temporary: true)
        reply(true, nil)
      case "preferences":
        guard fileID == nil, folder != nil, let request = args["request"] as? Object else {
          throw Problem("Choose a workspace first.")
        }
        if request["pick"] as? Bool == true {
          guard pickerReply == nil else { throw Problem("Finish choosing a folder first.") }
          pickingSettings = true
          pickerReply = reply
          let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
          picker.delegate = self
          present(picker, animated: true)
        } else {
          guard let data = defaults.data(forKey: "settings." + active) else {
            throw Problem("Choose your settings folder again.")
          }
          var stale = false
          let url = try URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
          let location = try Folder(url)
          let payload = try JSONSerialization.data(withJSONObject: request)
          queue.async {
            let result = IdeeCloudRequest(location.url, "settings:" + String(decoding: payload, as: UTF8.self))
            DispatchQueue.main.async { reply(result, nil) }
          }
        }
      case "cloud":
        guard let folder, let path = args["path"] as? String, let action = args["action"] as? String, ["keep", "download", "refresh", "status"].contains(action)
        else { throw Problem("Choose a note.") }
        let item = try folder.file(path)
        queue.async {
          let result = IdeeCloudRequest(item, action)
          DispatchQueue.main.async { reply(result, nil) }
        }
      case "share":
        guard let folder, let path = args["path"] as? String else {
          throw Problem("Choose a note.")
        }
        if path.isEmpty { share(folder.url) } else { share(try folder.file(path)) }
        reply(true, nil)
      case "watch":
        guard args["workspace"] as? String == currentRoot, let path = args["path"] as? String else {
          throw Problem("The workspace changed.")
        }
        watchedURL = path.isEmpty ? nil : try folder?.file(path)
        presentNote(view.window?.windowScene?.activationState != .background)
        reply(true, nil)
      case "image", "read":
        guard args["workspace"] as? String == currentRoot else { throw Problem("The workspace changed.") }
        guard let folder, let path = args["path"] as? String else { throw Problem("Choose a note.") }
        let reader = method == "read" ? activeReads : queue
        reader.async {
          do {
            let value: Any
            if method == "image" { value = try folder.image(args) }
            else { value = try folder.read(path) }
            DispatchQueue.main.async { reply(value, nil) }
          } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
        }
      case "load", "save", "restore", "manage", "create", "delete", "complete":
        let root = currentRoot
        if method == "manage" || method == "save", args["workspace"] as? String != root { throw Problem("The workspace changed.") }
        guard let folder else {
          if method == "load" {
            reply(
              [
                "documents": [], "workspacePath": NSNull(),
              ], nil)
          } else {
            reply(nil, "Choose a folder first.")
          }
          return
        }
        queue.async {
          do {
            var data: Object
            if method == "load" {
              data = try folder.snapshot()
              data["workspacePath"] = root
              if let inbox = self.inbox, self.bookmarks[root] != nil {
                do {
                  try self.receiver.receive(inbox, folder: folder, workspace: root,
                    draft: args["draftPath"] as? String, snapshot: &data,
                    saved: { id, path in
                      DispatchQueue.main.async {
                        self.shareAlerts.removeAll { $0.0.id == id }
                        if self.currentRoot == root { self.showMessage("Saved to " + path) }
                      }
                    },
                    blocked: { note, reason in
                      DispatchQueue.main.async {
                        guard self.activeShareAlert != note.id else { return }
                        self.shareAlerts.removeAll { $0.0.id == note.id }
                        self.shareAlerts.append((note, reason))
                      }
                    })
                  DispatchQueue.main.async { self.presentShareAlert() }
                } catch {
                  DispatchQueue.main.async {
                    if !self.reportedStorageError {
                      self.reportedStorageError = true
                      self.showMessage("Couldn’t access shared notes.")
                    }
                  }
                }
              }
            } else {
              data = try folder.perform(method, args)
            }
            let value = data
            DispatchQueue.main.async { reply(value, nil) }
          } catch { DispatchQueue.main.async { reply(nil, error.localizedDescription) } }
        }
      default: throw Problem("Unknown action.")
      }
    } catch { reply(nil, error.localizedDescription) }
  }
}
