//! A proxy on this Mac that yt-dlp and ffmpeg are told to use. Every request they make, redirects,
//! manifests and segments included, goes through it and is held to the panel's address rule
//! (`web_rules.rs`): web addresses only, never Tastenote's own.
//!
//! It listens on 127.0.0.1 alone, answers only who has this download's secret (handed to the two
//! programs in their environment, not on their command line), and ends with the download: the port
//! and every connection through it are closed.

use crate::web_rules::may_open;
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

#[derive(Default)]
struct Seen {
    stop: AtomicBool,
    refused: AtomicUsize,
    reached: AtomicBool,
    /// Both ends of every connection still going, to close them when the download is over.
    open: Mutex<HashMap<u64, TcpStream>>,
    kept: AtomicU64,
}

impl Seen {
    fn open(&self) -> MutexGuard<'_, HashMap<u64, TcpStream>> {
        self.open.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// A connection's place among the open ones. When it goes, the connection is closed and forgotten:
/// a stream of thousands of segments holds no more than those still going.
struct Kept<'a>(&'a Seen, u64);

impl<'a> Kept<'a> {
    /// None when the proxy is already going.
    fn new(seen: &'a Seen, s: &TcpStream) -> Option<Self> {
        let n = seen.kept.fetch_add(1, Ordering::SeqCst);
        seen.open().insert(n, s.try_clone().ok()?);
        let kept = Kept(seen, n);
        (!seen.stop.load(Ordering::SeqCst)).then_some(kept)
    }
}

impl Drop for Kept<'_> {
    fn drop(&mut self) {
        if let Some(s) = self.0.open().remove(&self.1) {
            let _ = s.shutdown(Shutdown::Both);
        }
    }
}

pub struct Proxy {
    at: SocketAddr,
    secret: String,
    seen: Arc<Seen>,
}

impl Proxy {
    /// With the secret in it: for the environment of yt-dlp and ffmpeg.
    pub fn url(&self) -> String {
        format!("http://{USER}:{}@{}", self.secret, self.at)
    }
    /// How many requests the address rule turned away.
    pub fn refused(&self) -> usize {
        self.seen.refused.load(Ordering::SeqCst)
    }
    /// Whether any site answered the door.
    pub fn reached(&self) -> bool {
        self.seen.reached.load(Ordering::SeqCst)
    }
}

impl Drop for Proxy {
    fn drop(&mut self) {
        self.seen.stop.store(true, Ordering::SeqCst);
        for (_, s) in self.seen.open().drain() {
            let _ = s.shutdown(Shutdown::Both);
        }
        // Wakes the accept loop so it can leave.
        let _ = TcpStream::connect(self.at);
    }
}

const USER: &str = "tastenote";

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            out.push(if i <= c.len() { char::from(ABC[(n >> (18 - 6 * i)) as usize & 63]) } else { '=' });
        }
    }
    out
}

pub fn start() -> io::Result<Proxy> {
    let mut random = [0u8; 24];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut random)?;
    let secret: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let wanted: Arc<str> = format!("Basic {}", base64(format!("{USER}:{secret}").as_bytes())).into();
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let at = listener.local_addr()?;
    let seen = Arc::new(Seen::default());
    let shared = seen.clone();
    thread::spawn(move || {
        for client in listener.incoming() {
            if shared.stop.load(Ordering::SeqCst) {
                break;
            }
            let Ok(client) = client else { continue };
            let (seen, wanted) = (shared.clone(), wanted.clone());
            thread::spawn(move || {
                let _ = serve(client, &seen, &wanted);
            });
        }
    });
    Ok(Proxy { at, secret, seen })
}

/// The request's head, and what of its body came along.
fn read_head(client: &mut TcpStream) -> io::Result<(String, Vec<u8>)> {
    let mut got = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        if let Some(end) = got.windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = got.split_off(end + 4);
            return Ok((String::from_utf8_lossy(&got).into_owned(), rest));
        }
        let n = client.read(&mut buf)?;
        if n == 0 || got.len() + n > 64 * 1024 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        got.extend_from_slice(&buf[..n]);
    }
}

fn refuse(client: &mut TcpStream, status: &str) -> io::Result<()> {
    write!(client, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
}

fn connect(host_port: &str) -> io::Result<TcpStream> {
    let mut last = io::Error::from(io::ErrorKind::NotFound);
    for addr in host_port.to_socket_addrs()? {
        match TcpStream::connect_timeout(&addr, Duration::from_secs(15)) {
            Ok(s) => return Ok(s),
            Err(e) => last = e,
        }
    }
    Err(last)
}

/// The value of the first header `name` in a request's head.
fn header_value<'a>(head: &'a str, name: &str) -> Option<&'a str> {
    head.split("\r\n").skip(1).find_map(|line| line.split_once(':').filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim()))
}

