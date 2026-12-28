import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum NoteImage {
  static let limit = 16 * 1024 * 1024
  static let formats: [UTType] = [.jpeg, .png, .webP, .gif]

  static func format(_ bytes: Data) throws -> UTType {
    guard bytes.count <= limit, let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let type = CGImageSourceGetType(source), let format = UTType(type as String),
      formats.contains(format), CGImageSourceGetCount(source) > 0
    else { throw Problem("Choose a PNG, JPEG, WebP or GIF under 16 MB.") }
    return format
  }
}

#if !SHARE_EXTENSION
  extension Folder {
    private func imagePath(_ note: String, href: String) throws -> URL {
      let invalid = Problem("Choose an image inside this workspace.")
      let relative = String(href.prefix { $0 != "?" && $0 != "#" })
      guard fileName == nil, let path = relative.removingPercentEncoding,
        !path.hasPrefix("/"), !path.contains("\\"), !path.contains(":"), !path.contains("\0"),
        let type = UTType(filenameExtension: (path as NSString).pathExtension),
        NoteImage.formats.contains(type)
      else { throw invalid }
      _ = try file(note)
      var parts = Array(note.components(separatedBy: "/").dropLast())
      for part in path.components(separatedBy: "/") {
        if part == "." { continue }
        if part == ".." {
          guard parts.popLast() != nil else { throw invalid }
        } else {
          guard !part.isEmpty, !part.hasPrefix("."), part != "node_modules" else { throw invalid }
          parts.append(part)
        }
      }
      var result = url
      for part in parts {
        result.appendPathComponent(part)
        guard (try? files.destinationOfSymbolicLink(atPath: result.path)) == nil else {
          throw invalid
        }
      }
      return result
    }

    private func readImage(_ note: String, href: String) throws -> Data {
      let item = try imagePath(note, href: href)
      guard IdeeCloudState(item)["missing"] as? Bool != true else {
        throw Problem("Download this image first.")
      }
      var error: NSError?
      var result: Result<Data, Error>?
      NSFileCoordinator().coordinate(readingItemAt: item, options: [], error: &error) { source in
        result = Result {
          let values = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
          guard
            source.standardizedFileURL
              == (try self.imagePath(note, href: href)).standardizedFileURL,
            values.isRegularFile == true, (values.fileSize ?? Int.max) <= NoteImage.limit
          else { throw Problem("Choose a local image under 16 MB.") }
          return try Data(contentsOf: source)
        }
      }
      if let error { throw error }
      guard let result else { throw Problem("The image is unavailable.") }
      return try result.get()
    }

    func storeImage(_ bytes: Data, note: String, name: String = "image") throws -> String {
      let type = try NoteImage.format(bytes)
      let stem = ((name as NSString).lastPathComponent as NSString).deletingPathExtension
        .lowercased().prefix(40).split { !$0.isASCII || (!$0.isLetter && !$0.isNumber) }.joined(
          separator: "-")
      let digest = SHA256.hash(data: bytes).prefix(8).map { String(format: "%02x", $0) }.joined()
      let link =
        "assets/\(stem.isEmpty ? "image" : stem)-\(digest).\(type.preferredFilenameExtension!)"
      let target = try imagePath(note, href: link)
      let assets = target.deletingLastPathComponent()
      if !files.fileExists(atPath: assets.path) {
        try files.createDirectory(at: assets, withIntermediateDirectories: false)
      }
      var error: NSError?
      var result: Result<Void, Error>?
      NSFileCoordinator().coordinate(writingItemAt: target, options: [], error: &error) {
        destination in
        result = Result {
          guard
            destination.standardizedFileURL
              == (try self.imagePath(note, href: link)).standardizedFileURL
          else { throw Problem("The image folder changed.") }
          do {
            try bytes.write(to: destination, options: .withoutOverwriting)
          } catch CocoaError.fileWriteFileExists {
            let info = try destination.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard info.isRegularFile == true, info.fileSize == bytes.count,
              try Data(contentsOf: destination) == bytes
            else { throw Problem("An image with that name already exists.") }
          }
        }
      }
      if let error { throw error }
      guard let result else { throw Problem("The image folder is unavailable.") }
      try result.get()
      return link
    }

    func image(_ args: Object) throws -> String {
      guard let path = args["path"] as? String else { throw Problem("Choose a note.") }
      if let href = args["href"] as? String {
        let bytes = try readImage(path, href: href)
        let type = try NoteImage.format(bytes)
        return "data:\(type.preferredMIMEType!);base64," + bytes.base64EncodedString()
      }
      guard let name = args["name"] as? String, let data = args["data"] as? String,
        data.utf8.count <= 4 * ((NoteImage.limit + 2) / 3), let bytes = Data(base64Encoded: data)
      else { throw Problem("Choose an image under 16 MB.") }
      return try storeImage(bytes, note: path, name: name)
    }
  }
#endif
