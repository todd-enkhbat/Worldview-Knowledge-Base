import Foundation

// Compiled alongside the actual app's shared models on a Mac, without UIKit.
@main struct WireFixture {
  static func main() throws {
    let args = CommandLine.arguments
    if args[1] == "prepare" {
      var upload = Upload(context: "Project Aurora")
      for path in args.dropFirst(2) {
        let url = URL(fileURLWithPath: path)
        let mime = url.pathExtension == "wav" ? "audio/wav" : "image/png"
        upload.files.append(
          Media(try Data(contentsOf: url), name: url.lastPathComponent, mime: mime))
      }
      FileHandle.standardOutput.write(try JSONEncoder().encode(upload))
    } else {
      let review = try JSONDecoder().decode(
        Review.self, from: FileHandle.standardInput.readDataToEndOfFile())
      let decision = Decision(
        action: "approve", id: review.id, revision: review.revision, fields: review.fields)
      FileHandle.standardOutput.write(try JSONEncoder().encode(decision))
    }
  }
}
