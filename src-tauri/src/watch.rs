use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Component, Path};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// The event the page listens to; the payload is the board folder's name.
const CHANGED: &str = "board-changed";
/// Tells once the disk has been quiet this long...
const QUIET: Duration = Duration::from_millis(100);
/// ...or this long after the first change, when writes keep coming.
const AT_MOST: Duration = Duration::from_millis(300);

/// The board folder a path is in; None for the root itself, dot folders, and files that only exist during a write.
fn board_of(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let Some(Component::Normal(first)) = rel.components().next() else { return None };
    let name = first.to_str()?;
    let file = path.file_name()?.to_str()?;
    if name.starts_with('.') || file.ends_with(".tmp") || file.starts_with(".board.lock") {
        return None;
    }
    Some(name.to_string())
}

/// Calls `changed` with each board under `root` whose folder changed, until the returned watcher is dropped.
pub fn watch_root(root: &Path, changed: impl Fn(&str) + Send + 'static) -> notify::Result<RecommendedWatcher> {
    watch_tree(root, board_of, changed)
}

/// Calls `changed` with what `name_of` makes of each changed path under `root`, a burst of changes
/// told once per name.
pub fn watch_tree(root: &Path, name_of: fn(&Path, &Path) -> Option<String>, changed: impl Fn(&str) + Send + 'static) -> notify::Result<RecommendedWatcher> {
    // Events carry real paths (/private/var for /var).
    let root = root.canonicalize()?;
    let (tx, rx) = channel::<String>();
    let base = root.clone();
    let mut watcher = notify::recommended_watcher(move |e: notify::Result<notify::Event>| match e {
        Ok(e) if !e.kind.is_access() => {
            for name in e.paths.iter().filter_map(|p| name_of(&base, p)) {
                let _ = tx.send(name);
            }
        }
        Ok(_) => {}
        Err(e) => eprintln!("watching the boards: {e}"),
    })?;
    watcher.watch(&root, RecursiveMode::Recursive)?;
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut names = BTreeSet::from([first]);
            let end = Instant::now() + AT_MOST;
            loop {
                match rx.recv_timeout(QUIET.min(end.saturating_duration_since(Instant::now()))) {
                    Ok(name) => {
                        names.insert(name);
                    }
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            for name in &names {
                changed(name);
            }
        }
    });
    Ok(watcher)
}

/// Watches the references root for as long as the app runs. Without a watcher the app works as before 1.1: a change shows when the board is opened.
pub fn start(app: &AppHandle) -> Result<RecommendedWatcher, String> {
    let app = app.clone();
    watch_root(&crate::store::root_path()?, move |name| {
        if let Err(e) = app.emit(CHANGED, name) {
            eprintln!("could not tell the page about {name}: {e}");
        }
    })
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn tells_which_board_changed_within_a_second() {
        let root = std::env::temp_dir().join(format!("tastenote-test-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("A")).unwrap();
        fs::create_dir_all(root.join("B")).unwrap();
        // FSEvents may still report the folders just made.
        std::thread::sleep(Duration::from_millis(500));
        let (tx, rx) = channel();
        let watcher = watch_root(&root, move |n| tx.send((n.to_string(), Instant::now())).unwrap()).unwrap();
        while rx.recv_timeout(Duration::from_millis(700)).is_ok() {}

        let t = Instant::now();
        fs::write(root.join("A/board.json"), "1").unwrap();
        let (name, at) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(name, "A");
        assert!(at - t < Duration::from_secs(1), "took {:?}", at - t);
        // Writes that keep coming are told about while they come, not only at the end.
        let t = Instant::now();
        while t.elapsed() < Duration::from_millis(900) {
            fs::write(root.join("B/note.md"), format!("{:?}", t.elapsed())).unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        std::thread::sleep(Duration::from_millis(500));
        let told: Vec<_> = rx.try_iter().collect();
        assert!(told.len() >= 2 && told.iter().all(|(n, _)| n == "B"), "{told:?}");
        // The lock and temp files of a write say nothing by themselves.
        fs::write(root.join("A/.board.lock"), "1 x").unwrap();
        fs::write(root.join("A/.board.json.12.tmp"), "1").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(700)).is_err());
        drop(watcher);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn board_names_come_from_the_first_folder() {
        let root = Path::new("/r");
        let of = |p: &str| board_of(root, Path::new(p));
        assert_eq!(of("/r/Touhou/board.json").as_deref(), Some("Touhou"));
        assert_eq!(of("/r/Touhou/.thumbs/a.mov.png").as_deref(), Some("Touhou"));
        assert_eq!(of("/r/Touhou/.changes/1.json").as_deref(), Some("Touhou"));
        assert_eq!(of("/r/Touhou").as_deref(), Some("Touhou"));
        assert_eq!(of("/r"), None);
        assert_eq!(of("/r/.DS_Store"), None);
        assert_eq!(of("/elsewhere/x"), None);
    }
}
