//! 보드의 기록: 레퍼런스 루트 안의 로컬 git 저장소. 푸시하지 않는다. 무엇을 남기고 뭐라고 부를지는
//! `src/store/history.ts`가 정하고, 여기는 정해진 git 명령만 돌린다(mcp/src/git.ts와 같은 규칙).
//! 사용자의 git 설정(훅, 서명, 전역·시스템 설정)은 쓰지 않고, 화면에서 임의의 git 명령을 돌릴 수 없다.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use icu_normalizer::ComposingNormalizerBorrowed;
use serde::Serialize;

use crate::lock;
use crate::store::{board_name_ok, root_path};

/// `/usr/bin/git`은 뺀다: 개발 도구가 없으면 설치 창을 띄운다.
const PLACES: [&str; 4] = [
    "/opt/homebrew/bin/git",
    "/usr/local/bin/git",
    "/Library/Developer/CommandLineTools/usr/bin/git",
    "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
];
const CONFIG: [&str; 8] = [
    "core.hooksPath=/dev/null",
    "core.excludesFile=/dev/null",
    "core.attributesFile=/dev/null",
    "core.quotePath=false",
    "core.precomposeUnicode=true",
    "core.autocrlf=false",
    "core.fsmonitor=false",
    "commit.gpgSign=false",
];
/// `src/store/history.ts`의 `IGNORE`, `LOG_FORMAT`, `USER_EMAIL`과 같다.
const IGNORE: &str = "*\n!*/\n!*.md\n!board.json\n.*\n!.gitignore\n";
const LOG_FORMAT: &str = "%x1e%H%x1f%aI%x1f%ae%x1f%s%x1f%(trailers:key=Tastenote-Board,valueonly,separator=)%x1f%(trailers:key=Tastenote-New,valueonly,separator=)%x1f%(trailers:key=Tastenote-Renamed-From,valueonly,separator=)";
const USER_EMAIL: &str = "you@tastenote.local";
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/// 커밋마다 따로 쓰는 index 파일의 앞 이름. 겹쳐 돌아도 서로의 것을 망치지 않는다.
const OWN_INDEX: &str = "tastenote-index";
/// git은 제 잠금을 잠깐만 쥔다. 이보다 오래된 것은 죽은 git이 남긴 것이다.
const LEFT: Duration = Duration::from_secs(3);
/// 보드 잠금보다 길다: 기록을 남기려는 쪽이 여기서 줄을 선다.
const WAIT: Duration = Duration::from_secs(60);

#[derive(Serialize, Debug, PartialEq)]
pub struct Staged {
    pub status: char,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct State {
    pub git: bool,
    pub on: bool,
    /// 사용자가 직접 만든 저장소가 있다: 건드리지 않는다.
    pub other: bool,
}

pub fn find_git() -> Option<PathBuf> {
    match std::env::var_os("TASTENOTE_GIT") {
        Some(p) => Some(PathBuf::from(p)).filter(|p| p.is_file()),
        None => PLACES.iter().map(PathBuf::from).find(|p| p.is_file()),
    }
}

pub(crate) fn nfc(s: &str) -> String {
    ComposingNormalizerBorrowed::new_nfc().normalize(s).into_owned()
}

/// `history.ts`의 `tracked`: 글과 배치만. 그림, 미리보기, 숨김 파일은 모두 뺀다.
fn tracked(path: &str) -> bool {
    if path == ".gitignore" {
        return true;
    }
    let name = path.rsplit('/').next().unwrap_or("");
    !path.split('/').any(|p| p.is_empty() || p.starts_with('.')) && (name == "board.json" || name.ends_with(".md"))
}

fn rev_ok(rev: &str) -> Result<(), String> {
    // 빈 값은 `stage`가 올려 둔 것.
    let ok = rev.is_empty() || rev == "HEAD" || (rev.len() == 40 && rev.bytes().all(|b| b.is_ascii_hexdigit()));
    ok.then_some(()).ok_or_else(|| format!("bad revision: {rev:?}"))
}

/// `GIT_*`가 없는 환경: git을 다른 곳으로 돌리는 것이 따라오지 않는다.
fn git_command(bin: &Path) -> Command {
    let mut c = Command::new(bin);
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().starts_with("GIT_") {
            c.env_remove(k);
        }
    }
    c
}

