// tastenote-speech-get: Apple's download of a language for SpeechTranscriber. Only the app runs it,
// and only when the user presses the download button. The MCP server does not know it is there.
//
//   tastenote-speech-get <en-US|ko-KR>
//
// Prints {"progress":0..1} lines where macOS gives them, then {"done":true} (exit 0) or
// {"error":"offline"|"unsupported"|"old"|"failed"} (exit 1).
import Foundation
import Speech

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

@main struct Getting {
  static func main() async {
    let args = Array(CommandLine.arguments.dropFirst())
    guard args.count == 1, ["en-US", "ko-KR"].contains(args[0]) else {
      FileHandle.standardError.write(Data("usage: tastenote-speech-get <en-US|ko-KR>\n".utf8))
      exit(64)
    }
    guard #available(macOS 26.0, *) else { stop("old") }
    guard SpeechTranscriber.isAvailable,
          let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: args[0]))
    else { stop("unsupported") }
    let speech = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
    do {
      // Nil when it is there already. The reservation it makes is kept: that keeps the language.
      if let request = try await AssetInventory.assetInstallationRequest(supporting: [speech]) {
        say(["progress": 0])
        let progress = request.progress
        let watching = Task {
          var last = 0.0
          while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(300))
            let now = (progress.fractionCompleted * 100).rounded() / 100
            if now > last && now < 1 {
              last = now
              say(["progress": now])
            }
          }
        }
        try await request.downloadAndInstall()
        watching.cancel()
      }
      say(["done": true])
    } catch {
      let what = error as NSError
      stop(what.domain == NSURLErrorDomain ? "offline" : "failed")
    }
  }
}
