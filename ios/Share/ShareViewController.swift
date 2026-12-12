import SwiftUI
import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap {
      $0.attachments ?? []
    }
    let host = UIHostingController(
      rootView: ShareForm(providers: providers) { [weak self] saved in
        if saved {
          self?.extensionContext?.completeRequest(returningItems: nil)
        } else {
          self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
        }
      })
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

struct ShareForm: View {
  let providers: [NSItemProvider]
  let finish: (Bool) -> Void
  @State private var note = Upload()
  @State private var ready = false, saving = false
  @State private var error = ""
  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Text(error).foregroundStyle(.red)
        } else if !ready {
          ProgressView("Reading selection…")
        }
        if !note.text.isEmpty { Text(note.text).lineLimit(6) }
        ForEach(note.files.indices, id: \.self) { i in Text(note.files[i].name) }
        TextField("Add context (optional)", text: $note.context, axis: .vertical)
        Text("Save the original on this iPhone. Open Worldview to review and finish syncing.").font(
          .footnote)
      }.navigationTitle("Save to Worldview")
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") { finish(false) }.disabled(saving)
          }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") {
              saving = true
              Task {
                do {
                  try await Exchange.shared.enqueue(note)
                  try? await Exchange.shared.sync()
                  finish(true)
                } catch {
                  self.error = error.localizedDescription
                  saving = false
                }
              }
            }.disabled(!ready || saving)
          }
        }.task {
          do {
            for provider in providers {
              if let type = provider.registeredTypeIdentifiers.compactMap({ UTType($0) }).first(
                where: {
                  $0.conforms(to: .audio) || $0.conforms(to: .image) || $0.conforms(to: .pdf)
                })
              {
                let data = try await load(provider, type)
                let mime = type.preferredMIMEType ?? ""
                let name =
                  provider.suggestedName ?? "Attachment."
                  + (type.preferredFilenameExtension ?? "bin")
                if type.conforms(to: .image)
                  && !["image/png", "image/jpeg", "image/heic", "image/heif", "image/webp"]
                    .contains(mime)
                {
                  throw CaptureFailure("Share a JPEG, PNG, HEIC or WebP image.")
                }
                if type.conforms(to: .audio)
                  && ![
                    "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/x-wav",
                    "audio/aac", "audio/aiff", "audio/ogg", "audio/flac",
                  ].contains(mime)
                {
                  throw CaptureFailure("Share an M4A, MP3 or WAV recording.")
                }
                note.files.append(Media(data, name: name, mime: mime))
              } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                let data = try await load(provider, .fileURL)
                guard let url = URL(dataRepresentation: data, relativeTo: nil), url.isFileURL,
                  let type = UTType(filenameExtension: url.pathExtension),
                  let mime = type.preferredMIMEType,
                  [
                    "image/jpeg", "image/png", "image/heic", "image/heif", "image/webp",
                    "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/x-wav",
                    "audio/aac", "audio/ogg", "audio/aiff", "audio/flac", "application/pdf",
                  ].contains(mime)
                else { throw CaptureFailure("Choose a supported audio file, picture or PDF.") }
                let access = url.startAccessingSecurityScopedResource()
                guard access else { throw CaptureFailure("Share the file itself from Files.") }
                defer { url.stopAccessingSecurityScopedResource() }
                note.files.append(
                  Media(try Data(contentsOf: url), name: url.lastPathComponent, mime: mime))
              } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                let data = try await load(provider, .url)
                guard let url = URL(dataRepresentation: data, relativeTo: nil),
                  ["https", "http"].contains(url.scheme)
                else { throw CaptureFailure("Share a web link or supported file.") }
                note.text += url.absoluteString + "\n"
              } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                let data = try await load(provider, .plainText)
                guard let text = String(data: data, encoding: .utf8) else {
                  throw CaptureFailure("Choose UTF-8 text.")
                }
                note.text += text + "\n"
              } else {
                throw CaptureFailure("Choose a recording, picture, PDF, link or text.")
              }
            }
            ready = true
          } catch { self.error = error.localizedDescription }
        }
    }
  }
  private func load(_ provider: NSItemProvider, _ type: UTType) async throws -> Data {
    try await withCheckedThrowingContinuation { continuation in
      provider.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, error in
        if let data {
          continuation.resume(returning: data)
        } else {
          continuation.resume(throwing: error ?? CaptureFailure("The original could not be read."))
        }
      }
    }
  }
}
