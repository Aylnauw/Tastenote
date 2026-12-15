// tastenote-speech: what is said in a video or sound, with times, through Apple's on-device
// SpeechTranscriber (macOS 26 and later). It reads the file only, writes nothing to disk, and holds
// no way to download a language: that is a program of its own, which only the app runs.
//
//   tastenote-speech <file> <en-US|ko-KR>
//   tastenote-speech --state <en-US|ko-KR>
//
// Prints one JSON object per line. Transcribing: {"progress":0..1}, {"s":1.2,"e":3.4,"text":"…"},
// then {"done":true} (exit 0) or {"error":code} (exit 1). Codes: missing, no-sound, no-speech,
// language, old, unreadable, failed. State: {"state":"ready"|"download"|"unsupported"|"old"}.
import AVFoundation
import CoreMedia
import Foundation
import Speech

let LANGUAGES = ["en-US", "ko-KR"]
/** A line is closed here even when the sentence goes on. */
let LONGEST = 90
/**
 * Below this, the recognizer was mostly guessing (a song in another language, music, noise): "no-speech"
 * is truer than lines of nonsense. Measured with made-up clips on macOS 27 (SpeechTranscriber's own
 * transcriptionConfidence, averaged over the words by length): speech in the right language 0.84 to 0.99;
 * the same speech asked for in the other language 0.54 to 0.81 (the shorter and cleaner, the higher: a
 * clean sentence in the wrong language can still pass); speech under music in the other language 0.54;
 * music alone 0.35. A line of 0.7 is a guess that often reads right, so the bar is below it.
 */
let LEAST_SURE = 0.7

func say(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
        let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

func stop(_ code: String) -> Never {
  say(["error": code])
  exit(1)
}

func hundredths(_ t: Double) -> Double { (t * 100).rounded() / 100 }

@available(macOS 26.0, *)
func transcriber(_ locale: Locale) -> SpeechTranscriber {
  SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange, .transcriptionConfidence])
}

/** The language's locale when it is on this Mac, else why not. Never asks for an installation. */
@available(macOS 26.0, *)
func language(_ id: String) async -> (locale: Locale?, state: String) {
  guard SpeechTranscriber.isAvailable,
        let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: id))
  else { return (nil, "unsupported") }
  let name = locale.identifier(.bcp47)
  if await SpeechTranscriber.installedLocales.contains(where: { $0.identifier(.bcp47) == name }) { return (locale, "ready") }
  // One installed by another program can show as installed only once reserved for this one.
  // Reserving downloads nothing; one that is not there is given back.
  guard (try? await AssetInventory.reserve(locale: locale)) != nil else { return (nil, "download") }
  if await AssetInventory.status(forModules: [transcriber(locale)]) == .installed { return (locale, "ready") }
  _ = await AssetInventory.release(reservedLocale: locale)
  return (nil, "download")
}

/** The sound as the analyzer wants it, each piece at its time on the file's clock. */
@available(macOS 26.0, *)
final class Sound {
  private let reader: AVAssetReader
  private let output: AVAssetReaderAudioMixOutput
  private let format: AVAudioFormat
  private let length: Double
  private var next: CMTime?
  private var told = Date.distantPast

  init(asset: AVAsset, track: AVAssetTrack, format: AVAudioFormat, length: Double) throws {
    self.format = format
    self.length = length
    reader = try AVAssetReader(asset: asset)
    output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVSampleRateKey: format.sampleRate,
      AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ])
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? CocoaError(.fileReadCorruptFile) }
  }

  var broke: Bool { reader.status == .failed }

  func pull() -> AnalyzerInput? {
    while let sample = output.copyNextSampleBuffer() {
      let frames = CMSampleBufferGetNumSamples(sample)
      guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)) else { continue }
      buffer.frameLength = AVAudioFrameCount(frames)
      guard CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList) == noErr else { continue }
      let at = CMSampleBufferGetPresentationTimeStamp(sample)
      // Told only at the start and after a gap: between those the pieces follow one another.
      let jumped = next.map { abs(CMTimeSubtract(at, $0).seconds) > 0.01 } ?? true
      next = CMTimeAdd(at, CMTime(value: CMTimeValue(frames), timescale: CMTimeScale(format.sampleRate)))
      if length > 0, Date().timeIntervalSince(told) > 0.2 {
        told = Date()
        say(["progress": hundredths(min(0.99, max(0, at.seconds / length)))])
      }
      return jumped ? AnalyzerInput(buffer: buffer, bufferStartTime: at) : AnalyzerInput(buffer: buffer)
    }
    return nil
  }
}