fn output(c: Command, input: &str) -> Result<String, String> {
    Ok(String::from_utf8_lossy(&output_bytes(c, input)?).into_owned())
}

/// `cat-file --batch`의 출력: 객체마다 "<id> blob <size>\n<bytes>\n", 물은 순서대로.
fn blobs(out: &[u8]) -> Vec<String> {
    let mut texts = Vec::new();
    let mut at = 0;
    while let Some(end) = out[at..].iter().position(|&b| b == b'\n').map(|n| at + n) {
        let size: usize = String::from_utf8_lossy(&out[at..end]).split(' ').nth(2).and_then(|s| s.parse().ok()).unwrap_or(0);
        let from = end + 1;
        let to = (from + size).min(out.len());
        texts.push(String::from_utf8_lossy(&out[from..to]).into_owned());
        at = (to + 1).min(out.len());
    }
    texts
}

fn output_bytes(mut c: Command, input: &str) -> Result<Vec<u8>, String> {
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().ok_or("no stdin")?;
    let input = input.to_owned();
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let _ = writer.join();
    if !out.status.success() {
        return Err(format!("git: {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(out.stdout)
}

/// 루트의 저장소와 그것을 다루는 git.
pub struct Git {
    bin: PathBuf,
    root: PathBuf,
}

impl Git {
    /// The repository in `root`, whoever it belongs to. For the wiki (wiki_git.rs); boards go through `open_in`.
    pub(crate) fn at(bin: PathBuf, root: &Path) -> Git {
        Git { bin, root: root.to_path_buf() }
    }

    /// The name and address the user's own commits carry. Read only.
    pub(crate) fn identity(&self) -> (String, String) {
        let mut c = git_command(&self.bin);
        c.args(["config", "--global", "--get", "user.email"]);
        let email = output(c, "").unwrap_or_default().trim().to_owned();
        (self.user_name(), if email.is_empty() { USER_EMAIL.into() } else { email })
    }

    pub(crate) fn run(&self, args: &[&str], input: &str, env: &[(&str, &str)]) -> Result<String, String> {
        Ok(String::from_utf8_lossy(&self.bytes(args, input, env)?).into_owned())
    }

    pub(crate) fn bytes(&self, args: &[&str], input: &str, env: &[(&str, &str)]) -> Result<Vec<u8>, String> {
        let mut c = git_command(&self.bin);
        c.env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null").envs(env.iter().copied());
        c.arg(format!("--git-dir={}", self.root.join(".git").display()));
        c.arg(format!("--work-tree={}", self.root.display()));
        for k in CONFIG {
            c.args(["-c", k]);
        }
        c.arg("--literal-pathspecs").args(args);
        output_bytes(c, input)
    }

    fn list0(&self, args: &[&str]) -> Result<Vec<String>, String> {
        Ok(self.run(args, "", &[])?.split('\0').filter(|s| !s.is_empty()).map(str::to_owned).collect())
    }

    /// 경로는 개수가 얼마든 stdin으로 넘긴다.
    fn with_paths(&self, args: &[&str], paths: &[String], env: &[(&str, &str)]) -> Result<String, String> {
        let all = [args, &["--pathspec-from-file=-", "--pathspec-file-nul"]].concat();
        self.run(&all, &paths.join("\0"), env)
    }

    /// 대소문자만 바꾼 폴더는 Mac의 git에게 그대로로 보이므로 옛 항목을 먼저 뺀다.
    fn drop_old_case(&self) -> Result<(), String> {
        let here: Vec<String> = fs::read_dir(&self.root).map_err(|e| e.to_string())?.flatten().map(|e| nfc(&e.file_name().to_string_lossy())).collect();
        let exact: HashSet<&str> = here.iter().map(String::as_str).collect();
        let folded: HashSet<String> = here.iter().map(|n| n.to_lowercase()).collect();
        let indexed: BTreeSet<String> = self.list0(&["ls-files", "-z"])?.iter().filter_map(|p| p.split_once('/').map(|(d, _)| d.to_owned())).collect();
        for dir in indexed {
            if !exact.contains(nfc(&dir).as_str()) && folded.contains(&nfc(&dir).to_lowercase()) {
                self.run(&["rm", "--cached", "-r", "-q", "--", &dir], "", &[])?;
            }
        }
        Ok(())
    }

    /// 읽을 수 없는 파일은 빠질 뿐, 다른 파일까지 막지 않는다.
    fn add(&self, paths: &[String]) -> Result<(), String> {
        let Err(e) = self.with_paths(&["add", "-A", "-f"], paths, &[]) else { return Ok(()) };
        let readable: Vec<String> = paths
            .iter()
            .filter(|p| !fs::File::open(self.root.join(p)).is_err_and(|e| e.kind() != std::io::ErrorKind::NotFound))
            .cloned()
            .collect();
        if readable.len() == paths.len() {
            return Err(e);
        }
        eprintln!("history: {} file(s) could not be read and stay out", paths.len() - readable.len());
        if !readable.is_empty() {
            self.with_paths(&["add", "-A", "-f"], &readable, &[])?;
        }
        Ok(())
    }

    pub fn stage(&self) -> Result<Vec<Staged>, String> {
        self.drop_old_case()?;
        // ignore 규칙 없이 본다: 규칙은 .gitignore에 지금 무엇이 있든 `tracked`다.
        let mut paths = self.list0(&["ls-files", "-z", "--others", "--modified", "--deleted"])?;
        paths.retain(|p| tracked(p));
        paths.sort();
        paths.dedup();
        if !paths.is_empty() {
            self.add(&paths)?;
        }
        let mut words = self.list0(&["diff", "--cached", "--name-status", "--no-ext-diff", "-M", "-z"])?.into_iter();
        let mut out = Vec::new();
        while let Some(code) = words.next() {
            let mut status = code.chars().next().unwrap_or('M');
            let from = if status == 'R' { words.next() } else { None };
            let Some(path) = words.next() else { break };
            if !matches!(status, 'A' | 'D' | 'R') {
                status = 'M';
            }
            if tracked(&path) {
                out.push(Staged { status, path, from });
            }
        }
        Ok(out)
    }

    pub fn show(&self, rev: &str, path: &str) -> Result<Option<String>, String> {
        rev_ok(rev)?;
        if !tracked(path) {
            return Err(format!("not part of the history: {path:?}"));
        }
        Ok(self.run(&["cat-file", "blob", &format!("{rev}:{path}")], "", &[]).ok())
    }

    /// `rev`의 보드 폴더에 있는 파일들: 이름과 글.
    pub fn files(&self, rev: &str, dir: &str) -> Result<Vec<(String, String)>, String> {
        rev_ok(rev)?;
        board_name_ok(dir)?;
        // 파일마다 "<mode> blob <id>\t<path>".
        let list: Vec<(String, String)> = self
            .list0(&["ls-tree", "-z", rev, "--", &format!("{dir}/")])?
            .iter()
            .filter_map(|l| {
                let (head, path) = l.split_once('\t')?;
                let mut head = head.split(' ');
                (head.nth(1) == Some("blob") && tracked(path)).then(|| Some((head.next()?.to_owned(), path.rsplit('/').next()?.to_owned())))?
            })
            .collect();
        if list.is_empty() {
            return Ok(Vec::new());
        }
        let ids: String = list.iter().map(|(id, _)| format!("{id}\n")).collect();
        let out = self.bytes(&["cat-file", "--batch"], &ids, &[])?;
        Ok(list.into_iter().map(|(_, name)| name).zip(blobs(&out)).collect())
    }

    /// 사용자의 커밋: 이 경로들을 `stage`가 남긴 그대로(없어진 것은 지운 것으로) 남긴다. 앱은 Claude의
    /// 이름으로 남기지 않는다. 달라진 것이 없으면 `None`.
    pub fn commit(&self, paths: &[String], message: &str) -> Result<Option<String>, String> {
        // 따로 둔 index를 쓴다: `git commit -- <경로>`는 폴더를 다시 읽어서, Mac에서는 대소문자만
        // 바꾼 폴더가 옛 이름으로 되살아난다.
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let name = format!("{OWN_INDEX}-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        let git = self.root.join(".git");
        let done = self.commit_through(&git.join(&name).to_string_lossy(), paths, message);
        let _ = fs::remove_file(git.join(&name));
        let _ = fs::remove_file(git.join(format!("{name}.lock")));
        done
    }

    fn commit_through(&self, index: &str, paths: &[String], message: &str) -> Result<Option<String>, String> {
        let own = [("GIT_INDEX_FILE", index)];
        let staged: HashMap<String, String> = self.list0(&["ls-files", "-s", "-z"])?.into_iter().filter_map(|line| line.split_once('\t').map(|(_, p)| nfc(p)).map(|p| (p, line))).collect();
        let head = self.run(&["rev-parse", "-q", "--verify", "HEAD"], "", &[]).unwrap_or_default().trim().to_owned();
        if !head.is_empty() {
            self.run(&["read-tree", &head], "", &own)?;
        }
        let (there, gone): (Vec<&String>, Vec<&String>) = paths.iter().filter(|p| tracked(p)).partition(|p| staged.contains_key(&nfc(p)));
        // 없어진 것을 먼저: 새 이름이 옛 이름과 만나지 않는다.
        let zero = "0".repeat(40);
        let mut lines: String = gone.iter().map(|p| format!("0 {zero}\t{p}\0")).collect();
        for p in there {
            lines += &staged[&nfc(p)];
            lines.push('\0');
        }
        self.run(&["update-index", "-z", "--index-info"], &lines, &own)?;
        let tree = self.run(&["write-tree"], "", &own)?.trim().to_owned();
        let was = if head.is_empty() { EMPTY_TREE.to_owned() } else { self.run(&["rev-parse", &format!("{head}^{{tree}}")], "", &[])?.trim().to_owned() };
        if tree == was {
            return Ok(None);
        }
        let name = self.user_name();
        let id = [("GIT_AUTHOR_NAME", name.as_str()), ("GIT_AUTHOR_EMAIL", USER_EMAIL), ("GIT_COMMITTER_NAME", name.as_str()), ("GIT_COMMITTER_EMAIL", USER_EMAIL)];
        let mut args = vec!["commit-tree", tree.as_str(), "-F", "-"];
        if !head.is_empty() {
            args.extend(["-p", head.as_str()]);
        }
        let made = self.run(&args, message, &id)?.trim().to_owned();
        let mut update = vec!["update-ref", "HEAD", made.as_str()];
        if !head.is_empty() {
            update.push(&head);
        }
        self.run(&update, "", &[])?;
        Ok(Some(made))
    }

    /// Mac의 git 이름, 없으면 계정 이름. 사용자의 설정을 읽기만 한다.
    fn user_name(&self) -> String {
        let mut c = git_command(&self.bin);
        c.args(["config", "--global", "--get", "user.name"]);
        let name = output(c, "").unwrap_or_default().trim().to_owned();
        if !name.is_empty() {
            return name;
        }
        std::env::var("USER").unwrap_or_else(|_| "You".into())
    }

    pub fn log(&self) -> String {
        self.run(&["log", &format!("--format={LOG_FORMAT}")], "", &[]).unwrap_or_default()
    }

    /// 죽은 git이 남긴 것을 치워 다음 커밋이 되게 한다. 쓰는 중일 수 있는 잠금(사용자가 직접 돌린 git)은 기다린다.
    fn clear_leftovers(&self) {
        let git = self.root.join(".git");
        let names = |dir: &Path| -> Vec<String> { fs::read_dir(dir).map(|it| it.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default() };
        // 우리 index는 기록 잠금 안에서만 생기고, 그 잠금은 지금 우리가 쥐고 있다.
        for f in names(&git).iter().filter(|f| f.starts_with(OWN_INDEX)) {
            let _ = fs::remove_file(git.join(f));
        }
        loop {
            let mut locks: Vec<PathBuf> = ["index.lock", "HEAD.lock", "packed-refs.lock"].iter().map(|f| git.join(f)).collect();
            let heads = git.join("refs/heads");
            locks.extend(names(&heads).iter().filter(|f| f.ends_with(".lock")).map(|f| heads.join(f)));
            let mut held = false;
            for path in locks {
                let Ok(made) = fs::metadata(&path).and_then(|m| m.modified()) else { continue };
                let age = SystemTime::now().duration_since(made).unwrap_or(LEFT * 2);
                if age > LEFT {
                    let _ = fs::remove_file(&path);
                } else {
                    held = true;
                }
            }
            if !held {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

fn is_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

/// `root`의 기록. git이 없거나 Tastenote가 맡은 저장소가 없으면 `None`.
pub fn open_in(bin: Option<PathBuf>, root: &Path) -> Option<Git> {
    let bin = bin?;
    let dir = root.join(".git");
    // 진짜 폴더만: ".git" 파일이나 링크는 어디든 가리킬 수 있다.
    if !is_dir(&dir) {
        return None;
    }
    let mut c = git_command(&bin);
    c.args(["config", "--file"]).arg(dir.join("config")).args(["--get", "tastenote.history"]);
    (output(c, "").ok()?.trim() == "true").then(|| Git { bin, root: root.to_path_buf() })
}

/// 루트에 Tastenote의 것이 아닌 저장소가 있는지.
fn other_in(bin: Option<PathBuf>, root: &Path) -> bool {
    fs::symlink_metadata(root.join(".git")).is_ok() && open_in(bin, root).is_none()
}

/// 기록을 켠다: 저장소, 표시, ignore 규칙.
pub fn start_in(bin: Option<PathBuf>, root: &Path) -> Result<(), String> {
    let bin = bin.ok_or("git was not found")?;
    let shut = |c: &mut Command| {
        c.env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null");
    };
    let dir = root.join(".git");
    if other_in(Some(bin.clone()), root) {
        return Err("there is already a git repository here that is not Tastenote's".into());
    }
    if fs::symlink_metadata(&dir).is_err() {
        let mut c = git_command(&bin);
        shut(&mut c);
        c.args(["init", "-q", "--template=", "--initial-branch=main"]).arg(root);
        output(c, "")?;
    }
    let mut c = git_command(&bin);
    shut(&mut c);
    c.args(["config", "--file"]).arg(dir.join("config")).args(["tastenote.history", "true"]);
    output(c, "")?;
    match fs::OpenOptions::new().write(true).create_new(true).open(root.join(".gitignore")) {
        Ok(mut f) => f.write_all(IGNORE.as_bytes()).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn open() -> Result<Git, String> {
    open_in(find_git(), &root_path()?).ok_or_else(|| "history is off".into())
}

/// 화면이 쥔 기록 잠금. 화면이 죽어도 10초 뒤에는 버려진 잠금이 된다.
#[derive(Default)]
pub struct Locks {
    held: Mutex<HashMap<u64, lock::Held>>,
    next: AtomicU64,
}

#[tauri::command(async)]
pub fn history_state() -> Result<State, String> {
    let (bin, root) = (find_git(), root_path()?);
    Ok(State { git: bin.is_some(), on: open_in(bin.clone(), &root).is_some(), other: other_in(bin, &root) })
}

#[tauri::command(async)]
pub fn history_start() -> Result<(), String> {
    start_in(find_git(), &root_path()?)
}

#[tauri::command(async)]
pub fn history_stage() -> Result<Vec<Staged>, String> {
    open()?.stage()
}

#[tauri::command(async)]
pub fn history_show(rev: String, path: String) -> Result<Option<String>, String> {
    open()?.show(&rev, &path)
}

#[tauri::command(async)]
pub fn history_files(rev: String, dir: String) -> Result<Vec<(String, String)>, String> {
    open()?.files(&rev, &dir)
}

#[tauri::command(async)]
pub fn history_commit(paths: Vec<String>, message: String) -> Result<Option<String>, String> {
    open()?.commit(&paths, &message)
}

#[tauri::command(async)]
pub fn history_log() -> Result<String, String> {
    Ok(open()?.log())
}

#[tauri::command(async)]
pub fn history_lock(locks: tauri::State<'_, Locks>) -> Result<u64, String> {
    let git = open()?;
    let held = lock::acquire_long(&git.root.join(".git"), WAIT)?;
    git.clear_leftovers();
    let token = locks.next.fetch_add(1, Ordering::Relaxed);
    locks.held.lock().map_err(|e| e.to_string())?.insert(token, held);
    Ok(token)
}

#[tauri::command(async)]
pub fn history_unlock(locks: tauri::State<'_, Locks>, token: u64) -> Result<(), String> {
    locks.held.lock().map_err(|e| e.to_string())?.remove(&token);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-history-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn put(root: &Path, rel: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, rel).unwrap();
    }

    fn started(tag: &str) -> (PathBuf, Git) {
        let root = temp(tag);
        start_in(find_git(), &root).unwrap();
        let git = open_in(find_git(), &root).unwrap();
        (root, git)
    }

    fn commit_all(git: &Git) -> Option<String> {
        let paths: Vec<String> = git.stage().unwrap().into_iter().flat_map(|s| s.from.into_iter().chain([s.path])).collect();
        git.commit(&paths, "m").unwrap()
    }

    fn files(git: &Git) -> Vec<String> {
        git.list0(&["ls-files", "-z"]).unwrap()
    }

    #[test]
    fn only_words_and_layouts_are_committed() {
        let (root, git) = started("only");
        for f in ["보드/board.json", "보드/영상.mp4", "보드/영상.mp4.md", "보드/.thumbs/x.png", "보드/.changes/a.json", "보드/board.json.x.bak", ".new-1/board.json"] {
            put(&root, f);
        }
        assert!(commit_all(&git).is_some());
        assert_eq!(files(&git), [".gitignore", "보드/board.json", "보드/영상.mp4.md"]);
        assert!(commit_all(&git).is_none());
        let now = git.files("HEAD", "보드").unwrap();
        assert_eq!(now.len(), 2);
        assert_eq!(now[0], ("board.json".to_owned(), "보드/board.json".to_owned()));
        assert_eq!(git.show("HEAD", "보드/board.json").unwrap().as_deref(), Some("보드/board.json"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn hooks_do_not_run() {
        let (root, git) = started("hooks");
        let mark = root.join(".git/ran");
        let hook = root.join(".git/hooks/pre-commit");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\nexit 1\n", mark.display())).unwrap();
        fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        put(&root, "A/x.md");
        assert!(commit_all(&git).is_some());
        assert!(!mark.exists());
        assert!(git.log().contains(USER_EMAIL));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_folder_renamed_in_case_only_is_seen() {
        let (root, git) = started("case");
        put(&root, "refs/board.json");
        commit_all(&git).unwrap();
        fs::rename(root.join("refs"), root.join("Refs")).unwrap();
        assert_eq!(git.stage().unwrap(), [Staged { status: 'R', path: "Refs/board.json".into(), from: Some("refs/board.json".into()) }]);
        commit_all(&git).unwrap();
        assert_eq!(files(&git), [".gitignore", "Refs/board.json"]);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn bad_revisions_and_paths_are_refused() {
        let (root, git) = started("bad");
        assert!(git.show("--help", "a.md").is_err());
        assert!(git.show("HEAD~1", "a.md").is_err());
        assert!(git.show("HEAD", "../a.md").is_err());
        assert!(git.show("HEAD", "a/.changes/x.md").is_err());
        assert!(git.files("HEAD", "..").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    /// scripts/stress-history.mjs가 MCP 서버와 같이 돌린다: `STRESS_ROOT`의 `R/n.md`를 60번 고치고 그때마다 커밋한다.
    #[test]
    #[ignore]
    fn history_contender() {
        let root = PathBuf::from(std::env::var("STRESS_ROOT").unwrap());
        let git = open_in(find_git(), &root).unwrap();
        for i in 0..60 {
            let held = lock::acquire(&root.join(".git"), WAIT).unwrap();
            git.clear_leftovers();
            fs::write(root.join("R/n.md"), i.to_string()).unwrap();
            let paths: Vec<String> = git.stage().unwrap().into_iter().map(|s| s.path).filter(|p| p.starts_with("R/")).collect();
            assert!(git.commit(&paths, &format!("rust {i}")).unwrap().is_some());
            drop(held);
            // 서버도 차례를 얻어 둘이 번갈아 쓰게 한다.
            std::thread::sleep(Duration::from_millis(40));
        }
    }

    #[test]
    fn off_without_git_or_the_mark() {
        let root = temp("off");
        assert!(start_in(None, &root).is_err());
        assert!(open_in(find_git(), &root).is_none());
        let mut c = git_command(&find_git().unwrap());
        c.args(["init", "-q"]).arg(&root);
        output(c, "").unwrap();
        assert!(open_in(find_git(), &root).is_none());
        // 사용자가 만든 저장소는 켜기를 눌러도 맡지 않는다.
        assert!(other_in(find_git(), &root));
        assert!(start_in(find_git(), &root).is_err());
        assert!(open_in(find_git(), &root).is_none());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn commits_work_after_a_git_was_killed() {
        let (root, git) = started("killed");
        for f in ["index.lock", "HEAD.lock", "refs/heads/main.lock", "tastenote-index-1-0.lock"] {
            fs::write(root.join(".git").join(f), "").unwrap();
        }
        put(&root, "A/x.md");
        git.clear_leftovers();
        assert!(commit_all(&git).is_some());
        assert!(!root.join(".git/HEAD.lock").exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
