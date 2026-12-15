//! What ffprobe says about a fetched file, and what ffmpeg must do to make it the format asked for.
//! Repackaged when the contents allow it, converted only when they must be. Pure.

use super::Problem;
use super::info::Format;
use serde_json::Value;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Probe {
    pub vcodec: Option<String>,
    pub pix_fmt: Option<String>,
    pub acodec: Option<String>,
    pub duration: f64,
}

pub fn parse_probe(json: &str) -> Option<Probe> {
    let v: Value = serde_json::from_str(json).ok()?;
    let mut p = Probe { duration: v["format"]["duration"].as_str()?.parse().ok()?, ..Probe::default() };
    for s in v["streams"].as_array()? {
        let codec = || s["codec_name"].as_str().map(str::to_string);
        match s["codec_type"].as_str() {
            // Cover art in a sound file is not its picture.
            Some("video") if s["disposition"]["attached_pic"].as_u64() != Some(1) && p.vcodec.is_none() => {
                p.vcodec = codec();
                p.pix_fmt = s["pix_fmt"].as_str().map(str::to_string);
            }
            Some("audio") if p.acodec.is_none() => p.acodec = codec(),
            _ => {}
        }
    }
    (p.duration > 0.0 && (p.vcodec.is_some() || p.acodec.is_some())).then_some(p)
}

#[derive(Debug, PartialEq)]
pub enum Step {
    /// The file as it is.
    Keep { ext: String },
    /// ffmpeg's arguments between the input and the output; `converting` when something is re-encoded.
    Ffmpeg { args: Vec<String>, ext: String, converting: bool },
}

/// What the app shows as video (`src/ingest/rules.ts`).
const VIDEO_EXTS: &[&str] = &["mp4", "mov", "m4v", "webm", "mkv", "avi"];

fn ffmpeg(args: &[&str], ext: &str, converting: bool) -> Result<Step, Problem> {
    Ok(Step::Ffmpeg { args: args.iter().map(|s| s.to_string()).collect(), ext: ext.into(), converting })
}

/// Whether the app's own player and QuickTime take this picture as it is.
fn plays(p: &Probe) -> bool {
    match p.vcodec.as_deref() {
        // 10-bit H.264 does not play.
        Some("h264") => !p.pix_fmt.as_deref().is_some_and(|f| f.contains("10")),
        Some("hevc") => true,
        _ => false,
    }
}

fn video(format: Format, p: &Probe, source_ext: &str) -> Result<Step, Problem> {
    if p.vcodec.is_none() {
        return Err(Problem::NoPicture);
    }
    if format == Format::Video {
        return if VIDEO_EXTS.contains(&source_ext) {
            Ok(Step::Keep { ext: source_ext.into() })
        } else {
            ffmpeg(&["-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-f", "matroska"], "mkv", false)
        };
    }
    let ext = if format == Format::Mov { "mov" } else { "mp4" };
    let keep_video = plays(p);
    let keep_audio = matches!(p.acodec.as_deref(), None | Some("aac" | "mp3"));
    if keep_video && keep_audio && source_ext == ext && p.vcodec.as_deref() == Some("h264") {
        return Ok(Step::Keep { ext: ext.into() });
    }
    let mut args = vec!["-map", "0:v:0", "-map", "0:a:0?"];
    if keep_video {
        args.extend(["-c:v", "copy"]);
        // Apple's players only take HEVC under this tag.
        if p.vcodec.as_deref() == Some("hevc") {
            args.extend(["-tag:v", "hvc1"]);
        }
    } else {
        // Even sides: H.264 in yuv420p takes no others.
        args.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2"]);
    }
    args.extend(if keep_audio { ["-c:a", "copy", "-movflags", "+faststart"].as_slice() } else { &["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"] });
    ffmpeg(&args, ext, !(keep_video && keep_audio))
}

fn sound(format: Format, p: &Probe, source_ext: &str) -> Result<Step, Problem> {
    let Some(codec) = p.acodec.as_deref() else {
        return Err(Problem::NoSound);
    };
    // The extension a codec is at home in, when it can be left as it is.
    let home = match codec {
        "aac" | "alac" => Some("m4a"),
        "mp3" => Some("mp3"),
        "flac" => Some("flac"),
        "opus" => Some("opus"),
        "vorbis" => Some("ogg"),
        "pcm_s16le" | "pcm_s24le" | "pcm_f32le" => Some("wav"),
        _ => None,
    };
    let (ext, copy): (&str, bool) = match format {
        Format::Mp3 => ("mp3", codec == "mp3"),
        Format::M4a => ("m4a", matches!(codec, "aac" | "alac")),
        Format::Wav => ("wav", codec == "pcm_s16le"),
        _ => match home {
            Some(e) => (e, true),
            None => ("m4a", false),
        },
    };
    if copy && p.vcodec.is_none() && source_ext == ext {
        return Ok(Step::Keep { ext: ext.into() });
    }
    let mut args = vec!["-map", "0:a:0", "-vn"];
    match (copy, ext) {
        (true, _) => args.extend(["-c:a", "copy"]),
        (false, "mp3") => args.extend(["-c:a", "libmp3lame", "-q:a", "2"]),
        (false, "wav") => args.extend(["-c:a", "pcm_s16le"]),
        (false, _) => args.extend(["-c:a", "aac", "-b:a", "192k"]),
    }
    ffmpeg(&args, ext, !copy)
}

