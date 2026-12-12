import Foundation
import Vision
import AppKit
import PDFKit
import CoreImage
import ImageIO

func recognize(_ image: NSImage) throws -> String {
    guard let bitmap = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(cgImage: bitmap).perform([request])
    return (request.results ?? [])
        .compactMap { $0.topCandidates(1).first?.string }
        .joined(separator: "\n")
}

struct ScreenLine: Encodable {
    let text: String
    let x: Double
    let y: Double
    let height: Double
}

func readScreen() throws -> Data {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 16 * 1024 * 1024, let image = NSImage(data: data),
          let bitmap = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(cgImage: bitmap).perform([request])
    let lines = (request.results ?? []).prefix(300).compactMap { observation -> ScreenLine? in
        guard let candidate = observation.topCandidates(1).first, candidate.confidence >= 0.45 else { return nil }
        let bounds = observation.boundingBox
        return ScreenLine(text: String(candidate.string.prefix(250)), x: bounds.minX, y: 1 - bounds.maxY, height: bounds.height)
    }
    return try JSONEncoder().encode(lines)
}

func readPDF(_ url: URL) throws -> String {
    guard let document = PDFDocument(url: url), !document.isLocked, document.pageCount > 0 else {
        throw CocoaError(.fileReadCorruptFile)
    }
    guard document.pageCount <= 100 else {
        throw CocoaError(.fileReadTooLarge)
    }
    var scannedPages = 0
    var pages: [String] = []
    for index in 0..<document.pageCount {
        let text = try autoreleasepool {
            guard let page = document.page(at: index) else { throw CocoaError(.fileReadCorruptFile) }
            if let retainedText = page.string, !retainedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return retainedText
            }
            scannedPages += 1
            guard scannedPages <= 50 else { throw CocoaError(.fileReadTooLarge) }
            let bounds = page.bounds(for: .cropBox)
            guard bounds.width.isFinite, bounds.height.isFinite, bounds.width > 0, bounds.height > 0 else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let scale = 2200 / max(bounds.width, bounds.height)
            let size = NSSize(width: max(1, bounds.width * scale), height: max(1, bounds.height * scale))
            return try recognize(page.thumbnail(of: size, for: .cropBox))
        }
        pages.append(text.replacingOccurrences(of: "\u{000C}", with: "\n"))
    }
    return pages.joined(separator: "\u{000C}") + "\u{000C}"
}

// Apply camera orientation before finding the page. Keep the original file untouched.
func readPhoto(_ url: URL) throws -> String {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let photo = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3200
          ] as CFDictionary) else { throw CocoaError(.fileReadCorruptFile) }
    var image = photo
    let page = VNDetectRectanglesRequest()
    page.maximumObservations = 1
    page.minimumSize = 0.55
    try VNImageRequestHandler(cgImage: photo).perform([page])
    if let box = page.results?.first {
        func point(_ p: CGPoint) -> CIVector {
            CIVector(cgPoint: VNImagePointForNormalizedPoint(p, photo.width, photo.height))
        }
        let rectified = CIImage(cgImage: photo).applyingFilter("CIPerspectiveCorrection", parameters: [
            "inputTopLeft": point(box.topLeft), "inputTopRight": point(box.topRight),
            "inputBottomLeft": point(box.bottomLeft), "inputBottomRight": point(box.bottomRight)
        ])
        image = CIContext().createCGImage(rectified, from: rectified.extent) ?? photo
    }
    var best = "", score: Float = 0
    for orientation in [CGImagePropertyOrientation.up, .right, .left, .down] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first }
        let quality = lines.reduce(Float(0)) { $0 + Float($1.string.count) * $1.confidence }
        if quality > score {
            score = quality
            best = lines.map { $0.string }.joined(separator: "\n")
        }
    }
    return best
}

let args = Array(CommandLine.arguments.dropFirst())
do {
    if args == ["--screen-lines"] {
        FileHandle.standardOutput.write(try readScreen())
    } else if args.count == 2, args[0] == "--photo" {
        print(try readPhoto(URL(fileURLWithPath: args[1])))
    } else if args.count == 2, args[0] == "--pdf" {
        let text = try readPDF(URL(fileURLWithPath: args[1]))
        FileHandle.standardOutput.write(Data(text.utf8))
    } else if args.count == 1, let image = NSImage(contentsOfFile: args[0]) {
        print(try recognize(image))
    } else {
        exit(1)
    }
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
