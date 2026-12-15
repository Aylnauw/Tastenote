//! Which addresses the web views may load. Pure, so it can be tested without a window.

use tauri::Url;

/// The app's own address (`lib.rs`), and in a dev build the Vite server's. No page may load either,
/// whatever host name is written: any name can point at this Mac.
const APP_PORTS: &[u16] = if cfg!(dev) { &[14523, 1420] } else { &[14523] };

/// A page the panel may show: `http` or `https`, not Tastenote's own.
pub fn may_open(url: &str) -> bool {
    Url::parse(url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https") && u.host_str().is_some() && !u.port().is_some_and(|p| APP_PORTS.contains(&p))
    })
}

/// What a frame inside a page may load: a page, or the empty documents pages build their own frames from.
pub fn may_frame(url: &str) -> bool {
    matches!(url, "about:blank" | "about:srcdoc") || may_open(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages_and_never_the_app() {
        for url in ["https://example.com/a", "http://127.0.0.1:15000/x", "http://localhost:3000", "https://ko.wikipedia.org/wiki/%ED%95%9C"] {
            assert!(may_open(url), "{url}");
        }
        for url in [
            "http://localhost:14523/",
            "http://127.0.0.1:14523/x",
            "http://[::1]:14523",
            "http://LOCALHOST.:14523",
            "https://localtest.me:14523",
            "file:///etc/hosts",
            "data:text/html,x",
            "javascript:alert(1)",
            "tauri://localhost",
            "asset://localhost/x",
            "ipc://localhost/x",
            "about:blank",
            "",
            "http://",
        ] {
            assert!(!may_open(url), "{url}");
        }
        assert!(may_frame("about:srcdoc"));
        assert!(may_frame("about:blank"));
        assert!(!may_frame("data:text/html,x"));
        assert!(!may_frame("http://localhost:14523/frame"));
    }
}
