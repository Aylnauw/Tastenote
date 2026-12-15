//! What is said in a video or sound of a board, and Apple's download of a language.
//!
//! `tastenote-speech` reads the file and prints timed lines; it holds no way to download. Only
//! `tastenote-speech-get` does, and only `speech_download` runs it, on the user's press. A WebM, mkv,
//! avi, Ogg or Opus file is first made into sound by the user's ffmpeg. All of them run under the
//! media runner, so cancel, quit and a crash end them and leave no file.

use crate::media::commands::Jobs;
use crate::media::fetch::JobDir;
use crate::media::run::{self, Cancel, Ended, Spec};
use crate::media::tools::find_tools;
use serde::Serialize;
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

pub const LANGUAGES: [&str; 2] = ["en-US", "ko-KR"];
pub const TRANSCRIPTS_DIR: &str = "Transcripts";
/// What macOS's own reader cannot open.
const NEEDS_FFMPEG: [&str; 5] = ["webm", "mkv", "avi", "ogg", "opus"];

pub struct Env {
    pub runner: PathBuf,
    pub jobs: PathBuf,
    pub helper: PathBuf,
    pub getter: PathBuf,
    pub ffmpeg: Option<PathBuf>,
    pub ffprobe: Option<PathBuf>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Line {
    pub s: f64,
    pub e: f64,
    pub text: String,
}

/// Why, as the code the app words: missing, no-sound, no-speech, language, old, unreadable, tools,
/// cancelled, offline, unsupported, failed.
pub type Why = String;

pub(crate) fn why(code: &str) -> Why {
    code.to_string()
}

fn run_in(env: &Env, dir: &Path, program: &Path, args: &[OsString], cancel: &Cancel, on_line: &mut dyn FnMut(&str)) -> Result<run::Done, Why> {
    let vars: [(&str, OsString); 2] = [("HOME", dir.into()), ("PATH", "/usr/bin:/bin".into())];
    let spec = Spec { runner: &env.runner, dir, program, args, env: &vars, timeout: None };
    run::run(&spec, cancel, on_line, &mut || false).map_err(|e| match e {
        Ended::Cancelled => why("cancelled"),
        _ => why("failed"),
    })
}

/// A path ffmpeg reads as a file whatever it is called.
fn as_file(path: &Path) -> OsString {
    let mut out = OsString::from("file:");
    out.push(path);
    out
}

fn args(list: &[&str]) -> Vec<OsString> {
    list.iter().map(OsString::from).collect()
}

/// The sound of `source` as a WAV in `dir`, on the file's own clock: a late start is silence.
fn converted(env: &Env, dir: &Path, source: &Path, cancel: &Cancel) -> Result<PathBuf, Why> {
    let (Some(ffmpeg), Some(ffprobe)) = (&env.ffmpeg, &env.ffprobe) else {
        return Err(why("tools"));
    };
    let mut probe = args(&["-v", "error", "-protocol_whitelist", "file", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0"]);
    probe.push(as_file(source));
    let found = run_in(env, dir, ffprobe, &probe, cancel, &mut |_| {})?;
    if !found.ok {
        return Err(why("unreadable"));
    }
    if found.stdout.trim().is_empty() {
        return Err(why("no-sound"));
    }
    let out = dir.join("sound.wav");
    let mut make = args(&["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe", "-i"]);
    make.push(as_file(source));
    make.extend(args(&["-map", "0:a:0", "-vn", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000", "-f", "wav"]));
    make.push(out.clone().into());
    if !run_in(env, dir, ffmpeg, &make, cancel, &mut |_| {})?.ok {
        return Err(why("unreadable"));
    }
    Ok(out)
}

/// The timed lines of what is said in `source`. `on_progress` gets 0..1, first 0 at once.
pub fn transcribe(env: &Env, source: &Path, locale: &str, cancel: &Cancel, on_progress: &mut dyn FnMut(f64)) -> Result<Vec<Line>, Why> {
    if !LANGUAGES.contains(&locale) {
        return Err(why("unsupported"));
    }
    if !source.is_file() {
        return Err(why("missing"));
    }
    on_progress(0.0);
    let dir = JobDir::new(&env.jobs).map_err(|_| why("failed"))?;
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let sound = if NEEDS_FFMPEG.contains(&ext.as_str()) { converted(env, dir.path(), source, cancel)? } else { source.to_path_buf() };
    let mut lines = Vec::new();
    let (mut done, mut error) = (false, None);
    let call: [OsString; 2] = [sound.into(), locale.into()];
    let ran = run_in(env, dir.path(), &env.helper, &call, cancel, &mut |line| {
        let Ok(said) = serde_json::from_str::<Value>(line) else { return };
        if let (Some(s), Some(e), Some(text)) = (said["s"].as_f64(), said["e"].as_f64(), said["text"].as_str()) {
            lines.push(Line { s, e, text: text.to_string() });
        } else if let Some(p) = said["progress"].as_f64() {
            on_progress(p);
        } else if said["done"] == Value::Bool(true) {
            done = true;
        } else if let Some(code) = said["error"].as_str() {
            error = Some(code.to_string());
        }
    })?;
    match error {
        Some(code) => Err(code),
        None if done && ran.ok => Ok(lines),
        None => Err(why("failed")),
    }
}

/// Apple's download of `locale`. Only ever called from the user's press.
pub fn download(env: &Env, locale: &str, cancel: &Cancel, on_progress: &mut dyn FnMut(f64)) -> Result<(), Why> {
    if !LANGUAGES.contains(&locale) {
        return Err(why("unsupported"));
    }
    let dir = JobDir::new(&env.jobs).map_err(|_| why("failed"))?;
    let (mut done, mut error) = (false, None);
    let ran = run_in(env, dir.path(), &env.getter, &[locale.into()], cancel, &mut |line| {
        let Ok(said) = serde_json::from_str::<Value>(line) else { return };
        if let Some(p) = said["progress"].as_f64() {
            on_progress(p);
        } else if said["done"] == Value::Bool(true) {
            done = true;
        } else if let Some(code) = said["error"].as_str() {
            error = Some(code.to_string());
        }
    })?;
    match error {
        Some(code) => Err(code),
        None if done && ran.ok => Ok(()),
        None => Err(why("failed")),
    }
}

/// "ready", "download", "unsupported" or "old". Asking downloads nothing.
pub fn state(helper: &Path, locale: &str) -> Result<String, Why> {
    if !LANGUAGES.contains(&locale) {
        return Ok(why("unsupported"));
    }
    let out = std::process::Command::new(helper).args(["--state", locale]).output().map_err(|_| why("failed"))?;
    let said: Value = serde_json::from_slice(&out.stdout).map_err(|_| why("failed"))?;
    said["state"].as_str().map(str::to_string).ok_or_else(|| why("failed"))
}

/// A file on a board, by its plain name: nothing else is read.
pub fn board_file(root: &Path, board: &str, file: &str) -> Result<PathBuf, Why> {
    crate::store::board_name_ok(board).map_err(|_| why("missing"))?;
    if file.is_empty() || file.starts_with('.') || file.contains(['/', '\\', '\0']) {
        return Err(why("missing"));
    }
    let path = crate::store::resolve_target(root, &format!("{board}/{file}")).map_err(|_| why("missing"))?;
    if !path.is_file() {
        return Err(why("missing"));
    }
    Ok(path)
}

// ---------- the app's commands ----------

/// A helper of the app's: beside its resources; a development build takes the repository's first.
pub(crate) fn program(app: &AppHandle, inside: &str, repo: &str) -> Result<PathBuf, Why> {
    let resource = app.path().resource_dir().map_err(|_| why("failed"))?.join(inside);
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join(repo);
    Ok(if cfg!(debug_assertions) && dev.is_file() { dev } else { resource })
}

pub fn app_env(app: &AppHandle) -> Result<Env, Why> {
    let tools = find_tools(|p| p.is_file());
    Ok(Env {
        runner: std::env::current_exe().map_err(|_| why("failed"))?,
        jobs: crate::media::commands::jobs_dir(app).map_err(|_| why("failed"))?,
        helper: program(app, "mcp/tastenote-speech", "../mcp/dist/tastenote-speech")?,
        getter: program(app, "speech/tastenote-speech-get", "helper/out/tastenote-speech-get")?,
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
    })
}

#[derive(Serialize, Clone)]
struct At {
    job: String,
    at: f64,
}

/// Runs `f` as the job `job`: `media_cancel` ends it, and so does quitting.
async fn as_job<T: Send + 'static>(app: AppHandle, job: String, f: impl FnOnce(Env, Cancel, &mut dyn FnMut(f64)) -> Result<T, Why> + Send + 'static) -> Result<T, Why> {
    let env = app_env(&app)?;
    let cancel = app.state::<Jobs>().start(&job);
    let (handle, id) = (app.clone(), job.clone());
    let out = tauri::async_runtime::spawn_blocking(move || {
        f(env, cancel, &mut |at| {
            if let Err(e) = handle.emit_to(crate::MAIN, "speech-progress", At { job: id.clone(), at }) {
                eprintln!("could not tell the page: {e}");
            }
        })
    })
    .await;
    app.state::<Jobs>().finish(&job);
    out.map_err(|_| why("failed"))?
}

#[tauri::command(async)]
pub fn speech_state(app: AppHandle, locale: String) -> Result<String, Why> {
    state(&app_env(&app)?.helper, &locale)
}

#[tauri::command]
pub async fn speech_run(app: AppHandle, job: String, board: String, file: String, locale: String) -> Result<Vec<Line>, Why> {
    let root = crate::store::root_path().map_err(|_| why("failed"))?;
    let source = board_file(&root, &board, &file)?;
    as_job(app, job, move |env, cancel, on| transcribe(&env, &source, &locale, &cancel, on)).await
}

/// Writes a new transcript of the card's file; an earlier one stays. Returns its name.
#[tauri::command(async)]
pub fn speech_save(board: String, file: String, text: String) -> Result<String, String> {
    let root = crate::store::root_path()?;
    crate::web::save_in(&root, &board, TRANSCRIPTS_DIR, &file, "md", text.as_bytes())
}

#[tauri::command]
pub async fn speech_download(app: AppHandle, job: String, locale: String) -> Result<(), Why> {
    as_job(app, job, move |env, cancel, on| download(&env, &locale, &cancel, on)).await
}
