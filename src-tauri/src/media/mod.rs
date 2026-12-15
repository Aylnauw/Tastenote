//! Saving video and sound from web pages with the user's own yt-dlp and ffmpeg.
//!
//! yt-dlp reads a page's information and fetches into a private job folder, through a proxy of the
//! app's own that holds every request to the panel's address rule. ffprobe checks what arrived and
//! ffmpeg repackages or converts it. Long programs run under the runner (`run.rs`), so cancel,
//! quit and a crash end them all.

pub mod commands;
pub mod convert;
pub mod deliver;
pub mod fetch;
pub mod info;
pub mod proxy;
pub mod run;
pub mod tools;

use serde::Serialize;

/// Why a page could not be read or its media saved. The app words each for the user.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "code", rename_all = "kebab-case")]
pub enum Problem {
    /// Not a web address, Tastenote's own, or one that leads there.
    Address,
    /// yt-dlp or ffmpeg is not there.
    Tools,
    Drm,
    Live,
    Playlist,
    /// Nothing that can be saved: no media, a sign-in, or a yt-dlp too old for the site.
    Nothing,
    Offline,
    Timeout,
    Cancelled,
    /// Over the size limit, or too little space would be left. The user may say to go on.
    Big { bytes: Option<u64>, disk: bool },
    Unreadable,
    #[serde(rename = "no-sound")]
    NoSound,
    #[serde(rename = "no-picture")]
    NoPicture,
    Failed { what: String },
}

impl Problem {
    pub(crate) fn failed(e: impl std::fmt::Display) -> Self {
        Problem::Failed { what: e.to_string() }
    }
}
