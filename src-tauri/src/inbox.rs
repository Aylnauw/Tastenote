//! iCloud 받은 함(`Tastenote Inbox`)의 항목을 읽고 보드 폴더로 옮긴다.
//! 받은 함 파일은 옮기기만 한다(덮어쓰지 않는다). 옮기다 실패하면 받은 함을 처음 그대로 둔다.

use crate::ingest::{board_dir, exists, io, place, ql_png, rename_excl, tmp_name, unique_name};
use crate::store::root_path;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxEntry {
    /// 미디어 파일 이름. 링크면 md 이름.
    pub id: String,
    pub name: String,
    /// Video | Image | Audio | PSD | AI | Link
    pub kind: String,
    pub md: Option<String>,
    /// References 기준 상대 경로 `.inbox-thumbs/<id>.png`.
    pub thumb: Option<String>,
    pub mtime_ms: f64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Taken {
    /// 보드 폴더 안의 최종 이름(링크면 md 이름).
    pub file: String,
    /// 짝 md의 최종 이름(`<file>.md`).
    pub md: Option<String>,
    pub size: u64,
}

/// 받은 함 미리보기 폴더(References 바로 아래, 점 폴더라 보드로 보이지 않는다).
pub const THUMBS: &str = ".inbox-thumbs";
const INBOX_NAME: &str = "Tastenote Inbox";
const PREVIEW_PX: u32 = 256;

/// `TASTENOTE_INBOX`가 있으면 그 경로(만들지 않는다). 없으면 iCloud Drive가 있을 때만 `Tastenote Inbox`를 만든다.
pub fn inbox_dir() -> Result<PathBuf, String> {
    if let Some(p) = std::env::var_os("TASTENOTE_INBOX").filter(|p| !p.is_empty()) {
        return Ok(PathBuf::from(p));
    }
    let drive = PathBuf::from(std::env::var_os("HOME").ok_or("HOME is not set")?)
        .join("Library")
        .join("Mobile Documents")
        .join("com~apple~CloudDocs");
    if !drive.is_dir() {
        return Err("no iCloud Drive".into());
    }
    let dir = drive.join(INBOX_NAME);
    io(fs::create_dir_all(&dir))?;
    Ok(dir)
}

/// 넣을 수 있는 미디어 kind. md와 그 밖의 형식은 `None`(TS `kindOf`와 같다).
fn kind_of(file: &str) -> Option<&'static str> {
    let (stem, ext) = file.rsplit_once('.')?;
    if stem.is_empty() {
        return None;
    }
    match ext.to_ascii_lowercase().as_str() {
        "mp4" | "mov" | "m4v" | "webm" | "mkv" | "avi" => Some("Video"),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "tif" | "tiff" => Some("Image"),
        "mp3" | "m4a" | "wav" | "aac" | "aiff" | "aif" | "flac" | "opus" | "ogg" => Some("Audio"),
        "psd" => Some("PSD"),
        "ai" => Some("AI"),
        _ => None,
    }
}

fn is_md(file: &str) -> bool {
    matches!(file.rsplit_once('.'), Some((stem, ext)) if !stem.is_empty() && ext.eq_ignore_ascii_case("md"))
}

fn stem(file: &str) -> &str {
    file.rsplit_once('.').map_or(file, |(s, _)| s)
}

/// iCloud에만 있는 파일의 자리표시 `.<이름>.icloud`.
fn is_placeholder(file: &str) -> bool {
    file.starts_with('.') && file.ends_with(".icloud") && file.len() > ".icloud".len() + 1
}

/// 자리표시 `.<이름>.icloud`의 원본 이름 `<이름>`.
fn placeholder_target(file: &str) -> &str {
    &file[1..file.len() - ".icloud".len()]
}

/// macOS 14부터 iCloud Drive는 내려받지 않은 파일을 제 이름 그대로 두고 `SF_DATALESS` 플래그만 단다.
const SF_DATALESS: u32 = 0x4000_0000;

fn flags_dataless(flags: u32) -> bool {
    flags & SF_DATALESS != 0
}

/// 내용이 아직 iCloud에만 있는 파일인가(읽으면 내려받느라 멈춘다).
#[cfg(target_os = "macos")]
fn is_dataless(meta: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    flags_dataless(meta.st_flags())
}

#[cfg(not(target_os = "macos"))]
fn is_dataless(_meta: &fs::Metadata) -> bool {
    false
}

/// iCloud에 `real`(원본 경로)을 내려받도록 요청한다. 결과는 기다리지 않는다(다음 목록에서 보인다).
#[cfg(target_os = "macos")]
fn request_download(real: &Path) {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&real.to_string_lossy()));
    if let Err(e) = NSFileManager::defaultManager().startDownloadingUbiquitousItemAtURL_error(&url) {
        eprintln!("could not request iCloud download of {}: {e:?}", real.display());
    }
}

#[cfg(not(target_os = "macos"))]
fn request_download(_real: &Path) {}

fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

/// 미리보기를 만드는 함수(실제로는 `ql_png`). 테스트는 Quick Look 없이 바꿔 끼운다.
type Maker = fn(&Path, u32, &Path) -> bool;

