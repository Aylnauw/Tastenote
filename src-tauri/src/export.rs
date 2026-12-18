//! Export as… (1.1.5): a card's file saved where the user picks, as it is or in another format.
//! Pictures convert with macOS's own `sips`; video and sound with the user's own ffmpeg, as Save media does.

use std::path::{Path, PathBuf};
use std::process::Command;

/// How the file becomes the format asked for. Pure.
#[derive(Debug, PartialEq)]
pub enum Plan {
    /// The same bytes.
    Copy,
    /// `sips -s format <fmt>`.
    Sips(&'static str),
    /// ffmpeg's arguments between the input and the output.
    Ffmpeg(Vec<&'static str>),
}

const PICTURES: &[&str] = &["png", "jpg", "jpeg", "heic", "tif", "tiff", "gif", "webp", "bmp", "psd", "ai", "pdf"];
const MOVING: &[&str] = &["mp4", "mov", "m4v", "webm", "mkv", "avi", "mp3", "m4a", "wav", "aac", "aif", "aiff", "flac", "ogg"];

pub fn plan(from: &str, to: &str) -> Result<Plan, String> {
    let from = from.to_ascii_lowercase();
    let to = to.to_ascii_lowercase();
    let same = |a: &str, b: &str| a == b || (matches!(a, "jpg" | "jpeg") && matches!(b, "jpg" | "jpeg")) || (matches!(a, "tif" | "tiff") && matches!(b, "tif" | "tiff"));
    if same(&from, &to) {
        return Ok(Plan::Copy);
    }
    if PICTURES.contains(&from.as_str()) {
        return match to.as_str() {
            "png" => Ok(Plan::Sips("png")),
            "jpg" | "jpeg" => Ok(Plan::Sips("jpeg")),
            "tif" | "tiff" => Ok(Plan::Sips("tiff")),
            "heic" => Ok(Plan::Sips("heic")),
            _ => Err("unsupported".into()),
        };
    }
    if MOVING.contains(&from.as_str()) {
        let video = &["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-c:a", "aac", "-b:a", "192k"][..];
        return match to.as_str() {
            "mp4" => Ok(Plan::Ffmpeg([video, &["-movflags", "+faststart"]].concat())),
            "mov" => Ok(Plan::Ffmpeg(video.to_vec())),
            // Two passes in one: a palette made from the clip itself, so its colors hold.
            "gif" => Ok(Plan::Ffmpeg(vec!["-vf", "fps=15,scale='min(720,iw)':-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", "-loop", "0"])),
            "mp3" => Ok(Plan::Ffmpeg(vec!["-vn", "-c:a", "libmp3lame", "-q:a", "2"])),
            "m4a" => Ok(Plan::Ffmpeg(vec!["-vn", "-c:a", "aac", "-b:a", "192k"])),
            "wav" => Ok(Plan::Ffmpeg(vec!["-vn", "-c:a", "pcm_s16le"])),
            _ => Err("unsupported".into()),
        };
    }
    Err("unsupported".into())
}

fn ext_of(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or("").to_string()
}

/// Writes `source` to `dest` by its plan. A failed conversion leaves no half file behind.
pub fn write(source: &Path, dest: &Path) -> Result<(), String> {
    let step = plan(&ext_of(source), &ext_of(dest))?;
    let run = |mut c: Command| -> Result<(), String> {
        let out = c.output().map_err(|e| format!("couldn't start: {e}"))?;
        if out.status.success() && dest.is_file() {
            Ok(())
        } else {
            let _ = std::fs::remove_file(dest);
            Err("failed".into())
        }
    };
    match step {
        Plan::Copy => std::fs::copy(source, dest).map(|_| ()).map_err(|e| e.to_string()),
        Plan::Sips(fmt) => {
            let mut c = Command::new("/usr/bin/sips");
            c.args(["-s", "format", fmt]).arg(source).arg("--out").arg(dest);
            run(c)
        }
        Plan::Ffmpeg(args) => {
            let tools = crate::media::tools::find_tools(|p| p.is_file());
            let ffmpeg = tools.ffmpeg.ok_or_else(|| "no-ffmpeg".to_string())?;
            let mut c = Command::new(ffmpeg);
            c.args(["-y", "-v", "error", "-i"]).arg(source).args(args).arg(dest);
            run(c)
        }
    }
}

/// The save panel, with `name` filled in. None when cancelled. A sync command, so it runs on the main thread.
#[tauri::command]
pub fn export_pick(name: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};
        use objc2_foundation::NSString;
        let panel: *mut AnyObject = msg_send![class!(NSSavePanel), savePanel];
        if panel.is_null() {
            return Err("failed".into());
        }
        let field = NSString::from_str(&name);
        let _: () = msg_send![panel, setNameFieldStringValue: &*field];
        let _: () = msg_send![panel, setCanCreateDirectories: true];
        let _: () = msg_send![panel, setExtensionHidden: false];
        // NSModalResponseOK
        let answer: isize = msg_send![panel, runModal];
        if answer != 1 {
            return Ok(None);
        }
        let url: *mut AnyObject = msg_send![panel, URL];
        if url.is_null() {
            return Ok(None);
        }
        let path: *mut NSString = msg_send![url, path];
        return Ok(path.as_ref().map(|p| p.to_string()));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = name;
        Err("unsupported".into())
    }
}

/// Writes the card's file to `dest`, converting by `dest`'s extension.
#[tauri::command]
pub async fn export_write(board: String, file: String, dest: String) -> Result<(), String> {
    let root = crate::store::root_path()?;
    let source = crate::speech::board_file(&root, &board, &file).map_err(|_| "missing".to_string())?;
    let dest = PathBuf::from(dest);
    if !dest.is_absolute() || dest == source {
        return Err("failed".into());
    }
    tauri::async_runtime::spawn_blocking(move || write(&source, &dest)).await.map_err(|_| "failed".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_format_copies() {
        assert_eq!(plan("PNG", "png"), Ok(Plan::Copy));
        assert_eq!(plan("jpeg", "jpg"), Ok(Plan::Copy));
        assert_eq!(plan("mov", "mov"), Ok(Plan::Copy));
    }

    #[test]
    fn pictures_go_through_sips() {
        assert_eq!(plan("png", "jpg"), Ok(Plan::Sips("jpeg")));
        assert_eq!(plan("psd", "png"), Ok(Plan::Sips("png")));
        assert!(plan("png", "mp4").is_err());
    }

    #[test]
    fn video_and_sound_go_through_ffmpeg() {
        let Ok(Plan::Ffmpeg(a)) = plan("mov", "mp4") else { panic!() };
        assert!(a.contains(&"libx264") && a.contains(&"+faststart"));
        let Ok(Plan::Ffmpeg(a)) = plan("mp4", "mp3") else { panic!() };
        assert!(a.contains(&"-vn"));
        let Ok(Plan::Ffmpeg(a)) = plan("mp4", "gif") else { panic!() };
        assert!(a.iter().any(|s| s.contains("palettegen")));
        assert!(plan("mp3", "png").is_err());
    }

    #[test]
    fn copy_writes_the_same_bytes() {
        let dir = std::env::temp_dir().join(format!("tn-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = dir.join("a.png");
        let b = dir.join("b.png");
        std::fs::write(&a, b"\x89PNG test").unwrap();
        write(&a, &b).unwrap();
        assert_eq!(std::fs::read(&b).unwrap(), b"\x89PNG test");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
