//! What yt-dlp says about a page, which formats to ask it for, and what to call the file. Pure.

use super::Problem;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The list of several media on one page stops here.
pub const MOST_ITEMS: usize = 50;
/// The quality asked for when the user chose none.
pub const FIRST_RES: u32 = 1080;

#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Mp4,
    Mov,
    /// Video as the page offers it.
    Video,
    Mp3,
    M4a,
    Wav,
    /// Sound as the page offers it.
    Audio,
}

impl Format {
    pub fn is_sound(self) -> bool {
        matches!(self, Format::Mp3 | Format::M4a | Format::Wav | Format::Audio)
    }
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Quality {
    /// The picture's smaller side: 1080 for 1920x1080 and for 1080x1920.
    pub res: u32,
    pub bytes: Option<u64>,
    pub h264: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// Its place among several media on the page, from 1; none when the page has one.
    pub index: Option<u32>,
    pub title: String,
    pub duration: Option<f64>,
    pub drm: bool,
    pub live: bool,
    /// The format the page offers, when it says.
    pub ext: Option<String>,
    /// The size when the page says no resolutions.
    pub bytes: Option<u64>,
    /// Best first.
    pub qualities: Vec<Quality>,
    pub audio_bytes: Option<u64>,
    pub has_video: bool,
}

const SOUND_EXTS: &[&str] = &["mp3", "m4a", "wav", "aac", "aiff", "flac", "opus", "ogg", "weba"];

/// Web protocols only: yt-dlp also knows rtmp, ftp and others, which would not pass the proxy.
fn web_format(f: &Value) -> bool {
    match f["protocol"].as_str() {
        Some(p) => matches!(p, "http" | "https" | "m3u8" | "m3u8_native" | "http_dash_segments"),
        None => f["url"].as_str().is_some_and(|u| u.starts_with("http://") || u.starts_with("https://")),
    }
}

fn size(f: &Value) -> Option<u64> {
    f["filesize"].as_u64().or_else(|| f["filesize_approx"].as_f64().map(|n| n as u64)).filter(|n| *n > 0)
}

fn has_video(f: &Value) -> bool {
    f["vcodec"].as_str() != Some("none") && !SOUND_EXTS.contains(&f["ext"].as_str().unwrap_or(""))
}

fn res_of(f: &Value) -> Option<u32> {
    let n = |k: &str| f[k].as_u64().filter(|n| *n > 0).map(|n| n as u32);
    match (n("width"), n("height")) {
        (Some(w), Some(h)) => Some(w.min(h)),
        (None, h) => h,
        (Some(_), None) => None,
    }
}

fn is_h264(f: &Value) -> bool {
    f["vcodec"].as_str().is_some_and(|c| c.starts_with("avc") || c.starts_with("h264"))
}

fn rate(f: &Value) -> f64 {
    f["tbr"].as_f64().or_else(|| f["abr"].as_f64()).unwrap_or(0.0)
}

fn item(v: &Value, index: Option<u32>) -> Item {
    // A page with one plain file may have no list: the item is its own format.
    let all: Vec<&Value> = match v["formats"].as_array() {
        Some(a) => a.iter().collect(),
        None => vec![v],
    };
    let drm = v["_has_drm"].as_bool() == Some(true) || all.iter().any(|f| f["has_drm"].as_bool() == Some(true));
    let formats: Vec<&Value> = all.into_iter().filter(|f| f["has_drm"].as_bool() != Some(true) && web_format(f)).collect();
    let sound: Option<&&Value> = formats.iter().filter(|f| !has_video(f)).max_by(|a, b| rate(a).total_cmp(&rate(b)));
    let audio_bytes = sound.and_then(|f| size(f));
    let videos: Vec<&&Value> = formats.iter().filter(|f| has_video(f)).collect();
    let mut levels: Vec<u32> = videos.iter().filter_map(|f| res_of(f)).collect();
    levels.sort_unstable_by(|a, b| b.cmp(a));
    levels.dedup();
    let qualities = levels
        .iter()
        .map(|&res| {
            let at: Vec<_> = videos.iter().filter(|f| res_of(f) == Some(res)).collect();
            let pick = at.iter().max_by(|a, b| (is_h264(a), rate(a)).partial_cmp(&(is_h264(b), rate(b))).unwrap_or(std::cmp::Ordering::Equal));
            let bytes = pick.and_then(|f| {
                let own = size(f)?;
                match f["acodec"].as_str() {
                    // Picture only: the sound comes apart and is added.
                    Some("none") if sound.is_some() => Some(own + audio_bytes?),
                    _ => Some(own),
                }
            });
            Quality { res, bytes, h264: at.iter().any(|f| is_h264(f)) }
        })
        .collect();
    let best = formats.iter().max_by(|a, b| rate(a).total_cmp(&rate(b)));
    Item {
        index,
        title: v["title"].as_str().unwrap_or("").to_string(),
        duration: v["duration"].as_f64().filter(|d| *d > 0.0),
        drm: drm && formats.is_empty(),
        live: v["is_live"].as_bool() == Some(true) || matches!(v["live_status"].as_str(), Some("is_live" | "is_upcoming")),
        ext: best.and_then(|f| f["ext"].as_str()).filter(|e| !e.starts_with("unknown")).map(str::to_string),
        bytes: best.and_then(|f| size(f)),
        qualities,
        audio_bytes,
        has_video: !videos.is_empty(),
    }
}

fn can_save(i: &Item) -> bool {
    !i.drm && !i.live && (i.has_video || i.ext.is_some() || i.audio_bytes.is_some())
}

/// yt-dlp's `-J` output. More than one item when the page holds several media.
pub fn read_info(json: &str) -> Result<Vec<Item>, Problem> {
    let v: Value = serde_json::from_str(json.trim()).map_err(|_| Problem::Nothing)?;
    if !v.is_object() {
        return Err(Problem::Nothing);
    }
    if v["_type"].as_str() == Some("playlist") {
        let site = v["extractor_key"].as_str().unwrap_or("").to_ascii_lowercase();
        if site == "youtubetab" || ["playlist", "channel", "user"].iter().any(|w| site.contains(w)) {
            return Err(Problem::Playlist);
        }
        let items: Vec<Item> = v["entries"]
            .as_array()
            .map(|a| a.iter().enumerate().filter(|(_, e)| e.is_object()).take(MOST_ITEMS).map(|(n, e)| item(e, Some(n as u32 + 1))).collect())
            .unwrap_or_default();
        return match items.len() {
            0 => Err(Problem::Nothing),
            // One entry only: still asked for by its place in the list, but under the page's title,
            // without the number yt-dlp adds to tell entries apart.
            1 => {
                let mut only = items[0].clone();
                if let Some(title) = v["title"].as_str().filter(|t| !t.is_empty()) {
                    only.title = title.to_string();
                }
                savable(only).map(|i| vec![i])
            }
            _ => Ok(items),
        };
    }
    let mut only = item(&v, None);
    // yt-dlp numbers the videos it finds embedded in a page, also when there is just one.
    if v["extractor_key"].as_str() == Some("HTML5MediaEmbed")
        && let Some(title) = only.title.strip_suffix(" (1)")
    {
        only.title = title.to_string();
    }
    savable(only).map(|i| vec![i])
}

fn savable(i: Item) -> Result<Item, Problem> {
    match () {
        _ if i.drm => Err(Problem::Drm),
        _ if i.live => Err(Problem::Live),
        _ if !can_save(&i) => Err(Problem::Nothing),
        _ => Ok(i),
    }
}

/// Only web protocols, also at download time.
const WEB: &str = "[protocol~='^(https?|m3u8(_native)?|http_dash_segments)$']";

/// yt-dlp's choice of formats. `res` is the quality the user chose; H.264 is preferred at that size.
pub fn format_args(format: Format, res: Option<u32>) -> Vec<String> {
    let (pick, sort) = if format.is_sound() {
        (format!("ba{WEB}/b{WEB}"), if format == Format::M4a { "acodec:aac".to_string() } else { String::new() })
    } else {
        (format!("bv*{WEB}+ba{WEB}/b{WEB}"), format!("res:{},vcodec:h264,acodec:aac", res.unwrap_or(FIRST_RES)))
    };
    let mut out = vec!["-f".to_string(), pick];
    if !sort.is_empty() {
        out.extend(["-S".to_string(), sort]);
    }
    out.extend(["--merge-output-format".to_string(), "mp4/webm/mkv".to_string()]);
    out
}

/// The title as a file's name: one plain part of a path, at most 80 characters and 200 bytes, in the
/// composed form of Unicode (Korean arrives in either).
pub fn file_stem(title: &str) -> String {
    let title = icu_normalizer::ComposingNormalizerBorrowed::new_nfc().normalize(title);
    let spaced: String = title.chars().map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':') { ' ' } else { c }).collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    for c in joined.trim_start_matches(['.', ' ']).chars().take(80) {
        if out.len() + c.len_utf8() > 200 {
            break;
        }
        out.push(c);
    }
    let out = out.trim_end_matches(['.', ' ']);
    if out.is_empty() { "media".to_string() } else { out.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"{"title":"Made up film","duration":62.5,"formats":[
      {"protocol":"https","ext":"m4a","vcodec":"none","acodec":"mp4a.40.2","abr":128,"filesize":1000},
      {"protocol":"https","ext":"webm","vcodec":"none","acodec":"opus","abr":120,"filesize":900},
      {"protocol":"https","ext":"mp4","vcodec":"avc1.64","acodec":"none","width":1280,"height":720,"tbr":1500,"filesize":5000},
      {"protocol":"https","ext":"mp4","vcodec":"avc1.64","acodec":"none","width":1920,"height":1080,"tbr":3000,"filesize":9000},
      {"protocol":"https","ext":"webm","vcodec":"vp9","acodec":"none","width":1920,"height":1080,"tbr":4000,"filesize":8000},
      {"protocol":"https","ext":"webm","vcodec":"vp9","acodec":"none","width":3840,"height":2160,"tbr":9000},
      {"protocol":"rtmp","ext":"flv","vcodec":"avc1","width":7680,"height":4320}
    ]}"#;

    #[test]
    fn one_video_with_its_qualities() {
        let i = &read_info(PAGE).unwrap()[0];
        assert_eq!((i.title.as_str(), i.duration, i.index), ("Made up film", Some(62.5), None));
        assert!(i.has_video);
        assert_eq!(
            i.qualities,
            vec![
                Quality { res: 2160, bytes: None, h264: false },
                // H.264 is the one counted at 1080p, with the sound added.
                Quality { res: 1080, bytes: Some(10000), h264: true },
                Quality { res: 720, bytes: Some(6000), h264: true },
            ]
        );
        assert_eq!(i.audio_bytes, Some(1000));
    }

    #[test]
    fn a_vertical_video_counts_by_its_smaller_side() {
        let v = r#"{"title":"v","formats":[{"protocol":"https","ext":"mp4","width":1080,"height":1920}]}"#;
        assert_eq!(read_info(v).unwrap()[0].qualities[0].res, 1080);
    }

    #[test]
    fn a_plain_file_leaves_length_and_size_unknown() {
        let v = r#"{"title":"clip","formats":[{"protocol":"http","ext":"mp4","url":"http://x/clip.mp4"}]}"#;
        let i = &read_info(v).unwrap()[0];
        assert_eq!((i.duration, i.bytes, i.audio_bytes, i.qualities.len()), (None, None, None, 0));
        assert_eq!(i.ext.as_deref(), Some("mp4"));
        // Without a list of formats at all.
        let v = r#"{"title":"clip","protocol":"https","ext":"mp4","url":"https://x/clip.mp4"}"#;
        assert!(read_info(v).unwrap()[0].has_video);
        let v = r#"{"title":"song","formats":[{"protocol":"http","ext":"mp3","url":"http://x/s.mp3"}]}"#;
        assert!(!read_info(v).unwrap()[0].has_video);
    }

    #[test]
    fn two_videos_are_a_list_with_their_places() {
        let v = r#"{"_type":"playlist","extractor_key":"Generic","entries":[
          {"title":"one","formats":[{"protocol":"http","ext":"mp4"}]},
          null,
          {"title":"two","formats":[{"protocol":"http","ext":"mp4"}]}]}"#;
        let items = read_info(v).unwrap();
        assert_eq!(items.iter().map(|i| (i.title.as_str(), i.index)).collect::<Vec<_>>(), [("one", Some(1)), ("two", Some(3))]);
        let many = format!(
            r#"{{"_type":"playlist","extractor_key":"Generic","entries":[{}]}}"#,
            vec![r#"{"title":"x","formats":[{"protocol":"http","ext":"mp4"}]}"#; 60].join(",")
        );
        assert_eq!(read_info(&many).unwrap().len(), MOST_ITEMS);
    }

    #[test]
    fn a_page_with_one_video_in_a_list_goes_by_the_pages_title() {
        let v = r#"{"_type":"playlist","extractor_key":"Generic","title":"A film","entries":[{"title":"A film (1)","formats":[{"protocol":"http","ext":"mp4"}]}]}"#;
        let items = read_info(v).unwrap();
        assert_eq!((items.len(), items[0].title.as_str(), items[0].index), (1, "A film", Some(1)));
    }

    #[test]
    fn a_lone_embedded_video_loses_the_number_yt_dlp_adds() {
        let v = |site: &str| format!(r#"{{"title":"A film (1)","extractor_key":"{site}","formats":[{{"protocol":"http","ext":"mp4"}}]}}"#);
        assert_eq!(read_info(&v("HTML5MediaEmbed")).unwrap()[0].title, "A film");
        // A title that says it is number one stays.
        assert_eq!(read_info(&v("Youtube")).unwrap()[0].title, "A film (1)");
    }

    #[test]
    fn what_is_refused() {
        for key in ["YoutubeTab", "SoundcloudPlaylist", "TwitchVideosChannel", "BilibiliUser"] {
            let v = format!(r#"{{"_type":"playlist","extractor_key":"{key}","entries":[]}}"#);
            assert_eq!(read_info(&v), Err(Problem::Playlist), "{key}");
        }
        assert_eq!(read_info(r#"{"title":"d","_has_drm":true,"formats":[]}"#), Err(Problem::Drm));
        assert_eq!(read_info(r#"{"title":"d","formats":[{"protocol":"https","ext":"mp4","has_drm":true}]}"#), Err(Problem::Drm));
        assert_eq!(read_info(r#"{"title":"l","is_live":true,"formats":[{"protocol":"https","ext":"mp4"}]}"#), Err(Problem::Live));
        assert_eq!(read_info(r#"{"title":"n","formats":[]}"#), Err(Problem::Nothing));
        assert_eq!(read_info(r#"{"title":"n","formats":[{"protocol":"rtmp","ext":"flv"},{"url":"file:///etc/hosts","ext":"mp4"}]}"#), Err(Problem::Nothing));
        assert_eq!(read_info("null"), Err(Problem::Nothing));
        assert_eq!(read_info("not json"), Err(Problem::Nothing));
    }

    #[test]
    fn the_formats_asked_for() {
        let video = format_args(Format::Mp4, None);
        assert_eq!(video[0], "-f");
        assert!(video[1].starts_with("bv*[protocol~="), "{video:?}");
        assert_eq!(video[3], "res:1080,vcodec:h264,acodec:aac");
        assert_eq!(format_args(Format::Mov, Some(720))[3], "res:720,vcodec:h264,acodec:aac");
        assert!(format_args(Format::Mp3, None)[1].starts_with("ba["));
        assert!(!format_args(Format::Mp3, None).contains(&"-S".to_string()));
        assert!(format_args(Format::M4a, None).contains(&"acodec:aac".to_string()));
    }

    #[test]
    fn titles_become_one_plain_name() {
        assert_eq!(file_stem("../../etc/passwd"), "etc passwd");
        assert_eq!(file_stem("--exec rm -rf ~"), "--exec rm -rf ~");
        assert_eq!(file_stem("a\nb\tc\u{0}d: e\\f"), "a b c d e f");
        assert_eq!(file_stem("  ..hidden.  "), "hidden");
        for empty in ["", "...", "///", " \n "] {
            assert_eq!(file_stem(empty), "media", "{empty:?}");
        }
        assert_eq!(file_stem(&"가".repeat(300)).chars().count(), 66);
        assert!(file_stem(&"가".repeat(300)).len() <= 200);
        assert_eq!(file_stem(&"a".repeat(300)).len(), 80);
        assert!(file_stem(&"🙂".repeat(100)).len() <= 200);
        // Decomposed Korean comes out composed.
        assert_eq!(file_stem("\u{1112}\u{1161}\u{11AB}"), "한");
    }
}