/// 만들지 못한 원본(경로 → 그때 mtime). 같은 파일로 Quick Look을 되풀이하지 않는다.
static FAILED: Mutex<Option<HashMap<PathBuf, SystemTime>>> = Mutex::new(None);
/// 지금 만들고 있는 원본.
static PENDING: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
/// Quick Look은 한 번에 하나만 돌린다.
static QL_TURN: Mutex<()> = Mutex::new(());

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// `dest`가 원본보다 새로우면 `true`. 없거나 오래됐으면 뒤에서 만들기 시작하고(목록을 막지 않게),
/// 지금 있는 것(오래된 미리보기라도)이 있으면 `true`. Quick Look은 망가진 파일에서 10초 제한까지 멈춘다.
fn preview(src: &Path, src_meta: &fs::Metadata, dest: &Path, make: Maker) -> bool {
    let src_time = src_meta.modified().ok();
    let dest_time = fs::metadata(dest).ok().and_then(|m| m.modified().ok());
    if let (Some(d), Some(s)) = (dest_time, src_time)
        && d >= s
    {
        return true;
    }
    let key = src.to_path_buf();
    {
        let mut failed = lock(&FAILED);
        if src_time.is_some() && failed.get_or_insert_with(HashMap::new).get(&key) == src_time.as_ref() {
            return dest_time.is_some();
        }
        if !lock(&PENDING).get_or_insert_with(HashSet::new).insert(key.clone()) {
            return dest_time.is_some();
        }
    }
    let dest_owned = dest.to_path_buf();
    std::thread::spawn(move || {
        let dataless = |p: &Path| fs::metadata(p).is_ok_and(|m| is_dataless(&m));
        let ok = {
            let _turn = lock(&QL_TURN);
            preview_if_local(&key, &dataless, &dest_owned, make)
        };
        if let (Some(false), Some(t)) = (ok, src_time) {
            lock(&FAILED).get_or_insert_with(HashMap::new).insert(key.clone(), t);
        }
        lock(&PENDING).get_or_insert_with(HashSet::new).remove(&key);
    });
    dest_time.is_some()
}

/// 원본이 그새 dataless가 됐으면 Quick Look을 돌리지 않고 `None`(실패로 기록하지 않는다).
fn preview_if_local(src: &Path, dataless: &dyn Fn(&Path) -> bool, dest: &Path, make: Maker) -> Option<bool> {
    if dataless(src) {
        return None;
    }
    Some(make(src, PREVIEW_PX, dest))
}

struct Item {
    id: String,
    kind: &'static str,
    md: Option<String>,
    mtime_ms: f64,
    meta: fs::Metadata,
}

/// 받은 함을 읽어 항목으로 묶는다(오래된 것부터). 미디어와 stem이 같은 md는 그 미디어의 짝(`<원본 이름>.md`가 먼저),
/// 짝 없는 md는 링크. 점 파일·폴더·그 밖의 형식은 뺀다. 아직 내려받지 않은 미디어(`.icloud` 자리표시와
/// dataless 파일)는 내려받기를 요청하고 빼며, 그 짝이 될 md도 링크로 내놓지 않는다(내려받으면 함께 보인다).
fn scan(inbox: &Path) -> Result<Vec<Item>, String> {
    scan_with(inbox, &|_, meta| is_dataless(meta))
}

type Dataless<'a> = &'a dyn Fn(&Path, &fs::Metadata) -> bool;

