// tastenote-frame: the picture of a pin, for Claude. Reads an image, or one frame of a video at its
// presentation time (AVFoundation, no ffmpeg), and writes a JPEG: long side at most 768 px, at most
// 300 KB. With --crop, the square around that spot of the picture.
//
//   tastenote-frame <source> <out.jpg> [--time <seconds>] [--crop <x> <y>]     x, y: 0..1, from top left
//
// Prints {"spot":[x,y]}: where the spot is in the picture written ({} without --crop).
// With --full the picture is written as a PNG at its own size, for a saved frame.
import AVFoundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let LONG = 768.0
let BYTES = 300 * 1024

func stop(_ message: String, _ code: Int32 = 1) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(code)
}

var args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else { stop("usage: tastenote-frame <source> <out.jpg> [--time s] [--crop x y]", 64) }
let source = URL(fileURLWithPath: args.removeFirst())
let out = URL(fileURLWithPath: args.removeFirst())
var time: Double? = nil
var spot: (x: Double, y: Double)? = nil
var full = false
while !args.isEmpty {
  let flag = args.removeFirst()
  if flag == "--full" { full = true }
  else if flag == "--time", !args.isEmpty, let t = Double(args.removeFirst()), t >= 0 { time = t }
  else if flag == "--crop", args.count >= 2, let x = Double(args.removeFirst()), let y = Double(args.removeFirst()) { spot = (x, y) }
  else { stop("bad argument \(flag)", 64) }
}

/** The picture as it is shown: EXIF turn and video track transform applied. */
func load() -> CGImage {
  if let t = time {
    let asset = AVURLAsset(url: source)
    // Past the end the generator hands out the last frame; there is no frame at such a time.
    if full && t > CMTimeGetSeconds(asset.duration) + 0.001 { stop("no frame at that time", 3) }
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    // Just past the frame's start, as the app seeks: never the frame before.
    do { return try gen.copyCGImage(at: CMTime(seconds: t + 0.001, preferredTimescale: 600_000), actualTime: nil) }
    catch { stop("no frame: \(error.localizedDescription)") }
  }
  guard let src = CGImageSourceCreateWithURL(source as CFURL, nil),
        let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
        let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int
  else { stop("cannot read the picture") }
  let options: [CFString: Any] = [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: max(w, h),
  ]
  guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary) else { stop("cannot read the picture") }
  return image
}

var image = load()
var found = "{}"
if let s = spot {
  let (w, h) = (Double(image.width), Double(image.height))
  // A third of the long side, at least 256 px, never past the picture; pushed inside its edges.
  let side = max(max(w, h) / 3, 256)
  let (cw, ch) = (min(side, w).rounded(), min(side, h).rounded())
  let x = min(max(s.x * w - cw / 2, 0), w - cw).rounded()
  let y = min(max(s.y * h - ch / 2, 0), h - ch).rounded()
  guard let cut = image.cropping(to: CGRect(x: x, y: y, width: cw, height: ch)) else { stop("cannot crop") }
  image = cut
  found = String(format: "{\"spot\":[%.3f,%.3f]}", (s.x * w - x) / cw, (s.y * h - y) / ch)
}

if full {
  guard let dst = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil) else { stop("cannot write") }
  CGImageDestinationAddImage(dst, image, nil)
  guard CGImageDestinationFinalize(dst) else { stop("cannot write") }
  print("{}")
  exit(0)
}

/** Drawn on white (a JPEG has no transparency) at `long` px on its long side, never larger than it is. */
func scaled(_ long: Double) -> CGImage {
  let k = min(1, long / Double(max(image.width, image.height)))
  let (w, h) = (max(1, Int((Double(image.width) * k).rounded())), max(1, Int((Double(image.height) * k).rounded())))
  guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { stop("cannot draw") }
  ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.interpolationQuality = .high
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
  return ctx.makeImage()!
}

var long = LONG
while long >= 96 {
  let small = scaled(long)
  for quality in [0.8, 0.6, 0.45, 0.3] {
    let data = NSMutableData()
    guard let dst = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { stop("cannot write") }
    CGImageDestinationAddImage(dst, small, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(dst) else { stop("cannot write") }
    if data.length <= BYTES {
      do { try (data as Data).write(to: out) } catch { stop("cannot write: \(error.localizedDescription)") }
      print(found)
      exit(0)
    }
  }
  long = (long * 0.75).rounded()
}
stop("the picture does not fit in \(BYTES) bytes")
