//! Logins from Chrome: cookies of the sites the user picks, copied into the web pages' own store.
//!
//! Chrome is only read. Its cookie file is copied to a private folder first, since Chrome may be writing it.
//! The list of sites needs no key. The key is asked of the keychain (macOS asks the user) when a copy is
//! made, and the values go straight to WebKit: the app's page is only told how many there were.

use crate::web::{on_main, put_cookies};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::ffi::{CStr, CString, c_char, c_int, c_uchar, c_void};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

/// What the page shows its own words for.
const NO_CHROME: &str = "no-chrome";
const DENIED: &str = "denied";
const UNREADABLE: &str = "unreadable";

#[derive(Serialize, Debug, PartialEq)]
pub struct Profile {
    id: String,
    name: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Site {
    site: String,
    cookies: u32,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Copied {
    sites: usize,
    cookies: usize,
    /// Cookies of those sites that could not be read.
    unread: usize,
}

/// One cookie, as WebKit gets it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Cookie {
    /// With a leading dot when it is for the subdomains too.
    pub host: String,
    pub name: String,
    pub value: String,
    pub path: String,
    /// Seconds since 1970; none for one that ends with the session.
    pub expires: Option<f64>,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: Option<&'static str>,
}

// ---- where Chrome keeps it ----

/// Test builds read a made-up Chrome.
fn fake() -> Option<PathBuf> {
    std::env::var_os("TASTENOTE_CHROME_DIR").filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn chrome_dir() -> Result<PathBuf, String> {
    let dir = fake().or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support/Google/Chrome")));
    dir.filter(|d| d.is_dir()).ok_or_else(|| NO_CHROME.into())
}

fn cookie_file(chrome: &Path, profile: &str) -> Option<PathBuf> {
    if profile.is_empty() || profile.starts_with('.') || profile.contains(['/', '\0']) {
        return None;
    }
    ["Network/Cookies", "Cookies"].iter().map(|f| chrome.join(profile).join(f)).find(|p| p.is_file())
}

/// Chrome's profiles that hold cookies, the one used last first.
fn profiles_in(chrome: &Path) -> Vec<Profile> {
    let state: serde_json::Value = std::fs::read(chrome.join("Local State")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let last = state["profile"]["last_used"].as_str().unwrap_or("Default");
    let mut all: Vec<Profile> = state["profile"]["info_cache"].as_object().into_iter().flatten()
        .map(|(id, p)| Profile { id: id.clone(), name: p["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(id).to_string() })
        .collect();
    if all.is_empty() {
        all.push(Profile { id: "Default".into(), name: "Default".into() });
    }
    all.retain(|p| cookie_file(chrome, &p.id).is_some());
    all.sort_by_key(|p| (p.id != last, p.name.to_lowercase()));
    all
}

/// The site a cookie's host belongs to: "www.mail.example.co.kr" and "example.co.kr" are one.
fn site_of(host: &str) -> String {
    let host = host.trim_start_matches('.').to_ascii_lowercase();
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() < 3 || parts.iter().all(|p| p.parse::<u8>().is_ok()) {
        return host;
    }
    let second = parts[parts.len() - 2];
    let country = parts[parts.len() - 1].len() == 2;
    let keep = if country && ["co", "com", "ac", "go", "or", "ne", "re", "net", "org", "gov", "edu"].contains(&second) { 3 } else { 2 };
    parts[parts.len() - keep..].join(".")
}

// ---- the cookie file (macOS's own SQLite) ----

#[link(name = "sqlite3")]
unsafe extern "C" {
    fn sqlite3_open_v2(path: *const c_char, db: *mut *mut c_void, flags: c_int, vfs: *const c_char) -> c_int;
    fn sqlite3_close(db: *mut c_void) -> c_int;
    fn sqlite3_prepare_v2(db: *mut c_void, sql: *const c_char, len: c_int, st: *mut *mut c_void, tail: *mut *const c_char) -> c_int;
    fn sqlite3_step(st: *mut c_void) -> c_int;
    fn sqlite3_finalize(st: *mut c_void) -> c_int;
    fn sqlite3_column_int64(st: *mut c_void, i: c_int) -> i64;
    fn sqlite3_column_blob(st: *mut c_void, i: c_int) -> *const c_void;
    fn sqlite3_column_bytes(st: *mut c_void, i: c_int) -> c_int;
}
const READWRITE: c_int = 2;
const ROW: c_int = 100;
const DONE: c_int = 101;

struct Db(*mut c_void);
impl Drop for Db {
    fn drop(&mut self) {
        unsafe { sqlite3_close(self.0) };
    }
}

/// The row a query is on.
struct Row(*mut c_void);
impl Row {
    fn int(&self, i: c_int) -> i64 {
        unsafe { sqlite3_column_int64(self.0, i) }
    }
    fn bytes(&self, i: c_int) -> Vec<u8> {
        unsafe {
            let p = sqlite3_column_blob(self.0, i).cast::<u8>();
            let n = sqlite3_column_bytes(self.0, i);
            if p.is_null() || n <= 0 { Vec::new() } else { std::slice::from_raw_parts(p, n as usize).to_vec() }
        }
    }
    fn text(&self, i: c_int) -> String {
        String::from_utf8_lossy(&self.bytes(i)).into_owned()
    }
}

impl Db {
    fn open(path: &Path) -> Result<Db, String> {
        use std::os::unix::ffi::OsStrExt;
        let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| UNREADABLE)?;
        let mut db = null_mut();
        let code = unsafe { sqlite3_open_v2(path.as_ptr(), &mut db, READWRITE, null()) };
        let db = Db(db);
        if code == 0 { Ok(db) } else { Err(UNREADABLE.into()) }
    }

    fn each(&self, sql: &CStr, mut f: impl FnMut(&Row)) -> Result<(), String> {
        let mut st = null_mut();
        if unsafe { sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut st, null_mut()) } != 0 {
            return Err(UNREADABLE.into());
        }
        let end = loop {
            match unsafe { sqlite3_step(st) } {
                ROW => f(&Row(st)),
                code => break code,
            }
        };
        unsafe { sqlite3_finalize(st) };
        if end == DONE { Ok(()) } else { Err(UNREADABLE.into()) }
    }
}

/// A private copy of the cookie file, gone when dropped. Its values are still locked with Chrome's key.
struct Copy(PathBuf);
impl Drop for Copy {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Copy {
    fn of(file: &Path) -> Result<Copy, String> {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("tastenote-chrome-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|_| UNREADABLE)?;
        let copy = Copy(dir);
        std::fs::copy(file, copy.file()).map_err(|_| UNREADABLE)?;
        // What Chrome has not folded into the file yet.
        for end in ["-wal", "-journal"] {
            let mut from = file.as_os_str().to_owned();
            from.push(end);
            if Path::new(&from).is_file() {
                let _ = std::fs::copy(&from, copy.0.join(format!("Cookies{end}")));
            }
        }
        Ok(copy)
    }
    fn file(&self) -> PathBuf {
        self.0.join("Cookies")
    }
}

/// Microseconds since 1601, as Chrome counts.
fn chrome_now() -> i64 {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    now.as_micros() as i64 + TO_1601 * 1_000_000
}
const TO_1601: i64 = 11_644_473_600;

/// The sites with cookies that have not run out, the one used last first.
fn sites_in(file: &Path) -> Result<Vec<Site>, String> {
    let copy = Copy::of(file)?;
    let now = chrome_now();
    let mut found: HashMap<String, (i64, u32)> = HashMap::new();
    Db::open(&copy.file())?.each(c"SELECT host_key, last_access_utc, has_expires, expires_utc FROM cookies", |r| {
        if r.int(2) != 0 && r.int(3) < now {
            return;
        }
        let s = found.entry(site_of(&r.text(0))).or_default();
        s.0 = s.0.max(r.int(1));
        s.1 += 1;
    })?;
    let mut all: Vec<_> = found.into_iter().filter(|(s, _)| !s.is_empty()).collect();
    all.sort_by(|a, b| b.1.0.cmp(&a.1.0).then_with(|| a.0.cmp(&b.0)));
    Ok(all.into_iter().map(|(site, (_, cookies))| Site { site, cookies }).collect())
}

/// The cookies of `sites`, and how many of them could not be read.
fn cookies_in(file: &Path, sites: &HashSet<String>, key: &[u8; 16]) -> Result<(Vec<Cookie>, usize), String> {
    let copy = Copy::of(file)?;
    let db = Db::open(&copy.file())?;
    let mut version = 0;
    db.each(c"SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'version'", |r| version = r.int(0))?;
    let now = chrome_now();
    let (mut out, mut unread) = (Vec::new(), 0);
    let mut read = |r: &Row| {
        let host = r.text(0);
        let (lasts, expires) = (r.int(8) != 0, r.int(3));
        if !sites.contains(&site_of(&host)) || (lasts && expires < now) {
            return;
        }
        let locked = r.bytes(7);
        let value = if locked.is_empty() { Some(r.text(9)) } else { unlock(&locked, key, &host, version) };
        let Some(value) = value else {
            unread += 1;
            return;
        };
        out.push(Cookie {
            name: r.text(1),
            path: r.text(2),
            expires: lasts.then(|| expires as f64 / 1e6 - TO_1601 as f64),
            secure: r.int(4) != 0,
            http_only: r.int(5) != 0,
            same_site: match r.int(6) {
                1 => Some("lax"),
                2 => Some("strict"),
                _ => None,
            },
            host,
            value,
        });
    };
    // One kept apart for a site inside another site's page means nothing outside it.
    db.each(c"SELECT host_key, name, path, expires_utc, is_secure, is_httponly, samesite, encrypted_value, has_expires, value FROM cookies WHERE top_frame_site_key = ''", &mut read)?;
    Ok((out, unread))
}

// ---- Chrome's lock: AES-128-CBC under a key made from a keychain password ----

unsafe extern "C" {
    fn CCKeyDerivationPBKDF(algorithm: u32, password: *const c_char, len: usize, salt: *const u8, salt_len: usize, prf: u32, rounds: u32, key: *mut u8, key_len: usize) -> i32;
    fn CCCrypt(op: u32, alg: u32, options: u32, key: *const c_void, key_len: usize, iv: *const c_void, data: *const c_void, len: usize, out: *mut c_void, room: usize, moved: *mut usize) -> i32;
    fn CC_SHA256(data: *const c_void, len: u32, out: *mut c_uchar) -> *mut c_uchar;
}

fn key_from(password: &[u8]) -> Option<[u8; 16]> {
    const PBKDF2: u32 = 2;
    const SHA1: u32 = 1;
    let mut key = [0u8; 16];
    let salt = b"saltysalt";
    let code = unsafe { CCKeyDerivationPBKDF(PBKDF2, password.as_ptr().cast(), password.len(), salt.as_ptr(), salt.len(), SHA1, 1003, key.as_mut_ptr(), key.len()) };
    (code == 0).then_some(key)
}

/// `op`: 0 locks, 1 unlocks.
fn aes(op: u32, key: &[u8; 16], data: &[u8]) -> Option<Vec<u8>> {
    const AES: u32 = 0;
    const PADDED: u32 = 1;
    let mut out = vec![0u8; data.len() + 16];
    let mut n = 0;
    let code = unsafe { CCCrypt(op, AES, PADDED, key.as_ptr().cast(), 16, [b' '; 16].as_ptr().cast(), data.as_ptr().cast(), data.len(), out.as_mut_ptr().cast(), out.len(), &mut n) };
    out.truncate(n);
    (code == 0).then_some(out)
}

fn sha256(data: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    unsafe { CC_SHA256(data.as_ptr().cast(), data.len() as u32, out.as_mut_ptr()) };
    out
}

/// From version 24 of the file the host's hash comes before the value; a value with another host's is not this cookie's.
fn unlock(locked: &[u8], key: &[u8; 16], host: &str, version: i64) -> Option<String> {
    let plain = aes(1, key, locked.strip_prefix(b"v10")?)?;
    let value = if version >= 24 { plain.strip_prefix(&sha256(host.as_bytes())[..])? } else { &plain[..] };
    String::from_utf8(value.to_vec()).ok()
}

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SecKeychainFindGenericPassword(keychain: *const c_void, service_len: u32, service: *const c_char, account_len: u32, account: *const c_char, len: *mut u32, data: *mut *mut c_void, item: *mut *mut c_void) -> i32;
    fn SecKeychainItemFreeContent(attributes: *mut c_void, data: *mut c_void) -> i32;
}

/// macOS asks the user before it hands this over, and waits for the answer.
fn chrome_key() -> Result<[u8; 16], String> {
    if fake().is_some() {
        let given = std::env::var("TASTENOTE_CHROME_KEY").map_err(|_| DENIED)?;
        return key_from(given.as_bytes()).ok_or_else(|| UNREADABLE.into());
    }
    let (service, account) = ("Chrome Safe Storage", "Chrome");
    let (mut len, mut data) = (0u32, null_mut());
    let code = unsafe { SecKeychainFindGenericPassword(null(), service.len() as u32, service.as_ptr().cast(), account.len() as u32, account.as_ptr().cast(), &mut len, &mut data, null_mut()) };
    if code != 0 || data.is_null() {
        const NOT_FOUND: i32 = -25300;
        return Err(if code == NOT_FOUND { NO_CHROME } else { DENIED }.into());
    }
    let key = key_from(unsafe { std::slice::from_raw_parts(data.cast::<u8>(), len as usize) });
    unsafe { SecKeychainItemFreeContent(null_mut(), data) };
    key.ok_or_else(|| UNREADABLE.into())
}

// ---- what the app's page may ask ----

async fn aside<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn chrome_profiles() -> Result<Vec<Profile>, String> {
    aside(|| {
        let all = profiles_in(&chrome_dir()?);
        if all.is_empty() { Err(NO_CHROME.into()) } else { Ok(all) }
    })
    .await
}

#[tauri::command]
pub async fn chrome_sites(profile: String) -> Result<Vec<Site>, String> {
    aside(move || sites_in(&cookie_file(&chrome_dir()?, &profile).ok_or(NO_CHROME)?)).await
}

#[tauri::command]
pub async fn chrome_import(app: AppHandle, profile: String, sites: Vec<String>) -> Result<Copied, String> {
    aside(move || {
        let sites: HashSet<String> = sites.into_iter().collect();
        if sites.is_empty() {
            return Ok(Copied::default());
        }
        let file = cookie_file(&chrome_dir()?, &profile).ok_or(NO_CHROME)?;
        let (cookies, unread) = cookies_in(&file, &sites, &chrome_key()?)?;
        let all = cookies.len();
        let (tx, rx) = std::sync::mpsc::channel();
        let asked = on_main(&app, move |mtm, _| Ok(put_cookies(mtm, &cookies, tx)))?;
        for _ in 0..asked {
            rx.recv_timeout(std::time::Duration::from_secs(20)).map_err(|_| UNREADABLE)?;
        }
        Ok(Copied { sites: sites.len(), cookies: asked, unread: unread + all - asked })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(db: &Db, sql: &str) {
        db.each(&CString::new(sql).unwrap(), |_| {}).unwrap();
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    /// A made-up cookie file: (host, name, value, has_expires, expires, seen, partition).
    fn made(dir: &Path, version: i64, key: &[u8; 16], rows: &[(&str, &str, &str, i64, i64, i64, &str)]) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        let file = dir.join("Cookies");
        std::fs::write(&file, b"").unwrap();
        let db = Db::open(&file).unwrap();
        run(&db, "CREATE TABLE meta (key TEXT, value TEXT)");
        run(&db, &format!("INSERT INTO meta VALUES ('version', '{version}')"));
        run(&db, "CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, last_access_utc INTEGER, has_expires INTEGER, samesite INTEGER)");
        for (host, name, value, lasts, expires, seen, part) in rows {
            let mut plain = if version >= 24 { sha256(host.as_bytes()).to_vec() } else { vec![] };
            plain.extend(value.as_bytes());
            let locked = [b"v10".to_vec(), aes(0, key, &plain).unwrap()].concat();
            run(&db, &format!("INSERT INTO cookies VALUES ('{host}', '{part}', '{name}', '', x'{}', '/', {expires}, 1, 1, {seen}, {lasts}, 1)", hex(&locked)));
        }
        file
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("tastenote-test-chrome-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn the_key_is_made_as_chrome_makes_it() {
        // PBKDF2-HMAC-SHA1("peanuts", "saltysalt", 1003 rounds, 16 bytes), worked out with Python's hashlib.
        assert_eq!(hex(&key_from(b"peanuts").unwrap()), "d9a09d499b4e1b7461f28e67972c6dbd");
        assert_eq!(hex(&sha256(b"abc"))[..16], *"ba7816bf8f01cfea");
    }

    #[test]
    fn hosts_of_one_site_are_one() {
        for (host, site) in [(".example.com", "example.com"), ("www.mail.example.com", "example.com"), ("shop.example.co.kr", "example.co.kr"), ("example.co.kr", "example.co.kr"), ("127.0.0.1", "127.0.0.1"), ("localhost", "localhost"), ("a.b.io", "b.io")] {
            assert_eq!(site_of(host), site);
        }
    }

    #[test]
    fn only_the_picked_sites_are_read_and_expired_ones_are_left() {
        let dir = scratch("read");
        let key = key_from(b"made up").unwrap();
        let later = chrome_now() + 86_400_000_000;
        for version in [23, 24] {
            let file = made(&dir.join(version.to_string()), version, &key, &[
                (".example.com", "session", "토큰, \"a;b\"=1", 1, later, 5, ""),
                ("www.example.com", "short", "x", 0, 0, 9, ""),
                ("www.example.com", "old", "x", 1, 1000, 99, ""),
                ("www.example.com", "framed", "x", 1, later, 1, "https://other.com"),
                (".bank.example", "secret", "no", 1, later, 50, ""),
            ]);
            let sites = sites_in(&file).unwrap();
            assert_eq!(sites.iter().map(|s| (s.site.as_str(), s.cookies)).collect::<Vec<_>>(), [("bank.example", 1), ("example.com", 3)]);
            let (got, unread) = cookies_in(&file, &HashSet::from(["example.com".to_string()]), &key).unwrap();
            assert_eq!(unread, 0);
            assert_eq!(got.iter().map(|c| (c.name.as_str(), c.value.as_str())).collect::<Vec<_>>(), [("session", "토큰, \"a;b\"=1"), ("short", "x")]);
            assert!(got[0].secure && got[0].http_only && got[0].same_site == Some("lax"));
            assert!((got[0].expires.unwrap() - (later / 1_000_000 - TO_1601) as f64).abs() < 1.0);
            assert_eq!(got[1].expires, None);
        }
        // The wrong key reads nothing and says so.
        let (got, unread) = cookies_in(&dir.join("24/Cookies"), &HashSet::from(["example.com".to_string()]), &key_from(b"other").unwrap()).unwrap();
        assert_eq!((got.len(), unread), (0, 2));
        let left = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(&format!("tastenote-chrome-{}-", std::process::id()))).count();
        assert_eq!(left, 0, "no copy of the cookie file stays behind");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn profiles_have_their_names_and_the_last_used_is_first() {
        let dir = scratch("profiles");
        let key = key_from(b"x").unwrap();
        made(&dir.join("Default"), 24, &key, &[]);
        made(&dir.join("Profile 1/Network"), 24, &key, &[]);
        std::fs::create_dir_all(dir.join("Profile 2")).unwrap();
        std::fs::write(dir.join("Local State"), r#"{"profile":{"last_used":"Profile 1","info_cache":{"Default":{"name":"Home"},"Profile 1":{"name":"School"},"Profile 2":{"name":"Empty"}}}}"#).unwrap();
        assert_eq!(profiles_in(&dir), [Profile { id: "Profile 1".into(), name: "School".into() }, Profile { id: "Default".into(), name: "Home".into() }]);
        assert!(cookie_file(&dir, "../Default").is_none() && cookie_file(&dir, "..").is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