fn scan_with(inbox: &Path, dataless: Dataless) -> Result<Vec<Item>, String> {
    let entries = match fs::read_dir(inbox) {
        Ok(it) => it,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut media = Vec::new();
    let mut mds: HashMap<String, fs::Metadata> = HashMap::new();
    // 아직 오는 중인 미디어 이름.
    let mut coming: Vec<String> = Vec::new();
    for e in entries.flatten() {
        let Ok(name) = e.file_name().into_string() else { continue };
        if is_placeholder(&name) {
            let real = placeholder_target(&name);
            request_download(&e.path().with_file_name(real));
            coming.push(real.to_string());
            continue;
        }
        if name.starts_with('.') {
            continue;
        }
        let Ok(meta) = fs::metadata(e.path()) else { continue };
        if !meta.is_file() {
            continue;
        }
        if dataless(&e.path(), &meta) {
            request_download(&e.path());
            coming.push(name);
            continue;
        }
        if is_md(&name) {
            mds.insert(name, meta);
        } else if let Some(kind) = kind_of(&name) {
            media.push((name, kind, meta));
        }
    }
    media.sort_by(|a, b| a.0.cmp(&b.0));
    let mut out = Vec::new();
    for (id, kind, meta) in media {
        let md = [format!("{id}.md"), format!("{}.md", stem(&id))].into_iter().find(|m| mds.contains_key(m));
        if let Some(m) = &md {
            mds.remove(m);
        }
        out.push(Item { mtime_ms: mtime_ms(&meta), id, kind, md, meta });
    }
    for name in coming.iter().filter(|n| kind_of(n).is_some()) {
        mds.remove(&format!("{name}.md"));
        mds.remove(&format!("{}.md", stem(name)));
    }
    for (id, meta) in mds {
        out.push(Item { mtime_ms: mtime_ms(&meta), id, kind: "Link", md: None, meta });
    }
    out.sort_by(|a, b| a.mtime_ms.total_cmp(&b.mtime_ms).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

/// 받은 함 항목 목록(오래된 것부터). 미디어는 `thumbs`(= `<References>/.inbox-thumbs`)에 256px 미리보기를
/// 뒤에서 만든다(다 만들어지면 다음 목록부터 `thumb`이 보인다).
pub fn list_in(inbox: &Path, thumbs: &Path) -> Result<Vec<InboxEntry>, String> {
    list_with(inbox, thumbs, ql_png)
}

fn list_with(inbox: &Path, thumbs: &Path, make: Maker) -> Result<Vec<InboxEntry>, String> {
    let items = scan(inbox)?;
    let mut out = Vec::with_capacity(items.len());
    for it in items {
        // Quick Look has no picture of a sound: its icon stands for it.
        let (name, thumb) = if it.kind == "Audio" {
            (it.id.clone(), None)
        } else if it.kind == "Link" {
            let text = fs::read(inbox.join(&it.id)).ok().and_then(|b| String::from_utf8(b).ok());
            (text.as_deref().and_then(source_of).unwrap_or_else(|| it.id.clone()), None)
        } else {
            let file = format!("{}.png", it.id);
            let ok = preview(&inbox.join(&it.id), &it.meta, &thumbs.join(&file), make);
            (it.id.clone(), ok.then(|| format!("{THUMBS}/{file}")))
        };
        out.push(InboxEntry { id: it.id, name, kind: it.kind.into(), md: it.md, thumb, mtime_ms: it.mtime_ms });
    }
    Ok(out)
}

/// 맨 앞 `---` 블록의 범위: (여는 줄 끝, 닫는 줄 시작, 줄바꿈). 없으면 `None`. TS `parseMd`의 FRONT_RE와 같은 규칙.
fn front_block(text: &str) -> Option<(usize, usize, &'static str)> {
    let first_end = text.find('\n')?;
    let first = text[..first_end].strip_suffix('\r').unwrap_or(&text[..first_end]);
    if first.trim_end_matches([' ', '\t']) != "---" {
        return None;
    }
    let nl = if text[..first_end].ends_with('\r') { "\r\n" } else { "\n" };
    let open_end = first_end + 1;
    let mut pos = open_end;
    while pos <= text.len() {
        let end = text[pos..].find('\n').map_or(text.len(), |i| pos + i);
        let line = text[pos..end].strip_suffix('\r').unwrap_or(&text[pos..end]);
        if line.trim_end_matches([' ', '\t']) == "---" {
            return Some((open_end, pos, nl));
        }
        if end == text.len() {
            break;
        }
        pos = end + 1;
    }
    None
}

/// 들여 쓰지 않은 `key:` 줄이 블록에 있는가.
fn has_key(block: &str, key: &str) -> bool {
    block.lines().any(|l| l.strip_prefix(key).is_some_and(|r| r.trim_start_matches([' ', '\t']).starts_with(':')))
}

/// 맨 앞 frontmatter에 `kind`·`added`가 없을 때만 여는 줄 바로 아래에 한 줄씩 더한다. 다른 줄은 그대로 둔다.
/// frontmatter가 없으면 맨 위에 블록을 만든다.
fn fill_front(text: &str, kind: &str, today: &str) -> String {
    let q = |v: &str| serde_json::to_string(v).unwrap_or_default();
    let bom = if text.starts_with('\u{feff}') { "\u{feff}" } else { "" };
    let src = &text[bom.len()..];
    match front_block(src) {
        Some((open_end, close_start, nl)) => {
            let block = &src[open_end..close_start];
            let mut add = String::new();
            if !has_key(block, "kind") {
                add += &format!("kind: {}{nl}", q(kind));
            }
            if !has_key(block, "added") {
                add += &format!("added: {}{nl}", q(today));
            }
            format!("{bom}{}{add}{}", &src[..open_end], &src[open_end..])
        }
        None => {
            // 첫 줄이 CRLF로 끝나면 새 블록도 CRLF로 쓴다.
            let nl = match src.find('\n') {
                Some(i) if src[..i].ends_with('\r') => "\r\n",
                _ => "\n",
            };
            format!("{bom}---{nl}kind: {}{nl}added: {}{nl}---{nl}{src}", q(kind), q(today))
        }
    }
}

/// frontmatter의 `source:` 한 줄 값(JSON, 작은따옴표, 맨 글자). 블록 스칼라나 빈 값은 `None`.
fn source_of(text: &str) -> Option<String> {
    let src = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (open_end, close_start, _) = front_block(src)?;
    for line in src[open_end..close_start].lines() {
        let Some(rest) = line.strip_prefix("source") else { continue };
        let Some(v) = rest.trim_start_matches([' ', '\t']).strip_prefix(':') else { continue };
        let v = v.trim();
        let val = if v.starts_with('"') {
            serde_json::from_str::<String>(v).ok()?
        } else if let Some(inner) = v.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
            inner.replace("''", "'")
        } else if v.starts_with(['|', '>']) {
            return None;
        } else {
            v.to_string()
        };
        return (!val.trim().is_empty()).then_some(val);
    }
    None
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// http(s) 등 `scheme://` 주소의 (호스트, 경로, 쿼리). 주소가 아니면 `None`.
fn split_url(url: &str) -> Option<(String, &str, &str)> {
    let (scheme, rest) = url.split_once("://")?;
    let mut ch = scheme.chars();
    if !ch.next()?.is_ascii_alphabetic() || !ch.all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)) {
        return None;
    }
    let rest = rest.split('#').next().unwrap_or("");
    let auth_end = rest.find(['/', '?']).unwrap_or(rest.len());
    let auth = &rest[..auth_end];
    let host = auth.rsplit_once('@').map_or(auth, |(_, h)| h);
    let host = match host.rsplit_once(':') {
        Some((h, port)) if !h.starts_with('[') || h.ends_with(']') => {
            if port.chars().all(|c| c.is_ascii_digit()) { h } else { host }
        }
        _ => host,
    };
    if host.is_empty() {
        return None;
    }
    let (path, query) = match rest[auth_end..].split_once('?') {
        Some((p, q)) => (p, q),
        None => (&rest[auth_end..], ""),
    };
    Some((host.to_lowercase(), path, query))
}

const NAME_MAX_UTF16: usize = 80;

/// `<도메인>-<경로 요약>.md`. `taken`이면 `-2`, `-3`. TS `linkMdName`과 같은 규칙과 같은 테스트 값.
pub fn link_md_name(url: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    match split_url(url) {
        Some((host, path, query)) => {
            parts.push(host.strip_prefix("www.").unwrap_or(&host).to_string());
            for seg in path.split('/') {
                parts.push(percent_decode(seg).unwrap_or_else(|| seg.to_string()));
            }
            let v = query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
                (k == "v").then(|| percent_decode(&v.replace('+', " ")).unwrap_or_else(|| v.to_string()))
            });
            if let Some(v) = v.filter(|v| !v.is_empty()) {
                parts.push(v);
            }
        }
        None => parts.push(url.to_string()),
    }
    let joined = parts.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("-");
    // 글자·숫자·`._-`가 아닌 것은 `-` 하나로, 겹친 `-`는 하나로, 양 끝 `-`는 뗀다.
    let mut clean = String::new();
    for c in joined.chars() {
        let keep = c.is_alphabetic() || c.is_numeric() || matches!(c, '.' | '_' | '-');
        let c = if keep { c } else { '-' };
        if !(c == '-' && clean.ends_with('-')) {
            clean.push(c);
        }
    }
    let clean = clean.trim_matches('-');
    // JS `slice(0, 80)`처럼 UTF-16 단위로 자른다.
    let mut base = String::new();
    let mut units = 0;
    for c in clean.chars() {
        units += c.len_utf16();
        if units > NAME_MAX_UTF16 {
            break;
        }
        base.push(c);
    }
    let base = base.trim_end_matches('-');
    let base = if base.is_empty() { "link" } else { base };
    let mut name = format!("{base}.md");
    let mut i = 2;
    while taken(&name) {
        name = format!("{base}-{i}.md");
        i += 1;
    }
    name
}

