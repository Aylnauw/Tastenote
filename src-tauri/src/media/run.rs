//! Running yt-dlp and ffmpeg so that nothing of them outlives the download.
//!
//! The app starts its own binary with `--run-media <job folder> <program> ...` in a process group of
//! its own; the runner starts the program in that group, and what the program starts (ffmpeg, deno)
//! stays in it. Cancel ends the group. The runner holds the read end of a pipe from the app: when the
//! app is gone, however it went, the pipe closes and the runner ends the group and removes the folder.

use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::thread;
use std::time::{Duration, Instant};

pub const RUN_FLAG: &str = "--run-media";
/// Only folders in a folder of this name are ever removed.
pub const JOBS: &str = "media-jobs";

/// The runner itself. `args`: the job's folder, the program, and its arguments.
pub fn runner_main(mut args: impl Iterator<Item = OsString>) -> ! {
    let (Some(dir), Some(program)) = (args.next(), args.next()) else {
        std::process::exit(2);
    };
    let dir = std::path::PathBuf::from(dir);
    if dir.parent().and_then(Path::file_name) != Some(JOBS.as_ref()) {
        std::process::exit(2);
    }
    // SAFETY: moves this process into a group of its own; fails harmlessly if it already leads one.
    unsafe { libc::setpgid(0, 0) };
    let mut child = match Command::new(program).args(args).stdin(Stdio::null()).spawn() {
        Ok(c) => c,
        Err(_) => std::process::exit(127),
    };
    let orphaned = Arc::new(AtomicBool::new(false));
    let gone = orphaned.clone();
    thread::spawn(move || {
        // Nothing is ever written: this returns when the app's end closes.
        let _ = std::io::stdin().read_to_end(&mut Vec::new());
        gone.store(true, Ordering::SeqCst);
        // SAFETY: signals to this process's own group, which it leads.
        unsafe {
            libc::signal(libc::SIGTERM, libc::SIG_IGN);
            libc::killpg(0, libc::SIGTERM);
        }
        thread::sleep(Duration::from_millis(400));
        let _ = std::fs::remove_dir_all(&dir);
        unsafe { libc::killpg(0, libc::SIGKILL) };
    });
    let status = child.wait();
    while orphaned.load(Ordering::SeqCst) {
        // The other thread is cleaning up and ends this process.
        thread::park();
    }
    std::process::exit(status.ok().and_then(|s| s.code()).unwrap_or(1));
}

#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);

impl Cancel {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

pub struct Spec<'a> {
    pub runner: &'a Path,
    pub dir: &'a Path,
    pub program: &'a Path,
    pub args: &'a [OsString],
    /// The whole environment: nothing of the app's own is passed on.
    pub env: &'a [(&'a str, OsString)],
    pub timeout: Option<Duration>,
}

#[derive(Debug)]
pub struct Done {
    pub ok: bool,
    pub code: Option<i32>,
    pub stdout: String,
}

#[derive(Debug, PartialEq)]
pub enum Ended {
    Cancelled,
    TimedOut,
    /// The caller's `stop` said so.
    Stopped,
    Failed(String),
}

/// As much of a program's output as is kept.
const MOST_OUTPUT: usize = 32 * 1024 * 1024;

fn group_alive(pid: i32) -> bool {
    // SAFETY: signal 0 only asks.
    unsafe { libc::killpg(pid, 0) == 0 }
}

/// Ends every process of the run: asked first, then made to.
fn end(child: &mut Child) {
    let pid = child.id() as i32;
    // SAFETY: the group the runner leads; its id cannot be reused while a member lives.
    unsafe { libc::killpg(pid, libc::SIGTERM) };
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(1) {
        let exited = matches!(child.try_wait(), Ok(Some(_)));
        if exited && !group_alive(pid) {
            return;
        }
        thread::sleep(Duration::from_millis(20));
    }
    unsafe { libc::killpg(pid, libc::SIGKILL) };
    let _ = child.wait();
}

/// Runs the program, giving each line it prints to `on_line`. `stop` is asked about every 100 ms.
pub fn run(spec: &Spec, cancel: &Cancel, on_line: &mut dyn FnMut(&str), stop: &mut dyn FnMut() -> bool) -> Result<Done, Ended> {
    if cancel.is_cancelled() {
        return Err(Ended::Cancelled);
    }
    let mut child = Command::new(spec.runner)
        .arg(RUN_FLAG)
        .arg(spec.dir)
        .arg(spec.program)
        .args(spec.args)
        .env_clear()
        .envs(spec.env.iter().map(|(k, v)| (k, v)))
        .current_dir(spec.dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map_err(|e| Ended::Failed(e.to_string()))?;
    // Held until the run is over: `wait` would close it, and closing it means the app is gone.
    let _app_is_here = child.stdin.take();
    let out = child.stdout.take().ok_or_else(|| Ended::Failed("no output".into()))?;
    let (tx, rx) = channel::<String>();
    thread::spawn(move || {
        let mut reader = BufReader::new(out);
        let mut line = Vec::new();
        while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) {
            if tx.send(String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']).to_string()).is_err() {
                break;
            }
            line.clear();
        }
    });
    let mut stdout = String::new();
    let start = Instant::now();
    let mut asked = Instant::now();
    let mut exited_at: Option<Instant> = None;
    let mut open = true;
    loop {
        if open {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Ok(line) => {
                    on_line(&line);
                    if stdout.len() + line.len() < MOST_OUTPUT {
                        stdout.push_str(&line);
                        stdout.push('\n');
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => open = false,
            }
        } else {
            thread::sleep(Duration::from_millis(20));
        }
        if cancel.is_cancelled() {
            end(&mut child);
            return Err(Ended::Cancelled);
        }
        if spec.timeout.is_some_and(|t| start.elapsed() > t) {
            end(&mut child);
            return Err(Ended::TimedOut);
        }
        if asked.elapsed() >= Duration::from_millis(100) {
            asked = Instant::now();
            if stop() {
                end(&mut child);
                return Err(Ended::Stopped);
            }
        }
        if let Some(status) = child.try_wait().map_err(|e| Ended::Failed(e.to_string()))? {
            let since = *exited_at.get_or_insert_with(Instant::now);
            // Done once the last lines are in. A program left behind holding the pipe is not waited for.
            if !open || since.elapsed() > Duration::from_secs(1) {
                // SAFETY: what is left of the run's own group.
                unsafe { libc::killpg(child.id() as i32, libc::SIGKILL) };
                return Ok(Done { ok: status.success(), code: status.code(), stdout });
            }
        }
    }
}

/// Removes this process's own job folders.
pub fn remove_own(jobs: &Path) {
    let Ok(entries) = std::fs::read_dir(jobs) else { return };
    let own = format!("{}-", std::process::id());
    for entry in entries.flatten() {
        if entry.file_name().to_str().is_some_and(|n| n.starts_with(&own)) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Removes the job folders of app runs that are over (`<pid>-<number>`).
pub fn sweep(jobs: &Path) {
    let Ok(entries) = std::fs::read_dir(jobs) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let pid = name.to_str().and_then(|n| n.split_once('-')).and_then(|(p, _)| p.parse::<i32>().ok());
        // SAFETY: signal 0 only asks whether the process is there.
        if pid.is_some_and(|p| p > 0 && unsafe { libc::kill(p, 0) } != 0) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}