pub fn step(format: Format, p: &Probe, source_ext: &str) -> Result<Step, Problem> {
    let source_ext = source_ext.to_ascii_lowercase();
    if format.is_sound() { sound(format, p, &source_ext) } else { video(format, p, &source_ext) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn probe(v: Option<&str>, a: Option<&str>) -> Probe {
        Probe { vcodec: v.map(Into::into), pix_fmt: Some("yuv420p".into()), acodec: a.map(Into::into), duration: 5.0 }
    }

    fn args(s: &Step) -> (String, &str, bool) {
        match s {
            Step::Keep { ext } => ("keep".into(), ext, false),
            Step::Ffmpeg { args, ext, converting } => (args.join(" "), ext, *converting),
        }
    }

    #[test]
    fn reads_ffprobe() {
        let p = parse_probe(
            r#"{"streams":[{"codec_type":"video","codec_name":"mjpeg","disposition":{"attached_pic":1}},
                {"codec_type":"audio","codec_name":"mp3"}],"format":{"duration":"8.04"}}"#,
        )
        .unwrap();
        assert_eq!((p.vcodec, p.acodec.as_deref(), p.duration), (None, Some("mp3"), 8.04));
        assert_eq!(parse_probe(r#"{"streams":[],"format":{"duration":"1"}}"#), None);
        assert_eq!(parse_probe(r#"{"streams":[{"codec_type":"video","codec_name":"png"}],"format":{}}"#), None);
        assert_eq!(parse_probe("garbage"), None);
    }

    #[test]
    fn mp4_and_mov_repackage_when_they_can() {
        let ready = probe(Some("h264"), Some("aac"));
        assert_eq!(step(Format::Mp4, &ready, "mp4").unwrap(), Step::Keep { ext: "mp4".into() });
        let s = step(Format::Mov, &ready, "mp4").unwrap();
        assert_eq!(args(&s), ("-map 0:v:0 -map 0:a:0? -c:v copy -c:a copy -movflags +faststart".into(), "mov", false));
        let hevc = step(Format::Mp4, &probe(Some("hevc"), Some("aac")), "mp4").unwrap();
        assert!(args(&hevc).0.contains("-tag:v hvc1") && !args(&hevc).2);
    }

    #[test]
    fn mp4_and_mov_convert_when_they_must() {
        for format in [Format::Mp4, Format::Mov] {
            let s = step(format, &probe(Some("vp9"), Some("opus")), "webm").unwrap();
            let (a, _, converting) = args(&s);
            assert!(converting && a.contains("-c:v libx264") && a.contains("-c:a aac"), "{a}");
        }
        let mut deep = probe(Some("h264"), Some("aac"));
        deep.pix_fmt = Some("yuv420p10le".into());
        assert!(args(&step(Format::Mp4, &deep, "mp4").unwrap()).2);
    }

    #[test]
    fn original_video_is_left_alone_if_the_app_shows_it() {
        let p = probe(Some("vp9"), Some("opus"));
        assert_eq!(step(Format::Video, &p, "webm").unwrap(), Step::Keep { ext: "webm".into() });
        assert_eq!(args(&step(Format::Video, &p, "flv").unwrap()).1, "mkv");
    }

    #[test]
    fn each_sound_format() {
        let aac = probe(Some("h264"), Some("aac"));
        assert_eq!(args(&step(Format::Mp3, &aac, "mp4").unwrap()), ("-map 0:a:0 -vn -c:a libmp3lame -q:a 2".into(), "mp3", true));
        assert_eq!(args(&step(Format::M4a, &aac, "mp4").unwrap()), ("-map 0:a:0 -vn -c:a copy".into(), "m4a", false));
        assert_eq!(args(&step(Format::Wav, &aac, "mp4").unwrap()), ("-map 0:a:0 -vn -c:a pcm_s16le".into(), "wav", true));
        assert_eq!(args(&step(Format::Audio, &aac, "mp4").unwrap()), ("-map 0:a:0 -vn -c:a copy".into(), "m4a", false));
        let opus = probe(None, Some("opus"));
        assert_eq!(args(&step(Format::Audio, &opus, "webm").unwrap()).1, "opus");
        assert!(args(&step(Format::M4a, &opus, "webm").unwrap()).2);
        assert_eq!(step(Format::Mp3, &probe(None, Some("mp3")), "mp3").unwrap(), Step::Keep { ext: "mp3".into() });
    }

    #[test]
    fn nothing_to_take() {
        assert_eq!(step(Format::Mp3, &probe(Some("h264"), None), "mp4"), Err(Problem::NoSound));
        assert_eq!(step(Format::Mp4, &probe(None, Some("aac")), "m4a"), Err(Problem::NoPicture));
        // A silent video is still a video.
        assert!(step(Format::Mp4, &probe(Some("h264"), None), "mp4").is_ok());
    }
}