/// 비어 있는 `path`에만 쓴다(같은 폴더의 임시 파일에 쓴 뒤 `rename_excl`). 이미 있으면 `AlreadyExists` 글과 함께 `Err`.
fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("no parent folder")?;
    let tmp = dir.join(tmp_name("inbox"));
    let r = fs::write(&tmp, bytes).and_then(|_| rename_excl(&tmp, path));
    if r.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    r.map_err(|e| format!("{}: {e}", path.display()))
}

/// 되돌리기: `from`을 받은 함의 원래 이름 `inbox/id`로 옮긴다(짝 md와 이어지게). 그 이름이 이미 있을 때만
/// 다른 이름(`move_unique`)으로 옮긴다. 볼륨이 다르면 같은 이름으로 배타적 복사 뒤 `from`을 지운다.
fn move_back(from: &Path, inbox: &Path, id: &str) -> Result<(), String> {
    let to = inbox.join(id);
    match rename_excl(from, &to) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => move_unique(from, inbox, id).map(|_| ()),
        Err(e) if e.raw_os_error() == Some(libc::EXDEV) => {
            let tmp = inbox.join(tmp_name("inbox"));
            match fs::copy(from, &tmp).and_then(|_| rename_excl(&tmp, &to)) {
                Ok(()) => {}
                Err(e) => {
                    let _ = fs::remove_file(&tmp);
                    if e.kind() != std::io::ErrorKind::AlreadyExists {
                        return Err(e.to_string());
                    }
                    return move_unique(from, inbox, id).map(|_| ());
                }
            }
            if let Err(e) = fs::remove_file(from) {
                // 받은 함에 되돌린 사본이 있으니 보드 쪽 사본만 남는다. 지우지 않고 알린다.
                return Err(format!("restored to the inbox but could not remove {}: {e}", from.display()));
            }
            Ok(())
        }
        Err(e) => Err(e.to_string()),
    }
}

