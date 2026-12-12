import AVFoundation
import PhotosUI
import SwiftUI
import VisionKit

@main
struct WorldviewCapture: App {
  var body: some Scene {
    WindowGroup { Home().tint(Color.accentColor) }
  }
}

@MainActor
final class InboxModel: ObservableObject {
  @Published var receipts: [Receipt] = []
  @Published var error = ""
  @Published var paired = false
  @Published var syncMessage = ""
  func refresh() async {
    do {
      paired = !(await Exchange.shared.code()).isEmpty
      receipts = try await Exchange.shared.receipts()
      do {
        try await Exchange.shared.sync()
        syncMessage = ""
      } catch { syncMessage = error.localizedDescription }
      receipts = try await Exchange.shared.receipts()
    } catch { self.error = error.localizedDescription }
  }
  func save(_ note: Upload) async -> Bool {
    do {
      try await Exchange.shared.enqueue(note)
      Task { await refresh() }
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
}

struct Home: View {
  @StateObject private var model = InboxModel()
  @Environment(\.scenePhase) private var phase
  @State private var writing = false, scanning = false, pairing = false, recording = false
  @State private var recorder: AVAudioRecorder?
  @State private var photoItems: [PhotosPickerItem] = []
  @State private var busy = false
  private var voiceFile: URL {
    URL.documentsDirectory.appendingPathComponent("Pending recording.m4a")
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          HStack(alignment: .top, spacing: 16) {
            action(recording ? "Save" : "Record", recording ? "stop.circle.fill" : "mic.fill", .red)
            {
              Task { await record() }
            }
            action("Scan", "doc.viewfinder", .accentColor) {
              if VNDocumentCameraViewController.isSupported {
                scanning = true
              } else {
                model.error = "Use Choose photos on this device."
              }
            }.disabled(recording)
            action("Write", "square.and.pencil", .primary) { writing = true }.disabled(recording)
          }.listRowBackground(Color.clear)
          if recording {
            Label("Recording… Tap Save when finished.", systemImage: "waveform").foregroundStyle(
              .red)
          } else {
            PhotosPicker(
              selection: $photoItems, maxSelectionCount: 30, selectionBehavior: .ordered,
              matching: .images
            ) {
              Label("Choose photos", systemImage: "photo.on.rectangle")
            }
          }
        }.buttonStyle(.plain).disabled(busy)
        if !model.paired || !model.syncMessage.isEmpty {
          Section {
            Button(model.paired ? "Check iCloud sync" : "Pair with Worldview on Mac") {
              pairing = true
            }
            Text(
              model.paired ? model.syncMessage : "Captures stay on this iPhone until you pair it."
            ).font(.footnote)
          }
        }
        Section("Inbox") {
          if model.receipts.allSatisfy({ $0.status == "filed" }) {
            Text("Nothing waiting for review").foregroundStyle(.secondary)
          }
          ForEach(model.receipts.filter { $0.status != "filed" }) { receipt in row(receipt) }
        }
        Section("Recently filed") {
          ForEach(model.receipts.filter { $0.status == "filed" }.prefix(20)) { receipt in
            row(receipt)
          }
        }
      }
      .navigationTitle("Worldview")
      .toolbar { Button("Sync settings", systemImage: "icloud") { pairing = true } }
      .refreshable { await model.refresh() }
      .sheet(isPresented: $pairing) { Pairing().environmentObject(model) }
      .sheet(isPresented: $writing) { WriteNote().environmentObject(model) }
      .fullScreenCover(isPresented: $scanning) {
        Scanner { result in
          scanning = false
          switch result {
          case .success(let pages):
            if !pages.isEmpty { Task { _ = await model.save(Upload(files: pages)) } }
          case .failure(let error): model.error = error.localizedDescription
          }
        }
      }
      .alert(
        "Capture needs attention",
        isPresented: Binding(get: { !model.error.isEmpty }, set: { if !$0 { model.error = "" } })
      ) {
        Button("OK") { model.error = "" }
      } message: {
        Text(model.error)
      }
      .onChange(of: photoItems) { _, selection in
        guard !selection.isEmpty else { return }
        Task {
          busy = true
          defer {
            busy = false
            photoItems = []
          }
          do {
            var media: [Media] = []
            for item in selection {
              guard let data = try await item.loadTransferable(type: Data.self),
                let type = item.supportedContentTypes.first, let mime = type.preferredMIMEType,
                ["image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"].contains(mime)
              else {
                throw CaptureFailure("Choose JPEG, PNG, HEIC or WebP photos.")
              }
              media.append(
                Media(
                  data, name: "Page \(media.count+1).\(type.preferredFilenameExtension ?? "jpg")",
                  mime: mime))
            }
            _ = await model.save(Upload(files: media))
          } catch { model.error = error.localizedDescription }
        }
      }
      .task(id: phase) {
        guard phase == .active else { return }
        if !busy && !recording && FileManager.default.fileExists(atPath: voiceFile.path) {
          await saveRecording()
        }
        while !Task.isCancelled {
          await model.refresh()
          try? await Task.sleep(for: .seconds(10))
        }
      }
    }
  }

  func row(_ receipt: Receipt) -> some View {
    NavigationLink {
      ReviewNote(receipt: receipt).environmentObject(model)
    } label: {
      VStack(alignment: .leading, spacing: 6) {
        Text(receipt.title).lineLimit(2)
        Text(receipt.time.formatted(date: .abbreviated, time: .shortened)).font(.caption)
          .foregroundStyle(.secondary)
        Text(
          receipt.pending != nil
            ? "Waiting for Mac"
            : receipt.conflict
              ?? ([
                "local": "Saved on iPhone", "synced": "Synced · waiting for Mac",
                "processing": "Processing",
                "review": "Ready for review", "failed": "Needs attention", "filed": "Filed",
              ][receipt.status] ?? receipt.status)
        ).font(.subheadline).foregroundStyle(Color.accentColor)
      }.padding(.vertical, 5)
    }
  }
  func action(_ label: String, _ icon: String, _ color: Color, _ run: @escaping () -> Void)
    -> some View
  {
    Button(action: run) {
      VStack(spacing: 10) {
        Image(systemName: icon).font(.title).foregroundStyle(color).frame(height: 44)
        Text(label).font(.headline).minimumScaleFactor(0.75)
      }.frame(maxWidth: .infinity).contentShape(Rectangle())
    }
  }

  @MainActor func record() async {
    busy = true
    defer { busy = false }
    if recording {
      recorder?.stop()
      recorder = nil
      recording = false
      try? AVAudioSession.sharedInstance().setActive(false)
      await saveRecording()
      return
    }
    if FileManager.default.fileExists(atPath: voiceFile.path) {
      await saveRecording()
      return
    }
    guard await AVAudioApplication.requestRecordPermission() else {
      model.error = "Allow Microphone access in Settings."
      return
    }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record, mode: .default)
      try session.setActive(true)
      let next = try AVAudioRecorder(
        url: voiceFile,
        settings: [
          AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1,
          AVEncoderBitRateKey: 64000,
        ])
      guard next.record() else { throw CaptureFailure("Recording could not start.") }
      recorder = next
      recording = true
    } catch { model.error = error.localizedDescription }
  }
  func saveRecording() async {
    do {
      let data = try Data(contentsOf: voiceFile)
      if await model.save(Upload(files: [Media(data, name: "Recording.m4a", mime: "audio/mp4")])) {
        try FileManager.default.removeItem(at: voiceFile)
      }
    } catch { model.error = error.localizedDescription }
  }
}

