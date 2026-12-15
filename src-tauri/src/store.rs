//! 레퍼런스 루트(`~/Assets/References`) 안에 갇힌 파일 명령.
//! 렌더러 origin(http://localhost:14523)이 IPC를 쓰므로 모든 경로를 루트 기준으로 풀고 벗어나면 거절한다.

use crate::ingest::io;
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub is_dir: bool,
    pub mtime_ms: u64,
    /// 파일 크기(바이트). 폴더는 0.
    pub size: u64,
}

/// 루트 기준 상대 경로를 풀어 절대 경로로 돌려준다. 빈 문자열은 루트.
/// 절대 경로, `..`, 접두사, 루트 밖을 가리키는 심볼릭 링크는 `Err`.
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut out = root.to_path_buf();
    for c in Path::new(rel).components() {
        match c {
            Component::Normal(n) => out.push(n),
            Component::CurDir => {}
            _ => return Err(format!("path escapes root: {rel}")),
        }
    }
    // 존재하는 가장 깊은 조상을 실제 경로로 풀어 루트 안인지 본다.
    if let Ok(real_root) = root.canonicalize() {
        let mut probe = out.as_path();
        loop {
            if let Ok(real) = probe.canonicalize() {
                if !real.starts_with(&real_root) {
                    return Err(format!("path escapes root: {rel}"));
                }
                break;
            }
            match probe.parent() {
                Some(p) => probe = p,
                None => break,
            }
        }
    }
    Ok(out)
}

/// `resolve`와 같지만 루트 자체를 가리키면 `Err`. 쓰기·이름 바꾸기 대상에 쓴다.
pub(crate) fn resolve_target(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = resolve(root, rel)?;
    if p == root {
        return Err(format!("path is the root: {rel:?}"));
    }
    Ok(p)
}

pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("no parent folder")?;
    io(fs::create_dir_all(parent))?;
    let name = path.file_name().ok_or("no file name")?.to_string_lossy();
    let tmp = parent.join(format!(".{name}.tmp"));
    if let Err(e) = fs::write(&tmp, bytes).and_then(|_| fs::rename(&tmp, path)) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