/** A result's words cut into lines: at the end of a sentence, or at a word once it is long. */
@available(macOS 26.0, *)
func lines(_ text: AttributedString, range: CMTimeRange) -> [[String: Any]] {
  var out: [[String: Any]] = []
  var words = ""
  var start: Double? = nil
  var end = range.start.seconds
  // How sure the recognizer was, by the length of each piece it was sure of; nil when it said nothing.
  var sure = 0.0
  var weight = 0.0
  func close() {
    let line = words.trimmingCharacters(in: .whitespacesAndNewlines)
    if !line.isEmpty {
      var one: [String: Any] = ["s": hundredths(start ?? end), "e": hundredths(end), "text": line]
      if weight > 0 { one["c"] = (sure / weight * 1000).rounded() / 1000 }
      out.append(one)
    }
    words = ""
    start = nil
    sure = 0
    weight = 0
  }
  for run in text.runs {
    let piece = String(text[run.range].characters)
    if let time = run.audioTimeRange {
      if start == nil { start = time.start.seconds }
      end = time.end.seconds
    }
    words += piece
    if let c = run.transcriptionConfidence {
      let w = Double(piece.trimmingCharacters(in: .whitespacesAndNewlines).count)
      sure += c * w
      weight += w
    }
    let last = piece.trimmingCharacters(in: .whitespacesAndNewlines).last
    if let last, ".?!。？！".contains(last) { close() }
    else if words.count >= LONGEST && (piece.last?.isWhitespace ?? false) { close() }
  }
  close()
  return out
}

@available(macOS 26.0, *)
func transcribe(_ file: URL, _ id: String) async {
  guard FileManager.default.fileExists(atPath: file.path) else { stop("missing") }
  say(["progress": 0])
  let asset = AVURLAsset(url: file)
  let track: AVAssetTrack
  let length: Double
  do {
    let sound = try await asset.loadTracks(withMediaType: .audio)
    guard let first = sound.first else {
      let picture = try await asset.loadTracks(withMediaType: .video)
      stop(picture.isEmpty ? "unreadable" : "no-sound")
    }
    track = first
    length = try await asset.load(.duration).seconds
  } catch { stop("unreadable") }

  let found = await language(id)
  guard let locale = found.locale else { stop("language") }
  let speech = transcriber(locale)
  guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [speech]), format.commonFormat == .pcmFormatInt16, format.channelCount == 1
  else { stop("failed") }
  let sound: Sound
  do { sound = try Sound(asset: asset, track: track, format: format, length: length) } catch { stop("unreadable") }

  let analyzer = SpeechAnalyzer(modules: [speech])
  // Lines wait until the whole clip is known, so that a clip the recognizer only guessed at says nothing.
  let results = Task { () -> [[String: Any]] in
    var all: [[String: Any]] = []
    for try await result in speech.results {
      all += lines(result.text, range: result.range)
    }
    return all
  }
  do {
    if let last = try await analyzer.analyzeSequence(AsyncStream(unfolding: { sound.pull() })) {
      try await analyzer.finalizeAndFinish(through: last)
    } else {
      await analyzer.cancelAndFinishNow()
    }
    let all = try await results.value
    if sound.broke { stop("unreadable") }
    if all.isEmpty { stop("no-speech") }
    var sure = 0.0
    var weight = 0.0
    for line in all {
      guard let c = line["c"] as? Double, let text = line["text"] as? String else { continue }
      sure += c * Double(text.count)
      weight += Double(text.count)
    }
    if weight > 0 && sure / weight < LEAST_SURE { stop("no-speech") }
    for line in all {
      var out = line
      out["c"] = nil
      say(out)
    }
    say(["done": true])
  } catch { stop("failed") }
}

@main struct Speaking {
  static func main() async {
    let args = Array(CommandLine.arguments.dropFirst())
    guard args.count == 2, LANGUAGES.contains(args[1]) else {
      FileHandle.standardError.write(Data("usage: tastenote-speech <file>|--state <en-US|ko-KR>\n".utf8))
      exit(64)
    }
    guard #available(macOS 26.0, *) else {
      if args[0] == "--state" { say(["state": "old"]); exit(0) }
      stop("old")
    }
    if args[0] == "--state" {
      say(["state": await language(args[1]).state])
    } else {
      await transcribe(URL(fileURLWithPath: args[0]), args[1])
    }
  }
}