/// The rest of one request's body to the site, then its answer back, marked as the last: nothing more
/// the caller says is carried, so no second request reaches a site the rule did not see.
fn one_answer(mut client: TcpStream, mut server: TcpStream, sent: &[u8], length: u64) -> io::Result<()> {
    let first = sent.len().min(usize::try_from(length).unwrap_or(usize::MAX));
    server.write_all(&sent[..first])?;
    io::copy(&mut (&client).take(length - first as u64), &mut server)?;
    let (mut from, to) = (client.try_clone()?, server.try_clone()?);
    thread::spawn(move || {
        // Anything further, or the caller hanging up, ends both.
        let _ = from.read(&mut [0u8; 1]);
        let _ = to.shutdown(Shutdown::Both);
        let _ = from.shutdown(Shutdown::Both);
    });
    let (head, early) = read_head(&mut server)?;
    let mut out = String::new();
    for line in head.split("\r\n").filter(|l| !l.is_empty()) {
        let name = line.split(':').next().unwrap_or("").to_ascii_lowercase();
        if !matches!(name.as_str(), "connection" | "keep-alive" | "proxy-connection") {
            out.push_str(line);
            out.push_str("\r\n");
        }
    }
    out.push_str("Connection: close\r\n\r\n");
    client.write_all(out.as_bytes())?;
    client.write_all(&early)?;
    let _ = io::copy(&mut server, &mut client);
    let _ = client.shutdown(Shutdown::Both);
    Ok(())
}

/// Both ways until each side has said all it will.
fn pipe(client: TcpStream, server: TcpStream) -> io::Result<()> {
    let (mut from, mut to) = (client.try_clone()?, server.try_clone()?);
    thread::spawn(move || {
        let _ = io::copy(&mut from, &mut to);
        let _ = to.shutdown(Shutdown::Write);
    });
    let (mut from, mut to) = (server, client);
    let _ = io::copy(&mut from, &mut to);
    let _ = to.shutdown(Shutdown::Both);
    Ok(())
}