/// 글자가 UTF-8이 아니어도 실패하지 않는다(깨진 글자는 U+FFFD). 깨진 board.json도 복구 경로로 가야 한다.
fn read_opt(path: &Path) -> Result<Option<String>, String> {
    match fs::read(path) {
        Ok(b) => Ok(Some(String::from_utf8_lossy(&b).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn list_dir_in(root: &Path, rel: &str) -> Result<Vec<Entry>, String> {
    let dir = resolve(root, rel)?;
    let mut out = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(it) => it,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(e.to_string()),
    };
    // 읽는 사이 사라졌거나 정보를 못 읽는 항목 하나 때문에 목록 전체가 실패하지 않게 건너뛴다.
    out.extend(entries.flatten().filter_map(|e| entry_of(e.file_name(), e.metadata())));
    Ok(out)
}

fn entry_of(name: std::ffi::OsString, meta: std::io::Result<fs::Metadata>) -> Option<Entry> {
    let meta = meta.ok()?;
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    let is_dir = meta.is_dir();
    Some(Entry {
        name: name.to_string_lossy().into_owned(),
        is_dir,
        mtime_ms,
        size: if is_dir { 0 } else { meta.len() },
    })
}

pub fn read_text_in(root: &Path, rel: &str) -> Result<Option<String>, String> {
    read_opt(&resolve(root, rel)?)
}

pub fn write_text_in(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    write_atomic(&resolve_target(root, rel)?, text.as_bytes())
}

/// `swap_text`의 결과. `current`는 끝난 뒤 파일에 있는 글(없으면 null).
#[derive(Serialize, Debug, PartialEq)]
pub struct Swapped {
    pub ok: bool,
    pub current: Option<String>,
}

/// 파일이 아직 `expected`(없는 파일은 `None`)일 때만 `next`로 바꾼다. 읽기, 비교, 쓰기를 보드 잠금 안에서 한다.
/// 다르면 지금 글을 돌려주고 아무것도 쓰지 않는다. 폴더를 만들지 않으므로 지운 보드가 되살아나지 않는다.
pub fn swap_text_in(root: &Path, rel: &str, expected: Option<&str>, next: &str) -> Result<Swapped, String> {
    let path = resolve_target(root, rel)?;
    let dir = path.parent().ok_or("no parent folder")?;
    crate::lock::with_lock(dir, || {
        let current = read_opt(&path)?;
        if current.as_deref() != expected {
            return Ok(Swapped { ok: false, current });
        }
        if expected != Some(next) {
            write_atomic(&path, next.as_bytes())?;
        }
        Ok(Swapped { ok: true, current: Some(next.to_string()) })
    })
}

pub fn write_bytes_in(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    write_atomic(&resolve_target(root, rel)?, bytes)
}

pub fn rename_in(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let (f, t) = (resolve_target(root, from)?, resolve_target(root, to)?);
    if let Some(p) = t.parent() {
        io(fs::create_dir_all(p))?;
    }
    io(fs::rename(f, t))
}

/// 보드 폴더 이름으로 쓸 수 있는지. 이름 하나만(슬래시·`..`·NUL·점으로 시작 거부), 빈 값 거부.
/// 보드를 다루는 명령(이름 바꾸기, 삭제)이 같이 쓴다.
pub fn board_name_ok(name: &str) -> Result<(), String> {
    let mut parts = Path::new(name).components();
    let one = matches!((parts.next(), parts.next()), (Some(Component::Normal(_)), None));
    if !one || name.starts_with('.') || name.contains(['/', '\\', '\0']) {
        return Err(format!("bad board name: {name:?}"));
    }
    Ok(())
}

/// 보드 폴더 `from`을 `to`로 바꾼다. 대상이 이미 있으면(빈 폴더여도) 덮어쓰지 않고 `Err`.
/// 대소문자만 다르면 같은 폴더이므로 임시 이름을 거쳐 두 번 옮긴다(둘째가 실패하면 되돌린다).
pub fn rename_board_in(root: &Path, from: &str, to: &str) -> Result<(), String> {
    board_name_ok(from)?;
    board_name_ok(to)?;
    let (f, t) = (resolve_target(root, from)?, resolve_target(root, to)?);
    if !f.is_dir() {
        return Err(format!("no such board: {from}"));
    }
    if from == to {
        return Ok(());
    }
    // Claude가 쓰는 중이면 끝나기를 기다린다: 옮긴 폴더에 잠금이나 반쯤 쓴 것이 따라가지 않는다.
    crate::lock::with_lock_moving(&f, &t, || {
        if from.to_lowercase() == to.to_lowercase() {
            let tmp = root.join(crate::ingest::tmp_name("rename-board"));
            return case_only_rename(&f, &t, &tmp, crate::ingest::rename_excl);
        }
        io(crate::ingest::rename_excl(&f, &t))
    })
}

/// 대소문자만 다른 이름 바꾸기: `tmp`를 거쳐 두 번 옮긴다. 둘째(`second`)가 실패하면 되돌리고,
/// 되돌리기도 실패하면 폴더가 `tmp`에 남았음을 오류에 적는다.
fn case_only_rename(
    f: &Path,
    t: &Path,
    tmp: &Path,
    second: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), String> {
    io(fs::rename(f, tmp))?;
    if let Err(e) = second(tmp, t) {
        return Err(match fs::rename(tmp, f) {
            Ok(()) => e.to_string(),
            Err(back) => format!("{e}; could not move the board back, it is now at {}: {back}", tmp.display()),
        });
    }
    Ok(())
}

pub fn state_read_in(dir: &Path) -> Result<Option<String>, String> {
    read_opt(&dir.join("state.json"))
}

pub fn state_write_in(dir: &Path, text: &str) -> Result<(), String> {
    write_atomic(&dir.join("state.json"), text.as_bytes())
}

pub(crate) fn root_path() -> Result<PathBuf, String> {
    let root = match std::env::var_os("TASTENOTE_REFS_DIR") {
        Some(p) if !p.is_empty() => PathBuf::from(p),
        _ => PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?)
            .join("Assets")
            .join("References"),
    };
    io(fs::create_dir_all(&root))?;
    Ok(root)
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

// 파일 명령은 모두 async: 메인(UI) 스레드가 아니라 비동기 런타임의 스레드에서 돈다.
#[tauri::command(async)]
pub fn refs_root() -> Result<String, String> {
    Ok(root_path()?.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn list_dir(rel: String) -> Result<Vec<Entry>, String> {
    list_dir_in(&root_path()?, &rel)
}

#[tauri::command(async)]
pub fn read_text(rel: String) -> Result<Option<String>, String> {
    read_text_in(&root_path()?, &rel)
}

#[tauri::command(async)]
pub fn write_text(rel: String, text: String) -> Result<(), String> {
    write_text_in(&root_path()?, &rel, &text)
}

#[tauri::command(async)]
pub fn swap_text(rel: String, expected: Option<String>, next: String) -> Result<Swapped, String> {
    swap_text_in(&root_path()?, &rel, expected.as_deref(), &next)
}

#[tauri::command(async)]
pub fn write_bytes(rel: String, bytes: Vec<u8>) -> Result<(), String> {
    write_bytes_in(&root_path()?, &rel, &bytes)
}

#[tauri::command(async)]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    rename_in(&root_path()?, &from, &to)
}

#[tauri::command(async)]
pub fn rename_board(from: String, to: String) -> Result<(), String> {
    rename_board_in(&root_path()?, &from, &to)
}

/// 보드 폴더 `name`을 `trash`로 치운다. 이름 검사를 통과하고 `root` 바로 아래에 실제 폴더로 있을 때만 부른다
/// (References 자체, 하위 경로, 없는 폴더, 폴더가 아닌 것은 거부). 심볼릭 링크는 폴더로 치지 않는다.
/// `trash`는 폴더가 휴지통에서 놓인 자리를 돌려준다.
pub fn trash_board_in(root: &Path, name: &str, trash: impl FnOnce(&Path) -> Result<PathBuf, String>) -> Result<String, String> {
    board_name_ok(name)?;
    let dir = resolve_target(root, name)?;
    match fs::symlink_metadata(&dir) {
        Ok(m) if m.is_dir() => crate::lock::with_lock(&dir, || trash(&dir)).map(|p| p.to_string_lossy().into_owned()),
        _ => Err(format!("no such board: {name}")),
    }
}

/// `path`를 macOS 휴지통으로 옮기고 휴지통에서 놓인 자리를 돌려준다(Finder에서 되돌릴 수 있다).
#[cfg(target_os = "macos")]
pub(crate) fn move_to_trash(path: &Path) -> Result<PathBuf, String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    let mut out = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut out))
        .map_err(|e| e.localizedDescription().to_string())?;
    out.and_then(|u| u.path()).map(|p| PathBuf::from(p.to_string())).ok_or_else(|| "the Trash gave no place".to_string())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn move_to_trash(_path: &Path) -> Result<PathBuf, String> {
    Err("the Trash is only available on macOS".into())
}

#[tauri::command(async)]
pub fn trash_board(name: String) -> Result<String, String> {
    trash_board_in(&root_path()?, &name, move_to_trash)
}

/// Whether `p` lies in a Trash folder (`~/.Trash`, or `.Trashes/<uid>` on another volume).
fn in_trash(p: &Path) -> bool {
    p.components().any(|c| matches!(c, Component::Normal(n) if n == ".Trash" || n == ".Trashes"))
}

/// 휴지통의 `from` 폴더를 보드 `name`으로 되돌린다. `from`은 휴지통 안의 실제 폴더여야 하고, `name`이
/// 이미 있으면 덮어쓰지 않고 `Err`. Claude가 같은 이름을 쓰는 중에도 안전하게 한 번에 옮긴다.
pub fn untrash_board_in(root: &Path, from: &Path, name: &str) -> Result<(), String> {
    board_name_ok(name)?;
    let to = resolve_target(root, name)?;
    let real = fs::canonicalize(from).map_err(|_| "that board is no longer in the Trash".to_string())?;
    if !in_trash(&real) || !fs::symlink_metadata(&real).map(|m| m.is_dir()).unwrap_or(false) {
        return Err("that board is no longer in the Trash".into());
    }
    crate::lock::with_lock_moving(&real, &to, || {
        crate::ingest::rename_excl(&real, &to).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists { format!("already exists: {name}") } else { e.to_string() }
        })
    })
}

