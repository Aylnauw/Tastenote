//! A still of a board's video: the frame on screen at one time, saved as a new PNG in the board
//! folder. macOS reads the frame (`tastenote-frame`, the rule pins use); what it cannot open goes
//! through the user's ffmpeg first. Runs under the media runner, so quitting ends it.

use crate::media::commands::Jobs;
use crate::media::fetch::JobDir;
use crate::media::run::{self, Cancel, Spec};
use crate::media::tools::find_tools;
use crate::speech::{board_file, program, why, Why};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const NEEDS_FFMPEG: [&str; 3] = ["webm", "mkv", "avi"];
/// How far before the time ffmpeg starts decoding: the frame on screen began within it.
const BACK: f64 = 1.5;

pub struct Env {
    pub runner: PathBuf,
    pub jobs: PathBuf,
    pub helper: PathBuf,
    pub ffmpeg: Option<PathBuf>,
}

fn run_in(env: &Env, dir: &Path, program: &Path, args: &[OsString], cancel: &Cancel) -> Result<bool, Why> {
    let vars: [(&str, OsString); 2] = [("HOME", dir.into()), ("PATH", "/usr/bin:/bin".into())];
    let spec = Spec { runner: &env.runner, dir, program, args, env: &vars, timeout: Some(std::time::Duration::from_secs(60)) };
    run::run(&spec, cancel, &mut |_| {}, &mut || false).map(|done| done.ok).map_err(|_| why("failed"))
}

/// The last frame ffmpeg shows at or before `time`, written over `out` until it is the right one.
fn with_ffmpeg(env: &Env, dir: &Path, source: &Path, time: f64, cancel: &Cancel) -> Result<PathBuf, Why> {
    let Some(ffmpeg) = &env.ffmpeg else { return Err(why("tools")) };
    let out = dir.join("frame.bmp");
    for from in [(time - BACK).max(0.0), 0.0] {
        let mut file = OsString::from("file:");
        file.push(source);
        let mut args: Vec<OsString> = ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-ss"].map(OsString::from).into();
        args.push(format!("{from:.4}").into());
        args.push("-i".into());
        args.push(file);
        // The filter picks by the file's own times; `-t` only ends the reading (the output's clock is
        // too coarse to pick by).
        args.push("-t".into());
        args.push(format!("{:.4}", time - from + 0.2).into());
        args.push("-vf".into());
        args.push(format!("select=lte(t\\,{:.4})", time - from + 0.001).into());
        args.extend(["-map", "0:v:0", "-an", "-fps_mode", "passthrough", "-c:v", "bmp", "-f", "image2", "-update", "1"].map(OsString::from));
        args.push(out.clone().into());
        if !run_in(env, dir, ffmpeg, &args, cancel)? {
            return Err(why("unreadable"));
        }
        if out.is_file() {
            return Ok(out);
        }
    }
    Err(why("unreadable"))
}

/// The frame of `source` at `time` as PNG bytes.
pub fn grab(env: &Env, source: &Path, time: f64, cancel: &Cancel) -> Result<Vec<u8>, Why> {
    if !(time.is_finite() && time >= 0.0) {
        return Err(why("failed"));
    }
    if !source.is_file() {
        return Err(why("missing"));
    }
    let dir = JobDir::new(&env.jobs).map_err(|_| why("failed"))?;
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let out = dir.path().join("still.png");
    let mut args: Vec<OsString> = Vec::new();
    if NEEDS_FFMPEG.contains(&ext.as_str()) {
        args.push(with_ffmpeg(env, dir.path(), source, time, cancel)?.into());
        args.push(out.clone().into());
    } else {
        args.push(source.into());
        args.push(out.clone().into());
        args.push("--time".into());
        args.push(format!("{time:.6}").into());
    }
    args.push("--full".into());
    if !run_in(env, dir.path(), &env.helper, &args, cancel)? {
        return Err(why("unreadable"));
    }
    std::fs::read(&out).map_err(|_| why("unreadable"))
}

pub(crate) fn app_env(app: &AppHandle) -> Result<Env, Why> {
    Ok(Env {
        runner: std::env::current_exe().map_err(|_| why("failed"))?,
        jobs: crate::media::commands::jobs_dir(app).map_err(|_| why("failed"))?,
        helper: program(app, "mcp/tastenote-frame", "../mcp/dist/tastenote-frame")?,
        ffmpeg: find_tools(|p| p.is_file()).ffmpeg,
    })
}

/// Saves the frame at `time` of the card's video as `name` (or the next free one) in its board.
#[tauri::command]
pub async fn still_save(app: AppHandle, job: String, board: String, file: String, time: f64, name: String) -> Result<crate::ingest::Imported, Why> {
    let root = crate::store::root_path().map_err(|_| why("failed"))?;
    let source = board_file(&root, &board, &file)?;
    let env = app_env(&app)?;
    let cancel = app.state::<Jobs>().start(&job);
    let out = tauri::async_runtime::spawn_blocking(move || {
        let png = grab(&env, &source, time, &cancel)?;
        crate::ingest::import_bytes_in(&root, &board, &name, &png).map_err(|_| why("failed"))
    })
    .await;
    app.state::<Jobs>().finish(&job);
    out.map_err(|_| why("failed"))?
}