fn serve(mut client: TcpStream, seen: &Seen, wanted: &str) -> io::Result<()> {
    let Some(_client) = Kept::new(seen, &client) else {
        return Ok(());
    };
    // A caller that says nothing does not hold a thread.
    client.set_read_timeout(Some(Duration::from_secs(30)))?;
    let (head, body) = read_head(&mut client)?;
    client.set_read_timeout(None)?;
    let known = head.split("\r\n").skip(1).any(|line| {
        line.split_once(':').is_some_and(|(name, value)| name.eq_ignore_ascii_case("proxy-authorization") && value.trim() == wanted)
    });
    if !known {
        // ffmpeg asks without it first and tries again when told how.
        return write!(client, "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Tastenote\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let (method, target) = (first.next().unwrap_or(""), first.next().unwrap_or(""));

    let tunnel = method == "CONNECT";
    // For a tunnel the target is host:port; else a whole http address.
    let url = if tunnel { format!("https://{target}/") } else { target.to_string() };
    let parsed = tauri::Url::parse(&url).ok();
    let ok = may_open(&url) && parsed.as_ref().is_some_and(|u| tunnel || u.scheme() == "http");
    let Some(parsed) = parsed.filter(|_| ok) else {
        seen.refused.fetch_add(1, Ordering::SeqCst);
        return refuse(&mut client, "403 Forbidden");
    };
    let host_port = format!("{}:{}", parsed.host_str().unwrap_or(""), parsed.port_or_known_default().unwrap_or(80));
    let Ok(mut server) = connect(&host_port) else {
        return refuse(&mut client, "502 Bad Gateway");
    };
    let Some(_server) = Kept::new(seen, &server) else {
        return Ok(());
    };
    seen.reached.store(true, Ordering::SeqCst);
    if tunnel {
        client.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")?;
    } else {
        // One request a connection: what follows would be for the same site, checked or not.
        let path = match parsed.query() {
            Some(q) => format!("{}?{q}", parsed.path()),
            None => parsed.path().to_string(),
        };
        let mut out = format!("{method} {path} HTTP/1.1\r\n");
        for line in lines.filter(|l| !l.is_empty()) {
            let name = line.split(':').next().unwrap_or("").to_ascii_lowercase();
            if !matches!(name.as_str(), "connection" | "proxy-connection" | "proxy-authorization") {
                out.push_str(line);
                out.push_str("\r\n");
            }
        }
        out.push_str("Connection: close\r\n\r\n");
        server.write_all(out.as_bytes())?;
        let length = header_value(&head, "content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
        return one_answer(client, server, &body, length);
    }
    server.write_all(&body)?;
    pipe(client, server)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A site that answers every request with the request's own first line, and counts them.
    fn site() -> (u16, Arc<AtomicUsize>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let count = hits.clone();
        thread::spawn(move || {
            for c in listener.incoming() {
                let mut c = c.unwrap();
                let (head, _) = read_head(&mut c).unwrap();
                count.fetch_add(1, Ordering::SeqCst);
                let body = head.lines().next().unwrap().to_string();
                write!(c, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        (port, hits)
    }

    /// `request` as one of the two programs would send it, with the secret.
    fn ask(p: &Proxy, request: &str) -> String {
        let auth = format!("Proxy-Authorization: Basic {}\r\n", base64(format!("{USER}:{}", p.secret).as_bytes()));
        raw(p, &request.replacen("\r\n", &format!("\r\n{auth}"), 1))
    }

    fn raw(p: &Proxy, request: &str) -> String {
        let mut c = TcpStream::connect(p.at).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        c.write_all(request.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = c.read_to_string(&mut out);
        out
    }

    #[test]
    fn forwards_a_web_address() {
        let (port, hits) = site();
        let p = start().unwrap();
        let out = ask(&p, &format!("GET http://127.0.0.1:{port}/a/b?c=1 HTTP/1.1\r\nHost: x\r\n\r\n"));
        assert!(out.ends_with("GET /a/b?c=1 HTTP/1.1"), "{out}");
        assert_eq!((hits.load(Ordering::SeqCst), p.refused(), p.reached()), (1, 0, true));
    }

    #[test]
    fn tunnels_for_https() {
        let (port, _) = site();
        let p = start().unwrap();
        let out = ask(&p, &format!("CONNECT localhost:{port} HTTP/1.1\r\n\r\nGET /inside HTTP/1.1\r\n\r\n"));
        assert!(out.starts_with("HTTP/1.1 200 Connection established"), "{out}");
        assert!(out.ends_with("GET /inside HTTP/1.1"), "{out}");
    }

    #[test]
    fn never_the_app_and_only_web_addresses() {
        let p = start().unwrap();
        for request in [
            "GET http://127.0.0.1:14523/x HTTP/1.1\r\n\r\n",
            "GET http://localhost:14523/ HTTP/1.1\r\n\r\n",
            "GET http://[::1]:14523/ HTTP/1.1\r\n\r\n",
            "CONNECT localhost:14523 HTTP/1.1\r\n\r\n",
            "CONNECT [::1]:14523 HTTP/1.1\r\n\r\n",
            "GET file:///etc/hosts HTTP/1.1\r\n\r\n",
            "GET ftp://127.0.0.1/x HTTP/1.1\r\n\r\n",
            "GET /relative HTTP/1.1\r\n\r\n",
        ] {
            assert!(ask(&p, request).starts_with("HTTP/1.1 403"), "{request}");
        }
        assert_eq!((p.refused(), p.reached()), (8, false));
    }

    #[test]
    fn only_the_holder_of_the_secret_gets_anywhere() {
        let (port, hits) = site();
        let p = start().unwrap();
        for request in [
            format!("GET http://127.0.0.1:{port}/ HTTP/1.1\r\n\r\n"),
            format!("CONNECT 127.0.0.1:{port} HTTP/1.1\r\n\r\n"),
            format!("GET http://127.0.0.1:{port}/ HTTP/1.1\r\nProxy-Authorization: Basic {}\r\n\r\n", base64(b"tastenote:guess")),
            // What a web page in a browser can send: a plain request to the port.
            "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".to_string(),
        ] {
            let out = raw(&p, &request);
            assert!(out.starts_with("HTTP/1.1 407") && out.contains("Proxy-Authenticate: Basic"), "{out}");
        }
        assert_eq!((hits.load(Ordering::SeqCst), p.reached()), (0, false));
        assert!(p.url().starts_with("http://tastenote:") && p.at.ip().is_loopback());
        assert_ne!(p.secret, start().unwrap().secret);
        assert_eq!(base64(b"tastenote:x"), "dGFzdGVub3RlOng=");
    }

    /// A site that keeps the connection open whatever it is asked, and notes each request it hears.
    fn lingering_site() -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let heard = Arc::new(Mutex::new(Vec::new()));
        let shared = heard.clone();
        thread::spawn(move || {
            for c in listener.incoming() {
                let mut c = c.unwrap();
                let heard = shared.clone();
                thread::spawn(move || {
                    while let Ok((head, _)) = read_head(&mut c) {
                        heard.lock().unwrap().push(head.lines().next().unwrap().to_string());
                        if write!(c, "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\nKeep-Alive: timeout=60\r\n\r\nok").is_err() {
                            break;
                        }
                    }
                });
            }
        });
        (port, heard)
    }

    /// The next request on a connection would go to the first site unchecked, secret and all.
    #[test]
    fn one_request_a_connection_even_when_the_site_keeps_it_open() {
        let (port, heard) = lingering_site();
        let p = start().unwrap();
        let auth = base64(format!("{USER}:{}", p.secret).as_bytes());
        let mut c = TcpStream::connect(p.at).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(c, "GET http://127.0.0.1:{port}/first HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\n\r\n").unwrap();
        let mut got = Vec::new();
        let mut buf = [0u8; 1024];
        while !got.ends_with(b"ok") {
            let n = c.read(&mut buf).unwrap();
            assert!(n > 0);
            got.extend_from_slice(&buf[..n]);
        }
        let head = String::from_utf8_lossy(&got).to_ascii_lowercase();
        assert!(head.contains("connection: close") && !head.contains("keep-alive"), "{head}");
        let _ = write!(c, "GET http://127.0.0.1:14523/second HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\n\r\n");
        // The connection ends instead of carrying it anywhere.
        assert!(matches!(c.read(&mut buf), Ok(0) | Err(_)));
        thread::sleep(Duration::from_millis(200));
        assert_eq!(*heard.lock().unwrap(), ["GET /first HTTP/1.1"]);
    }

    #[test]
    fn a_body_still_on_its_way_arrives() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let got = thread::spawn(move || {
            let mut c = listener.accept().unwrap().0;
            let (_, mut body) = read_head(&mut c).unwrap();
            let mut more = [0u8; 16];
            while body.len() < 6 {
                let n = c.read(&mut more).unwrap();
                body.extend_from_slice(&more[..n]);
            }
            c.write_all(b"HTTP/1.1 204 No Content\r\n\r\n").unwrap();
            body
        });
        let p = start().unwrap();
        let auth = base64(format!("{USER}:{}", p.secret).as_bytes());
        let mut c = TcpStream::connect(p.at).unwrap();
        c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(c, "POST http://127.0.0.1:{port}/ HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\nContent-Length: 6\r\n\r\nabc").unwrap();
        thread::sleep(Duration::from_millis(150));
        c.write_all(b"def").unwrap();
        assert_eq!(got.join().unwrap(), b"abcdef");
    }

    #[test]
    fn a_connection_that_is_over_is_closed_and_forgotten() {
        let (port, _) = site();
        let p = start().unwrap();
        let start = std::time::Instant::now();
        for _ in 0..50 {
            ask(&p, &format!("GET http://127.0.0.1:{port}/ HTTP/1.1\r\n\r\n"));
            ask(&p, "GET http://127.0.0.1:14523/ HTTP/1.1\r\n\r\n");
        }
        assert!(start.elapsed() < Duration::from_secs(5), "{:?}", start.elapsed());
        thread::sleep(Duration::from_millis(200));
        assert_eq!(p.seen.open().len(), 0);
    }

    #[test]
    fn it_ends_with_the_download() {
        let quiet = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = quiet.local_addr().unwrap().port();
        let p = start().unwrap();
        let at = p.at;
        let auth = base64(format!("{USER}:{}", p.secret).as_bytes());
        let mut tunnel = TcpStream::connect(at).unwrap();
        tunnel.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(tunnel, "CONNECT 127.0.0.1:{port} HTTP/1.1\r\nProxy-Authorization: Basic {auth}\r\n\r\n").unwrap();
        let (mut held, _) = quiet.accept().unwrap();
        let mut answer = [0u8; 39];
        tunnel.read_exact(&mut answer).unwrap();
        drop(p);
        // Both ends are closed, and nobody is at the port.
        assert_eq!(tunnel.read(&mut answer).unwrap(), 0);
        held.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        assert_eq!(held.read(&mut answer).unwrap(), 0);
        thread::sleep(Duration::from_millis(200));
        assert!(TcpStream::connect(at).is_err());
    }

    #[test]
    fn a_site_that_is_not_there() {
        let p = start().unwrap();
        // A port that was just free.
        let port = TcpListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
        assert!(ask(&p, &format!("GET http://127.0.0.1:{port}/ HTTP/1.1\r\n\r\n")).starts_with("HTTP/1.1 502"));
        assert!(!p.reached());
    }
}
