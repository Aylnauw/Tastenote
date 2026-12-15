//! Finding the user's own yt-dlp and ffmpeg. An app started from Finder has neither on its path.

use std::path::{Path, PathBuf};

const PLACES: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tools {
    pub ytdlp: Option<PathBuf>,
    pub ffmpeg: Option<PathBuf>,
    pub ffprobe: Option<PathBuf>,
}

impl Tools {
    pub fn has_ytdlp(&self) -> bool {
        self.ytdlp.is_some()
    }
    /// ffmpeg is only of use with its ffprobe.
    pub fn has_ffmpeg(&self) -> bool {
        self.ffmpeg.is_some() && self.ffprobe.is_some()
    }
}

pub fn find_tools(exists: impl Fn(&Path) -> bool) -> Tools {
    let find = |name: &str| PLACES.iter().map(|d| Path::new(d).join(name)).find(|p| exists(p));
    Tools { ytdlp: find("yt-dlp"), ffmpeg: find("ffmpeg"), ffprobe: find("ffprobe") }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn only(paths: &'static [&'static str]) -> impl Fn(&Path) -> bool {
        move |p: &Path| paths.iter().any(|q| Path::new(q) == p)
    }

    #[test]
    fn homebrew_first_then_usr_local() {
        let t = find_tools(only(&[
            "/opt/homebrew/bin/yt-dlp",
            "/usr/local/bin/yt-dlp",
            "/usr/local/bin/ffmpeg",
            "/usr/local/bin/ffprobe",
        ]));
        assert_eq!(t.ytdlp.as_deref(), Some(Path::new("/opt/homebrew/bin/yt-dlp")));
        assert_eq!(t.ffmpeg.as_deref(), Some(Path::new("/usr/local/bin/ffmpeg")));
        assert!(t.has_ytdlp() && t.has_ffmpeg());
    }

    #[test]
    fn each_missing_alone_and_both() {
        let t = find_tools(only(&["/opt/homebrew/bin/ffmpeg", "/opt/homebrew/bin/ffprobe"]));
        assert!(!t.has_ytdlp() && t.has_ffmpeg());
        let t = find_tools(only(&["/opt/homebrew/bin/yt-dlp"]));
        assert!(t.has_ytdlp() && !t.has_ffmpeg());
        let t = find_tools(only(&[]));
        assert!(!t.has_ytdlp() && !t.has_ffmpeg());
    }

    #[test]
    fn ffmpeg_without_ffprobe_counts_as_missing() {
        assert!(!find_tools(only(&["/opt/homebrew/bin/ffmpeg"])).has_ffmpeg());
    }
}