#[tauri::command(async)]
pub fn untrash_board(from: String, name: String) -> Result<(), String> {
    untrash_board_in(&root_path()?, Path::new(&from), &name)
}

/// 읽을 수 있는 한 번의 최대 길이.
const MAX_RANGE: u32 = 64 * 1024 * 1024;

/// `rel` 파일의 `offset`부터 최대 `length`바이트. 파일 끝을 넘으면 있는 만큼만.
pub fn read_range_in(root: &Path, rel: &str, offset: u64, length: u32) -> Result<Vec<u8>, String> {
    use std::io::{Read, Seek, SeekFrom};
    if length > MAX_RANGE {
        return Err(format!("range too long: {length}"));
    }
    let mut f = io(fs::File::open(resolve(root, rel)?))?;
    io(f.seek(SeekFrom::Start(offset)))?;
    let mut buf = Vec::new();
    io(f.take(length as u64).read_to_end(&mut buf))?;
    Ok(buf)
}

#[tauri::command(async)]
pub fn read_range(rel: String, offset: u64, length: u32) -> Result<Vec<u8>, String> {
    read_range_in(&root_path()?, &rel, offset, length)
}

#[tauri::command(async)]
pub fn app_state_read(app: AppHandle) -> Result<Option<String>, String> {
    state_read_in(&config_dir(&app)?)
}

