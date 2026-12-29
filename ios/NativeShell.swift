import UIKit
import WebKit

// WebKit owns the document and file transactions. UIKit receives only the
// visible navigation rows and sends stable identifiers back, never row offsets.
@MainActor
final class NativeShell: UIView, UITableViewDataSource, UITableViewDelegate,
  UIGestureRecognizerDelegate, UISearchTextFieldDelegate
{
  private weak var controller: UIViewController?
  private weak var browser: WKWebView?
  private let drawer = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
  private let shade = UIControl()
  private let table = UITableView(frame: .zero, style: .plain)
  private let search = UISearchTextField()
  private let pan = UIPanGestureRecognizer()
  private let modes = UISegmentedControl(items: ["Document", "Markdown"])
  private let heading = UIButton(type: .system)
  private let fileTitle = UILabel()
  private lazy var sidebar = button("sidebar.left", "Open navigation", "sidebar", glass: true)
  private lazy var actions = button("ellipsis", "Note actions", "", glass: true)
  private lazy var pin = button("pin", "Pin", "pin", glass: true)
  private lazy var settings = button("gearshape", "Settings", "settings", glass: true)
  private lazy var recent = button("clock", "Recent notes", "Recent", glass: true)
  private lazy var schedule = button("calendar", "Schedule", "Schedule", glass: true)
  private lazy var open = button("folder", "Open Markdown file", "open", glass: true)
  private lazy var compose = button("square.and.pencil", "New note", "new", glass: true)
  private lazy var newFolder = button("folder.badge.plus", "New folder", "folder")
  private lazy var close = button("xmark", "Close navigation", "sidebar")
  private var bar: Object = [:]
  private var rows: [Object] = []
  private var colors: [String] = []
  private var current = ""
  private var fileModal = false
  private var editing: String?
  private var lastError: String?
  private var retry = 0
  private var priorWidth: CGFloat = 0
  private var compact: Bool { bounds.width <= 780 }
  private var single: Bool { bar["fileName"] is String }
  private var visible: Bool {
    !single && (compact ? flag("open") : !flag("collapsed"))
  }
  private var width: CGFloat { compact ? min(356, bounds.width - 60) : 310 }
  private func flag(_ name: String) -> Bool { bar[name] as? Bool == true }
  private func color(_ name: String?) -> UIColor {
    switch name {
    case "green": .systemGreen
    case "purple": .systemPurple
    case "pink": .systemPink
    case "orange": .systemOrange
    case "red": .systemRed
    case "teal": .systemTeal
    default: .systemBlue
    }
  }

  init(controller: UIViewController, browser: WKWebView) {
    self.controller = controller
    self.browser = browser
    super.init(frame: controller.view.bounds)
    autoresizingMask = [.flexibleHeight, .flexibleWidth]
    isHidden = true
    controller.view.addSubview(self)
    for item in [sidebar, fileTitle, modes, pin, actions, shade, drawer] { addSubview(item) }
    for item in [
      heading, newFolder, close, search, table, open, settings, schedule, recent, compose,
    ] {
      drawer.contentView.addSubview(item)
    }
    drawer.clipsToBounds = true
    drawer.layer.cornerCurve = .continuous
    drawer.layer.maskedCorners = [.layerMaxXMinYCorner, .layerMaxXMaxYCorner]
    shade.backgroundColor = UIColor.black.withAlphaComponent(0.22)
    shade.addAction(UIAction { [weak self] _ in self?.send("sidebar") }, for: .touchUpInside)
    fileTitle.textAlignment = .center
    fileTitle.font = .preferredFont(forTextStyle: .caption1)
    fileTitle.lineBreakMode = .byTruncatingMiddle
    fileTitle.textColor = .secondaryLabel
    heading.titleLabel?.font = .preferredFont(forTextStyle: .headline)
    heading.titleLabel?.lineBreakMode = .byTruncatingTail
    heading.contentHorizontalAlignment = .left
    heading.setTitleColor(.label, for: .normal)
    heading.setImage(
      UIImage(
        systemName: "chevron.down",
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold)),
      for: .normal)
    heading.semanticContentAttribute = .forceRightToLeft
    heading.addAction(UIAction { [weak self] _ in self?.send("spaces") }, for: .touchUpInside)
    modes.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        send(modes.selectedSegmentIndex == 0 ? "Document" : "Markdown")
      }, for: .valueChanged)
    actions.showsMenuAsPrimaryAction = true
    search.placeholder = "Search notes"
    search.clearButtonMode = .whileEditing
    search.autocorrectionType = .no
    search.autocapitalizationType = .none
    search.returnKeyType = .done
    search.delegate = self
    search.addAction(
      UIAction { [weak self] _ in
        guard let self else { return }
        send("search", search.text ?? "")
      }, for: .editingChanged)
    table.dataSource = self
    table.delegate = self
    table.keyboardDismissMode = .interactive
    table.backgroundColor = .clear
    table.separatorStyle = .none
    table.rowHeight = UITableView.automaticDimension
    table.estimatedRowHeight = 54
    table.contentInsetAdjustmentBehavior = .never
    table.register(UITableViewCell.self, forCellReuseIdentifier: "file")
    pan.addTarget(self, action: #selector(drag))
    pan.delegate = self
    pan.maximumNumberOfTouches = 1
    pan.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    controller.view.addGestureRecognizer(pan)
    NotificationCenter.default.addObserver(
      self, selector: #selector(keyboardChanged),
      name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
  }
  required init?(coder: NSCoder) { fatalError() }
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }
  private func button(_ symbol: String, _ title: String, _ action: String, glass: Bool = false)
    -> UIButton
  {
    let b = UIButton(type: .system)
    var config = UIButton.Configuration.plain()
    if glass {
      if #available(iOS 26.0, *) {
        config = .glass()
      } else {
        config = .gray()
        config.cornerStyle = .capsule
      }
    }
    config.image = UIImage(systemName: symbol)
    config.contentInsets = .zero
    b.configuration = config
    b.accessibilityLabel = title
    if !action.isEmpty {
      b.addAction(
        UIAction { [weak self] _ in
          guard let self else { return }
          send(action == "sidebar" && single ? "back" : action)
        }, for: .touchUpInside)
    }
    return b
  }
  private func send(_ action: String, _ id: String = "", _ value: String = "", files: Bool = false)
  {
    if action != "search" { search.resignFirstResponder() }
    if action == "sidebar" && !visible && compact { browser?.endEditing(true) }
    browser?.callAsyncJavaScript(
      "window.ideeAction?.(name, action, id, value)",
      arguments: ["name": files ? "files" : "toolbar", "action": action, "id": id, "value": value],
      in: nil, in: .page, completionHandler: nil)
  }
  func reset() {
    bar = [:]
    rows = []
    lastError = nil
    editing = nil
    fileModal = false
    isHidden = true
    browser?.accessibilityElementsHidden = false
    table.reloadData()
  }
  func update(_ name: String?, _ state: Object?) {
    let wasVisible = visible
    if name == "toolbar" {
      guard let state else {
        reset()
        return
      }
      let oldAccent = bar["accent"] as? String
      let previousQuery = bar["query"] as? String
      bar = state
      let accent = bar["accent"] as? String
      if oldAccent != accent {
        tintColor = color(accent)
        table.reloadData()
      }
      let query = bar["query"] as? String ?? ""
      if !search.isFirstResponder && search.text != query { search.text = query }
      if previousQuery != query { table.setContentOffset(.zero, animated: false) }
      heading.setTitle((bar["name"] as? String ?? "Notes") + "  ", for: .normal)
      modes.selectedSegmentIndex = bar["mode"] as? String == "Markdown" ? 1 : 0
      fileTitle.text = bar["fileName"] as? String
      fileTitle.isHidden = !single
      modes.isHidden = !flag("editor")
      pin.isHidden =
        single || !flag("active") || bounds.width - safeAreaInsets.left - safeAreaInsets.right < 365
      pin.configuration?.image = UIImage(systemName: flag("pinned") ? "pin.fill" : "pin")
      pin.accessibilityLabel = flag("pinned") ? "Unpin" : "Pin"
      actions.isHidden = !flag("active") && compact
      actions.menu = noteMenu()
      sidebar.configuration?.image = UIImage(systemName: single ? "chevron.left" : "sidebar.left")
      sidebar.accessibilityLabel =
        single ? "Back to Idee" : visible ? "Close navigation" : "Open navigation"
      schedule.isHidden = !flag("schedule")
    } else if name == "files" {
      if state?["focusSearch"] as? Bool == true {
        search.becomeFirstResponder()
        search.selectAll(nil)
        return
      }
      fileModal = state?["modal"] as? Bool == true
      current = state?["current"] as? String ?? ""
      colors = state?["colors"] as? [String] ?? []
      rows = state?["rows"] as? [Object] ?? []
      table.reloadData()
      let edit = state?["editing"] as? String
      let error = state?["problem"] as? String
      let next = state?["retry"] as? Int ?? 0
      if edit != editing || (error != nil && !fileModal && (lastError != error || next != retry)) {
        retry = next
        editing = edit
        if edit != nil || error != nil { presentEdit(edit, error) }
      }
      lastError = error
    }
    isHidden = bar.isEmpty || flag("blocked") || fileModal
    isUserInteractionEnabled = !flag("busy") && editing == nil
    if isHidden || !visible { search.resignFirstResponder() }
    browser?.accessibilityElementsHidden = !isHidden && visible && compact
    if !isHidden && pan.state != .changed {
      setNeedsLayout()
      layoutIfNeeded()
      move(visible ? 1 : 0, animated: compact && wasVisible != visible)
    }
  }
  private func noteMenu() -> UIMenu {
    var items: [UIMenuElement] = []
    func add(_ label: String, _ icon: String, _ key: String) {
      items.append(
        UIAction(title: label, image: UIImage(systemName: icon)) { [weak self] _ in self?.send(key)
        })
    }
    if !compact && flag("editor") {
      add(
        bar["mode"] as? String == "Split" ? "Document" : "Split view", "rectangle.split.2x1",
        bar["mode"] as? String == "Split" ? "Document" : "Split")
    }
    if !single && flag("active") && pin.isHidden {
      add(flag("pinned") ? "Unpin" : "Pin", "pin", "pin")
    }
    if flag("active"), let commands = bar["noteItems"] as? [Object] {
      let symbols = [
        "image": "photo", "Cover": "photo.artframe", "Share": "square.and.arrow.up",
        "versions": "clock.arrow.circlepath", "reMarkable": "ipad", "Annotations": "pencil.tip",
        "commands": "command",
      ]
      for item in commands {
        guard let key = item["value"] as? String, let title = item["label"] as? String else {
          continue
        }
        add(title, symbols[key] ?? "ellipsis", key)
      }
    }
    return UIMenu(children: items)
  }
  private func presentEdit(_ id: String?, _ error: String?) {
    if let presented = controller?.presentedViewController, presented.isBeingDismissed {
      presented.transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] _ in
        self?.presentEdit(id, error)
      }
      return
    }
    let folder = id?.hasSuffix("/") == true
    let creating = id?.hasSuffix(".new/") == true
    let alert = UIAlertController(
      title: id == nil
        ? "Couldn’t change file"
        : creating ? "New folder" : folder ? "Rename folder" : "Rename note", message: error,
      preferredStyle: .alert)
    if let id {
      alert.addTextField { field in
        field.text = creating ? "" : id.split(separator: "/").last.map(String.init)
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.placeholder = folder ? "Folder name" : "File name"
      }
      let save = UIAlertAction(title: creating ? "Create" : "Save", style: .default) {
        [weak self, weak alert] _ in
        self?.send("commit", id, alert?.textFields?.first?.text ?? "", files: true)
      }
      alert.addAction(save)
      alert.preferredAction = save
    }
    alert.addAction(
      UIAlertAction(title: id == nil ? "OK" : "Cancel", style: .cancel) { [weak self] _ in
        self?.send("cancel", files: true)
      })
    controller?.present(alert, animated: true) {
      guard let field = alert.textFields?.first else { return }
      let text = field.text ?? ""
      let stem = folder ? text : (text as NSString).deletingPathExtension
      let start = field.beginningOfDocument
      if let end = field.position(from: start, offset: stem.utf16.count) {
        field.selectedTextRange = field.textRange(from: start, to: end)
      }
    }
  }
  private func menu(_ row: Object) -> UIMenu {
    let id = row["id"] as? String ?? ""
    let folder = id.hasSuffix("/")
    var items: [UIMenuElement] = []
    func action(_ label: String, _ icon: String, _ key: String, _ value: String = "") -> UIAction {
      UIAction(
        title: label, image: UIImage(systemName: icon),
        attributes: key == "delete" ? .destructive : []
      ) { [weak self] _ in
        self?.send(key, id, value, files: true)
      }
    }
    if folder {
      items.append(action("New note", "square.and.pencil", "note"))
      items.append(action("New folder", "folder.badge.plus", "folder"))
      let choices = ([""] + colors).map { key in
        let choice = action(key.isEmpty ? "None" : key.capitalized, "circle", "color", key)
        if !key.isEmpty {
          choice.image = UIImage(systemName: "circle.fill")?.withTintColor(
            color(key), renderingMode: .alwaysOriginal)
        }
        choice.state = (row["color"] as? String ?? "") == key ? .on : .off
        return choice
      }
      items.append(
        UIMenu(title: "Folder color", image: UIImage(systemName: "paintpalette"), children: choices)
      )
    }
    items.append(action("Rename", "pencil", "rename"))
    if row["movable"] as? Bool == true { items.append(action("Move to…", "folder", "move")) }
    items.append(action(folder ? "Delete folder…" : "Delete…", "trash", "delete"))
    return UIMenu(children: items)
  }
  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    max(1, rows.count)
  }
  func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: "file", for: indexPath)
    cell.backgroundColor = .clear
    cell.selectionStyle = .none
    cell.accessoryView = nil
    cell.backgroundConfiguration = .clear()
    cell.accessibilityTraits = .none
    cell.accessibilityValue = nil
    var content = UIListContentConfiguration.subtitleCell()
    content.textProperties.numberOfLines = 1
    content.secondaryTextProperties.numberOfLines = 1
    content.secondaryTextProperties.color = .secondaryLabel
    content.textProperties.font = .preferredFont(forTextStyle: .body)
    guard !rows.isEmpty else {
      content.text = (search.text ?? "").isEmpty ? "No notes yet" : "No matching notes"
      content.textProperties.color = .secondaryLabel
      cell.contentConfiguration = content
      return cell
    }
    let row = rows[indexPath.row]
    let id = row["id"] as? String ?? ""
    let group = row["group"] as? Bool == true
    let folder = id.hasSuffix("/")
    let expanded = row["open"] as? Bool == true
    let pinned = row["pinned"] as? Bool == true
    let label = row["label"] as? String ?? ""
    let detail = row["detail"] as? String
    content.text = detail ?? label
    content.secondaryText = detail == nil ? nil : label
    content.image = UIImage(
      systemName: group
        ? (expanded ? "chevron.down" : "chevron.right")
        : folder ? (expanded ? "folder.fill" : "folder") : pinned ? "pin.fill" : "doc.text")
    content.imageProperties.preferredSymbolConfiguration = UIImage.SymbolConfiguration(
      pointSize: group ? 12 : 17, weight: .medium)
    content.imageProperties.tintColor =
      row["color"] is String
      ? color(row["color"] as? String)
      : (folder || pinned || current == id ? tintColor : .secondaryLabel)
    content.imageToTextPadding = 10
    let level = row["level"] as? Int ?? 1
    content.directionalLayoutMargins = .init(
      top: 9, leading: 12 + CGFloat(min(5, level - 1)) * 14, bottom: 9, trailing: 0)
    content.axesPreservingSuperviewLayoutMargins = []
    if group {
      content.textProperties.font = .preferredFont(forTextStyle: .headline)
      content.text = label + "  " + String(row["count"] as? Int ?? 0)
    } else {
      let more = UIButton(type: .system)
      more.frame.size = CGSize(width: 44, height: 44)
      more.setImage(UIImage(systemName: "ellipsis"), for: .normal)
      more.tintColor = .secondaryLabel
      more.accessibilityLabel = "Actions for " + label
      more.menu = UIMenu(children: [
        UIDeferredMenuElement.uncached { [weak self] completion in
          completion(self?.menu(row).children ?? [])
        }
      ])
      more.showsMenuAsPrimaryAction = true
      cell.accessoryView = more
    }
    var background = UIBackgroundConfiguration.clear()
    background.cornerRadius = 16
    background.backgroundInsets = .init(top: 1, leading: 0, bottom: 1, trailing: 0)
    background.backgroundColor = current == id ? tintColor.withAlphaComponent(0.13) : .clear
    cell.backgroundConfiguration = background
    cell.accessibilityTraits = current == id ? [.button, .selected] : .button
    cell.accessibilityValue = folder || group ? (expanded ? "Expanded" : "Collapsed") : nil
    cell.contentConfiguration = content
    return cell
  }
  func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    guard rows.indices.contains(indexPath.row) else { return }
    let row = rows[indexPath.row]
    let group = row["group"] as? Bool == true
    send(
      group ? "group" : "select", row["id"] as? String ?? "",
      row["open"] as? Bool == true ? "close" : "open", files: true)
  }
  func tableView(
    _ tableView: UITableView, contextMenuConfigurationForRowAt indexPath: IndexPath, point: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard rows.indices.contains(indexPath.row), rows[indexPath.row]["group"] == nil else {
      return nil
    }
    let menu = menu(rows[indexPath.row])
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { _ in menu }
  }
  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    textField.resignFirstResponder()
    return true
  }
  @objc private func keyboardChanged(_ note: Notification) {
    guard let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else {
      return
    }
    let keyboard = convert(frame, from: nil)
    table.contentInset.bottom = max(0, table.frame.maxY - keyboard.minY)
    table.verticalScrollIndicatorInsets.bottom = table.contentInset.bottom
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    let y = safeAreaInsets.top + 6
    let start = !compact && visible ? width : safeAreaInsets.left
    let end = bounds.width - safeAreaInsets.right
    func place(_ item: UIView, _ x: CGFloat, _ top: CGFloat) {
      item.frame = CGRect(x: x, y: top, width: 44, height: 44)
    }
    place(sidebar, start + 12, y)
    place(actions, end - 56, y)
    place(pin, end - 106, y)
    pin.isHidden = single || !flag("active") || end - start < 365
    let right = end - (pin.isHidden ? 62 : 112)
    let w = max(0, min(226, right - start - 62))
    modes.frame = CGRect(
      x: min((start + end - w) / 2, right - w), y: single ? y - 5 : y + 4, width: w, height: 36)
    fileTitle.frame = CGRect(x: start + 50, y: y + 28, width: end - start - 100, height: 20)
    shade.frame = bounds
    drawer.bounds = CGRect(x: 0, y: 0, width: width, height: bounds.height)
    drawer.center = CGPoint(x: width / 2, y: bounds.midY)
    drawer.layer.cornerRadius = compact ? 24 : 0
    close.isHidden = !compact
    let left = safeAreaInsets.left
    place(close, width - 52, y)
    place(newFolder, width - (compact ? 96 : 52), y)
    heading.frame = CGRect(
      x: left + 20, y: y, width: max(40, newFolder.frame.minX - left - 22), height: 44)
    search.frame = CGRect(x: left + 16, y: y + 52, width: width - left - 32, height: 40)
    let bottom = bounds.height - safeAreaInsets.bottom - 52
    table.frame = CGRect(
      x: left + 6, y: y + 100, width: width - left - 12, height: max(0, bottom - y - 108))
    place(settings, left + 14, bottom)
    let spacing = min(52, (width - left - 72) / 4)
    place(open, left + 14 + spacing, bottom)
    place(recent, left + 14 + 2 * spacing, bottom)
    place(schedule, left + 14 + 3 * spacing, bottom)
    place(compose, width - 58, bottom)
    if priorWidth != bounds.width {
      browser?.accessibilityElementsHidden = !isHidden && visible && compact
      priorWidth = bounds.width
      actions.isHidden = !flag("active") && compact
      actions.menu = noteMenu()
      move(visible ? 1 : 0, animated: false)
    }
  }
  private func move(_ progress: CGFloat, animated: Bool) {
    let changes = {
      self.drawer.transform = CGAffineTransform(translationX: (progress - 1) * self.width, y: 0)
      self.shade.alpha = self.compact ? progress : 0
    }
    if animated && !UIAccessibility.isReduceMotionEnabled {
      UIView.animate(
        withDuration: 0.22, delay: 0,
        options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut], animations: changes
      )
    } else {
      changes()
    }
    drawer.accessibilityViewIsModal = compact && progress == 1
    drawer.accessibilityElementsHidden = progress == 0
  }
  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    !isHidden && isUserInteractionEnabled && compact && !single
      && controller?.presentedViewController == nil
      && (visible || touch.location(in: self).x <= min(112, bounds.width / 4))
  }
  override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    let velocity = pan.velocity(in: self)
    return (visible ? -velocity.x : velocity.x) > abs(velocity.y)
  }
  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    other === (other.view as? UIScrollView)?.panGestureRecognizer
  }
  @objc private func drag() {
    let offset: CGFloat = visible ? 1 : 0
    let progress = offset + pan.translation(in: self).x / width
    if pan.state == .began || pan.state == .changed {
      move(min(1, max(0, progress)), animated: false)
    } else {
      let target =
        pan.state == .ended ? progress + pan.velocity(in: self).x * 0.16 / width > 0.5 : visible
      move(target ? 1 : 0, animated: true)
      if target != visible { send("sidebar") }
    }
  }
}