struct WriteNote: View {
  @EnvironmentObject var model: InboxModel
  @Environment(\.dismiss) private var dismiss
  @State private var note = Upload()
  @State private var saving = false
  @FocusState private var focus: Bool
  var body: some View {
    NavigationStack {
      Form {
        Section("Thought or link") {
          TextEditor(text: $note.text).frame(minHeight: 180).focused($focus)
        }
        TextField("Context, person or project", text: $note.context)
      }.navigationTitle("New note")
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") {
              saving = true
              Task {
                if await model.save(note) { dismiss() }
                saving = false
              }
            }.disabled(saving || note.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }.onAppear { focus = true }.interactiveDismissDisabled(!note.text.isEmpty)
    }
  }
}

struct Pairing: View {
  @EnvironmentObject var model: InboxModel
  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var error = ""
  var body: some View {
    NavigationStack {
      Form {
        Section("On Mac, open Inbox → iPhone sync → Pair iPhone.") {
          TextField("Pairing code", text: $code).textInputAutocapitalization(.never)
            .autocorrectionDisabled()
          Button("Connect") { pair(code.lowercased()) }.disabled(code.count != 12)
          if model.paired { Button("Disconnect", role: .destructive) { pair("") } }
          if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }
        Text(
          "Use the same Apple Account on both devices. Unpaired notes will go to this Mac. Already paired notes stay with their original workspace."
        )
      }.navigationTitle("iCloud sync").task { code = await Exchange.shared.code() }
    }
  }
  func pair(_ channel: String) {
    Task {
      do {
        try await Exchange.shared.pair(channel)
        await model.refresh()
        dismiss()
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct Scanner: UIViewControllerRepresentable {
  let completion: (Result<[Media], Error>) -> Void
  func makeCoordinator() -> Coordinator { Coordinator(completion) }
  func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
    let scanner = VNDocumentCameraViewController()
    scanner.delegate = context.coordinator
    return scanner
  }
  func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}
  final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
    let finish: (Result<[Media], Error>) -> Void
    init(_ finish: @escaping (Result<[Media], Error>) -> Void) { self.finish = finish }
    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
      finish(.success([]))
    }
    func documentCameraViewController(
      _ controller: VNDocumentCameraViewController, didFailWithError error: Error
    ) { finish(.failure(error)) }
    func documentCameraViewController(
      _ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan
    ) {
      var pages: [Media] = []
      for i in 0..<scan.pageCount {
        guard let data = scan.imageOfPage(at: i).jpegData(compressionQuality: 0.92) else {
          finish(.failure(CaptureFailure("Page unavailable.")))
          return
        }
        pages.append(Media(data, name: "Page \(i+1).jpg", mime: "image/jpeg"))
      }
      finish(.success(pages))
    }
  }
}
