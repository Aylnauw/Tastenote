//! The Knowledge Wiki: the user's own folder of markdown pages, read where it is.
//! What may be read or written is decided here as well as in the UI: the rule is `access`, the same
//! as `accessOf` in src/store/wiki.ts (tests/wiki-access.json holds both to it). No link inside the
//! wiki is followed.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use notify::RecommendedWatcher;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::ingest::rename_excl;
use crate::lock::with_lock;
use crate::store::{Swapped, root_path, write_atomic};
use crate::wiki_git;

/// Where the references root keeps what belongs to the wiki. Never inside the wiki itself.
const OWN: &str = ".wiki";
const REFUSED: &str = "Tastenote can't read Documents. Allow it in System Settings, Privacy & Security, Files and Folders.";

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Access {
    Edit,
    Read,
    Hidden,
}

pub fn access(rel: &str) -> Access {
    let parts: Vec<&str> = rel.split('/').collect();
    if rel.contains(['\\', '\0']) || !rel.ends_with(".md") || parts.iter().any(|p| p.is_empty() || p.starts_with('.')) {
        return Access::Hidden;
    }
    match (parts.len(), parts[0]) {
        (1, "_index.md") => Access::Edit,
        (1, "log.md") => Access::Read,
        (1, _) => Access::Hidden,
        (_, "wiki") => Access::Edit,
        (_, "sources" | "history") => Access::Read,
        _ => Access::Hidden,
    }
}

fn why(e: std::io::Error) -> String {
    if e.kind() == std::io::ErrorKind::PermissionDenied { REFUSED.into() } else { e.to_string() }
}

/// The file of page `rel`. Refuses a hidden path and a link anywhere on the way.
pub(crate) fn page_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if access(rel) == Access::Hidden {
        return Err(format!("not a page: {rel}"));
    }
    let mut at = root.to_path_buf();
    for part in rel.split('/') {
        at.push(part);
        match fs::symlink_metadata(&at) {
            Ok(m) if m.file_type().is_symlink() => return Err(format!("not a page, a link: {rel}")),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(why(e)),
        }
    }
    Ok(at)
}

/// A page's text; `None` when there is no such page. Strictly UTF-8: a page read with letters
/// replaced would be saved that way.
pub fn read_in(root: &Path, rel: &str) -> Result<Option<String>, String> {
    match fs::read(page_path(root, rel)?) {
        Ok(b) => String::from_utf8(b).map(Some).map_err(|_| format!("not UTF-8 text: {rel}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(why(e)),
    }
}

/// The folder of `refs` for what belongs to the wiki; also where its one write lock is. The app and
/// the MCP server take it for every write. Programs that know nothing of it are met by `exchange`.
fn own_dir(refs: &Path) -> Result<PathBuf, String> {
    let dir = refs.join(OWN);
    fs::create_dir_all(&dir).map_err(why)?;
    Ok(dir)
}

/// A page that may be written, else `Err`.
fn edit_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if access(rel) != Access::Edit {
        return Err(format!("this page is read-only: {rel}"));
    }
    page_path(root, rel)
}

fn tmp_beside(path: &Path) -> Result<PathBuf, String> {
    Ok(path.parent().ok_or("no parent folder")?.join(crate::ingest::tmp_name("page")))
}

/// Swaps two files in one step, so neither is ever missing and neither text is lost.
fn exchange(a: &Path, b: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let c = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput));
    let (a, b) = (c(a)?, c(b)?);
    // SAFETY: both are NUL-terminated paths that live through the call.
    if unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_SWAP) } == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

/// Puts `next` in place of `path` if that still holds `expected`. What is there at the moment of the
/// swap is looked at afterwards: a write that slipped in since the last read is put back, not lost.
/// Should that fail half-way, the other text is moved to `own`, never deleted.
fn replace(own: &Path, path: &Path, rel: &str, expected: &str, next: &str) -> Result<Swapped, String> {
    let tmp = tmp_beside(path)?;
    let done = (|| {
        // A copy first: permissions and Finder tags stay the page's.
        fs::copy(path, &tmp).map_err(why)?;
        fs::write(&tmp, next).map_err(why)?;
        exchange(&tmp, path).map_err(why)?;
        let was = fs::read(&tmp).map_err(why)?;
        if was == expected.as_bytes() {
            return Ok(Swapped { ok: true, current: Some(next.to_string()) });
        }
        exchange(&tmp, path).map_err(why)?;
        String::from_utf8(was).map(|t| Swapped { ok: false, current: Some(t) }).map_err(|_| format!("not UTF-8 text: {rel}"))
    })();
    // What is in the temp file now is ours or what was read; anything else is somebody's words.
    if let Ok(left) = fs::read(&tmp)
        && left != next.as_bytes()
        && left != expected.as_bytes()
    {
        let dir = own.join("conflicts");
        let kept = dir.join(format!("{}-{}", crate::ingest::tmp_name("swap").trim_start_matches('.'), rel.rsplit('/').next().unwrap_or(rel)));
        fs::create_dir_all(&dir).and_then(|_| fs::write(&kept, &left)).map_err(why)?;
    }
    let _ = fs::remove_file(&tmp);
    done
}

