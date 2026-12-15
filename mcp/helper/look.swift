// tastenote-look: what a picture looks like, for finding by look. For each file given: its main
// colors and Apple's image feature print (Vision, on this Mac). Reads only.
//
//   tastenote-look <file>...
//
// Prints one JSON object per file, in order: {"i":0,"colors":[["#aabbcc",0.62],…],"print":"base64"}
// (little-endian Float32) and "rev": the Vision revision that made it (prints of different revisions
// cannot be compared), or {"i":0,"error":"unreadable"}.
import CoreGraphics
import Foundation
import ImageIO
import Vision

func say(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
        let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

/** The picture as it is shown (EXIF turn applied), at most `side` on its long side. */
func small(_ url: URL, _ side: Int) -> CGImage? {
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: side,
  ]
  return CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary)
}

/** Five colors at most, with the share of the picture each covers; see-through parts do not count. */
func colors(_ image: CGImage) -> [[Any]] {
  let side = 64
  var bytes = [UInt8](repeating: 0, count: side * side * 4)
  let drawn = bytes.withUnsafeMutableBytes { raw -> Bool in
    guard let ctx = CGContext(data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                              space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return false }
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    return true
  }
  guard drawn else { return [] }
  var pixels: [SIMD3<Float>] = []
  for at in stride(from: 0, to: bytes.count, by: 4) where bytes[at + 3] >= 128 {
    let a = Float(bytes[at + 3]) / 255
    pixels.append(SIMD3(Float(bytes[at]) / a, Float(bytes[at + 1]) / a, Float(bytes[at + 2]) / a))
  }
  guard !pixels.isEmpty else { return [] }
  // k-means, started from evenly spread brightnesses so the same picture always gives the same colors.
  let light = pixels.sorted { $0.x * 0.3 + $0.y * 0.6 + $0.z * 0.1 < $1.x * 0.3 + $1.y * 0.6 + $1.z * 0.1 }
  var centers = (0..<5).map { light[(light.count - 1) * $0 / 4] }
  var counts = [Int](repeating: 0, count: 5)
  for _ in 0..<10 {
    var sums = [SIMD3<Float>](repeating: .zero, count: 5)
    counts = [Int](repeating: 0, count: 5)
    for p in pixels {
      var best = 0
      var near = Float.greatestFiniteMagnitude
      for (i, c) in centers.enumerated() {
        let d = p - c
        let far = (d * d).sum()
        if far < near { near = far; best = i }
      }
      sums[best] += p
      counts[best] += 1
    }
    for i in 0..<5 where counts[i] > 0 { centers[i] = sums[i] / Float(counts[i]) }
  }
  return zip(centers, counts).filter { $0.1 > 0 }.sorted { $0.1 > $1.1 }.map { c, n in
    let hex = String(format: "#%02x%02x%02x", Int(min(255, c.x.rounded())), Int(min(255, c.y.rounded())), Int(min(255, c.z.rounded())))
    return [hex, (Double(n) / Double(pixels.count) * 1000).rounded() / 1000]
  }
}

func print_(_ image: CGImage) -> (String, Int)? {
  let request = VNGenerateImageFeaturePrintRequest()
  guard (try? VNImageRequestHandler(cgImage: image).perform([request])) != nil,
        let found = request.results?.first as? VNFeaturePrintObservation, found.elementType == .float
  else { return nil }
  return (found.data.base64EncodedString(), request.revision)
}

for (i, path) in CommandLine.arguments.dropFirst().enumerated() {
  autoreleasepool {
    let url = URL(fileURLWithPath: path)
    guard let image = small(url, 512), let print = print_(image) else {
      say(["i": i, "error": "unreadable"])
      return
    }
    say(["i": i, "colors": colors(image), "print": print.0, "rev": print.1])
  }
}
