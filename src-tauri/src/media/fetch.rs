//! Reading a page's information and fetching one of its media into a private job folder.

use super::convert::{self, Step};
use super::info::{Format, Item, format_args, read_info};
use super::proxy::{self, Proxy};
use super::run::{Cancel, Done, Ended, JOBS, Spec, run};
use super::tools::Tools;
use super::Problem;
use crate::web_rules::may_open;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// Reading the information gives up after this.
pub const INFO_LIMIT: Duration = Duration::from_secs(30);
const PROBE_LIMIT: Duration = Duration::from_secs(30);
const GIB: u64 = 1024 * 1024 * 1024;

pub struct Env {
    pub tools: Tools,
    /// The app's own binary, which runs the programs.
    pub runner: PathBuf,
    /// Where job folders are made; its last part is `media-jobs`.
    pub jobs: PathBuf,
    /// Bytes free on the disk that holds a path.
    pub free: fn(&Path) -> Option<u64>,
}

#[derive(Clone, Copy)]
pub struct Limits {
    /// Over this the user is asked first.
    pub max_bytes: u64,
    /// So is leaving less than this free.
    pub min_free: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { max_bytes: 2 * GIB, min_free: 5 * GIB }
    }
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub url: String,
    /// Which of several media on the page, from 1.
    pub index: Option<u32>,
    pub format: Format,
    pub res: Option<u32>,
    /// The size the information told, when it told one.
    pub expect: Option<u64>,
    /// The user has said to go on past the size and space limits.
    #[serde(default)]
    pub big_ok: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub enum Progress {
    Downloading { done: u64, total: Option<u64> },
    Converting { part: Option<f64> },
    Saving,
}

/// A finished file, still in its job folder.
#[derive(Debug)]
pub struct Fetched {
    pub path: PathBuf,
    pub ext: String,
}

pub fn free_space(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: statvfs only writes into the zeroed struct it is given.
    unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        (libc::statvfs(c.as_ptr(), &mut s) == 0).then(|| s.f_bavail as u64 * s.f_frsize as u64)
    }
}

static NUMBER: AtomicU64 = AtomicU64::new(0);

/// A folder of one job's own, removed when the job is over.
pub struct JobDir(PathBuf);