/// Writes `next` only while the page reads `expected` (`None`: there is none yet). `current` is what
/// it holds afterwards. A new page's folder is made, inside `wiki/` only.
pub fn swap_in(refs: &Path, root: &Path, rel: &str, expected: Option<&str>, next: &str) -> Result<Swapped, String> {
    let path = edit_path(root, rel)?;
    let own = own_dir(refs)?;
    with_lock(&own, || {
        let current = read_in(root, rel)?;
        if current.as_deref() != expected {
            return Ok(Swapped { ok: false, current });
        }
        if expected == Some(next) {
            return Ok(Swapped { ok: true, current });
        }
        let mine = wiki_git::mine(&own, root, rel, expected);
        let done = |r: Result<Swapped, String>| r.inspect(|s| if s.ok { wiki_git::wrote(&own, rel, mine, Some(next), None) });
        let Some(expected) = expected else {
            fs::create_dir_all(path.parent().ok_or("no parent folder")?).map_err(why)?;
            let tmp = tmp_beside(&path)?;
            let made = fs::write(&tmp, next).and_then(|_| rename_excl(&tmp, &path));
            let _ = fs::remove_file(&tmp);
            return done(match made {
                Ok(()) => Ok(Swapped { ok: true, current: Some(next.to_string()) }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(Swapped { ok: false, current: read_in(root, rel)? }),
                Err(e) => Err(why(e)),
            });
        };
        done(replace(&own, &path, rel, expected, next))
    })
}

/// Moves page `from` to `to`, both under `wiki/`. Never over another page.
pub fn rename_page_in(refs: &Path, root: &Path, from: &str, to: &str) -> Result<(), String> {
    if !from.starts_with("wiki/") || !to.starts_with("wiki/") {
        return Err("only pages in wiki/ are renamed".into());
    }
    let (f, t) = (edit_path(root, from)?, edit_path(root, to)?);
    let own = own_dir(refs)?;
    with_lock(&own, || {
        if from == to {
            return Ok(());
        }
        let text = read_in(root, from)?;
        // Both names have to be free of the user's own work: a page they deleted, say, is theirs to commit.
        let mine = wiki_git::mine(&own, root, from, text.as_deref()) && wiki_git::mine(&own, root, to, None);
        let was = fs::metadata(&f).map_err(why)?;
        // The same file under another case or Unicode form goes through a third name.
        use std::os::unix::fs::MetadataExt;
        let done = |r: Result<(), String>| {
            r.inspect(|()| {
                move_records(refs, from, to);
                wiki_git::wrote(&own, to, mine, text.as_deref(), Some(from));
                wiki_git::wrote(&own, from, mine, None, None);
            })
        };
        if fs::metadata(&t).is_ok_and(|m| m.ino() == was.ino() && m.dev() == was.dev()) {
            let tmp = tmp_beside(&f)?;
            fs::rename(&f, &tmp).map_err(why)?;
            return done(rename_excl(&tmp, &t).map_err(|e| {
                let _ = fs::rename(&tmp, &f);
                why(e)
            }));
        }
        done(rename_excl(&f, &t).map_err(|e| if e.kind() == std::io::ErrorKind::AlreadyExists { format!("there is already a page at {to}") } else { why(e) }))
    })
}

fn changes_dir(refs: &Path) -> PathBuf {
    refs.join(OWN).join("changes")
}

/// Every record of what Claude did to a page (src/store/wikiChanges.ts), with its file.
fn records(refs: &Path) -> Vec<(PathBuf, serde_json::Value)> {
    let Ok(entries) = fs::read_dir(changes_dir(refs)) else { return Vec::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json") && !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .filter_map(|p| Some((p.clone(), serde_json::from_slice(&fs::read(&p).ok()?).ok()?)))
        .collect()
}

/// The records of page `rel`, as they are: the page checks them.
pub fn changes_in(refs: &Path, rel: &str) -> Vec<serde_json::Value> {
    records(refs).into_iter().map(|(_, r)| r).filter(|r| r["path"].as_str() == Some(rel)).collect()
}

/// A renamed page's records follow it, so Claude's changes can still be undone.
fn move_records(refs: &Path, from: &str, to: &str) {
    for (file, mut r) in records(refs) {
        if r["path"].as_str() != Some(from) {
            continue;
        }
        r["path"] = to.into();
        if let Err(e) = write_atomic(&file, format!("{r}\n").as_bytes()) {
            eprintln!("a change record stays with the old name: {e}");
        }
    }
}

/// Takes away a page Claude made and nobody has touched since; a copy stays in `.wiki/undone/`.
/// The only way the app removes a page, so it asks the record, not the caller.
pub fn unmake_in(refs: &Path, root: &Path, change: &str) -> Result<(), String> {
    if change.is_empty() || !change.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return Err(format!("not a change: {change:?}"));
    }
    let own = own_dir(refs)?;
    with_lock(&own, || {
        let text = fs::read(changes_dir(refs).join(format!("{change}.json"))).map_err(why)?;
        let rec: serde_json::Value = serde_json::from_slice(&text).map_err(|e| e.to_string())?;
        let (Some(rel), Some(after), true) = (rec["path"].as_str(), rec["after"].as_str(), rec["before"].is_null()) else {
            return Err("Claude did not make this page".into());
        };
        if !rel.starts_with("wiki/") {
            return Err(format!("not a page: {rel}"));
        }
        let path = edit_path(root, rel)?;
        let name = path.file_name().ok_or("no file name")?.to_os_string();
        write_atomic(&refs.join(OWN).join("undone").join(change).join(name), after.as_bytes())?;
        // Out of sight first, then looked at: what somebody wrote meanwhile goes back where it was.
        let aside = tmp_beside(&path)?;
        let mine = wiki_git::mine(&own, root, rel, Some(after));
        fs::rename(&path, &aside).map_err(why)?;
        if fs::read(&aside).map_err(why)? != after.as_bytes() {
            rename_excl(&aside, &path).map_err(why)?;
            return Err("the page has changed since Claude made it, so it stays".into());
        }
        fs::remove_file(&aside).map_err(why)?;
        wiki_git::wrote(&own, rel, mine, None, None);
        Ok(())
    })
}

/// Moves page `rel` to the Mac's Trash, only while it reads `expected`. Never `_index.md`.
pub fn trash_page_in(refs: &Path, root: &Path, rel: &str, expected: &str, trash: impl FnOnce(&Path) -> Result<PathBuf, String>) -> Result<(), String> {
    if !rel.starts_with("wiki/") {
        return Err(format!("only pages in wiki/ are deleted: {rel}"));
    }
    let path = edit_path(root, rel)?;
    let own = own_dir(refs)?;
    with_lock(&own, || {
        match read_in(root, rel)? {
            None => return Err("the page is no longer in the wiki".into()),
            Some(now) if now != expected => return Err("the page has just changed on disk; look at it again first".into()),
            Some(_) => {}
        }
        let mine = wiki_git::mine(&own, root, rel, Some(expected));
        trash(&path)?;
        wiki_git::wrote(&own, rel, mine, None, None);
        Ok(())
    })
}

/// Commits what the app wrote, in the wiki's own repository. Nothing when there is nothing, or git is busy.
pub fn commit_in(refs: &Path, root: &Path, message: &str) -> Result<Option<String>, String> {
    let own = own_dir(refs)?;
    with_lock(&own, || wiki_git::commit(&own, root, message, |rel| read_in(root, rel).ok().flatten()))
}

/// Keeps a text that lost against the user's own, outside the wiki: `<refs>/.wiki/conflicts/`.
pub fn keep_in(refs: &Path, rel: &str, text: &str) -> Result<(), String> {
    edit_path(Path::new("/"), rel)?;
    let dir = own_dir(refs)?.join("conflicts");
    let name = rel.rsplit('/').next().unwrap_or(rel);
    let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    write_atomic(&dir.join(format!("{now}-{name}")), text.as_bytes())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PageFile {
    pub path: String,
    pub text: String,
    pub mtime_ms: u64,
}

#[derive(Serialize, Debug)]
pub struct Pages {
    pub pages: Vec<PageFile>,
    /// Pages that could not be read, with why. Shown, never dropped in silence.
    pub skipped: Vec<(String, String)>,
}

fn walk(root: &Path, rel: &str, out: &mut Pages) -> Result<(), String> {
    let entries = match fs::read_dir(root.join(rel)) {
        Ok(it) => it,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(why(e)),
    };
    for entry in entries {
        let entry = entry.map_err(why)?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        let Ok(kind) = entry.file_type() else { continue };
        if name.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let path = format!("{rel}/{name}");
        if kind.is_dir() {
            walk(root, &path, out)?;
        } else if access(&path) != Access::Hidden {
            take(root, path, out);
        }
    }
    Ok(())
}

fn take(root: &Path, path: String, out: &mut Pages) {
    match read_in(root, &path) {
        Ok(Some(text)) => {
            let mtime_ms = fs::metadata(root.join(&path)).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
            out.pages.push(PageFile { path, text, mtime_ms });
        }
        Ok(None) => {}
        Err(e) => out.skipped.push((path, e)),
    }
}

/// Every page that is shown, with its text.
pub fn pages_in(root: &Path) -> Result<Pages, String> {
    let mut out = Pages { pages: Vec::new(), skipped: Vec::new() };
    // The root is read first: a Mac that refuses the folder must not look like an empty wiki.
    fs::read_dir(root).map_err(why)?;
    for file in ["_index.md", "log.md"] {
        take(root, file.into(), &mut out);
    }
    for dir in ["wiki", "sources", "history"] {
        if fs::symlink_metadata(root.join(dir)).is_ok_and(|m| m.is_dir()) {
            walk(root, dir, &mut out)?;
        }
    }
    out.pages.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The wiki the user opened, as `<refs>/.wiki/root` says. The MCP server reads the same file, so a
/// scratch references folder never leads to the real wiki.
pub fn opened_in(refs: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(refs.join(OWN).join("root")).ok()?;
    let path = text.strip_suffix('\n').unwrap_or(&text);
    Some(PathBuf::from(path)).filter(|p| p.is_absolute())
}

fn is_wiki(root: &Path) -> Result<(), String> {
    fs::read_dir(root).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { format!("There is no folder at {}.", root.display()) } else { why(e) })?;
    if !root.join("_index.md").is_file() {
        return Err(format!("{} has no _index.md, so it does not look like the wiki.", root.display()));
    }
    Ok(())
}

pub fn open_in(refs: &Path, root: &Path) -> Result<(), String> {
    is_wiki(root)?;
    write_atomic(&refs.join(OWN).join("root"), format!("{}\n", root.display()).as_bytes())
}

#[derive(Serialize, Debug)]
pub struct State {
    /// The opened wiki's folder; `None` until the user presses the button.
    pub root: Option<String>,
    /// Why it cannot be read now.
    pub problem: Option<String>,
}

fn state_in(refs: &Path) -> State {
    let root = opened_in(refs);
    let problem = root.as_deref().and_then(|r| is_wiki(r).err());
    State { root: root.map(|r| r.to_string_lossy().into_owned()), problem }
}

fn suggested() -> Result<PathBuf, String> {
    match std::env::var_os("TASTENOTE_WIKI_DIR") {
        Some(p) if !p.is_empty() => Ok(PathBuf::from(p)),
        _ => Ok(PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?).join("Documents").join("Knowledge Wiki")),
    }
}

fn opened() -> Result<PathBuf, String> {
    opened_in(&root_path()?).ok_or_else(|| "the wiki is not open".into())
}

/// The event the page listens to; the payload is the changed page's path.
const CHANGED: &str = "wiki-changed";

/// The page a changed path is, or a folder on the way to pages (a folder renamed or removed).
fn page_of(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?.to_str()?;
    let shown = access(rel) != Access::Hidden || access(&format!("{rel}/x.md")) != Access::Hidden;
    (shown && !rel.split('/').any(|p| p.starts_with('.'))).then(|| rel.to_string())
}

#[derive(Default)]
pub struct Watching(Mutex<Option<RecommendedWatcher>>);

/// Watches the opened wiki, so what another program writes shows while the app is open.
pub fn start_watching(app: &AppHandle) {
    let Some(root) = root_path().ok().and_then(|r| opened_in(&r)) else { return };
    let told = app.clone();
    let watcher = crate::watch::watch_tree(&root, page_of, move |path| {
        if let Err(e) = told.emit(CHANGED, path) {
            eprintln!("could not tell the page about {path}: {e}");
        }
    });
    match watcher {
        Ok(w) => {
            if let Ok(mut held) = app.state::<Watching>().0.lock() {
                *held = Some(w);
            }
        }
        Err(e) => eprintln!("not watching the wiki: {e}"),
    }
}

#[tauri::command(async)]
pub fn wiki_state() -> Result<State, String> {
    Ok(state_in(&root_path()?))
}

#[tauri::command(async)]
pub fn wiki_open(app: AppHandle) -> Result<State, String> {
    let refs = root_path()?;
    if let Err(problem) = open_in(&refs, &suggested()?) {
        return Ok(State { root: None, problem: Some(problem) });
    }
    start_watching(&app);
    Ok(state_in(&refs))
}

#[tauri::command(async)]
pub fn wiki_pages() -> Result<Pages, String> {
    pages_in(&opened()?)
}

#[tauri::command(async)]
pub fn wiki_read(path: String) -> Result<Option<String>, String> {
    read_in(&opened()?, &path)
}

#[tauri::command(async)]
pub fn wiki_swap(path: String, expected: Option<String>, next: String) -> Result<Swapped, String> {
    swap_in(&root_path()?, &opened()?, &path, expected.as_deref(), &next)
}

#[tauri::command(async)]
pub fn wiki_rename(from: String, to: String) -> Result<(), String> {
    rename_page_in(&root_path()?, &opened()?, &from, &to)
}

#[tauri::command(async)]
pub fn wiki_trash(path: String, expected: String) -> Result<(), String> {
    trash_page_in(&root_path()?, &opened()?, &path, &expected, crate::store::move_to_trash)
}

#[tauri::command(async)]
pub fn wiki_keep(path: String, text: String) -> Result<(), String> {
    keep_in(&root_path()?, &path, &text)
}

#[tauri::command(async)]
pub fn wiki_changes(path: String) -> Result<Vec<serde_json::Value>, String> {
    Ok(changes_in(&root_path()?, &path))
}

#[tauri::command(async)]
pub fn wiki_unmake(change: String) -> Result<(), String> {
    unmake_in(&root_path()?, &opened()?, &change)
}

/// `message`: what the user did, in a line.
#[tauri::command(async)]
pub fn wiki_commit(message: String) -> Result<Option<String>, String> {
    commit_in(&root_path()?, &opened()?, &message)
}

#[tauri::command(async)]
pub fn wiki_history(path: String) -> Result<wiki_git::PageHistory, String> {
    let root = opened()?;
    let now = read_in(&root, &path)?;
    Ok(wiki_git::history(&own_dir(&root_path()?)?, &root, &path, now.as_deref()))
}

/// The pages written and not committed yet.
#[tauri::command(async)]
pub fn wiki_pending() -> Result<Vec<String>, String> {
    Ok(wiki_git::pending(&own_dir(&root_path()?)?).into_keys().collect())
}

#[tauri::command(async)]
pub fn wiki_version(path: String, id: String) -> Result<String, String> {
    if access(&path) == Access::Hidden {
        return Err(format!("not a page: {path}"));
    }
    wiki_git::show(&opened()?, &id, &path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};

    fn temp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-wiki-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn put(root: &Path, rel: &str, text: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn paths(p: &Pages) -> Vec<&str> {
        p.pages.iter().map(|f| f.path.as_str()).collect()
    }

    #[test]
    fn the_same_paths_are_allowed_as_in_the_app() {
        let cases: Vec<(String, String)> = serde_json::from_str(include_str!("../../tests/wiki-access.json")).unwrap();
        for (path, want) in cases {
            let got = match access(&path) {
                Access::Edit => "edit",
                Access::Read => "read",
                Access::Hidden => "hidden",
            };
            assert_eq!(got, want, "{path:?}");
        }
    }

    #[test]
    fn only_pages_are_listed_and_read() {
        let root = temp("pages");
        for f in ["_index.md", "log.md", "wiki/a/한글.md", "wiki/a/note.txt", "wiki/.h/x.md", "sources/o/s.md", "history/h.md", "rules/r.md", "skills/s/SKILL.md", "CLAUDE.md"] {
            put(&root, f, "# t\n");
        }
        assert_eq!(paths(&pages_in(&root).unwrap()), ["_index.md", "history/h.md", "log.md", "sources/o/s.md", "wiki/a/한글.md"]);
        assert_eq!(read_in(&root, "wiki/a/한글.md").unwrap().as_deref(), Some("# t\n"));
        assert_eq!(read_in(&root, "wiki/a/none.md").unwrap(), None);
        for hidden in ["rules/r.md", "wiki/../rules/r.md", "../x.md", "CLAUDE.md"] {
            assert!(read_in(&root, hidden).is_err(), "{hidden}");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_link_is_never_followed() {
        let root = temp("links");
        let outside = temp("links-outside");
        put(&outside, "secret.md", "secret");
        put(&root, "rules/r.md", "rule");
        put(&root, "wiki/a/real.md", "real");
        symlink(root.join("rules/r.md"), root.join("wiki/a/rule.md")).unwrap();
        symlink(outside.join("secret.md"), root.join("wiki/a/out.md")).unwrap();
        symlink(&outside, root.join("wiki/b")).unwrap();
        symlink(&outside, root.join("sources")).unwrap();
        assert_eq!(paths(&pages_in(&root).unwrap()), ["wiki/a/real.md"]);
        for linked in ["wiki/a/rule.md", "wiki/a/out.md", "wiki/b/secret.md", "sources/secret.md"] {
            assert!(read_in(&root, linked).is_err(), "{linked}");
        }
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&outside).unwrap();
    }

    #[test]
    fn a_page_that_is_not_utf8_is_named_and_not_read() {
        let root = temp("utf8");
        put(&root, "wiki/a/ok.md", "ok");
        fs::write(root.join("wiki/a/bad.md"), [0xff, 0xfe, 0x41]).unwrap();
        let p = pages_in(&root).unwrap();
        assert_eq!(paths(&p), ["wiki/a/ok.md"]);
        assert_eq!(p.skipped.len(), 1);
        assert!(read_in(&root, "wiki/a/bad.md").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_page_is_written_only_over_what_was_read() {
        let (refs, root) = (temp("swap-refs"), temp("swap"));
        put(&root, "wiki/a/p.md", "one\r\n");
        fs::set_permissions(root.join("wiki/a/p.md"), fs::Permissions::from_mode(0o640)).unwrap();
        let no = swap_in(&refs, &root, "wiki/a/p.md", Some("other"), "x").unwrap();
        assert_eq!(no, Swapped { ok: false, current: Some("one\r\n".into()) });
        assert!(swap_in(&refs, &root, "wiki/a/p.md", Some("one\r\n"), "two\r\n").unwrap().ok);
        assert_eq!(fs::read(root.join("wiki/a/p.md")).unwrap(), b"two\r\n");
        assert_eq!(fs::metadata(root.join("wiki/a/p.md")).unwrap().permissions().mode() & 0o777, 0o640);
        // A new page, its folder made; not over one that is there.
        assert!(swap_in(&refs, &root, "wiki/new/한글.md", None, "n").unwrap().ok);
        assert_eq!(swap_in(&refs, &root, "wiki/new/한글.md", None, "m").unwrap().current.as_deref(), Some("n"));
        // Nothing but pages is left in the wiki.
        assert_eq!(fs::read_dir(root.join("wiki/a")).unwrap().count(), 1);
        assert_eq!(fs::read_dir(root.join("wiki/new")).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn a_write_that_slips_in_is_put_back() {
        let root = temp("slip");
        put(&root, "wiki/a/p.md", "someone else's");
        let r = replace(&root, &root.join("wiki/a/p.md"), "wiki/a/p.md", "what was read", "mine").unwrap();
        assert_eq!(r, Swapped { ok: false, current: Some("someone else's".into()) });
        assert_eq!(fs::read_to_string(root.join("wiki/a/p.md")).unwrap(), "someone else's");
        assert_eq!(fs::read_dir(root.join("wiki/a")).unwrap().count(), 1);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn nothing_else_is_ever_written() {
        let (refs, root) = (temp("deny-refs"), temp("deny"));
        let outside = temp("deny-outside");
        let cases: Vec<(String, String)> = serde_json::from_str(include_str!("../../tests/wiki-access.json")).unwrap();
        let denied: Vec<String> = cases.into_iter().filter(|(_, a)| a != "edit").map(|(p, _)| p).collect();
        for p in &denied {
            if access(p) == Access::Read {
                put(&root, p, "kept");
            }
        }
        put(&root, "rules/r.md", "kept");
        put(&root, "wiki/a/real.md", "real");
        symlink(root.join("rules/r.md"), root.join("wiki/a/rule.md")).unwrap();
        symlink(&outside, root.join("wiki/out")).unwrap();
        let linked = ["wiki/a/rule.md", "wiki/out/x.md"].map(String::from);
        for p in denied.iter().chain(&linked) {
            for expected in [None, Some("kept")] {
                assert!(swap_in(&refs, &root, p, expected, "changed").is_err(), "{p:?}");
            }
            assert!(rename_page_in(&refs, &root, "wiki/a/real.md", p).is_err(), "{p:?}");
            assert!(rename_page_in(&refs, &root, p, "wiki/a/new.md").is_err(), "{p:?}");
            assert!(p == "wiki/a/rule.md" || p == "wiki/out/x.md" || keep_in(&refs, p, "x").is_err(), "{p:?}");
        }
        assert!(rename_page_in(&refs, &root, "_index.md", "wiki/a/i.md").is_err());
        assert_eq!(fs::read_to_string(root.join("rules/r.md")).unwrap(), "kept");
        assert_eq!(fs::read_to_string(root.join("log.md")).unwrap(), "kept");
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
        for d in [refs, root, outside] {
            fs::remove_dir_all(&d).unwrap();
        }
    }

    #[test]
    fn a_page_is_renamed_but_never_over_another() {
        let (refs, root) = (temp("mv-refs"), temp("mv"));
        put(&root, "wiki/a/one.md", "1");
        put(&root, "wiki/a/two.md", "2");
        assert!(rename_page_in(&refs, &root, "wiki/a/one.md", "wiki/a/two.md").unwrap_err().contains("already"));
        rename_page_in(&refs, &root, "wiki/a/one.md", "wiki/a/One.md").unwrap();
        rename_page_in(&refs, &root, "wiki/a/two.md", "wiki/a/둘.md").unwrap();
        let mut names: Vec<String> = fs::read_dir(root.join("wiki/a")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["One.md", "둘.md"]);
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn a_page_goes_to_the_trash_only_as_it_was_seen() {
        let (refs, root) = (temp("trash-refs"), temp("trash"));
        let bin = refs.join("bin.md");
        for f in ["wiki/a/one.md", "wiki/a/two.md", "_index.md", "log.md", "sources/s.md", "rules/r.md"] {
            put(&root, f, "text");
        }
        let go = |rel: &str, expected: &str| trash_page_in(&refs, &root, rel, expected, |p| fs::rename(p, &bin).map(|()| bin.clone()).map_err(why));
        for kept in ["_index.md", "log.md", "sources/s.md", "rules/r.md", "wiki/../rules/r.md", "wiki/a/none.md", "wiki/a"] {
            assert!(go(kept, "text").is_err(), "{kept}");
        }
        assert!(go("wiki/a/one.md", "older text").unwrap_err().contains("changed"));
        assert!(root.join("wiki/a/one.md").exists());
        go("wiki/a/one.md", "text").unwrap();
        assert!(!root.join("wiki/a/one.md").exists());
        assert_eq!(fs::read_to_string(&bin).unwrap(), "text");
        // A Trash that refuses leaves the page where it is.
        assert!(trash_page_in(&refs, &root, "wiki/a/two.md", "text", |_| Err("no".into())).is_err());
        assert!(root.join("wiki/a/two.md").exists());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn only_a_page_claude_made_and_nobody_touched_is_taken_away() {
        let (refs, root) = (temp("unmake-refs"), temp("unmake"));
        let rec = |id: &str, path: &str, before: &str| put(&refs, &format!(".wiki/changes/{id}.json"), &format!(r#"{{"version":1,"id":"{id}","path":"{path}","before":{before},"after":"made"}}"#));
        put(&root, "wiki/a/made.md", "made");
        put(&root, "wiki/a/edited.md", "made, and mine");
        put(&root, "wiki/a/mine.md", "made");
        put(&root, "log.md", "made");
        put(&root, "rules/r.md", "made");
        rec("1-a", "wiki/a/made.md", "null");
        rec("2-b", "wiki/a/edited.md", "null");
        rec("3-c", "wiki/a/mine.md", "\"old\"");
        rec("4-d", "log.md", "null");
        rec("5-e", "wiki/../rules/r.md", "null");
        for refused in ["2-b", "3-c", "4-d", "5-e", "6-f", "../changes/1-a", ""] {
            assert!(unmake_in(&refs, &root, refused).is_err(), "{refused}");
        }
        assert_eq!(changes_in(&refs, "wiki/a/made.md").len(), 1);
        unmake_in(&refs, &root, "1-a").unwrap();
        assert!(!root.join("wiki/a/made.md").exists());
        assert_eq!(fs::read_to_string(refs.join(".wiki/undone/1-a/made.md")).unwrap(), "made");
        assert_eq!(fs::read_to_string(root.join("wiki/a/edited.md")).unwrap(), "made, and mine");
        let mut left: Vec<String> = fs::read_dir(root.join("wiki/a")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["edited.md", "mine.md"]);
        // A renamed page keeps its records.
        rename_page_in(&refs, &root, "wiki/a/edited.md", "wiki/a/새 이름.md").unwrap();
        assert_eq!(changes_in(&refs, "wiki/a/새 이름.md").len(), 1);
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    /// The user's own git on their repository, with their settings and hooks.
    fn user(root: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new(crate::history::find_git().unwrap()).arg("-C").arg(root).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// A wiki in a repository with hooks that fail, a clean filter, signing, and work of the user's under way.
    fn repository(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let (refs, root) = (temp(&format!("{tag}-refs")), temp(tag));
        let ran = refs.join("ran");
        for f in ["_index.md", "log.md", "wiki/a/clean.md", "wiki/a/dirty.md", "wiki/a/staged.md", "wiki/a/한글.md"] {
            put(&root, f, "one\ntwo\n");
        }
        user(&root, &["init", "-q", "--initial-branch=main"]);
        for (k, v) in [("user.name", "U"), ("user.email", "u@example.com"), ("commit.gpgSign", "false")] {
            user(&root, &["config", k, v]);
        }
        user(&root, &["add", "-A"]);
        user(&root, &["commit", "-q", "-m", "first"]);
        user(&root, &["config", "commit.gpgSign", "true"]);
        user(&root, &["config", "gpg.program", "/usr/bin/false"]);
        user(&root, &["config", "filter.mark.clean", &format!("touch '{}'; cat", ran.display())]);
        for hook in ["pre-commit", "commit-msg", "post-commit", "reference-transaction", "post-index-change"] {
            let h = root.join(".git/hooks").join(hook);
            fs::create_dir_all(h.parent().unwrap()).unwrap();
            fs::write(&h, format!("#!/bin/sh\ntouch '{}'\nexit 1\n", ran.display())).unwrap();
            fs::set_permissions(&h, fs::Permissions::from_mode(0o755)).unwrap();
        }
        // Set up by hand, so the hooks above are not what stages it.
        put(&root, "wiki/a/staged.md", "one\nstaged\n");
        user(&root, &["-c", "core.hooksPath=/dev/null", "add", "wiki/a/staged.md"]);
        put(&root, "wiki/a/dirty.md", "one\nelsewhere\n");
        put(&root, "log.md", "one\ntwo\nelsewhere\n");
        let _ = fs::remove_file(&ran);
        (refs, root, ran)
    }

    fn edit(refs: &Path, root: &Path, rel: &str, f: impl Fn(&str) -> String) {
        let now = read_in(root, rel).unwrap().unwrap();
        assert!(swap_in(refs, root, rel, Some(&now), &f(&now)).unwrap().ok);
    }

    fn status(root: &Path) -> String {
        user(root, &["-c", "core.quotePath=false", "status", "--porcelain"])
    }

    #[test]
    fn only_what_tastenote_changed_is_committed() {
        let (refs, root, ran) = repository("commit");
        let config = fs::read(root.join(".git/config")).unwrap();
        let before = status(&root);
        // The user's own git runs their hooks; from here to the commit only Tastenote's does.
        let _ = fs::remove_file(&ran);
        for p in ["wiki/a/clean.md", "wiki/a/dirty.md", "wiki/a/staged.md", "wiki/a/한글.md"] {
            edit(&refs, &root, p, |t| format!("{t}mine\n"));
            edit(&refs, &root, p, |t| format!("{t}more\n"));
        }
        assert!(swap_in(&refs, &root, "wiki/b/new.md", None, "new\n").unwrap().ok);
        let made = commit_in(&refs, &root, "Edit pages").unwrap().unwrap();
        assert!(!ran.exists(), "a hook or filter ran");
        let files = user(&root, &["-c", "core.quotePath=false", "show", "--name-only", "--format=%s|%an|%P", &made]);
        let mut lines = files.lines().filter(|l| !l.is_empty());
        assert!(lines.next().unwrap().starts_with("Edit pages|"));
        assert_eq!(lines.collect::<Vec<_>>(), ["wiki/a/clean.md", "wiki/a/한글.md", "wiki/b/new.md"]);
        assert_eq!(user(&root, &["show", "HEAD:wiki/a/clean.md"]), "one\ntwo\nmine\nmore\n");
        // The rest is as the user left it: the same files changed, the same text staged.
        assert_eq!(status(&root).replace("MM wiki/a/staged.md", "M  wiki/a/staged.md"), before);
        assert_eq!(user(&root, &["show", ":wiki/a/staged.md"]), "one\nstaged\n");
        assert_eq!(read_in(&root, "wiki/a/dirty.md").unwrap().unwrap(), "one\nelsewhere\nmine\nmore\n");
        assert_eq!(fs::read(root.join(".git/config")).unwrap(), config);
        assert!(commit_in(&refs, &root, "again").unwrap().is_none());
        let own = own_dir(&refs).unwrap();
        let left = |p: &str| wiki_git::history(&own, &root, p, read_in(&root, p).unwrap().as_deref()).left;
        assert_eq!(["wiki/a/clean.md", "wiki/a/dirty.md", "wiki/a/staged.md"].map(left), [false, true, true]);
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn what_somebody_wrote_over_it_is_left_out() {
        let (refs, root, _) = repository("over");
        edit(&refs, &root, "wiki/a/clean.md", |t| format!("{t}mine\n"));
        put(&root, "wiki/a/clean.md", "theirs\n");
        assert!(commit_in(&refs, &root, "m").unwrap().is_none());
        // Theirs first, then ours on top: still theirs to commit.
        edit(&refs, &root, "wiki/a/clean.md", |t| format!("{t}mine\n"));
        assert!(commit_in(&refs, &root, "m").unwrap().is_none());
        assert_eq!(user(&root, &["rev-list", "--count", "HEAD"]).trim(), "1");
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn it_waits_while_the_user_uses_git() {
        let (refs, root, _) = repository("busy");
        edit(&refs, &root, "wiki/a/clean.md", |t| format!("{t}mine\n"));
        for f in ["index.lock", "MERGE_HEAD"] {
            put(&root, &format!(".git/{f}"), "");
            assert!(commit_in(&refs, &root, "m").unwrap().is_none());
            assert!(root.join(".git").join(f).exists(), "{f} is the user's");
            fs::remove_file(root.join(".git").join(f)).unwrap();
        }
        assert!(commit_in(&refs, &root, "m").unwrap().is_some());
        // A filter on the page: git would store other bytes than the file's.
        put(&root, ".gitattributes", "wiki/a/한글.md filter=mark\n");
        edit(&refs, &root, "wiki/a/한글.md", |t| format!("{t}mine\n"));
        assert!(commit_in(&refs, &root, "m").unwrap().is_none());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn a_rename_is_whole_in_git_or_not_there() {
        let (refs, root, _) = repository("whole");
        let tree = || user(&root, &["-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", "HEAD", "wiki/"]);
        // Only the case changes: one name in git, the new one.
        rename_page_in(&refs, &root, "wiki/a/clean.md", "wiki/a/Clean.md").unwrap();
        commit_in(&refs, &root, "case").unwrap().unwrap();
        assert!(tree().contains("wiki/a/Clean.md") && !tree().contains("wiki/a/clean.md"), "{}", tree());
        assert!(!status(&root).contains("lean.md"), "{}", status(&root));
        // Onto a name the user has deleted and not committed: theirs to commit, both halves stay out.
        let head = user(&root, &["rev-parse", "HEAD"]);
        for staged in [false, true] {
            fs::remove_file(root.join("wiki/a/한글.md")).unwrap();
            if staged {
                user(&root, &["-c", "core.hooksPath=/dev/null", "rm", "-q", "--cached", "wiki/a/한글.md"]);
            }
            rename_page_in(&refs, &root, "wiki/a/Clean.md", "wiki/a/한글.md").unwrap();
            assert!(commit_in(&refs, &root, "onto").unwrap().is_none(), "staged {staged}");
            assert_eq!(user(&root, &["rev-parse", "HEAD"]), head);
            rename_page_in(&refs, &root, "wiki/a/한글.md", "wiki/a/Clean.md").unwrap();
            let _ = commit_in(&refs, &root, "back").unwrap();
            assert_eq!(user(&root, &["rev-parse", "HEAD"]), head);
            user(&root, &["-c", "core.hooksPath=/dev/null", "checkout", "-q", "HEAD", "--", "wiki/a/한글.md"]);
        }
        // Somebody writes on the renamed page before the commit: the old name does not go alone.
        rename_page_in(&refs, &root, "wiki/a/Clean.md", "wiki/a/moved.md").unwrap();
        put(&root, "wiki/a/moved.md", "theirs");
        assert!(commit_in(&refs, &root, "half").unwrap().is_none());
        assert!(tree().contains("wiki/a/Clean.md"));
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn versions_follow_a_rename() {
        let (refs, root, _) = repository("log");
        edit(&refs, &root, "wiki/a/clean.md", |t| format!("{t}mine\n"));
        commit_in(&refs, &root, "Edit clean").unwrap().unwrap();
        rename_page_in(&refs, &root, "wiki/a/clean.md", "wiki/a/새 이름.md").unwrap();
        commit_in(&refs, &root, "Rename clean").unwrap().unwrap();
        assert!(!status(&root).contains("clean.md") && !status(&root).contains("새 이름"));
        let h = wiki_git::history(&own_dir(&refs).unwrap(), &root, "wiki/a/새 이름.md", Some("one\ntwo\nmine\n"));
        assert!(h.on && !h.left);
        assert_eq!(h.versions.iter().map(|v| (v.text.as_str(), v.path.as_str())).collect::<Vec<_>>(), [("Rename clean", "wiki/a/새 이름.md"), ("Edit clean", "wiki/a/clean.md"), ("first", "wiki/a/clean.md")]);
        assert_eq!(wiki_git::show(&root, &h.versions[2].id, &h.versions[2].path).unwrap(), "one\ntwo\n");
        assert!(wiki_git::show(&root, "HEAD", "wiki/a/clean.md").is_err());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }

    #[test]
    fn only_shown_places_are_told_about() {
        let root = Path::new("/w");
        let of = |p: &str| page_of(root, &root.join(p));
        assert_eq!(of("wiki/a/b.md").as_deref(), Some("wiki/a/b.md"));
        assert_eq!(of("wiki/a").as_deref(), Some("wiki/a"));
        assert_eq!(of("log.md").as_deref(), Some("log.md"));
        for p in ["rules/a.md", "skills", ".git/index", "wiki/a/.b.md.tmp", "PLAN.md"] {
            assert_eq!(of(p), None, "{p}");
        }
    }

    #[test]
    fn the_button_remembers_the_folder_and_a_refusal_says_so() {
        let refs = temp("open-refs");
        let root = temp("open-wiki");
        assert_eq!(opened_in(&refs), None);
        assert!(open_in(&refs, &root).unwrap_err().contains("_index.md"));
        assert!(open_in(&refs, &root.join("none")).unwrap_err().starts_with("There is no folder"));
        assert_eq!(opened_in(&refs), None);
        put(&root, "_index.md", "# Index\n");
        open_in(&refs, &root).unwrap();
        assert_eq!(opened_in(&refs), Some(root.clone()));
        assert!(state_in(&refs).problem.is_none());

        fs::set_permissions(&root, fs::Permissions::from_mode(0o000)).unwrap();
        assert_eq!(state_in(&refs).problem.as_deref(), Some(REFUSED));
        assert_eq!(pages_in(&root).unwrap_err(), REFUSED);
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&refs).unwrap();
    }
}
