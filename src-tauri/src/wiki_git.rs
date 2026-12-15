//! The wiki's history, in the git repository the user already has there. mcp/src/wikiGit.ts follows
//! the same rules for what Claude writes.
//!
//! Only what Tastenote itself wrote is committed. `.wiki/pending.json` (outside the wiki) holds, per
//! page, the text Tastenote last wrote and has not committed. A page that had changes from somewhere
//! else is saved as ever, but stays out of the commit and is said to be `left`. The repository's
//! hooks, filters, signing and settings are not used and not changed; nothing is pushed or reset;
//! the user's own locks are never removed; what they have staged stays as they staged it.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

use crate::history::{Git, find_git, nfc};
use crate::store::write_atomic;

const PENDING: &str = "pending.json";
/// Files that say the user's own git is in the middle of something.
const BUSY: [&str; 7] = ["index.lock", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"];

/// `text`: what Tastenote left there, `None` when it took the page away. `from`: the name git knows a
/// renamed page by.
#[derive(Serialize, Deserialize, Debug)]
pub struct Wrote {
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}
pub type Pending = BTreeMap<String, Wrote>;

pub fn pending(own: &Path) -> Pending {
    fs::read(own.join(PENDING)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn set_pending(own: &Path, p: &Pending) -> Result<(), String> {
    write_atomic(&own.join(PENDING), &serde_json::to_vec(p).map_err(|e| e.to_string())?)
}

fn open(root: &Path) -> Option<Git> {
    // A real folder only: a ".git" file or link could point anywhere.
    fs::symlink_metadata(root.join(".git")).is_ok_and(|m| m.is_dir()).then(|| find_git().map(|bin| Git::at(bin, root)))?
}

/// "<mode> <blob>" of a page in the index and in HEAD.
fn entries(git: &Git, rel: &str) -> Result<(Option<(String, String)>, Option<(String, String)>), String> {
    let rel = nfc(rel);
    let index = git.run(&["ls-files", "-s", "-z", "--", &rel], "", &[])?;
    let mut staged = index.split('\0').filter(|s| !s.is_empty());
    let in_index = staged.next().and_then(|l| {
        let mut w = l.split(['\t', ' ']);
        Some((w.next()?.to_owned(), w.next()?.to_owned(), w.next()? == "0"))
    });
    if staged.next().is_some() || in_index.as_ref().is_some_and(|(_, _, whole)| !whole) {
        return Err("the page is in the middle of a merge".into());
    }
    let tree = git.run(&["ls-tree", "-z", "HEAD", "--", &rel], "", &[])?;
    let in_head = tree.split('\0').find(|s| !s.is_empty()).and_then(|l| {
        let mut w = l.split(['\t', ' ']);
        Some((w.next()?.to_owned(), w.nth(1)?.to_owned()))
    });
    Ok((in_index.map(|(m, b, _)| (m, b)), in_head))
}

/// Whether the page as it is on disk (`now`) is what git has, in HEAD and staged alike.
fn clean(git: &Git, rel: &str, now: Option<&str>) -> Result<bool, String> {
    let (index, head) = entries(git, rel)?;
    if index != head {
        return Ok(false);
    }
    Ok(match (head, now) {
        (None, None) => true,
        (Some((_, blob)), Some(text)) => git.bytes(&["cat-file", "blob", &blob], "", &[])? == text.as_bytes(),
        _ => false,
    })
}

/// Called with the wiki's lock held, before a write over `now`: may the write be committed later?
pub fn mine(own: &Path, root: &Path, rel: &str, now: Option<&str>) -> bool {
    if let Some(wrote) = pending(own).get(rel) {
        // Changed by somebody else since: theirs and ours can no longer be told apart.
        return wrote.text.as_deref() == now;
    }
    open(root).is_some_and(|git| clean(&git, rel, now).unwrap_or(false))
}

/// Called after the write: `text` is what the page holds now.
pub fn wrote(own: &Path, rel: &str, mine: bool, text: Option<&str>, from: Option<&str>) {
    let mut p = pending(own);
    // Renamed twice before a commit: git still has the first name.
    let first = match from {
        Some(f) => Some(p.get(f).and_then(|w| w.from.clone()).unwrap_or_else(|| f.to_owned())),
        None => p.get(rel).and_then(|w| w.from.clone()),
    };
    let entry = Wrote { text: text.map(str::to_owned), from: first.filter(|_| text.is_some()) };
    let was = if mine { p.insert(rel.to_owned(), entry) } else { p.remove(rel) };
    if !mine && was.is_none() {
        return;
    }
    if let Err(e) = set_pending(own, &p) {
        eprintln!("history: not noted: {e}");
    }
}

/// Whether git would change the text on its way in, or is told to leave the page out.
fn special(git: &Git, rel: &str, text: &str, known: bool) -> bool {
    let attrs = git.run(&["check-attr", "-z", "filter", "text", "eol", "--", rel], "", &[]).unwrap_or_default();
    let words: Vec<&str> = attrs.split('\0').collect();
    let set = |name: &str| words.chunks(3).any(|c| c.len() == 3 && c[1] == name && !matches!(c[2], "unspecified" | "unset"));
    set("filter") || (text.contains('\r') && (set("text") || set("eol"))) || (!known && git.run(&["check-ignore", "-q", "--", rel], "", &[]).is_ok())
}

/// Whether the folder holds a file spelled like this; a Mac's disk also answers to another case.
fn is_there(root: &Path, rel: &str) -> bool {
    let path = root.join(rel);
    let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else { return false };
    let name = nfc(&name.to_string_lossy());
    fs::read_dir(dir).is_ok_and(|it| it.flatten().any(|e| nfc(&e.file_name().to_string_lossy()) == name))
}

/// Commits what Tastenote wrote and nothing else. Called with the wiki's lock held. `read`: a page's
/// text now. Returns the commit, or `None` when there was nothing to do or git was busy.
pub fn commit(own: &Path, root: &Path, message: &str, read: impl Fn(&str) -> Option<String>) -> Result<Option<String>, String> {
    let mut p = pending(own);
    if p.is_empty() {
        return Ok(None);
    }
    let Some(git) = open(root) else { return Ok(None) };
    let dir = root.join(".git");
    if BUSY.iter().any(|f| fs::symlink_metadata(dir.join(f)).is_ok()) {
        return Ok(None);
    }
    let Ok(head) = git.run(&["rev-parse", "-q", "--verify", "HEAD^{commit}"], "", &[]) else { return Ok(None) };
    let head = head.trim().to_owned();
    let zero = "0".repeat(40);
    let mut ours = BTreeMap::new();
    for (rel, Wrote { text, .. }) in &p {
        // Somebody else wrote over it, or staged or committed it meanwhile: not ours to commit any more.
        let now = if is_there(root, rel) { read(rel) } else { None };
        let Ok((index, was)) = entries(&git, rel) else { continue };
        if now != *text || index != was || text.as_deref().is_some_and(|t| special(&git, &nfc(rel), t, was.is_some())) {
            continue;
        }
        ours.insert(rel.as_str(), (text, index, was));
    }
    // A rename is both names or neither, or git would have the page twice or not at all.
    for (rel, from) in p.iter().filter_map(|(rel, w)| Some((rel.as_str(), w.from.as_deref()?))) {
        if !(ours.contains_key(rel) && ours.contains_key(from)) {
            ours.remove(rel);
            ours.remove(from);
        }
    }
    let (mut new, mut old) = (String::new(), String::new());
    // What is gone first: on a Mac a new name in another case would meet the old one.
    let mut ordered: Vec<_> = ours.into_iter().collect();
    ordered.sort_by_key(|(_, (text, ..))| text.is_some());
    for (rel, (text, index, was)) in ordered {
        let name = nfc(rel);
        let blob = match text {
            Some(t) => Some(git.run(&["hash-object", "-w", "--no-filters", "--stdin"], t, &[])?.trim().to_owned()),
            None => None,
        };
        if blob.as_deref() == was.as_ref().map(|(_, b)| b.as_str()) {
            continue;
        }
        let mode = was.as_ref().map_or("100644", |(m, _)| m.as_str());
        new += &blob.map_or_else(|| format!("0 {zero}\t{name}\0"), |b| format!("{mode} {b}\t{name}\0"));
        old += &index.map_or_else(|| format!("0 {zero}\t{name}\0"), |(m, b)| format!("{m} {b}\t{name}\0"));
    }
    let made = if new.is_empty() { None } else { Some(write_commit(own, &git, &head, &new, &old, message)?) };
    p.clear();
    set_pending(own, &p)?;
    Ok(made)
}

/// One commit on top of `head` with the `new` index lines, made through an index of its own.
fn write_commit(own: &Path, git: &Git, head: &str, new: &str, old: &str, message: &str) -> Result<String, String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let index: PathBuf = own.join(format!("index-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let at = index.to_string_lossy().into_owned();
    let tree = (|| {
        let mine = [("GIT_INDEX_FILE", at.as_str())];
        git.run(&["read-tree", head], "", &mine)?;
        git.run(&["update-index", "-z", "--index-info"], new, &mine)?;
        git.run(&["write-tree"], "", &mine)
    })();
    let _ = fs::remove_file(&index);
    let _ = fs::remove_file(format!("{at}.lock"));
    let tree = tree?.trim().to_owned();
    let (name, email) = git.identity();
    let id = [("GIT_AUTHOR_NAME", name.as_str()), ("GIT_AUTHOR_EMAIL", email.as_str()), ("GIT_COMMITTER_NAME", name.as_str()), ("GIT_COMMITTER_EMAIL", email.as_str())];
    let made = git.run(&["commit-tree", &tree, "-p", head, "-F", "-"], message, &id)?.trim().to_owned();
    // The user's index first: git refuses while they use it, and then nothing has happened yet.
    git.run(&["update-index", "-z", "--index-info"], new, &[])?;
    if let Err(e) = git.run(&["update-ref", "-m", "tastenote", "HEAD", &made, head], "", &[]) {
        git.run(&["update-index", "-z", "--index-info"], old, &[])?;
        return Err(e);
    }
    Ok(made)
}

#[derive(Serialize, Deserialize, Debug, PartialEq, Clone)]
pub struct Version {
    pub id: String,
    pub at: String,
    pub who: String,
    pub claude: bool,
    pub text: String,
    /// The page's path in that commit; it may have had another name.
    pub path: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PageHistory {
    /// False without a repository or without git.
    pub on: bool,
    /// The page has changes git does not know that Tastenote will not commit: they began elsewhere.
    pub left: bool,
    pub versions: Vec<Version>,
}

const FORMAT: &str = "%x1e%H%x1f%aI%x1f%an%x1f%ae%x1f%s%x1f";
const CLAUDE_EMAIL: &str = "claude@tastenote.local";

pub fn history(own: &Path, root: &Path, rel: &str, now: Option<&str>) -> PageHistory {
    let Some(git) = open(root) else { return PageHistory { on: false, left: false, versions: Vec::new() } };
    let left = now.is_some() && !mine(own, root, rel, now);
    let name = nfc(rel);
    let log = git.run(&["log", "-n", "200", "--follow", "-M", "--name-status", "-z", "--no-ext-diff", &format!("--format={FORMAT}"), "--", &name], "", &[]).unwrap_or_default();
    let mut versions = Vec::new();
    for record in log.split('\x1e').skip(1) {
        let f: Vec<&str> = record.splitn(6, '\x1f').collect();
        let [id, at, who, email, text, files] = f[..] else { continue };
        let words: Vec<&str> = files.split('\0').map(|w| w.trim_start_matches('\n')).filter(|w| !w.is_empty()).collect();
        // "M path", or "R100 old new". A commit that took the page away has nothing to show.
        let Some(path) = (if words.first().is_some_and(|s| s.starts_with('D')) { None } else { words.last() }) else { continue };
        versions.push(Version { id: id.into(), at: at.into(), who: who.into(), claude: email == CLAUDE_EMAIL, text: text.into(), path: (*path).into() });
    }
    PageHistory { on: true, left, versions }
}

/// A page's text in one commit.
pub fn show(root: &Path, id: &str, rel: &str) -> Result<String, String> {
    if id.len() != 40 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("bad revision: {id:?}"));
    }
    let git = open(root).ok_or("the wiki has no git repository")?;
    String::from_utf8(git.bytes(&["cat-file", "blob", &format!("{id}:{}", nfc(rel))], "", &[])?).map_err(|_| "not UTF-8 text".into())
}
