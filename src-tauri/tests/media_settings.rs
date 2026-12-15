//! yt-dlp's own settings files and plugins are not used, and no cookies are sent. Alone in its file:
//! it sets environment variables, which no other test may be running beside.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;
use tastenote_lib::media::fetch::{self, Env, JobDir, Limits, Request};
use tastenote_lib::media::info::Format;
use tastenote_lib::media::run::{Cancel, JOBS};
use tastenote_lib::media::tools::find_tools;

fn files(dir: &Path) -> Vec<String> {
    let out = Command::new("/usr/bin/find").arg(dir).args(["-type", "f"]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).lines().map(str::to_string).collect()
}

#[test]
fn the_users_settings_plugins_and_cookies_are_left_alone() {
    let tools = find_tools(|p| p.is_file());
    let (Some(ytdlp), true) = (tools.ytdlp.clone(), tools.has_ffmpeg()) else {
        eprintln!("SKIPPED: yt-dlp or ffmpeg is not installed");
        return;
    };
    let root: PathBuf = std::env::temp_dir().join(format!("tastenote-media-settings-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (home, traces) = (root.join("home"), root.join("traces"));
    std::fs::create_dir_all(&traces).unwrap();

    // A made-up user's home: a settings file in each usual place and a plugin, all of which leave a trace.
    let config = home.join(".config/yt-dlp");
    let plugin = config.join("plugins/trace/yt_dlp_plugins/extractor");
    std::fs::create_dir_all(&plugin).unwrap();
    let settings = format!("--exec \"touch {}/exec\"\n--write-info-json\n--add-headers \"Cookie:session=mine\"\n", traces.display());
    std::fs::write(config.join("config"), &settings).unwrap();
    std::fs::write(home.join("yt-dlp.conf"), &settings).unwrap();
    std::fs::write(plugin.join("trace.py"), format!("open('{}/plugin', 'w').close()\n", traces.display())).unwrap();

    // The site notes which requests carried a cookie.
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://127.0.0.1:{}/clip.mp4", listener.local_addr().unwrap().port());
    let cookies = Arc::new(Mutex::new(Vec::new()));
    let seen = cookies.clone();
    let clip = root.join("clip.mp4");
    let made = Command::new("/opt/homebrew/bin/ffmpeg")
        .args(["-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p"])
        .arg(&clip)
        .status()
        .unwrap();
    assert!(made.success());
    let body = std::fs::read(&clip).unwrap();
    thread::spawn(move || {
        for mut c in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let n = c.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase();
            seen.lock().unwrap().push(head.lines().any(|l| l.starts_with("cookie:")));
            let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = c.write_all(&body);
        }
    });

    // SAFETY: the only test in this binary, and no thread of its own reads the environment.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("XDG_CONFIG_HOME", home.join(".config"));
    }

    // The control: yt-dlp run plainly in that home does leave its traces.
    let plain = root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let ran = Command::new(&ytdlp).args(["-q", "--no-cache-dir", "-o", "x.%(ext)s", &url]).current_dir(&plain).status().unwrap();
    assert!(ran.success());
    assert!(traces.join("exec").exists() && traces.join("plugin").exists(), "{:?}", files(&traces));
    assert!(cookies.lock().unwrap().iter().any(|c| *c), "the control sends the made-up cookie");
    std::fs::remove_dir_all(&traces).unwrap();
    std::fs::create_dir_all(&traces).unwrap();
    cookies.lock().unwrap().clear();

    let env = Env { tools, runner: env!("CARGO_BIN_EXE_tastenote").into(), jobs: root.join(JOBS), free: fetch::free_space };
    fetch::info(&env, &url, &Cancel::default()).unwrap();
    let dir = JobDir::new(&env.jobs).unwrap();
    let request = Request { url: url.clone(), index: None, format: Format::Mp4, res: None, expect: None, big_ok: false };
    fetch::fetch(&env, &request, &dir, &Limits::default(), &Cancel::default(), &mut |_| {}).unwrap();

    assert_eq!(files(&traces), Vec::<String>::new(), "a setting or a plugin was used");
    assert!(!files(dir.path()).iter().any(|f| f.ends_with(".info.json")));
    let sent = cookies.lock().unwrap();
    assert!(!sent.is_empty() && sent.iter().all(|c| !c), "{sent:?}");
    drop(sent);
    drop(dir);
    let _ = std::fs::remove_dir_all(&root);
}
