import AVFoundation
import PDFKit
import SwiftUI

struct ReviewNote: View {
  @State private var receipt: Receipt
  @EnvironmentObject var model: InboxModel
  @Environment(\.dismiss) private var dismiss
  @State private var original: Upload?
  @State private var fields: Fields
  @State private var labels: String
  @State private var sending = false
  @State private var player: AVAudioPlayer?
  @State private var error = ""

  init(receipt: Receipt) {
    _receipt = State(initialValue: receipt)
    let data = receipt.pending?.fields ?? receipt.review?.fields ?? Fields()
    _fields = State(initialValue: data)
    _labels = State(initialValue: data.topics.joined(separator: ", "))
  }
  var body: some View {
    Form {
      if let conflict = receipt.conflict { Text(conflict).foregroundStyle(.red) }
      if let note = original {
        Section("Original") {
          if !note.context.isEmpty { Text(note.context) }
          if !note.text.isEmpty { Text(note.text).textSelection(.enabled) }
          ForEach(note.files.indices, id: \.self) { index in media(note.files[index]) }
        }
      } else {
        ProgressView("Loading original")
      }
      if let review = receipt.review {
        if !review.raw.isEmpty {
          DisclosureGroup("Raw extraction") { Text(review.raw).textSelection(.enabled) }
        }
        if let message = review.error {
          Text(message)
          Button("Retry extraction") { send("retry") }.disabled(sending || receipt.pending != nil)
        }
        if review.status == "processing" {
          Text("Processing on Mac…")
        } else {
          Section("Note") {
            TextField("Title", text: $fields.title, axis: .vertical)
            TextEditor(text: $fields.body).frame(minHeight: 180).accessibilityLabel("Note")
            TextField("Summary", text: $fields.summary, axis: .vertical)
            TextField("Topics, separated by commas", text: $labels, axis: .vertical)
            if !review.dates.isEmpty {
              Text("As written · " + review.dates.joined(separator: ", "))
            }
            ForEach(review.urls, id: \.self) { link in Text(link).textSelection(.enabled) }
          }.disabled(review.status == "filed" || receipt.pending != nil)
          if review.status != "filed" && receipt.pending == nil {
            choices(review)
            Section {
              Button("Approve & save") { send("approve") }.disabled(
                fields.title.isEmpty || fields.body.isEmpty)
              Button("Save draft") { send("save") }
            }.disabled(sending)
          } else {
            Text(review.status == "filed" ? "Filed in Library" : "Waiting for your Mac to confirm.")
          }
        }
      } else {
        Text("Your original is safe here. Reopen after your Mac prepares a draft.")
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }.navigationTitle("Capture").navigationBarTitleDisplayMode(.inline)
      .task {
        do { original = try await Exchange.shared.original(receipt.id) } catch {
          self.error = error.localizedDescription
        }
      }.onDisappear { player?.stop() }
  }

  @ViewBuilder func media(_ file: Media) -> some View {
    if file.mime.hasPrefix("audio/") {
      Button("Play " + file.name) {
        do {
          try AVAudioSession.sharedInstance().setCategory(.playback)
          player = try AVAudioPlayer(data: file.data)
          player?.play()
        } catch { self.error = error.localizedDescription }
      }
      Button("Pause") { player?.pause() }
    } else if file.mime == "application/pdf" {
      Document(data: file.data).frame(height: 340)
    } else if let photo = UIImage(data: file.data) {
      Image(uiImage: photo).resizable().scaledToFit().accessibilityLabel(file.name)
    }
  }
  @ViewBuilder func choices(_ review: Review) -> some View {
    let groups = Dictionary(grouping: review.suggestions) { option in
      option.group.isEmpty
        ? ([
          "task": "Add to To-do", "contact": "Create contacts", "note": "Related notes",
          "company": "Companies", "project": "Projects",
        ][option.kind] ?? option.kind) : option.group
    }
    ForEach(groups.keys.sorted(), id: \.self) { key in
      Section(key) {
        ForEach(groups[key] ?? []) { option in
          Toggle(
            isOn: Binding(
              get: { fields.selected.contains(option.id) },
              set: { on in
                let remove = review.suggestions.filter {
                  $0.id == option.id || (on && !option.group.isEmpty && $0.group == option.group)
                }.map(\.id)
                fields.selected.removeAll { remove.contains($0) }
                fields.remember.removeAll { remove.contains($0) }
                if on { fields.selected.append(option.id) }
              })
          ) {
            VStack(alignment: .leading) {
              Text(option.name)
              Text(option.reason).font(.footnote).foregroundStyle(.secondary)
            }
          }
          if option.kind == "person" && fields.selected.contains(option.id) {
            if let range = fields.body.range(
              of: option.mention, options: [.caseInsensitive, .diacriticInsensitive]),
              fields.body.range(of: option.name, options: .caseInsensitive) == nil
            {
              Button("Use “" + option.name + "” in note") {
                fields.body.replaceSubrange(range, with: option.name)
              }
            }
            Toggle(
              "Remember this match in context",
              isOn: Binding(
                get: { fields.remember.contains(option.id) },
                set: { on in
                  fields.remember.removeAll { $0 == option.id }
                  if on { fields.remember.append(option.id) }
                }))
          }
        }
      }
    }
    if !groups.isEmpty {
      Text("Leave uncertain matches switched off to skip them.").font(.footnote)
    }
  }
  func send(_ action: String) {
    guard let review = receipt.review else { return }
    sending = true
    fields.topics = labels.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
    let decision = Decision(
      action: action, id: receipt.id, revision: review.revision, fields: fields)
    Task {
      do {
        try await Exchange.shared.submit(decision)
        dismiss()
        await model.refresh()
      } catch {
        self.error = error.localizedDescription
        sending = false
      }
    }
  }
}

struct Document: UIViewControllerRepresentable {
  let data: Data
  func makeUIViewController(context: Context) -> UIViewController {
    let controller = UIViewController()
    let view = PDFView()
    view.document = PDFDocument(data: data)
    view.autoScales = true
    controller.view = view
    return controller
  }
  func updateUIViewController(_ controller: UIViewController, context: Context) {}
}
