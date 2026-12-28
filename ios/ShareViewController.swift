import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

final class ShareViewController: UIViewController, UIAdaptivePresentationControllerDelegate {
  private var started = false

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !started, let context = extensionContext else { return }
    started = true
    let sheet = UIHostingController(rootView: ShareSheet(context: context))
    sheet.modalPresentationStyle = .pageSheet
    sheet.sheetPresentationController?.detents = [.medium(), .large()]
    sheet.sheetPresentationController?.prefersGrabberVisible = true
    sheet.presentationController?.delegate = self
    present(sheet, animated: true)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
  }
}

private struct Attachment {
  let bytes: Data
  let thumbnail: UIImage

  init(_ data: Data) throws {
    guard data.count <= NoteImage.limit,
      let source = CGImageSourceCreateWithData(data as CFData, nil)
    else { throw Problem("Choose an image under 16 MB.") }
    func thumbnail(_ size: Int) throws -> CGImage {
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: size,
      ]
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
      else { throw Problem("Choose a different image.") }
      return image
    }
    self.thumbnail = UIImage(cgImage: try thumbnail(240))
    if (try? NoteImage.format(data)) != nil {
      bytes = data
    } else {
      // Camera photos can arrive as HEIC. Keep the resulting Markdown portable.
      guard let jpeg = UIImage(cgImage: try thumbnail(2560)).jpegData(compressionQuality: 0.9),
        jpeg.count <= NoteImage.limit
      else { throw Problem("Choose a smaller image.") }
      bytes = jpeg
    }
  }
}

private struct ShareSheet: View {
  let context: NSExtensionContext
  @State private var catalog: ShareCatalog?
  @State private var target: ShareCatalog.Note?
  @State private var text = ""
  @State private var source: URL?
  @State private var title = ""
  @State private var includeSource = true
  @State private var attachment: Attachment?
  @State private var photo: PhotosPickerItem?
  @State private var error: String?
  @State private var loading = true
  @State private var saving = false
  @State private var queued = false

  private var content: String {
    let body = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : text
    guard includeSource, let source else { return body }
    let label = title.replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
      .components(separatedBy: .newlines).joined(separator: " ")
    let url = "<" + source.absoluteString + ">"
    let link = label.isEmpty ? url : "[\(label)](\(url))"
    return body.isEmpty ? link : body + "\n\n" + link
  }