/// `src`를 `dir`의 비어 있는 이름(`wanted`, 겹치면 `name 2.ext`)으로 옮긴다. 덮어쓰지 않는다.
/// 볼륨이 달라 rename이 안 되면(EXDEV) 복사한 뒤 원본을 지운다.
fn move_unique(src: &Path, dir: &Path, wanted: &str) -> Result<String, String> {
    for _ in 0..16 {
        let name = unique_name(dir, wanted)?;
        match rename_excl(src, &dir.join(&name)) {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) if e.raw_os_error() == Some(libc::EXDEV) => {
                let name = place(dir, wanted, |tmp| io(fs::copy(src, tmp)).map(|_| ()))?;
                if let Err(e) = fs::remove_file(src) {
                    let _ = fs::remove_file(dir.join(&name));
                    return Err(e.to_string());
                }
                return Ok(name);
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("could not find a free name".into())
}

fn single_name(name: &str) -> Result<(), String> {
    let mut parts = Path::new(name).components();
    match (parts.next(), parts.next()) {
        (Some(std::path::Component::Normal(_)), None) if !name.starts_with('.') => Ok(()),
        _ => Err(format!("bad inbox item: {name:?}")),
    }
}

fn read_md(path: &Path) -> Result<String, String> {
    String::from_utf8(io(fs::read(path))?).map_err(|_| format!("{} is not UTF-8 text", path.display()))
}

/// 받은 함 항목 `id`를 보드 폴더로 옮긴다. 짝 md는 `<최종 원본 이름>.md`(링크는 링크 이름)로 쓰고 `kind`·`added`를 채운다.
/// 미디어를 옮긴 뒤 실패하면 미디어를 받은 함으로 되돌리고 `Err`. 받은 함 md는 보드 md를 다 쓴 뒤에만 지운다.
pub fn take_in(inbox: &Path, root: &Path, board: &str, id: &str, today: &str) -> Result<Taken, String> {
    take_with(inbox, root, board, id, today, &write_new)
}

type WriteNew<'a> = &'a dyn Fn(&Path, &[u8]) -> Result<(), String>;

fn take_with(inbox: &Path, root: &Path, board: &str, id: &str, today: &str, write: WriteNew) -> Result<Taken, String> {
    single_name(id)?;
    let item = scan(inbox)?
        .into_iter()
        .find(|it| it.id == id)
        .ok_or_else(|| format!("not in the inbox: {id:?}"))?;
    // 받은 함을 건드리기 전에 확인할 수 있는 것은 모두 확인한다.
    let md_text = match (&item.md, item.kind) {
        (Some(m), _) => Some(read_md(&inbox.join(m))?),
        (None, "Link") => Some(read_md(&inbox.join(id))?),
        _ => None,
    };
    let dir = board_dir(root, board)?;
    let preview = root.join(THUMBS).join(format!("{id}.png"));

    if item.kind == "Link" {
        let text = fill_front(md_text.as_deref().unwrap_or(""), "Link", today);
        let name = match source_of(&text) {
            Some(src) => link_md_name(&src, |n| exists(&dir.join(n))),
            None => unique_name(&dir, id)?,
        };
        // 그 사이 같은 이름이 생겼으면 write가 덮어쓰지 않고 실패한다.
        write(&dir.join(&name), text.as_bytes())?;
        if let Err(e) = fs::remove_file(inbox.join(id)) {
            let _ = fs::remove_file(dir.join(&name));
            return Err(e.to_string());
        }
        let _ = fs::remove_file(&preview);
        let size = text.len() as u64;
        return Ok(Taken { file: name, md: None, size });
    }

    let file = move_unique(&inbox.join(id), &dir, id)?;
    let undo = |err: String| -> String {
        match move_back(&dir.join(&file), inbox, id) {
            Ok(()) => err,
            Err(e) => format!("{err}; could not move {file:?} back to the inbox: {e}"),
        }
    };
    let size = match fs::metadata(dir.join(&file)) {
        Ok(m) => m.len(),
        Err(e) => return Err(undo(e.to_string())),
    };
    let mut md_name = None;
    if let (Some(inbox_md), Some(text)) = (&item.md, &md_text) {
        let name = format!("{file}.md");
        let path = dir.join(&name);
        if let Err(e) = write(&path, fill_front(text, item.kind, today).as_bytes()) {
            return Err(undo(e));
        }
        if let Err(e) = fs::remove_file(inbox.join(inbox_md)) {
            let _ = fs::remove_file(&path);
            return Err(undo(e.to_string()));
        }
        md_name = Some(name);
    }
    let _ = fs::remove_file(&preview);
    Ok(Taken { file, md: md_name, size })
}

/// The files an Inbox item is made of (1.1.5): an iCloud item and its md, or a board's loose file and its md.
/// `from` is "icloud" or "board". Nothing outside the Inbox folder or the board folder.
pub fn item_paths(inbox: Option<&Path>, root: &Path, from: &str, board: &str, id: &str) -> Result<Vec<PathBuf>, String> {
    single_name(id)?;
    match from {
        "icloud" => {
            let inbox = inbox.ok_or("no iCloud Drive")?;
            let item = scan(inbox)?.into_iter().find(|it| it.id == id).ok_or_else(|| format!("not in the inbox: {id:?}"))?;
            let mut out = vec![inbox.join(id)];
            if let Some(md) = item.md {
                out.push(inbox.join(md));
            }
            Ok(out)
        }
        "board" => {
            let dir = board_dir(root, board)?;
            let file = dir.join(id);
            if !file.is_file() {
                return Err(format!("not in the board: {id:?}"));
            }
            let md = dir.join(format!("{id}.md"));
            Ok(if md.is_file() && !id.ends_with(".md") { vec![file, md] } else { vec![file] })
        }
        _ => Err("unknown place".into()),
    }
}

/// Moves an Inbox item (and its md) to the Trash, where Finder can put it back.
#[tauri::command(async)]
pub fn inbox_trash(from: String, board: String, id: String) -> Result<(), String> {
    let root = root_path()?;
    let inbox = if from == "icloud" { Some(inbox_dir()?) } else { None };
    for p in item_paths(inbox.as_deref(), &root, &from, &board, &id)? {
        crate::store::move_to_trash(&p)?;
    }
    let _ = fs::remove_file(root.join(THUMBS).join(format!("{id}.png")));
    Ok(())
}

/// Where an Inbox item is on disk, for Show in Finder; with no `id`, the iCloud Inbox folder itself.
#[tauri::command(async)]
pub fn inbox_path(from: String, board: String, id: Option<String>) -> Result<String, String> {
    let Some(id) = id else { return Ok(inbox_dir()?.to_string_lossy().into_owned()) };
    let inbox = if from == "icloud" { Some(inbox_dir()?) } else { None };
    let paths = item_paths(inbox.as_deref(), &root_path()?, &from, &board, &id)?;
    Ok(paths[0].to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn inbox_list() -> Result<Vec<InboxEntry>, String> {
    list_in(&inbox_dir()?, &root_path()?.join(THUMBS))
}

#[tauri::command(async)]
pub fn inbox_take(board: String, id: String, today: String) -> Result<Taken, String> {
    take_in(&inbox_dir()?, &root_path()?, &board, &id, &today)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::fs;
    use std::time::{Duration, SystemTime};

    #[test]
    fn item_paths_stay_inside_and_take_the_md() {
        let root = temp("paths-root");
        let board = root.join("B");
        fs::create_dir_all(&board).unwrap();
        fs::write(board.join("a.png"), b"x").unwrap();
        fs::write(board.join("a.png.md"), b"---\n---\n").unwrap();
        let got = item_paths(None, &root, "board", "B", "a.png").unwrap();
        assert_eq!(got, vec![board.join("a.png"), board.join("a.png.md")]);
        assert!(item_paths(None, &root, "board", "B", "../x").is_err());
        assert!(item_paths(None, &root, "board", "B", "none.png").is_err());
        assert!(item_paths(None, &root, "elsewhere", "B", "a.png").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    fn temp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-inbox-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn touch(p: &Path, body: &[u8], secs_ago: u64) {
        fs::write(p, body).unwrap();
        let t = SystemTime::now() - Duration::from_secs(secs_ago);
        fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
    }

    const MOV: &str = "2026-12-09 101500.mov";
    const MD: &str = "2026-12-09 101500.md";
    const MD_TEXT: &str = "---\nsource: \"https://example.com/v\"\ncustom: keep\n---\nbody text\n";

    /// 받은 함: 짝 지은 mov+md, 링크 md, 자리표시, 안 받는 형식.
    fn sample(tag: &str) -> (PathBuf, PathBuf) {
        let inbox = temp(&format!("{tag}-in"));
        let root = temp(&format!("{tag}-root"));
        fs::create_dir_all(root.join("B")).unwrap(); // 보드는 board.json을 쓸 때 이미 만들어져 있다.
        touch(&inbox.join(MOV), b"movie", 300);
        touch(&inbox.join(MD), MD_TEXT.as_bytes(), 300);
        touch(&inbox.join("note.md"), b"---\nsource: \"https://www.youtube.com/shorts/abc\"\n---\n", 100);
        touch(&inbox.join(".x.mov.icloud"), b"", 50);
        touch(&inbox.join("a.zip"), b"zip", 10);
        (inbox, root)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn pairs_by_stem_and_lists_lone_md_as_link() {
        let (inbox, root) = sample("list");
        let list = list_with(&inbox, &root.join(".inbox-thumbs"), no_preview).unwrap();
        assert_eq!(list.len(), 2, "{list:?}");
        assert_eq!(list[0].id, MOV);
        assert_eq!(list[0].kind, "Video");
        assert_eq!(list[0].md.as_deref(), Some(MD));
        assert_eq!(list[0].name, MOV);
        assert_eq!(list[1].id, "note.md");
        assert_eq!(list[1].kind, "Link");
        assert_eq!(list[1].md, None);
        assert_eq!(list[1].thumb, None);
        assert_eq!(list[1].name, "https://www.youtube.com/shorts/abc");
        assert_eq!(list[0].thumb, None);
        assert!(list[0].mtime_ms < list[1].mtime_ms);
        // 목록은 받은 함을 바꾸지 않는다.
        assert_eq!(names(&inbox), vec![".x.mov.icloud", MD, MOV, "a.zip", "note.md"]);
    }

    fn no_preview(_: &Path, _: u32, _: &Path) -> bool {
        false
    }

    static MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    fn fake_preview(_: &Path, px: u32, dest: &Path) -> bool {
        assert_eq!(px, 256);
        MADE.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        fs::write(dest, b"png").is_ok()
    }

    fn list_until_thumb(inbox: &Path, thumbs: &Path) -> Vec<InboxEntry> {
        for _ in 0..200 {
            let list = list_with(inbox, thumbs, fake_preview).unwrap();
            if list[0].thumb.is_some() {
                return list;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("no preview");
    }

    #[test]
    fn previews_are_made_in_background_and_reused() {
        let (inbox, root) = sample("thumbs");
        let thumbs = root.join(".inbox-thumbs");
        let list = list_until_thumb(&inbox, &thumbs);
        assert_eq!(list[0].thumb.as_deref(), Some(format!(".inbox-thumbs/{MOV}.png").as_str()));
        assert!(root.join(list[0].thumb.as_ref().unwrap()).exists());
        let made = MADE.load(std::sync::atomic::Ordering::SeqCst);
        // 미리보기가 원본보다 새로우면 다시 만들지 않는다.
        list_with(&inbox, &thumbs, fake_preview).unwrap();
        assert_eq!(MADE.load(std::sync::atomic::Ordering::SeqCst), made);
        // 원본이 더 새로워지면 다시 만든다.
        let later = SystemTime::now() + Duration::from_secs(60);
        fs::File::options().write(true).open(inbox.join(MOV)).unwrap().set_modified(later).unwrap();
        fs::File::options().write(true).open(thumbs.join(format!("{MOV}.png"))).unwrap().set_modified(SystemTime::now()).unwrap();
        for _ in 0..200 {
            list_with(&inbox, &thumbs, fake_preview).unwrap();
            if MADE.load(std::sync::atomic::Ordering::SeqCst) > made {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("stale preview was not remade");
    }

    #[test]
    fn placeholder_hides_its_md_until_the_media_arrives() {
        for md in ["x.md", "x.mov.md"] {
            let inbox = temp(&format!("ph-{md}"));
            let thumbs = inbox.join(".thumbs-out");
            touch(&inbox.join(".x.mov.icloud"), b"", 50);
            touch(&inbox.join(md), b"---\nsource: \"https://example.com/x\"\n---\n", 40);
            assert!(list_with(&inbox, &thumbs, no_preview).unwrap().is_empty(), "{md}");
            assert!(take_in(&inbox, &temp(&format!("ph-root-{md}")), "B", md, "2026-12-09").is_err());
            fs::remove_file(inbox.join(".x.mov.icloud")).unwrap();
            touch(&inbox.join("x.mov"), b"movie", 30);
            let list = list_with(&inbox, &thumbs, no_preview).unwrap();
            assert_eq!(list.len(), 1, "{list:?}");
            assert_eq!(list[0].id, "x.mov");
            assert_eq!(list[0].md.as_deref(), Some(md));
        }
    }

    static DATALESS_MADE: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    fn count_preview(src: &Path, _: u32, _: &Path) -> bool {
        assert_ne!(src.file_name().unwrap(), "y.mov", "Quick Look ran on a dataless file");
        DATALESS_MADE.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        false
    }

    #[test]
    fn dataless_file_is_skipped_with_its_md() {
        let inbox = temp("dataless");
        touch(&inbox.join("y.mov"), b"", 50);
        touch(&inbox.join("y.md"), b"---\nsource: \"https://example.com/y\"\n---\n", 40);
        touch(&inbox.join("z.png"), b"png", 30);
        let dataless = |p: &Path, _: &fs::Metadata| p.file_name().is_some_and(|n| n == "y.mov");
        let items = scan_with(&inbox, &dataless).unwrap();
        assert_eq!(items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), vec!["z.png"]);
        // 다 내려받으면 짝이 함께 보인다.
        let items = scan_with(&inbox, &|_: &Path, _: &fs::Metadata| false).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, "y.mov");
        assert_eq!(items[0].md.as_deref(), Some("y.md"));
        // 미리보기 스레드는 dataless 파일을 건너뛴다.
        assert_eq!(preview_if_local(&inbox.join("y.mov"), &|_: &Path| true, &inbox.join("t/y.mov.png"), count_preview), None);
        assert!(DATALESS_MADE.load(std::sync::atomic::Ordering::SeqCst) == 0);
    }

    #[test]
    fn dataless_flag_is_read_from_st_flags() {
        let inbox = temp("flags");
        touch(&inbox.join("a.mov"), b"movie", 10);
        assert!(!is_dataless(&fs::metadata(inbox.join("a.mov")).unwrap()));
        assert!(flags_dataless(0x4000_0000) && !flags_dataless(0));
    }

    #[test]
    fn missing_inbox_lists_nothing() {
        let root = temp("missing-root");
        assert!(list_with(&root.join("nope"), &root.join(".inbox-thumbs"), no_preview).unwrap().is_empty());
    }

    #[test]
    fn take_moves_original_and_pairs_md() {
        let (inbox, root) = sample("take");
        let thumbs = root.join(".inbox-thumbs");
        fs::create_dir_all(&thumbs).unwrap();
        fs::write(thumbs.join(format!("{MOV}.png")), b"png").unwrap();
        let t = take_in(&inbox, &root, "B", MOV, "2026-12-09").unwrap();
        assert_eq!(t, Taken { file: MOV.into(), md: Some(format!("{MOV}.md")), size: 5 });
        let b = root.join("B");
        assert_eq!(names(&b), vec![MOV.to_string(), format!("{MOV}.md")]);
        assert_eq!(fs::read(b.join(MOV)).unwrap(), b"movie");
        assert_eq!(
            fs::read_to_string(b.join(format!("{MOV}.md"))).unwrap(),
            "---\nkind: \"Video\"\nadded: \"2026-12-09\"\nsource: \"https://example.com/v\"\ncustom: keep\n---\nbody text\n"
        );
        assert_eq!(names(&inbox), vec![".x.mov.icloud", "a.zip", "note.md"]);
        assert!(!thumbs.join(format!("{MOV}.png")).exists());
    }

    #[test]
    fn take_keeps_existing_added_and_kind() {
        let (inbox, root) = sample("keep");
        let text = "---\nkind: Image\nadded: \"2026-01-01\"\n---\nx";
        fs::write(inbox.join(MD), text).unwrap();
        take_in(&inbox, &root, "B", MOV, "2026-12-09").unwrap();
        assert_eq!(fs::read_to_string(root.join("B").join(format!("{MOV}.md"))).unwrap(), text);
    }

    #[test]
    fn take_fills_only_missing_key_and_creates_block() {
        assert_eq!(
            fill_front("---\r\nadded: \"2026-01-01\"\r\n---\r\nx", "Video", "2026-12-09"),
            "---\r\nkind: \"Video\"\r\nadded: \"2026-01-01\"\r\n---\r\nx"
        );
        assert_eq!(fill_front("just text\n", "Image", "2026-12-09"), "---\nkind: \"Image\"\nadded: \"2026-12-09\"\n---\njust text\n");
        assert_eq!(fill_front("---\n---\n", "AI", "2026-12-09"), "---\nkind: \"AI\"\nadded: \"2026-12-09\"\n---\n");
        // 닫는 줄이 없으면 frontmatter가 아니다.
        assert_eq!(fill_front("---\nx\n", "AI", "d"), "---\nkind: \"AI\"\nadded: \"d\"\n---\n---\nx\n");
        // 들여 쓴 줄의 kind는 다른 항목의 일부다.
        assert_eq!(fill_front("---\nmeta:\n  kind: x\n---\n", "PSD", "d"), "---\nkind: \"PSD\"\nadded: \"d\"\nmeta:\n  kind: x\n---\n");
    }

    #[test]
    fn take_renames_on_clash() {
        let (inbox, root) = sample("clash");
        let b = root.join("B");
        fs::create_dir_all(&b).unwrap();
        fs::write(b.join(MOV), b"old").unwrap();
        let t = take_in(&inbox, &root, "B", MOV, "2026-12-09").unwrap();
        assert_eq!(t.file, "2026-12-09 101500 2.mov");
        assert_eq!(t.md.as_deref(), Some("2026-12-09 101500 2.mov.md"));
        assert_eq!(fs::read(b.join(MOV)).unwrap(), b"old");
        assert_eq!(fs::read(b.join("2026-12-09 101500 2.mov")).unwrap(), b"movie");
    }

    #[test]
    fn take_media_without_md() {
        let (inbox, root) = sample("lone");
        fs::remove_file(inbox.join(MD)).unwrap();
        let t = take_in(&inbox, &root, "B", MOV, "2026-12-09").unwrap();
        assert_eq!(t, Taken { file: MOV.into(), md: None, size: 5 });
        assert_eq!(names(&root.join("B")), vec![MOV]);
    }

    #[test]
    fn take_link_md_uses_link_name() {
        let (inbox, root) = sample("link");
        let t = take_in(&inbox, &root, "B", "note.md", "2026-12-09").unwrap();
        assert_eq!(t.file, "youtube.com-shorts-abc.md");
        assert_eq!(t.md, None);
        assert_eq!(
            fs::read_to_string(root.join("B/youtube.com-shorts-abc.md")).unwrap(),
            "---\nkind: \"Link\"\nadded: \"2026-12-09\"\nsource: \"https://www.youtube.com/shorts/abc\"\n---\n"
        );
        assert!(!inbox.join("note.md").exists());
        // 같은 링크를 또 가져오면 -2.
        fs::write(inbox.join("again.md"), "---\nsource: https://www.youtube.com/shorts/abc\n---\n").unwrap();
        assert_eq!(take_in(&inbox, &root, "B", "again.md", "2026-12-09").unwrap().file, "youtube.com-shorts-abc-2.md");
    }

    #[test]
    fn link_md_name_matches_ts_rules() {
        let none = |_: &str| false;
        assert_eq!(link_md_name("https://www.youtube.com/watch?v=dQw4w9WgXcQ", none), "youtube.com-watch-dQw4w9WgXcQ.md");
        assert_eq!(link_md_name("https://www.instagram.com/reel/C1a2b3/?igsh=xyz", none), "instagram.com-reel-C1a2b3.md");
        assert_eq!(link_md_name("https://example.com/", none), "example.com.md");
        assert_eq!(link_md_name("https://example.com/a b/한글", none), "example.com-a-b-한글.md");
        assert_eq!(link_md_name("https://example.com/a%20b/%ED%95%9C%EA%B8%80", none), "example.com-a-b-한글.md");
        let taken: HashSet<&str> = ["example.com.md"].into();
        assert_eq!(link_md_name("https://example.com/", |n| taken.contains(n)), "example.com-2.md");
        assert!(link_md_name(&format!("https://x.com/{}", "a".repeat(200)), none).len() <= 80 + 3);
        assert_eq!(link_md_name("https://www.youtube.com/shorts/abc", none), "youtube.com-shorts-abc.md");
        assert_eq!(link_md_name("hello world", none), "hello-world.md");
        assert_eq!(link_md_name("", none), "link.md");
    }

    #[test]
    fn take_into_a_missing_board_is_refused_and_creates_nothing() {
        let (inbox, root) = sample("gone");
        let before = names(&inbox);
        for id in [MOV, "note.md"] {
            assert!(take_in(&inbox, &root, "Gone", id, "2026-12-09").unwrap_err().contains("no such board"));
        }
        assert!(!root.join("Gone").exists());
        assert_eq!(names(&inbox), before);
    }

    #[test]
    fn failed_take_leaves_inbox_untouched() {
        let (inbox, root) = sample("fail");
        let before = names(&inbox);
        assert!(take_in(&inbox, &root, "../x", MOV, "2026-12-09").is_err());
        assert!(take_in(&inbox, &root, "", MOV, "2026-12-09").is_err());
        assert!(take_in(&inbox, &root, "B", "missing.mov", "2026-12-09").is_err());
        assert!(take_in(&inbox, &root, "B", "../x.mov", "2026-12-09").is_err());
        assert!(take_in(&inbox, &root, "B", "a.zip", "2026-12-09").is_err());
        assert!(take_in(&inbox, &root, "B", ".x.mov.icloud", "2026-12-09").is_err());
        // md를 글자로 읽을 수 없으면 미디어도 옮기지 않는다.
        fs::write(inbox.join(MD), [0xff, 0xfe, 0x00]).unwrap();
        assert!(take_in(&inbox, &root, "B", MOV, "2026-12-09").is_err());
        assert_eq!(names(&inbox), before);
        assert_eq!(fs::read(inbox.join(MOV)).unwrap(), b"movie");
        assert!(!root.parent().unwrap().join("x").exists());
        let b = root.join("B");
        assert!(!b.exists() || names(&b).is_empty(), "{:?}", names(&b));
    }

    #[test]
    fn failed_take_restores_exact_name_with_full_name_md() {
        let inbox = temp("rollback-full-in");
        let root = temp("rollback-full-root");
        fs::create_dir_all(root.join("B")).unwrap();
        touch(&inbox.join("x.mov"), b"movie", 10);
        touch(&inbox.join("x.mov.md"), MD_TEXT.as_bytes(), 10);
        let fail = |_: &Path, _: &[u8]| -> Result<(), String> { Err("disk full".into()) };
        assert!(take_with(&inbox, &root, "B", "x.mov", "2026-12-09", &fail).is_err());
        assert_eq!(names(&inbox), vec!["x.mov", "x.mov.md"]);
        assert_eq!(fs::read(inbox.join("x.mov")).unwrap(), b"movie");
        assert_eq!(fs::read_to_string(inbox.join("x.mov.md")).unwrap(), MD_TEXT);
        assert!(names(&root.join("B")).is_empty(), "{:?}", names(&root.join("B")));
    }

    #[test]
    fn new_block_keeps_crlf() {
        assert_eq!(fill_front("a\r\nb\r\n", "Video", "d"), "---\r\nkind: \"Video\"\r\nadded: \"d\"\r\n---\r\na\r\nb\r\n");
    }

    #[test]
    fn failed_md_write_moves_media_back() {
        let (inbox, root) = sample("rollback");
        let fail = |_: &Path, _: &[u8]| -> Result<(), String> { Err("disk full".into()) };
        assert!(take_with(&inbox, &root, "B", MOV, "2026-12-09", &fail).is_err());
        assert_eq!(fs::read(inbox.join(MOV)).unwrap(), b"movie");
        assert_eq!(fs::read_to_string(inbox.join(MD)).unwrap(), MD_TEXT);
        assert!(names(&root.join("B")).is_empty(), "{:?}", names(&root.join("B")));
    }
}
