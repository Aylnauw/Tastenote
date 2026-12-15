//! The real yt-dlp and ffmpeg against made-up media served on this Mac. Nothing here leaves it.
//! Without the tools the tests that need them say so and pass.

use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tastenote_lib::media::Problem;
use tastenote_lib::media::fetch::{self, Env, Fetched, JobDir, Limits, Progress, Request};
use tastenote_lib::media::info::Format;
use tastenote_lib::media::run::{self, Cancel, Ended, RUN_FLAG, Spec};
use tastenote_lib::media::tools::find_tools;

const RUNNER: &str = env!("CARGO_BIN_EXE_tastenote");

fn temp(tag: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("tastenote-media-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn env(tag: &str) -> Option<Env> {
    let tools = find_tools(|p| p.is_file());
    if !tools.has_ytdlp() || !tools.has_ffmpeg() {
        eprintln!("SKIPPED {tag}: yt-dlp or ffmpeg is not installed");
        return None;
    }
    let jobs = temp(tag).join(run::JOBS);
    Some(Env { tools, runner: RUNNER.into(), jobs, free: fetch::free_space })
}

/// No process's command line mentions `what` any more, within 2 s.
fn none_running(what: &Path) -> bool {
    let start = Instant::now();
    loop {
        let found = Command::new("/usr/bin/pgrep").args(["-f", &what.to_string_lossy()]).stdout(Stdio::null()).status().unwrap().success();
        if !found {
            return true;
        }
        if start.elapsed() > Duration::from_secs(2) {
            return false;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

fn left_in(jobs: &Path) -> usize {
    std::fs::read_dir(jobs).map(|d| d.count()).unwrap_or(0)
}

// ---------- the made-up media and its site ----------

fn ffmpeg(args: &[&str], out: &Path) {
    let done = Command::new("/opt/homebrew/bin/ffmpeg").args(["-nostdin", "-v", "error", "-y"]).args(args).arg(out).status().unwrap();
    assert!(done.success(), "ffmpeg {args:?}");
}

/// clip.mp4 (H.264 1280x720 + AAC, 4 s), vp9.webm, song.mp3, silent.mp4, big.mp4 and an HLS stream
/// whose sound comes apart. Made once for all tests.
fn media() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let d = temp("www");
        let video = ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=4"];
        let sound = ["-f", "lavfi", "-i", "sine=440:d=4"];
        ffmpeg(&[&video[..], &sound, &["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]].concat(), &d.join("clip.mp4"));
        ffmpeg(&[&["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2"][..], &["-f", "lavfi", "-i", "sine=300:d=2", "-c:v", "libvpx-vp9", "-b:v", "300k", "-c:a", "libopus"]].concat(), &d.join("vp9.webm"));
        ffmpeg(&["-f", "lavfi", "-i", "sine=300:d=3", "-b:a", "192k"], &d.join("song.mp3"));
        ffmpeg(&[&video[..], &["-c:v", "libx264", "-pix_fmt", "yuv420p"]].concat(), &d.join("silent.mp4"));
        ffmpeg(&["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=20", "-c:v", "libx264", "-b:v", "6M", "-pix_fmt", "yuv420p"], &d.join("big.mp4"));
        std::fs::create_dir_all(d.join("hls")).unwrap();
        let hls = ["-c", "copy", "-hls_time", "2", "-hls_list_size", "0"];
        for (map, name) in [("0:v", "v.m3u8"), ("0:a", "a.m3u8")] {
            ffmpeg(&[&["-i", &d.join("clip.mp4").to_string_lossy(), "-map", map][..], &hls].concat(), &d.join("hls").join(name));
        }
        std::fs::write(
            d.join("hls/master.m3u8"),
            "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",NAME=\"main\",DEFAULT=YES,URI=\"a.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS=\"avc1.64001f,mp4a.40.2\",AUDIO=\"a\"\nv.m3u8\n",
        )
        .unwrap();
        std::fs::write(d.join("two.html"), "<html><title>Two made up films</title><video src=clip.mp4></video><video src=vp9.webm></video></html>").unwrap();
        std::fs::write(
            d.join("hostile.html"),
            "<html><head><title>--exec touch PWNED; `touch PWNED` $(touch PWNED) \"../../../PWNED\"\n%(id)s '|</title></head><body><video src=clip.mp4></video></body></html>",
        )
        .unwrap();
        std::fs::write(
            d.join("drm.mpd"),
            r#"<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT4S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4"><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/><Representation id="v" codecs="avc1.64001f" width="1280" height="720" bandwidth="1000000"><BaseURL>clip.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>"#,
        )
        .unwrap();
        d
    })
}

#[derive(Clone)]
struct Site {
    base: String,
    /// Every request: its path and whether it carried a cookie.
    log: Arc<Mutex<Vec<(String, bool)>>>,
}

impl Site {
    fn url(&self, path: &str) -> String {
        format!("{}/{path}", self.base)
    }
    fn hits(&self) -> usize {
        self.log.lock().unwrap().len()
    }
}

fn answer(mut c: TcpStream, log: &Mutex<Vec<(String, bool)>>) -> std::io::Result<()> {
    let mut head = Vec::new();
    let mut buf = [0u8; 4096];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = c.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        head.extend_from_slice(&buf[..n]);
    }
    let head = String::from_utf8_lossy(&head).into_owned();
    let mut first = head.split(' ');
    let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or("/"));
    let path = path.split('?').next().unwrap_or("").trim_start_matches('/').to_string();
    let cookie = head.lines().any(|l| l.to_ascii_lowercase().starts_with("cookie:"));
    log.lock().unwrap().push((path.clone(), cookie));

    let to = match path.as_str() {
        "to-app.mp4" => Some("http://127.0.0.1:14523/secret.mp4"),
        "to-file.mp4" => Some("file:///etc/hosts"),
        _ => None,
    };
    if let Some(to) = to {
        return write!(c, "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    // "slow.mp4" trickles big.mp4, and no size is told for "unsized.mp4".
    let (file, slow, sized) = match path.as_str() {
        "slow.mp4" => ("big.mp4".to_string(), true, true),
        "unsized.mp4" => ("big.mp4".to_string(), true, false),
        p => (p.to_string(), false, true),
    };
    let Ok(body) = std::fs::read(media().join(&file)) else {
        return write!(c, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    };
    let kind = match file.rsplit('.').next().unwrap_or("") {
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "html" => "text/html; charset=utf-8",
        "m3u8" => "application/vnd.apple.mpegurl",
        "mpd" => "application/dash+xml",
        _ => "application/octet-stream",
    };
    write!(c, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nConnection: close\r\n")?;
    if sized {
        write!(c, "Content-Length: {}\r\n", body.len())?;
    }
    c.write_all(b"\r\n")?;
    if method == "HEAD" {
        return Ok(());
    }
    for part in body.chunks(65536) {
        c.write_all(part)?;
        if slow {
            thread::sleep(Duration::from_millis(40));
        }
    }
    Ok(())
}

fn site() -> Site {
    media();
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let log = Arc::new(Mutex::new(Vec::new()));
    let shared = log.clone();
    thread::spawn(move || {
        for c in listener.incoming().flatten() {
            let log = shared.clone();
            thread::spawn(move || {
                let _ = answer(c, &log);
            });
        }
    });
    Site { base, log }
}

fn request(url: String, format: Format) -> Request {
    Request { url, index: None, format, res: None, expect: None, big_ok: false }
}

/// Fetches into a job folder that the caller keeps while it looks at the file.
fn save(env: &Env, req: &Request) -> Result<(JobDir, Fetched), Problem> {
    let dir = JobDir::new(&env.jobs)?;
    let got = fetch::fetch(env, req, &dir, &Limits::default(), &Cancel::default(), &mut |_| {})?;
    Ok((dir, got))
}

/// "video codec + audio codec, whole seconds" of a file.
fn facts(path: &Path) -> (String, u64) {
    let out = Command::new("/opt/homebrew/bin/ffprobe").args(["-v", "error", "-show_entries", "stream=codec_name:format=duration", "-of", "csv=p=0"]).arg(path).output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    let mut lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let seconds: f64 = lines.pop().unwrap().parse().unwrap();
    (lines.join("+"), seconds.round() as u64)
}

// ---------- reading information ----------

#[test]
fn information_from_a_file_and_from_a_page_with_two() {
    let Some(env) = env("info") else { return };
    let s = site();
    let one = fetch::info(&env, &s.url("clip.mp4"), &Cancel::default()).unwrap();
    assert_eq!(one.len(), 1);
    assert_eq!((one[0].title.as_str(), one[0].index, one[0].has_video), ("clip", None, true));
    assert_eq!(one[0].ext.as_deref(), Some("mp4"));
    let two = fetch::info(&env, &s.url("two.html"), &Cancel::default()).unwrap();
    assert_eq!(two.iter().map(|i| i.index).collect::<Vec<_>>(), [Some(1), Some(2)]);
    let sound = fetch::info(&env, &s.url("song.mp3"), &Cancel::default()).unwrap();
    assert!(!sound[0].has_video);
    assert_eq!(left_in(&env.jobs), 0);
}

#[test]
fn drm_is_refused_and_a_dead_address_says_offline() {
    let Some(env) = env("drm") else { return };
    let s = site();
    assert_eq!(fetch::info(&env, &s.url("drm.mpd"), &Cancel::default()), Err(Problem::Drm));
    let gone = TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
    assert_eq!(fetch::info(&env, &format!("http://127.0.0.1:{gone}/x"), &Cancel::default()), Err(Problem::Offline));
    assert_eq!(fetch::info(&env, &s.url("missing.html"), &Cancel::default()), Err(Problem::Nothing));
}

/// A yt-dlp too old to know an option stops with a usage error before it contacts anything.
#[test]
fn an_old_yt_dlp_is_not_reported_as_a_dead_connection() {
    let Some(mut env) = env("old") else { return };
    let fake = temp("old-bin").join("yt-dlp");
    std::fs::write(&fake, "#!/bin/sh\necho 'yt-dlp: error: no such option: --no-plugin-dirs' >&2\nexit 2\n").unwrap();
    std::fs::set_permissions(&fake, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    env.tools.ytdlp = Some(fake);
    assert_eq!(fetch::info(&env, "http://127.0.0.1:1/x", &Cancel::default()), Err(Problem::Nothing));
    assert_eq!(save(&env, &request("http://127.0.0.1:1/x".into(), Format::Mp4)).err(), Some(Problem::Nothing));
}

/// A page offering 1440p, 1080p twice (VP9 and H.264 by what it declares) and 720p.
#[test]
fn the_default_is_h264_up_to_1080p() {
    let Some(env) = env("default") else { return };
    let s = site();
    let dir = media().join("levels");
    std::fs::create_dir_all(&dir).unwrap();
    // Each variant is told apart by its size and length.
    let variants = [("top", "2560x1440", 2), ("vp9", "1920x1080", 3), ("avc", "1920x1080", 4), ("low", "1280x720", 2)];
    let mut master = String::from("#EXTM3U\n");
    for (name, size, seconds) in variants {
        let video = format!("testsrc2=s={size}:r=30:d={seconds}");
        ffmpeg(&["-f", "lavfi", "-i", &video, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-hls_time", "2", "-hls_list_size", "0"], &dir.join(format!("{name}.m3u8")));
        let codec = if name == "vp9" { "vp09.00.40.08" } else { "avc1.640028" };
        let rate = if name == "vp9" { 9_000_000 } else { 3_000_000 };
        master += &format!("#EXT-X-STREAM-INF:BANDWIDTH={rate},RESOLUTION={size},CODECS=\"{codec}\"\n{name}.m3u8\n");
    }
    std::fs::write(dir.join("master.m3u8"), master).unwrap();
    let url = s.url("levels/master.m3u8");

    let found = fetch::info(&env, &url, &Cancel::default()).unwrap();
    assert_eq!(found[0].qualities.iter().map(|q| (q.res, q.h264)).collect::<Vec<_>>(), [(1440, true), (1080, true), (720, true)]);
    // The H.264 one at 1080p, though the other declares three times the rate.
    let (_dir, got) = save(&env, &request(url.clone(), Format::Mp4)).unwrap();
    assert_eq!(facts(&got.path), ("h264".to_string(), 4));
    for (res, seconds) in [(720, 2), (1440, 2)] {
        let mut chosen = request(url.clone(), Format::Mp4);
        chosen.res = Some(res);
        let (_dir, got) = save(&env, &chosen).unwrap();
        let size = Command::new("/opt/homebrew/bin/ffprobe").args(["-v", "error", "-show_entries", "stream=height", "-of", "csv=p=0"]).arg(&got.path).output().unwrap();
        assert_eq!((String::from_utf8_lossy(&size.stdout).trim(), facts(&got.path).1), (res.to_string().as_str(), seconds));
    }
}

// ---------- every format ----------

#[test]
fn every_format_is_readable_with_the_right_codec_and_length() {
    let Some(env) = env("formats") else { return };
    let s = site();
    let cases = [
        ("clip.mp4", Format::Mp4, "mp4", "h264+aac", 4),
        ("clip.mp4", Format::Mov, "mov", "h264+aac", 4),
        ("clip.mp4", Format::Video, "mp4", "h264+aac", 4),
        ("clip.mp4", Format::Mp3, "mp3", "mp3", 4),
        ("clip.mp4", Format::M4a, "m4a", "aac", 4),
        ("clip.mp4", Format::Wav, "wav", "pcm_s16le", 4),
        ("clip.mp4", Format::Audio, "m4a", "aac", 4),
        ("vp9.webm", Format::Mp4, "mp4", "h264+aac", 2),
        ("vp9.webm", Format::Mov, "mov", "h264+aac", 2),
        ("vp9.webm", Format::Video, "webm", "vp9+opus", 2),
        ("vp9.webm", Format::Audio, "opus", "opus", 2),
        ("song.mp3", Format::Mp3, "mp3", "mp3", 3),
        ("song.mp3", Format::M4a, "m4a", "aac", 3),
        ("song.mp3", Format::Audio, "mp3", "mp3", 3),
    ];
    for (from, format, ext, codecs, seconds) in cases {
        let (_dir, got) = save(&env, &request(s.url(from), format)).unwrap_or_else(|e| panic!("{from} {format:?}: {e:?}"));
        assert_eq!(got.ext, ext, "{from} {format:?}");
        assert_eq!(got.path.extension().unwrap(), ext, "{from} {format:?}");
        assert_eq!(facts(&got.path), (codecs.to_string(), seconds), "{from} {format:?}");
    }
    assert_eq!(left_in(&env.jobs), 0);
    assert_eq!(save(&env, &request(s.url("silent.mp4"), Format::Mp3)).err(), Some(Problem::NoSound));
    assert_eq!(save(&env, &request(s.url("song.mp3"), Format::Mp4)).err(), Some(Problem::NoPicture));
}

#[test]
fn a_stream_with_separate_sound_and_the_second_of_two() {
    let Some(env) = env("stream") else { return };
    let s = site();
    let (_dir, got) = save(&env, &request(s.url("hls/master.m3u8"), Format::Mp4)).unwrap();
    assert_eq!(facts(&got.path), ("h264+aac".to_string(), 4));
    let mut second = request(s.url("two.html"), Format::Video);
    second.index = Some(2);
    let (_dir, got) = save(&env, &second).unwrap();
    assert_eq!(facts(&got.path), ("vp9+opus".to_string(), 2));
}

#[test]
fn says_how_far_it_is() {
    let Some(env) = env("progress") else { return };
    let s = site();
    let dir = JobDir::new(&env.jobs).unwrap();
    let mut seen: Vec<(Duration, Progress)> = Vec::new();
    let start = Instant::now();
    fetch::fetch(&env, &request(s.url("slow.mp4"), Format::Mov), &dir, &Limits::default(), &Cancel::default(), &mut |p| seen.push((start.elapsed(), p))).unwrap();
    assert!(seen[0].0 < Duration::from_secs(1), "{:?}", seen[0]);
    let growing = seen.iter().filter(|(_, p)| matches!(p, Progress::Downloading { done, .. } if *done > 0)).count();
    assert!(growing > 2, "{seen:?}");
    assert_eq!(seen.last().unwrap().1, Progress::Saving);
}

// ---------- hostile pages and addresses ----------

#[test]
fn a_hostile_title_runs_nothing_and_writes_only_in_the_job_folder() {
    let Some(env) = env("hostile") else { return };
    let s = site();
    let items = fetch::info(&env, &s.url("hostile.html"), &Cancel::default()).unwrap();
    assert!(items[0].title.contains("--exec"), "{}", items[0].title);
    let (dir, got) = save(&env, &request(s.url("hostile.html"), Format::Mp4)).unwrap();
    assert_eq!(got.path, dir.path().join("media.mp4"));
    let name = tastenote_lib::media::info::file_stem(&items[0].title);
    assert!(!name.contains('/') && !name.starts_with('.'), "{name}");
    let root = env.jobs.parent().unwrap();
    let found = Command::new("/usr/bin/find").arg(root).args(["-name", "*PWNED*"]).output().unwrap();
    assert!(found.stdout.is_empty(), "{}", String::from_utf8_lossy(&found.stdout));
    assert!(!root.parent().unwrap().join("PWNED").exists());
    // An address that reads like options is one address, and no file.
    for url in ["--exec=touch PWNED", "file:///etc/hosts", "ftp://127.0.0.1/x", "http://localhost:14523/x.mp4", ""] {
        assert_eq!(fetch::info(&env, url, &Cancel::default()), Err(Problem::Address), "{url}");
        assert_eq!(save(&env, &request(url.to_string(), Format::Mp4)).err(), Some(Problem::Address), "{url}");
    }
}

#[test]
fn a_redirect_to_the_app_or_to_a_file_gets_nothing() {
    let Some(env) = env("redirect") else { return };
    let s = site();
    assert_eq!(fetch::info(&env, &s.url("to-app.mp4"), &Cancel::default()), Err(Problem::Address));
    assert_eq!(save(&env, &request(s.url("to-app.mp4"), Format::Mp4)).err(), Some(Problem::Address));
    // yt-dlp refuses the file address itself.
    assert!(fetch::info(&env, &s.url("to-file.mp4"), &Cancel::default()).is_err());
    assert!(save(&env, &request(s.url("to-file.mp4"), Format::Video)).is_err());
    assert_eq!(left_in(&env.jobs), 0);
    assert!(s.hits() >= 4);
}

/// ffmpeg, which yt-dlp may hand a stream to, gets through the proxy with its secret.
#[test]
fn ffmpeg_gets_through_the_proxy() {
    let Some(env) = env("ffproxy") else { return };
    let s = site();
    let proxy = tastenote_lib::media::proxy::start().unwrap();
    let out = env.jobs.parent().unwrap().join("by-ffmpeg.mp4");
    let done = Command::new(env.tools.ffmpeg.as_ref().unwrap())
        .args(["-nostdin", "-v", "error", "-i", &s.url("hls/v.m3u8"), "-c", "copy"])
        .arg(&out)
        .env_clear()
        .env("http_proxy", proxy.url())
        .status()
        .unwrap();
    assert!(done.success() && out.exists() && proxy.reached());
}

// ---------- limits and cancel ----------

#[test]
fn over_the_limit_asks_and_going_on_finishes() {
    let Some(env) = env("limit") else { return };
    let s = site();
    let small = Limits { max_bytes: 1_000_000, min_free: 0 };
    let cancel = Cancel::default();
    let dir = JobDir::new(&env.jobs).unwrap();
    let start = Instant::now();
    let got = fetch::fetch(&env, &request(s.url("unsized.mp4"), Format::Video), &dir, &small, &cancel, &mut |_| {});
    assert_eq!(got.err(), Some(Problem::Big { bytes: None, disk: false }));
    assert!(start.elapsed() < Duration::from_secs(20));
    assert!(none_running(dir.path()));
    // A size told beforehand is asked about before anything is contacted.
    let hits = s.hits();
    let mut told = request(s.url("big.mp4"), Format::Video);
    told.expect = Some(5_000_000);
    let got = fetch::fetch(&env, &told, &dir, &small, &cancel, &mut |_| {});
    assert_eq!((got.err(), s.hits()), (Some(Problem::Big { bytes: Some(5_000_000), disk: false }), hits));
    // So is a disk with too little left.
    let full = Env { free: |_| Some(1_000), tools: env.tools.clone(), runner: env.runner.clone(), jobs: env.jobs.clone() };
    let got = fetch::fetch(&full, &request(s.url("big.mp4"), Format::Video), &dir, &Limits::default(), &cancel, &mut |_| {});
    assert_eq!(got.err(), Some(Problem::Big { bytes: None, disk: true }));
    // Said yes: it finishes.
    let mut anyway = request(s.url("big.mp4"), Format::Video);
    anyway.big_ok = true;
    let dir = JobDir::new(&env.jobs).unwrap();
    fetch::fetch(&env, &anyway, &dir, &small, &cancel, &mut |_| {}).unwrap();
}

#[test]
fn cancel_stops_within_two_seconds_and_leaves_nothing() {
    let Some(env) = env("cancel") else { return };
    let s = site();
    for url in [s.url("slow.mp4"), s.url("hls/master.m3u8")] {
        let cancel = Cancel::default();
        let dir = JobDir::new(&env.jobs).unwrap();
        let path = dir.path().to_path_buf();
        let asked = Arc::new(Mutex::new(None::<Instant>));
        let (when, by) = (asked.clone(), cancel.clone());
        let early = url.ends_with("m3u8");
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(if early { 300 } else { 1500 }));
            *when.lock().unwrap() = Some(Instant::now());
            by.cancel();
        });
        let got = fetch::fetch(&env, &request(url.clone(), Format::Mp4), &dir, &Limits::default(), &cancel, &mut |_| {});
        if let Some(at) = *asked.lock().unwrap() {
            assert_eq!(got.err(), Some(Problem::Cancelled), "{url}");
            assert!(at.elapsed() < Duration::from_secs(2), "{:?}", at.elapsed());
        }
        assert!(none_running(&path), "{url}");
        drop(dir);
        assert!(!path.exists());
    }
}

// ---------- the runner ----------

fn sh<'a>(dir: &'a Path, script: &'a [OsString], timeout: Option<Duration>) -> Spec<'a> {
    Spec { runner: Path::new(RUNNER), dir, program: Path::new("/bin/sh"), args: script, env: &[], timeout }
}

fn job(tag: &str) -> PathBuf {
    let d = temp(tag).join(run::JOBS).join("1-0");
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// Starts a program of its own, as yt-dlp starts ffmpeg. Both name the folder, so both can be found.
fn family(dir: &Path) -> Vec<OsString> {
    let mark = dir.to_string_lossy();
    vec!["-c".into(), format!("echo one; /bin/sh -c 'sleep 30; : {mark}' & echo two; sleep 30; : {mark}").into()]
}

#[test]
fn the_runner_passes_lines_on_and_ends_the_whole_group() {
    let dir = job("run");
    let cancel = Cancel::default();
    let args: Vec<OsString> = vec!["-c".into(), "echo a; echo b; exit 3".into()];
    let mut lines = Vec::new();
    let done = run::run(&sh(&dir, &args, None), &cancel, &mut |l| lines.push(l.to_string()), &mut || false).unwrap();
    assert_eq!((done.ok, done.stdout.as_str()), (false, "a\nb\n"));
    assert_eq!(lines, ["a", "b"]);

    let args = family(&dir);
    let (by, started) = (cancel.clone(), Instant::now());
    let got = run::run(&sh(&dir, &args, None), &cancel, &mut |l| if l == "two" { by.cancel() }, &mut || false);
    assert_eq!(got.err(), Some(Ended::Cancelled));
    assert!(started.elapsed() < Duration::from_secs(3));
    assert!(none_running(&dir));

    let got = run::run(&sh(&dir, &args, Some(Duration::from_millis(300))), &Cancel::default(), &mut |_| {}, &mut || false);
    assert_eq!(got.err(), Some(Ended::TimedOut));
    assert!(none_running(&dir));
}

#[test]
fn when_the_app_is_gone_the_runner_ends_everything_and_removes_the_folder() {
    let dir = job("orphan");
    std::fs::write(dir.join("media.part"), b"half").unwrap();
    let mut runner = Command::new(RUNNER).arg(RUN_FLAG).arg(&dir).arg("/bin/sh").args(family(&dir)).stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
    thread::sleep(Duration::from_millis(500));
    // What a killed app leaves: a closed pipe.
    drop(runner.stdin.take());
    let _ = runner.wait();
    assert!(none_running(&dir));
    assert!(!dir.exists());
}

#[test]
fn the_runner_removes_only_job_folders() {
    let dir = temp("notjob");
    let mut runner = Command::new(RUNNER).arg(RUN_FLAG).arg(&dir).args(["/bin/sleep", "5"]).stdin(Stdio::piped()).spawn().unwrap();
    drop(runner.stdin.take());
    assert_eq!(runner.wait().unwrap().code(), Some(2));
    assert!(dir.exists());
}

#[test]
fn sweeping_removes_only_folders_of_runs_that_are_over() {
    let jobs = temp("sweep").join(run::JOBS);
    let mine = jobs.join(format!("{}-0", std::process::id()));
    let mut short = Command::new("/bin/sleep").arg("0").spawn().unwrap();
    let dead = jobs.join(format!("{}-0", short.id()));
    short.wait().unwrap();
    for d in [&mine, &dead, &jobs.join("notes")] {
        std::fs::create_dir_all(d).unwrap();
    }
    run::sweep(&jobs);
    assert!(mine.exists() && !dead.exists() && jobs.join("notes").exists());
    run::remove_own(&jobs);
    assert!(!mine.exists() && jobs.join("notes").exists());
}