  var body: some View {
    NavigationStack {
      if queued {
        ContentUnavailableView(
          "Queued for Idee", systemImage: "tray.and.arrow.down",
          description: Text("Open \(catalog?.name ?? "your workspace") in Idee to finish saving.")
        )
        .toolbar {
          Button("Done") { context.completeRequest(returningItems: nil) }
        }
      } else {
        VStack(alignment: .leading, spacing: 12) {
          if let catalog {
            NavigationLink {
              DestinationPicker(catalog: catalog, target: $target, addition: content)
            } label: {
              HStack(spacing: 8) {
                Image(systemName: "folder.fill")
                Text(catalog.name).foregroundStyle(.secondary)
                Image(systemName: "chevron.right").font(.caption)
                Text(target?.path ?? "New note").fontWeight(.medium).layoutPriority(1)
                Image(systemName: "chevron.down").font(.caption)
              }.lineLimit(1).truncationMode(.middle).frame(minHeight: 40)
            }.buttonStyle(.plain)
          }
          ScrollView {
            VStack(alignment: .leading, spacing: 12) {
              TextField("Add a thought…", text: $text, axis: .vertical)
                .lineLimit(3...).textFieldStyle(.plain)
              if let attachment {
                HStack {
                  Image(uiImage: attachment.thumbnail).resizable().scaledToFit().frame(
                    maxHeight: 92
                  )
                  .clipShape(.rect(cornerRadius: 12))
                  Button("Remove image", systemImage: "xmark.circle.fill") {
                    self.attachment = nil
                    photo = nil
                  }.labelStyle(.iconOnly)
                }
              }
            }
          }
          if let source, includeSource {
            HStack(spacing: 12) {
              Image(systemName: "link")
              VStack(alignment: .leading) {
                Text(title.isEmpty ? source.absoluteString : title).lineLimit(1).fontWeight(.medium)
                Text(source.host() ?? "").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
              }
              Spacer()
              Button("Remove source", systemImage: "xmark") { includeSource = false }
                .labelStyle(.iconOnly).frame(minWidth: 40, minHeight: 40)
            }.padding(12).background(.quaternary, in: .rect(cornerRadius: 16))
          }
          HStack(spacing: 16) {
            PhotosPicker(selection: $photo, matching: .images) {
              Image(systemName: "photo").frame(minWidth: 40, minHeight: 44)
            }.accessibilityLabel("Attach image")
            if source != nil {
              Button(includeSource ? "Exclude source" : "Include source", systemImage: "link") {
                includeSource.toggle()
              }.labelStyle(.iconOnly).frame(minWidth: 40, minHeight: 44)
                .foregroundStyle(includeSource ? Color.accentColor : Color.secondary)
            }
            Spacer()
            Button(target == nil ? "Create note" : "Append", systemImage: "checkmark") {
              save()
            }.buttonStyle(.bordered).controlSize(.large)
              .disabled(catalog == nil || (content.isEmpty && attachment == nil))
          }
        }
        .padding(.horizontal, 20).padding(.bottom, 12)
        .disabled(loading || saving)
        .overlay { if loading || saving { ProgressView() } }
        .navigationTitle("Save to Idee").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel", systemImage: "xmark") {
              context.cancelRequest(withError: CocoaError(.userCancelled))
            }.disabled(saving)
          }
        }
      }
    }
    .interactiveDismissDisabled(saving || queued)
    .task { await load() }
    .onChange(of: photo) { _, item in
      guard let item else { return }
      loading = true
      Task {
        defer { loading = false }
        do {
          guard let bytes = try await item.loadTransferable(type: Data.self) else {
            throw Problem("This image is unavailable.")
          }
          attachment = try Attachment(bytes)
        } catch { self.error = error.localizedDescription }
      }
    }
    .alert(
      "Couldn’t share to Idee",
      isPresented: Binding(get: { error != nil }, set: { _ in error = nil })
    ) {
      Button("OK") {
        if catalog == nil { context.cancelRequest(withError: CocoaError(.userCancelled)) }
      }
    } message: {
      Text(error ?? "")
    }
  }

  private func load() async {
    defer { loading = false }
    do {
      let catalog = try ShareInbox.shared().catalog()
      self.catalog = catalog
      for case let item as NSExtensionItem in context.inputItems {
        if let heading = item.attributedTitle?.string { title = heading }
        if let value = item.attributedContentText?.string { text = value }
        for provider in item.attachments ?? [] {
          if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
            !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier)
          {
            let value = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
            let url =
              (value as? URL)
              ?? (value as? Data).flatMap { URL(dataRepresentation: $0, relativeTo: nil) }
            guard let url, ["https", "http"].contains(url.scheme?.lowercased()), url.host() != nil
            else { throw Problem("Share an HTTP or HTTPS link.") }
            source = url
            if title.isEmpty { title = provider.suggestedName ?? "" }
          } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            if attachment != nil { throw Problem("Share one image at a time.") }
            let data: Data = try await withCheckedThrowingContinuation { continuation in
              _ = provider.loadDataRepresentation(for: .image) { data, error in
                if let data {
                  continuation.resume(returning: data)
                } else {
                  continuation.resume(throwing: error ?? Problem("Choose a different image."))
                }
              }
            }
            attachment = try Attachment(data)
          } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            let value = try await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
            guard
              let body = (value as? String)
                ?? (value as? Data).flatMap({ String(data: $0, encoding: .utf8) })
            else { throw Problem("Share plain text.") }
            if body != text {
              text = [text, body].filter { !$0.isEmpty }.joined(separator: "\n\n")
            }
          }
        }
      }
      if text == source?.absoluteString || (source != nil && text == title) { text = "" }
    } catch { self.error = error.localizedDescription }
  }

  private func save() {
    guard let catalog, !saving else { return }
    saving = true
    let image = attachment?.bytes
    let body = content
    let destination = target
    Task {
      defer { saving = false }
      do {
        try await Task.detached {
          let note = try SharedNote(
            catalog: catalog, target: destination, text: body, hasImage: image != nil)
          try ShareInbox.shared().enqueue(note, image: image)
        }.value
        queued = true
      } catch { self.error = error.localizedDescription }
    }
  }
}

private struct DestinationPicker: View {
  let catalog: ShareCatalog
  @Binding var target: ShareCatalog.Note?
  let addition: String
  @Environment(\.dismiss) private var dismiss
  @State private var query = ""

  var body: some View {
    List {
      Button("New note", systemImage: "doc.badge.plus") {
        target = nil
        dismiss()
      }
      ForEach(
        catalog.notes.filter {
          query.isEmpty || ($0.path + " " + $0.title).localizedCaseInsensitiveContains(query)
        }
      ) { note in
        Button {
          target = note
          dismiss()
        } label: {
          VStack(alignment: .leading, spacing: 8) {
            HStack {
              Image(systemName: "doc.text")
              Text(note.path).fontWeight(.medium).lineLimit(1).truncationMode(.middle)
              Spacer()
              if note.path == target?.path { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
            if !note.title.isEmpty { Text(note.title).lineLimit(1) }
            Text(note.ending).font(.subheadline).lineLimit(2).truncationMode(.head).foregroundStyle(
              .secondary)
            Label(addition.isEmpty ? "Image" : addition, systemImage: "plus")
              .font(.subheadline).lineLimit(2).foregroundStyle(.tint)
          }.padding(.vertical, 4)
        }.buttonStyle(.plain)
      }
    }
    .searchable(
      text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a note"
    )
    .navigationTitle(catalog.name).navigationBarTitleDisplayMode(.inline)
  }
}
