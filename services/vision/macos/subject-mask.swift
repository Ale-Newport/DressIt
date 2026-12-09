// Subject mask with Apple Vision (VNGenerateForegroundInstanceMaskRequest, macOS 14+): on-device, no
// third-party weights. Long-running: reads one image path per line on stdin, writes the mask (8-bit grey
// PNG, the image's size) next to it as <path>.mask.png and prints "ok <seconds>" or "error <message>".
import AppKit
import CoreImage
import Foundation
import Vision

let context = CIContext(options: [.useSoftwareRenderer: false])
setvbuf(stdout, nil, _IOLBF, 0)

func mask(_ path: String) throws -> Double {
  let t0 = Date()
  let url = URL(fileURLWithPath: path)
  guard let image = CIImage(contentsOf: url) else { throw NSError(domain: "mask", code: 1, userInfo: [NSLocalizedDescriptionKey: "unreadable image"]) }
  let handler = VNImageRequestHandler(ciImage: image)
  let request = VNGenerateForegroundInstanceMaskRequest()
  try handler.perform([request])
  guard let result = request.results?.first else { throw NSError(domain: "mask", code: 2, userInfo: [NSLocalizedDescriptionKey: "no subject"]) }
  let buffer = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
  let maskImage = CIImage(cvPixelBuffer: buffer)
  guard let cg = context.createCGImage(maskImage, from: maskImage.extent, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray()) else { throw NSError(domain: "mask", code: 3, userInfo: [NSLocalizedDescriptionKey: "render failed"]) }
  let rep = NSBitmapImageRep(cgImage: cg)
  guard let png = rep.representation(using: .png, properties: [:]) else { throw NSError(domain: "mask", code: 4, userInfo: [NSLocalizedDescriptionKey: "png failed"]) }
  try png.write(to: URL(fileURLWithPath: path + ".mask.png"))
  return Date().timeIntervalSince(t0)
}

while let line = readLine() {
  let path = line.trimmingCharacters(in: .whitespaces)
  if path.isEmpty { continue }
  do { print(String(format: "ok %.3f", try mask(path))) } catch { print("error \(error.localizedDescription)") }
}
