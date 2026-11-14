import Foundation
import Vision
import AppKit

// 用法: ocr <图片1> [图片2 ...]
// 输出 JSON 数组: [{file, width, height, lines:[{text, conf, x, y, w, h}]}]

struct OcrLine: Codable {
    let text: String
    let conf: Float
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

struct OcrPage: Codable {
    let file: String
    let width: Int
    let height: Int
    let lines: [OcrLine]
}

func ocr(_ path: String) throws -> OcrPage {
    guard let img = NSImage(contentsOfFile: path),
          let tiff = img.tiffRepresentation,
          let rep = NSBitmapImageRep(data: tiff),
          let cg = rep.cgImage else {
        throw NSError(domain: "ocr", code: 1, userInfo: [NSLocalizedDescriptionKey: "cannot load \(path)"])
    }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    request.revision = VNRecognizeTextRequestRevision3
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    try handler.perform([request])
    var lines: [OcrLine] = []
    for obs in request.results ?? [] {
        guard let cand = obs.topCandidates(1).first else { continue }
        let bb = obs.boundingBox
        lines.append(OcrLine(
            text: cand.string,
            conf: cand.confidence,
            x: Double(bb.origin.x),
            y: Double(1.0 - bb.origin.y - bb.height),
            w: Double(bb.width),
            h: Double(bb.height)
        ))
    }
    return OcrPage(file: path, width: rep.pixelsWide, height: rep.pixelsHigh, lines: lines)
}

var out: [OcrPage] = []
for path in CommandLine.arguments.dropFirst() {
    do {
        out.append(try ocr(path))
    } catch {
        FileHandle.standardError.write("ERR \(path): \(error)\n".data(using: .utf8)!)
    }
}
let enc = JSONEncoder()
enc.outputFormatting = []
if let data = try? enc.encode(out) {
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}
