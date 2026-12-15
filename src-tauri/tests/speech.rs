//! The real speech helper and ffmpeg on made-up speech. Nothing is downloaded: the download is
//! tried with a stand-in. Without ffmpeg or the English language the tests say so and pass.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};
use tastenote_lib::media::run::{self, Cancel};
use tastenote_lib::media::tools::find_tools;
use tastenote_lib::speech::{self, Env};

const RUNNER: &str = env!("CARGO_BIN_EXE_tastenote");

fn temp(tag: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("tastenote-speech-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn env(tag: &str) -> Option<Env> {
    let tools = find_tools(|p| p.is_file());
    let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("../mcp/dist/tastenote-speech");
    if !tools.has_ffmpeg() || speech::state(&helper, "en-US").as_deref() != Ok("ready") {
        eprintln!("SKIPPED {tag}: ffmpeg or the English language is not on this Mac");
        return None;
    }
    let jobs = temp(tag).join(run::JOBS);
    Some(Env { runner: RUNNER.into(), jobs, helper, getter: "/nothing".into(), ffmpeg: tools.ffmpeg, ffprobe: tools.ffprobe })
}

fn ffmpeg(args: &[&str], out: &Path) {
    let done = Command::new("/opt/homebrew/bin/ffmpeg").args(["-nostdin", "-v", "error", "-y"]).args(args).arg(out).status().unwrap();
    assert!(done.success(), "ffmpeg {args:?}");
}

/// speech.wav (one sentence), the same in a WebM, a WebM without sound, and a ten-minute one.
fn media() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let d = temp("www");
        let aiff = d.join("a.aiff");
        assert!(Command::new("/usr/bin/say").args(["-v", "Samantha", "-o"]).arg(&aiff).arg("We keep the grain and skip the camera shake.").status().unwrap().success());
        let aiff = aiff.to_str().unwrap();
        ffmpeg(&["-i", aiff], &d.join("speech.wav"));
        let picture = ["-f", "lavfi", "-i", "color=c=teal:s=160x120:r=15:d=4"];
        ffmpeg(&[&picture[..], &["-i", aiff, "-c:v", "libvpx-vp9", "-c:a", "libopus"]].concat(), &d.join("speech.webm"));
        ffmpeg(&[&picture[..], &["-c:v", "libvpx-vp9"]].concat(), &d.join("silent.webm"));
        ffmpeg(&["-stream_loop", "-1", "-i", aiff, "-t", "1800", "-ac", "1", "-c:a", "libopus"], &d.join("long.webm"));
        d
    })
}

fn say(env: &Env, name: &str) -> (Result<Vec<speech::Line>, String>, Vec<f64>) {
    let mut at = Vec::new();
    let got = speech::transcribe(env, &media().join(name), "en-US", &Cancel::default(), &mut |p| at.push(p));
    (got, at)
}

fn left_in(jobs: &Path) -> usize {
    std::fs::read_dir(jobs).map(|d| d.count()).unwrap_or(0)
}

fn none_running(what: &Path) -> bool {
    let start = Instant::now();
    loop {
        if !Command::new("/usr/bin/pgrep").args(["-f", &what.to_string_lossy()]).stdout(Stdio::null()).status().unwrap().success() {
            return true;
        }
        if start.elapsed() > Duration::from_secs(2) {
            return false;
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn a_wav_and_a_webm_give_the_words() {
    let Some(env) = env("words") else { return };
    for name in ["speech.wav", "speech.webm"] {
        let (got, at) = say(&env, name);
        let lines = got.unwrap();
        assert_eq!(lines.len(), 1, "{name}: {lines:?}");
        assert!(lines[0].text.contains("camera shake"), "{name}: {}", lines[0].text);
        assert!(lines[0].s < 0.5 && lines[0].e > 1.0, "{name}: {:?}", lines[0]);
        assert_eq!(at.first(), Some(&0.0));
        assert_eq!(left_in(&env.jobs), 0);
    }
}

#[test]
fn what_cannot_be_done_says_why() {
    let Some(mut env) = env("why") else { return };
    assert_eq!(say(&env, "silent.webm").0, Err("no-sound".into()));
    assert_eq!(say(&env, "nothing.webm").0, Err("missing".into()));
    env.ffmpeg = None;
    assert_eq!(say(&env, "speech.webm").0, Err("tools".into()));
    assert!(say(&env, "speech.wav").0.is_ok(), "a WAV needs no ffmpeg");
    assert_eq!(left_in(&env.jobs), 0);
}

#[test]
fn cancel_ends_every_program_and_leaves_no_file() {
    let Some(env) = env("cancel") else { return };
    let source = media().join("long.webm");
    let cancel = Cancel::default();
    let stop = cancel.clone();
    let after = thread::spawn(move || {
        thread::sleep(Duration::from_millis(300));
        stop.cancel();
    });
    let start = Instant::now();
    assert_eq!(speech::transcribe(&env, &source, "en-US", &cancel, &mut |_| {}), Err("cancelled".into()));
    after.join().unwrap();
    assert!(start.elapsed() < Duration::from_secs(3));
    assert!(none_running(&env.jobs), "a program is still running");
    assert_eq!(left_in(&env.jobs), 0);
}

/// The download is Apple's and the user's to start: here a script stands in for it.
#[test]
fn the_download_reports_progress_and_how_it_ended() {
    let dir = temp("get");
    let getter = dir.join("getter");
    let stand_in = |script: &str| {
        std::fs::write(&getter, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&getter, std::fs::Permissions::from_mode(0o755)).unwrap();
        Env { runner: RUNNER.into(), jobs: dir.join(run::JOBS), helper: "/nothing".into(), getter: getter.clone(), ffmpeg: None, ffprobe: None }
    };
    let get = |env: &Env, locale: &str| {
        let mut at = Vec::new();
        (speech::download(env, locale, &Cancel::default(), &mut |p| at.push(p)), at)
    };
    let (got, at) = get(&stand_in(r#"echo '{"progress":0}'; echo '{"progress":0.5}'; echo '{"done":true}'"#), "ko-KR");
    assert_eq!((got, at), (Ok(()), vec![0.0, 0.5]));
    assert_eq!(get(&stand_in(r#"echo '{"error":"offline"}'; exit 1"#), "ko-KR").0, Err("offline".into()));
    assert_eq!(get(&stand_in("exit 1"), "ko-KR").0, Err("failed".into()));
    assert_eq!(get(&stand_in("exit 0"), "fr-FR").0, Err("unsupported".into()));
}

#[test]
fn only_a_file_on_a_board_is_read() {
    let root = temp("boards");
    std::fs::create_dir_all(root.join("A")).unwrap();
    std::fs::write(root.join("A/clip.mp4"), b"x").unwrap();
    std::fs::write(root.join("secret.mp4"), b"x").unwrap();
    std::os::unix::fs::symlink("/etc/hosts", root.join("A/out.mp4")).unwrap();
    assert_eq!(speech::board_file(&root, "A", "clip.mp4").unwrap(), root.join("A/clip.mp4"));
    for (board, file) in [("A", "../secret.mp4"), ("A", "out.mp4"), ("A", "gone.mp4"), ("..", "x.mp4"), ("Gone", "clip.mp4"), ("A", ".x")] {
        assert_eq!(speech::board_file(&root, board, file), Err("missing".into()), "{board} {file}");
    }
}