#[tauri::command(async)]
pub fn app_state_write(app: AppHandle, text: String) -> Result<(), String> {
    state_write_in(&config_dir(&app)?, &text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-test-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn case_rename_failed_rollback_names_the_temp_folder() {
        let root = temp_root("case-rollback");
        let (f, t, tmp) = (root.join("a"), root.join("A"), root.join(".tmp-rename"));
        fs::create_dir_all(&f).unwrap();
        fs::write(f.join("x"), b"1").unwrap();
        // The second move fails and, meanwhile, something fills `f`, so moving back fails too.
        let second = |_: &Path, _: &Path| -> std::io::Result<()> {
            fs::create_dir_all(&f).unwrap();
            fs::write(f.join("y"), b"2").unwrap();
            Err(std::io::Error::other("boom"))
        };
        let e = case_only_rename(&f, &t, &tmp, second).unwrap_err();
        assert!(e.contains("boom") && e.contains(&tmp.display().to_string()), "{e}");
        assert_eq!(fs::read(tmp.join("x")).unwrap(), b"1");
        // A plain failure with a good rollback restores the folder.
        let root = temp_root("case-ok");
        let (f, t, tmp) = (root.join("a"), root.join("A"), root.join(".tmp-rename"));
        fs::create_dir_all(&f).unwrap();
        let e = case_only_rename(&f, &t, &tmp, |_, _| Err(std::io::Error::other("boom"))).unwrap_err();
        assert_eq!(e, "boom");
        assert!(f.is_dir() && !tmp.exists());
    }

    #[test]
    fn read_range_reads_inside_root_only() {
        let root = temp_root("range");
        write_bytes_in(&root, "B/a.bin", b"0123456789").unwrap();
        assert_eq!(read_range_in(&root, "B/a.bin", 2, 4).unwrap(), b"2345");
        assert_eq!(read_range_in(&root, "B/a.bin", 8, 10).unwrap(), b"89");
        assert!(read_range_in(&root, "B/a.bin", 20, 4).unwrap().is_empty());
        assert!(read_range_in(&root, "../x", 0, 4).is_err());
        assert!(read_range_in(&root, "B/none.bin", 0, 4).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn resolve_rejects_escapes() {
        let root = temp_root("resolve");
        assert!(resolve(&root, "../x").is_err());
        assert!(resolve(&root, "/etc").is_err());
        assert!(resolve(&root, "a/../../x").is_err());
        assert!(resolve(&root, "a/../b").is_err());
        assert_eq!(resolve(&root, "").unwrap(), root);
        let ok = resolve(&root, "Motion refs, Dec/골든 아워 🌅.jpg").unwrap();
        assert!(ok.starts_with(&root));
        fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn resolve_rejects_symlink_escape() {
        let root = temp_root("symlink");
        let outside = temp_root("symlink-out");
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        assert!(resolve(&root, "link/x.txt").is_err());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn write_then_read_leaves_no_tmp() {
        let root = temp_root("write");
        write_text_in(&root, "Board/board.json", "{\"a\":1}").unwrap();
        assert_eq!(read_text_in(&root, "Board/board.json").unwrap().as_deref(), Some("{\"a\":1}"));
        write_text_in(&root, "Board/board.json", "{\"a\":2}").unwrap();
        assert_eq!(read_text_in(&root, "Board/board.json").unwrap().as_deref(), Some("{\"a\":2}"));
        write_bytes_in(&root, "Board/x.bin", &[1, 2, 3]).unwrap();
        assert_eq!(fs::read(root.join("Board/x.bin")).unwrap(), vec![1, 2, 3]);
        let names: Vec<String> = fs::read_dir(root.join("Board"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(names.iter().all(|n| !n.ends_with(".tmp")), "{names:?}");
        assert_eq!(read_text_in(&root, "Board/missing.md").unwrap(), None);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn list_dir_reports_names_and_dirs() {
        let root = temp_root("list");
        fs::create_dir_all(root.join("Sub")).unwrap();
        fs::write(root.join("a.txt"), "x").unwrap();
        let mut got = list_dir_in(&root, "").unwrap();
        got.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(got.len(), 2);
        assert_eq!((got[0].name.as_str(), got[0].is_dir), ("Sub", true));
        assert_eq!((got[1].name.as_str(), got[1].is_dir), ("a.txt", false));
        assert!(got[1].mtime_ms > 0);
        assert_eq!((got[0].size, got[1].size), (0, 1));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn read_text_of_non_utf8_is_lossy_not_an_error() {
        let root = temp_root("lossy");
        fs::create_dir_all(root.join("B")).unwrap();
        fs::write(root.join("B/board.json"), [b'{', 0xff, 0xfe, b'}']).unwrap();
        let got = read_text_in(&root, "B/board.json").unwrap().unwrap();
        assert_eq!(got, "{\u{fffd}\u{fffd}}");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn an_entry_that_cannot_be_stat_is_skipped() {
        // An entry removed between read_dir and metadata(): its error must not fail the listing.
        let gone = std::io::Error::new(std::io::ErrorKind::NotFound, "gone");
        assert!(entry_of("x.jpg".into(), Err(gone)).is_none());
        let root = temp_root("stat");
        fs::write(root.join("a.jpg"), "x").unwrap();
        let e = entry_of("a.jpg".into(), fs::metadata(root.join("a.jpg"))).unwrap();
        assert_eq!((e.name.as_str(), e.is_dir), ("a.jpg", false));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn list_dir_of_missing_folder_is_empty() {
        let root = temp_root("listmissing");
        assert!(list_dir_in(&root, "Nope").unwrap().is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_moves_inside_root_only() {
        let root = temp_root("rename");
        write_text_in(&root, "a.txt", "hi").unwrap();
        rename_in(&root, "a.txt", "b/c.txt").unwrap();
        assert_eq!(read_text_in(&root, "b/c.txt").unwrap().as_deref(), Some("hi"));
        assert!(rename_in(&root, "b/c.txt", "../out.txt").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn writes_and_renames_reject_the_root() {
        let root = temp_root("rootwrite");
        let sibling = root.parent().unwrap().join(format!(
            ".{}.tmp",
            root.file_name().unwrap().to_string_lossy()
        ));
        for rel in ["", ".", "./"] {
            assert!(write_text_in(&root, rel, "x").is_err(), "{rel:?}");
            assert!(write_bytes_in(&root, rel, &[1]).is_err(), "{rel:?}");
        }
        write_text_in(&root, "a.txt", "hi").unwrap();
        for rel in ["", "."] {
            assert!(rename_in(&root, rel, "b.txt").is_err(), "from {rel:?}");
            assert!(rename_in(&root, "a.txt", rel).is_err(), "to {rel:?}");
        }
        assert!(!sibling.exists(), "stray tmp outside root");
        assert!(root.join("a.txt").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn state_file_roundtrip() {
        let dir = temp_root("state");
        assert_eq!(state_read_in(&dir).unwrap(), None);
        state_write_in(&dir.join("sub"), "{\"seeded\":true}").unwrap();
        assert_eq!(state_read_in(&dir.join("sub")).unwrap().as_deref(), Some("{\"seeded\":true}"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rename_board_moves_folder() {
        let root = temp_root("rb-move");
        write_text_in(&root, "Old/board.json", "{}").unwrap();
        write_text_in(&root, "Old/a.md", "x").unwrap();
        rename_board_in(&root, "Old", "New").unwrap();
        assert!(!root.join("Old").exists());
        assert_eq!(fs::read_to_string(root.join("New/a.md")).unwrap(), "x");
        assert!(root.join("New/board.json").exists());
        assert!(rename_board_in(&root, "Gone", "Else").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_board_waits_for_a_writer_and_leaves_no_lock() {
        let root = temp_root("rb-lock");
        write_text_in(&root, "Old/board.json", "{}").unwrap();
        let old = root.join("Old");
        let (tx, rx) = std::sync::mpsc::channel();
        let writer = std::thread::spawn(move || {
            crate::lock::with_lock(&old, || {
                tx.send(()).unwrap();
                std::thread::sleep(std::time::Duration::from_millis(150));
                fs::write(old.join("late.md"), "x").map_err(|e| e.to_string())
            })
        });
        rx.recv().unwrap();
        rename_board_in(&root, "Old", "New").unwrap();
        writer.join().unwrap().unwrap();
        assert!(!root.join("Old").exists());
        assert!(root.join("New/late.md").exists());
        assert!(!root.join("New").join(crate::lock::LOCK_FILE).exists());
        assert!(rename_board_in(&root, "New", "new").is_ok());
        assert!(!root.join("new").join(crate::lock::LOCK_FILE).exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_board_refuses_existing() {
        let root = temp_root("rb-exists");
        write_text_in(&root, "A/board.json", "a").unwrap();
        write_text_in(&root, "B/board.json", "b").unwrap();
        assert!(rename_board_in(&root, "A", "B").is_err());
        assert_eq!(fs::read_to_string(root.join("B/board.json")).unwrap(), "b");
        assert!(root.join("A/board.json").exists());
        fs::create_dir_all(root.join("Empty")).unwrap();
        assert!(rename_board_in(&root, "A", "Empty").is_err());
        assert!(root.join("A/board.json").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_board_case_only() {
        let root = temp_root("rb-case");
        write_text_in(&root, "refs/board.json", "{}").unwrap();
        rename_board_in(&root, "refs", "Refs").unwrap();
        let names: Vec<String> = fs::read_dir(&root).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["Refs".to_string()]);
        assert!(root.join("Refs/board.json").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rename_board_rejects_paths() {
        let root = temp_root("rb-paths");
        write_text_in(&root, "A/board.json", "{}").unwrap();
        for bad in ["a/b", "..", "", ".x", ".", "a\0b"] {
            assert!(board_name_ok(bad).is_err(), "{bad:?}");
            assert!(rename_board_in(&root, "A", bad).is_err(), "{bad:?}");
            assert!(rename_board_in(&root, bad, "Z").is_err(), "{bad:?}");
        }
        assert!(root.join("A/board.json").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn trash_board_calls_trash_on_the_board_folder() {
        let root = temp_root("tb-ok");
        write_text_in(&root, "A/board.json", "{}").unwrap();
        let mut got = None;
        let where_ = trash_board_in(&root, "A", |p| {
            got = Some(p.to_path_buf());
            Ok(PathBuf::from("/x/.Trash/A"))
        })
        .unwrap();
        assert_eq!(where_, "/x/.Trash/A");
        assert_eq!(got.unwrap(), root.join("A"));
        assert!(trash_board_in(&root, "A", |_| Err("busy".into())).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn trash_board_rejects_root_paths_and_missing() {
        let root = temp_root("tb-bad");
        write_text_in(&root, "A/board.json", "{}").unwrap();
        write_text_in(&root, "A/sub/x.txt", "x").unwrap();
        write_text_in(&root, "file.txt", "x").unwrap();
        let mut calls = 0;
        for bad in ["", "..", ".", "a/b", "A/sub", "Gone", "file.txt", ".hidden"] {
            assert!(trash_board_in(&root, bad, |_| { calls += 1; Ok(PathBuf::new()) }).is_err(), "{bad:?}");
        }
        assert_eq!(calls, 0);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn untrash_puts_a_board_back_only_from_a_trash_and_never_over_another() {
        let root = temp_root("untrash");
        let trash = root.join("tr/.Trash");
        fs::create_dir_all(&trash).unwrap();
        write_text_in(&root, "tr/.Trash/A/board.json", "{}").unwrap();
        write_text_in(&root, "tr/.Trash/A/a.md", "words").unwrap();
        let from = trash.join("A");
        untrash_board_in(&root, &from, "A").unwrap();
        assert_eq!(fs::read_to_string(root.join("A/a.md")).unwrap(), "words");
        assert!(!from.exists());
        // Nothing there any more, and a folder outside any Trash is refused.
        assert!(untrash_board_in(&root, &from, "A2").is_err());
        assert!(untrash_board_in(&root, &root.join("A"), "A3").is_err());
        assert!(root.join("A/board.json").exists());
        // A name in use is never overwritten.
        write_text_in(&root, "tr/.Trash/B/board.json", "{}").unwrap();
        write_text_in(&root, "A/keep.txt", "mine").unwrap();
        let e = untrash_board_in(&root, &trash.join("B"), "A").unwrap_err();
        assert!(e.contains("already exists"), "{e}");
        assert_eq!(fs::read_to_string(root.join("A/keep.txt")).unwrap(), "mine");
        assert!(trash.join("B/board.json").exists());
        for bad in ["", "..", "a/b", ".hidden"] {
            assert!(untrash_board_in(&root, &trash.join("B"), bad).is_err(), "{bad:?}");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn swap_writes_only_on_a_match() {
        let root = temp_root("swap");
        let rel = "A/board.json";
        // 없는 보드 폴더는 만들지 않는다.
        assert!(swap_text_in(&root, rel, None, "x").is_err());
        assert!(!root.join("A").exists());
        fs::create_dir_all(root.join("A")).unwrap();
        assert_eq!(swap_text_in(&root, rel, Some("old"), "x").unwrap(), Swapped { ok: false, current: None });
        assert_eq!(swap_text_in(&root, rel, None, "a").unwrap(), Swapped { ok: true, current: Some("a".into()) });
        assert_eq!(swap_text_in(&root, rel, None, "b").unwrap(), Swapped { ok: false, current: Some("a".into()) });
        assert_eq!(swap_text_in(&root, rel, Some("a"), "b").unwrap(), Swapped { ok: true, current: Some("b".into()) });
        assert_eq!(fs::read_to_string(root.join(rel)).unwrap(), "b");
        assert_eq!(fs::read_dir(root.join("A")).unwrap().count(), 1);
        for bad in ["../x/board.json", "/etc/hosts", ""] {
            assert!(swap_text_in(&root, bad, None, "x").is_err(), "{bad:?}");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    fn add_by_swap(root: &Path, rel: &str, times: usize) {
        for _ in 0..times {
            let mut now = read_text_in(root, rel).unwrap();
            loop {
                let n: u64 = now.as_deref().unwrap_or("0").parse().unwrap();
                let r = swap_text_in(root, rel, now.as_deref(), &(n + 1).to_string()).unwrap();
                if r.ok {
                    break;
                }
                now = r.current;
            }
        }
    }

    #[test]
    fn threads_never_lose_an_increment() {
        let root = temp_root("swap-threads");
        fs::create_dir_all(root.join("A")).unwrap();
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| add_by_swap(&root, "A/n", 50));
            }
        });
        assert_eq!(fs::read_to_string(root.join("A/n")).unwrap(), "400");
        fs::remove_dir_all(&root).unwrap();
    }

    /// scripts/stress-lock.mjs가 Node 프로세스와 같이 돌린다: `STRESS_ROOT`의 `A/n`에 250을 더한다.
    #[test]
    #[ignore]
    fn lock_contender() {
        let root = PathBuf::from(std::env::var("STRESS_ROOT").unwrap());
        add_by_swap(&root, "A/n", 250);
    }
}
