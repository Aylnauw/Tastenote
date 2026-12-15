//! A saved still is the frame on screen at its time: compared picture by picture with ffmpeg's own
//! frame of that number. Made-up clips only; without ffmpeg the test says so and passes.

use std::path::{Path, PathBuf};
use std::process::Command;
use tastenote_lib::media::run::{self, Cancel};
use tastenote_lib::media::tools::find_tools;
use tastenote_lib::stills::{self, Env};

const RUNNER: &str = env!("CARGO_BIN_EXE_tastenote");

fn temp(tag: &str) -> PathBuf {
    let p = std::env::temp_dir().join(format!("tastenote-stills-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn tool(name: &str, args: &[&str]) -> (bool, String, String) {
    let out = Command::new(format!("/opt/homebrew/bin/{name}")).args(args).output().unwrap();
    (out.status.success(), String::from_utf8_lossy(&out.stdout).into(), String::from_utf8_lossy(&out.stderr).into())
}

fn make(args: &[&str], out: &Path) {
    let mut all = vec!["-nostdin", "-v", "error", "-y"];
    all.extend_from_slice(args);
    all.push(out.to_str().unwrap());
    let (ok, _, err) = tool("ffmpeg", &all);
    assert!(ok, "{err}");
}

/// The times of every frame, as the player counts them (from the first).
fn times(clip: &Path) -> Vec<f64> {
    let (ok, out, _) = tool("ffprobe", &["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=best_effort_timestamp_time", "-of", "csv=p=0", clip.to_str().unwrap()]);
    assert!(ok);
    let mut all: Vec<f64> = out.lines().filter_map(|l| l.trim_end_matches(',').parse().ok()).collect();
    all.sort_by(f64::total_cmp);
    all
}

/// How alike two pictures are (PSNR; higher is more alike).
fn likeness(a: &Path, b: &Path) -> f64 {
    let (ok, _, err) = tool("ffmpeg", &["-nostdin", "-i", a.to_str().unwrap(), "-i", b.to_str().unwrap(), "-lavfi", "[0:v]format=rgb24[a];[1:v]format=rgb24[b];[a][b]psnr", "-f", "null", "-"]);
    assert!(ok, "{err}");
    let at = err.rsplit("average:").next().unwrap().split_whitespace().next().unwrap().to_string();
    if at == "inf" { 1000.0 } else { at.parse().unwrap() }
}

#[test]
fn a_still_is_the_frame_on_screen() {
    let tools = find_tools(|p| p.is_file());
    let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("../mcp/dist/tastenote-frame");
    if !tools.has_ffmpeg() || !helper.is_file() {
        eprintln!("SKIPPED: ffmpeg or the picture helper is not there");
        return;
    }
    let dir = temp("www");
    let env = Env { runner: RUNNER.into(), jobs: temp("jobs").join(run::JOBS), helper, ffmpeg: tools.ffmpeg };
    let moving = |rate: &str| format!("testsrc2=s=320x240:r={rate}:d=3");
    for rate in ["24", "30", "60"] {
        make(&["-f", "lavfi", "-i", &moving(rate), "-c:v", "libx264", "-pix_fmt", "yuv420p"], &dir.join(format!("r{rate}.mp4")));
    }
    // Frames at uneven times; a phone video turned by its track; a WebM.
    make(&["-f", "lavfi", "-i", &moving("30"), "-vf", "setpts='PTS+if(gt(mod(N,5),2),0.012/TB,0)'", "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p"], &dir.join("vfr.mp4"));
    make(&["-display_rotation", "90", "-i", dir.join("r30.mp4").to_str().unwrap(), "-c", "copy"], &dir.join("turned.mp4"));
    make(&["-f", "lavfi", "-i", &moving("30"), "-c:v", "libvpx-vp9", "-b:v", "1M"], &dir.join("web.webm"));

    let mut wrong = Vec::new();
    for name in ["r24.mp4", "r30.mp4", "r60.mp4", "vfr.mp4", "turned.mp4", "web.webm"] {
        let clip = dir.join(name);
        let t = times(&clip);
        let n = t.len();
        for at in [0, n / 2, n - 1] {
            // At the frame's own time, and a moment before the next: both show this frame.
            let next = t.get(at + 1).copied().unwrap_or(t[at] + 0.02);
            for time in [t[at] - t[0], t[at] - t[0] + (next - t[at]) * 0.6] {
                let png = stills::grab(&env, &clip, time, &Cancel::default()).unwrap_or_else(|e| panic!("{name} at {time}: {e}"));
                let got = dir.join("got.png");
                std::fs::write(&got, png).unwrap();
                let near: Vec<(usize, f64)> = (at.saturating_sub(1)..=(at + 1).min(n - 1))
                    .map(|i| {
                        let want = dir.join(format!("want{i}.png"));
                        make(&["-i", clip.to_str().unwrap(), "-vf", &format!("select=eq(n\\,{i})"), "-frames:v", "1"], &want);
                        (i, likeness(&got, &want))
                    })
                    .collect();
                let best = near.iter().max_by(|a, b| a.1.total_cmp(&b.1)).unwrap();
                eprintln!("{name} frame {at} at {time:.4}: {near:?}");
                if best.0 != at {
                    wrong.push(format!("{name} frame {at} at {time:.4}: {near:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn what_cannot_be_read_says_why() {
    let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("../mcp/dist/tastenote-frame");
    let tools = find_tools(|p| p.is_file());
    if !helper.is_file() {
        eprintln!("SKIPPED: the picture helper is not there");
        return;
    }
    let dir = temp("bad");
    let env = Env { runner: RUNNER.into(), jobs: temp("bad-jobs").join(run::JOBS), helper, ffmpeg: None };
    std::fs::write(dir.join("junk.mp4"), b"not a video").unwrap();
    std::fs::write(dir.join("junk.webm"), b"not a video").unwrap();
    let why = |name: &str| stills::grab(&env, &dir.join(name), 0.0, &Cancel::default()).unwrap_err();
    assert_eq!(why("junk.mp4"), "unreadable");
    assert_eq!(why("gone.mp4"), "missing");
    if !tools.has_ffmpeg() {
        return;
    }
    assert_eq!(why("junk.webm"), "tools");
}