impl JobDir {
    pub fn new(jobs: &Path) -> Result<Self, Problem> {
        debug_assert_eq!(jobs.file_name(), Some(JOBS.as_ref()));
        let n = NUMBER.fetch_add(1, Ordering::SeqCst);
        let dir = jobs.join(format!("{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(Problem::failed)?;
        Ok(JobDir(dir))
    }
    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for JobDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Ytdlp<'a> {
    env: &'a Env,
    dir: &'a Path,
    proxy: Proxy,
}

impl<'a> Ytdlp<'a> {
    fn new(env: &'a Env, dir: &'a Path) -> Result<Self, Problem> {
        if !env.tools.has_ytdlp() || !env.tools.has_ffmpeg() {
            return Err(Problem::Tools);
        }
        Ok(Ytdlp { env, dir, proxy: proxy::start().map_err(Problem::failed)? })
    }

    /// Runs yt-dlp with nothing of the user's: no settings file, no plugins, no cookies, a home folder
    /// that is the job's own. The address is last, after `--`, so it is never read as an option.
    fn run(&self, more: Vec<OsString>, url: &str, timeout: Option<Duration>, cancel: &Cancel, stop: &mut dyn FnMut() -> bool, on_line: &mut dyn FnMut(&str)) -> Result<Done, Ended> {
        let ytdlp = self.env.tools.ytdlp.as_deref().ok_or_else(|| Ended::Failed("no yt-dlp".into()))?;
        let ffmpeg = self.env.tools.ffmpeg.as_deref().ok_or_else(|| Ended::Failed("no ffmpeg".into()))?;
        let proxy = self.proxy.url();
        let mut args: Vec<OsString> = [
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-remote-components",
            "--no-cache-dir",
            "--no-cookies",
            "--no-cookies-from-browser",
            "--no-playlist",
            "--no-exec",
            "--no-update",
            "--no-color",
            "--encoding",
            "utf-8",
        ]
        .iter()
        .map(OsString::from)
        .collect();
        args.push("--ffmpeg-location".into());
        args.push(ffmpeg.parent().unwrap_or(ffmpeg).into());
        args.extend(more);
        args.push("--".into());
        args.push(url.into());

        let mut path = OsString::new();
        for dir in [ytdlp.parent(), ffmpeg.parent()].into_iter().flatten() {
            path.push(dir);
            path.push(":");
        }
        path.push("/usr/bin:/bin");
        let home: OsString = self.dir.into();
        let env: Vec<(&str, OsString)> = vec![
            ("HOME", home.clone()),
            ("TMPDIR", home),
            ("PATH", path),
            ("LANG", "en_US.UTF-8".into()),
            ("PYTHONUNBUFFERED", "1".into()),
            ("YTDLP_NO_PLUGINS", "1".into()),
            ("http_proxy", proxy.clone().into()),
            ("HTTP_PROXY", proxy.clone().into()),
            ("https_proxy", proxy.clone().into()),
            ("HTTPS_PROXY", proxy.clone().into()),
            // Any other kind of address too. yt-dlp's websockets take no http proxy, so they are
            // refused instead of going straight out.
            ("all_proxy", proxy.clone().into()),
            ("ALL_PROXY", proxy.into()),
        ];
        run(&Spec { runner: &self.env.runner, dir: self.dir, program: ytdlp, args: &args, env: &env, timeout }, cancel, on_line, stop)
    }

    /// Why nothing came of it, from what the proxy saw: yt-dlp's own messages are not read.
    /// `code`: how yt-dlp ended. 2 is its "I do not know that option", said before any contact.
    fn why(&self, code: Option<i32>) -> Problem {
        match () {
            _ if self.proxy.refused() > 0 => Problem::Address,
            _ if !self.proxy.reached() && code != Some(2) => Problem::Offline,
            _ => Problem::Nothing,
        }
    }
}

fn ended(e: Ended) -> Problem {
    match e {
        Ended::Cancelled => Problem::Cancelled,
        Ended::TimedOut => Problem::Timeout,
        Ended::Stopped => Problem::Big { bytes: None, disk: false },
        Ended::Failed(what) => Problem::Failed { what },
    }
}

/// What a page holds. Contacts the site.
pub fn info(env: &Env, url: &str, cancel: &Cancel) -> Result<Vec<Item>, Problem> {
    if !may_open(url) {
        return Err(Problem::Address);
    }
    let dir = JobDir::new(&env.jobs)?;
    let y = Ytdlp::new(env, dir.path())?;
    let more = ["--ignore-no-formats-error", "-I", "1:50", "-J"].iter().map(OsString::from).collect();
    let done = y.run(more, url, Some(INFO_LIMIT), cancel, &mut || false, &mut |_| {}).map_err(ended)?;
    let json = done.stdout.lines().rev().find(|l| l.starts_with('{'));
    match json.map(read_info) {
        Some(Ok(items)) => Ok(items),
        // A list, DRM or a live stream is what the page is; "nothing" may be for another reason.
        Some(Err(Problem::Nothing)) | None => Err(y.why(done.code)),
        Some(Err(p)) => Err(p),
    }
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

/// The one finished file yt-dlp left: `media.<ext>`, not a part of one.
fn downloaded(dir: &Path) -> Option<(PathBuf, String)> {
    let mut found = std::fs::read_dir(dir).ok()?.flatten().filter_map(|e| {
        let name = e.file_name().into_string().ok()?;
        let ext = name.strip_prefix("media.")?;
        (!ext.contains('.') && !matches!(ext, "part" | "ytdl")).then(|| (e.path(), ext.to_ascii_lowercase()))
    });
    let one = found.next()?;
    found.next().is_none().then_some(one)
}

/// ffprobe or ffmpeg on the job's own files: no network, and nothing else of the disk.
fn tool(env: &Env, dir: &Path, program: &Path, args: &[OsString], timeout: Option<Duration>, cancel: &Cancel, on_line: &mut dyn FnMut(&str)) -> Result<Done, Problem> {
    let vars: Vec<(&str, OsString)> = vec![("HOME", dir.into()), ("TMPDIR", dir.into()), ("PATH", "/usr/bin:/bin".into()), ("LANG", "en_US.UTF-8".into())];
    run(&Spec { runner: &env.runner, dir, program, args, env: &vars, timeout }, cancel, on_line, &mut || false).map_err(ended)
}

fn probe(env: &Env, dir: &Path, file: &Path, cancel: &Cancel) -> Result<convert::Probe, Problem> {
    let ffprobe = env.tools.ffprobe.as_deref().ok_or(Problem::Tools)?;
    let mut args: Vec<OsString> = ["-v", "error", "-protocol_whitelist", "file", "-print_format", "json", "-show_format", "-show_streams"]
        .iter()
        .map(OsString::from)
        .collect();
    args.push(file.into());
    let done = tool(env, dir, ffprobe, &args, Some(PROBE_LIMIT), cancel, &mut |_| {})?;
    done.ok.then(|| convert::parse_probe(&done.stdout)).flatten().ok_or(Problem::Unreadable)
}

/// Downloads into `dir`, then makes the file the format asked for. `on` hears how far it is.
pub fn fetch(env: &Env, req: &Request, dir: &JobDir, limits: &Limits, cancel: &Cancel, on: &mut dyn FnMut(Progress)) -> Result<Fetched, Problem> {
    if !may_open(&req.url) {
        return Err(Problem::Address);
    }
    let dir = dir.path();
    if !req.big_ok {
        let size = req.expect.unwrap_or(0);
        if size > limits.max_bytes {
            return Err(Problem::Big { bytes: req.expect, disk: false });
        }
        if (env.free)(dir).is_some_and(|f| f < size.saturating_add(limits.min_free)) {
            return Err(Problem::Big { bytes: req.expect, disk: true });
        }
    }
    let y = Ytdlp::new(env, dir)?;
    let mut more: Vec<OsString> = format_args(req.format, req.res).into_iter().map(OsString::from).collect();
    if let Some(n) = req.index {
        more.extend(["-I".into(), n.to_string().into()]);
    }
    more.extend(
        ["--no-mtime", "--newline", "--match-filter", "!is_live", "--abort-on-unavailable-fragments", "--progress", "--progress-template", "postprocess:TN-POST", "-o", "media.%(ext)s", "-P"]
            .iter()
            .map(OsString::from),
    );
    more.push(dir.into());

    on(Progress::Downloading { done: 0, total: req.expect });
    // What is over the limit is read by the folder, so it counts every part whatever fetches it. Once
    // yt-dlp starts joining them the folder holds them twice.
    let fetching = std::cell::Cell::new(true);
    let mut over: Option<Problem> = None;
    let result = {
        let mut stop = || {
            if !fetching.get() {
                return false;
            }
            let done = dir_size(dir);
            on(Progress::Downloading { done, total: req.expect.filter(|t| *t >= done) });
            if !req.big_ok {
                if done > limits.max_bytes {
                    over = Some(Problem::Big { bytes: None, disk: false });
                } else if (env.free)(dir).is_some_and(|f| f < limits.min_free) {
                    over = Some(Problem::Big { bytes: None, disk: true });
                }
            }
            over.is_some()
        };
        y.run(more, &req.url, None, cancel, &mut stop, &mut |line| {
            if line.starts_with("TN-POST") {
                fetching.set(false);
            }
        })
    };
    if let Some(p) = over {
        return Err(p);
    }
    let done = result.map_err(ended)?;
    let Some((source, source_ext)) = downloaded(dir).filter(|_| done.ok) else {
        return Err(y.why(done.code));
    };
    // Nothing after this reaches the network.
    drop(y);
    // A file too quick to be seen on the way.
    let size = std::fs::metadata(&source).map_err(Problem::failed)?.len();
    if !req.big_ok && size > limits.max_bytes {
        return Err(Problem::Big { bytes: Some(size), disk: false });
    }
    on(Progress::Downloading { done: size, total: Some(size) });

    let found = probe(env, dir, &source, cancel)?;
    let (path, ext) = match convert::step(req.format, &found, &source_ext)? {
        Step::Keep { ext } => (source, ext),
        Step::Ffmpeg { args, ext, converting } => {
            let ffmpeg = env.tools.ffmpeg.as_deref().ok_or(Problem::Tools)?;
            let out = dir.join(format!("out.{ext}"));
            let mut all: Vec<OsString> = ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i"].iter().map(OsString::from).collect();
            all.push(source.into());
            all.extend(args.into_iter().map(OsString::from));
            all.extend(["-progress", "pipe:1"].iter().map(OsString::from));
            all.push(out.clone().into());
            let say = |part| if converting { Progress::Converting { part } } else { Progress::Saving };
            on(say(Some(0.0)));
            let length = found.duration;
            let done = tool(env, dir, ffmpeg, &all, None, cancel, &mut |line| {
                if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.parse::<f64>().ok()) {
                    on(say(Some((us / 1_000_000.0 / length).clamp(0.0, 1.0))));
                }
            })?;
            if !done.ok {
                return Err(Problem::Unreadable);
            }
            (out, ext)
        }
    };
    on(Progress::Saving);
    // Only a file ffprobe can read, holding what was asked for, goes on.
    let made = probe(env, dir, &path, cancel)?;
    if req.format.is_sound() && made.acodec.is_none() {
        return Err(Problem::NoSound);
    }
    if !req.format.is_sound() && made.vcodec.is_none() {
        return Err(Problem::NoPicture);
    }
    if cancel.is_cancelled() {
        return Err(Problem::Cancelled);
    }
    Ok(Fetched { path, ext })
}
