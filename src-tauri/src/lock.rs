//! 보드 폴더의 쓰기 잠금. MCP 서버(mcp/src/lock.ts)와 같은 파일, 같은 규칙을 쓴다.
//!
//! `.board.lock`은 O_EXCL로 만들고 "<pid> <token>"을 담는다. 만든 쪽이 지운다. 만든 프로세스가 끝났거나
//! `STALE`보다 오래되면 버려진 것으로 본다(잠금 안에서는 작은 파일 하나를 읽고 비교하고 쓰기만 한다).
//! 버려진 잠금은 두 번째 잠금 `.board.lock.break`를 쥐고 지운다. 그래야 기다리던 둘이 서로의 새 잠금을 지우지 않는다.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime};

pub const LOCK_FILE: &str = ".board.lock";
const STALE: Duration = Duration::from_secs(10);
/// `STALE`보다 길다: 버려진 잠금 때문에 저장이 통째로 실패하지 않는다.
const WAIT: Duration = Duration::from_secs(12);
static COUNTER: AtomicU64 = AtomicU64::new(0);

fn alive(pid: i32) -> bool {
    // SAFETY: 신호 0은 프로세스가 있는지만 본다.
    let r = unsafe { libc::kill(pid, 0) };
    r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// `path`를 새로 만든다. 이미 있으면 `false`.
fn create(path: &Path, body: &str) -> std::io::Result<bool> {
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut f) => f.write_all(body.as_bytes()).map(|_| true),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// 버려진 잠금이면 그 내용, 아니면 `None`.
fn stale_text(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let made = fs::symlink_metadata(path).ok()?.modified().ok()?;
    if SystemTime::now().duration_since(made).is_ok_and(|age| age > STALE) {
        return Some(text);
    }
    let pid: i32 = text.split(' ').next()?.parse().ok()?;
    (pid > 0 && !alive(pid)).then_some(text)
}

fn break_stale(path: &Path) -> std::io::Result<()> {
    let Some(seen) = stale_text(path) else { return Ok(()) };
    let guard = PathBuf::from(format!("{}.break", path.display()));
    if !create(&guard, &format!("{} break", std::process::id()))? {
        if stale_text(&guard).is_some() {
            let _ = fs::remove_file(&guard);
        }
        return Ok(());
    }
    if stale_text(path).as_deref() == Some(seen.as_str()) {
        let _ = fs::remove_file(path);
    }
    let _ = fs::remove_file(&guard);
    Ok(())
}

/// 잠금 파일을 끝날 때(패닉 포함) 지운다. 내 것일 때만.
pub struct Held {
    path: PathBuf,
    body: String,
    /// 있으면 잠금을 새것으로 유지하는 스레드를 멈춘다.
    stop: Option<Arc<AtomicBool>>,
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(stop) = &self.stop {
            stop.store(true, Ordering::Relaxed);
        }
        if fs::read_to_string(&self.path).is_ok_and(|t| t == self.body) {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// `dir`의 잠금을 쥔다. 돌려받은 값을 버리면 풀린다. `wait` 안에 못 쥐면 `Err`. 폴더를 만들지 않는다.
pub fn acquire(dir: &Path, wait: Duration) -> Result<Held, String> {
    let path = dir.join(LOCK_FILE);
    let body = format!("{} {}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
    let start = Instant::now();
    while !create(&path, &body).map_err(|e| e.to_string())? {
        if start.elapsed() > wait {
            return Err("the board is busy".into());
        }
        break_stale(&path).map_err(|e| e.to_string())?;
        std::thread::sleep(Duration::from_millis(3));
    }
    Ok(Held { path, body, stop: None })
}

/// `acquire`와 같지만 쥐고 있는 동안 2초마다 잠금을 새로 고쳐, 오래 걸려도 버려진 것으로 보이지 않는다.
/// 화면이 풀지 못한 채 멈춘 잠금이 끝없이 남지 않게 2분까지만 한다.
pub fn acquire_long(dir: &Path, wait: Duration) -> Result<Held, String> {
    let mut held = acquire(dir, wait)?;
    let stop = Arc::new(AtomicBool::new(false));
    held.stop = Some(stop.clone());
    let (path, body) = (held.path.clone(), held.body.clone());
    std::thread::spawn(move || {
        for tick in 1..=1200 {
            std::thread::sleep(Duration::from_millis(100));
            if stop.load(Ordering::Relaxed) {
                return;
            }
            if tick % 20 == 0
                && fs::read_to_string(&path).is_ok_and(|t| t == body)
                && let Ok(f) = fs::File::options().write(true).open(&path)
            {
                let _ = f.set_modified(SystemTime::now());
            }
        }
    });
    Ok(held)
}

/// 보드 폴더 `dir`의 잠금을 쥐고 `f`를 부른다. 12초 안에 못 쥐면 `Err`.
pub fn with_lock<T>(dir: &Path, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let _held = acquire(dir, WAIT)?;
    f()
}

/// `dir`을 다른 이름 `to`로 옮긴다(`f`). 쓰는 중이면 기다린다. 폴더와 함께 옮겨 간 잠금은 새 자리에서 지운다.
pub fn with_lock_moving(dir: &Path, to: &Path, f: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    with_lock(dir, || {
        f()?;
        let _ = fs::remove_file(to.join(LOCK_FILE));
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-lock-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn stale_lock_is_taken_over() {
        let dir = temp("stale");
        let mut child = std::process::Command::new("/usr/bin/true").spawn().unwrap();
        let pid = child.id();
        child.wait().unwrap();
        fs::write(dir.join(LOCK_FILE), format!("{pid} x")).unwrap();
        assert_eq!(with_lock(&dir, || Ok(1)).unwrap(), 1);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        // 살아 있는 프로세스의 것이라도 10초가 지나면 버려진 것이다.
        fs::write(dir.join(LOCK_FILE), format!("{} x", std::process::id())).unwrap();
        let f = fs::File::options().write(true).open(dir.join(LOCK_FILE)).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(11)).unwrap();
        assert!(with_lock(&dir, || Ok(())).is_ok());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_long_hold_stays_fresh() {
        let dir = temp("long");
        let held = acquire_long(&dir, WAIT).unwrap();
        let f = fs::File::options().write(true).open(dir.join(LOCK_FILE)).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(9)).unwrap();
        std::thread::sleep(Duration::from_millis(2500));
        let made = fs::metadata(dir.join(LOCK_FILE)).unwrap().modified().unwrap();
        assert!(SystemTime::now().duration_since(made).unwrap() < Duration::from_secs(2));
        drop(held);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn released_on_error_and_missing_folder_fails() {
        let dir = temp("err");
        assert_eq!(with_lock::<()>(&dir, || Err("boom".into())).unwrap_err(), "boom");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(&dir).unwrap();
        assert!(with_lock(&dir, || Ok(())).is_err());
        assert!(!dir.exists());
    }
}
