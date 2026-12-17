//! Web pages: the panel, and the hidden view that takes a card's picture.
//!
//! Both are plain WKWebViews added to the main window, not Tauri webviews. A page in them has no
//! bridge to Tastenote's commands and none of its `tauri:`, `ipc:` or `asset:` protocols (Tauri gives
//! every webview of its own `asset:`, open to that webview's first address). Their cookies and storage
//! are a data store of their own. Every WebKit call runs on the main thread.

use crate::web_rules::{may_frame, may_open};
use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSView, NSWindow, NSWindowOrderingMode};
use objc2_foundation::{
    NSData, NSDate, NSDictionary, NSError, NSHTTPCookie, NSHTTPURLResponse, NSNumber, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize,
    NSString, NSURL, NSMutableURLRequest, NSUUID, ns_string,
};
use objc2_web_kit::{
    WKAudiovisualMediaTypes, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationActionPolicy,
    WKNavigationDelegate, WKNavigationResponse, WKNavigationResponsePolicy, WKPermissionDecision, WKSecurityOrigin,
    WKContentWorld, WKSnapshotConfiguration, WKUIDelegate, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore, WKWindowFeatures,
};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::mpsc::{Receiver, channel};
use std::thread::sleep;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// How long a site's own page may take to show what its picture is of, once it has loaded.
const PART_WAIT: Duration = Duration::from_secs(9);
/// The page's size when its picture is taken.
const CARD: (f64, f64) = (1280.0, 800.0);
/// The picture's width in points (twice as many pixels on a Retina screen).
const PICTURE_W: f64 = 640.0;
/// A card's picture is given up on after this, loading included.
const CARD_LOAD: Duration = Duration::from_millis(8500);
/// What a page gets to draw itself after it says it has loaded.
const SETTLE: Duration = Duration::from_millis(700);
const DOWNLOAD_REFUSED: &str = "Downloads are not supported yet";
const ADDRESS_REFUSED: &str = "Tastenote only opens web pages";
/// Without this WebKit names no browser, and sites serve their oldest page.
const BROWSER_NAME: &str = "Version/26.0 Safari/605.1.15";

/// The data store's names. A run on a scratch folder (`TASTENOTE_REFS_DIR`) has its own, so trying
/// "Clear browsing data" there never signs the user out.
const STORE: [u8; 16] = *b"tastenote.web.v1";
const SCRATCH_STORE: [u8; 16] = *b"tastenote.web.t1";

struct Ivars {
    app: AppHandle,
    /// The panel tells the user what it refused; the picture view says nothing.
    panel: bool,
    failed: RefCell<Option<String>>,
    finished: Cell<bool>,
    status: Cell<isize>,
    /// How many times a page has started loading here.
    loads: Cell<u64>,
    /// The last address asked for by the page itself: what a failed load is about.
    wanted: RefCell<String>,
}

impl Ivars {
    fn notice(&self, text: &str) {
        if self.panel
            && let Err(e) = self.app.emit_to(crate::MAIN, "web-notice", text)
        {
            eprintln!("could not tell the page: {e}");
        }
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Ivars]
    struct PageDelegate;

    unsafe impl NSObjectProtocol for PageDelegate {}

    unsafe impl WKNavigationDelegate for PageDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(&self, _view: &WKWebView, action: &WKNavigationAction, handler: &DynBlock<dyn Fn(WKNavigationActionPolicy)>) {
            let url = unsafe { action.request().URL().and_then(|u| u.absoluteString()) }.map(|s| s.to_string()).unwrap_or_default();
            // No target frame: a link that asks for a new window.
            let main = unsafe { action.targetFrame().is_none_or(|f| f.isMainFrame()) };
            let download = action.respondsToSelector(sel!(shouldPerformDownload)) && unsafe { action.shouldPerformDownload() };
            let ok = !download && if main { may_open(&url) } else { may_frame(&url) };
            if download {
                self.ivars().notice(DOWNLOAD_REFUSED);
            } else if !ok && main {
                self.ivars().notice(ADDRESS_REFUSED);
            }
            if ok && main {
                self.ivars().wanted.replace(url);
            }
            handler.call((if ok { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(&self, _view: &WKWebView, response: &WKNavigationResponse, handler: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>) {
            let http = unsafe { response.response() }.downcast::<NSHTTPURLResponse>().ok();
            let attachment = http.as_ref().is_some_and(|h| {
                h.valueForHTTPHeaderField(&NSString::from_str("Content-Disposition"))
                    .is_some_and(|v| v.to_string().trim_start().to_ascii_lowercase().starts_with("attachment"))
            });
            if attachment || !unsafe { response.canShowMIMEType() } {
                self.ivars().notice(DOWNLOAD_REFUSED);
                return handler.call((WKNavigationResponsePolicy::Cancel,));
            }
            if unsafe { response.isForMainFrame() } {
                self.ivars().status.set(http.map_or(200, |h| h.statusCode()));
            }
            handler.call((WKNavigationResponsePolicy::Allow,));
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn did_start(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            self.ivars().failed.replace(None);
            self.ivars().finished.set(false);
            self.ivars().loads.set(self.ivars().loads.get() + 1);
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn did_finish(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>) {
            self.ivars().finished.set(true);
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn did_fail(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.fail(error);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn did_fail_early(&self, _view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.fail(error);
        }
    }

    unsafe impl WKUIDelegate for PageDelegate {
        /// One page at a time: what asks for a new window opens here.
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn new_window(&self, view: &WKWebView, _config: &WKWebViewConfiguration, action: &WKNavigationAction, _features: &WKWindowFeatures) -> Option<Retained<WKWebView>> {
            let request = unsafe { action.request() };
            let url = request.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            if self.ivars().panel && may_open(&url) {
                unsafe { view.loadRequest(&request) };
            }
            None
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn capture(&self, _view: &WKWebView, _origin: &WKSecurityOrigin, _frame: &WKFrameInfo, _type: WKMediaCaptureType, handler: &DynBlock<dyn Fn(WKPermissionDecision)>) {
            handler.call((WKPermissionDecision::Deny,));
        }
    }
);

impl PageDelegate {
    fn new(mtm: MainThreadMarker, app: AppHandle, panel: bool) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(Ivars { app, panel, failed: RefCell::new(None), finished: Cell::new(false), status: Cell::new(0), loads: Cell::new(0), wanted: RefCell::new(String::new()) });
        unsafe { msg_send![super(this), init] }
    }

    fn fail(&self, error: &NSError) {
        // -999: another page was asked for first. 102: we refused what arrived (a download).
        if !matches!(error.code(), -999 | 102) {
            self.ivars().failed.replace(Some(error.localizedDescription().to_string()));
        }
    }
}

pub(crate) struct Page {
    pub(crate) view: Retained<WKWebView>,
    delegate: Retained<PageDelegate>,
}

impl Drop for Page {
    fn drop(&mut self) {
        unsafe { self.view.stopLoading() };
        self.view.removeFromSuperview();
    }
}

thread_local! {
    static PANEL: RefCell<Option<Page>> = const { RefCell::new(None) };
    static SHOT: RefCell<Option<Page>> = const { RefCell::new(None) };
}

/// Runs `f` on the main thread and waits for its answer.
pub(crate) fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(MainThreadMarker, &AppHandle) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let r = MainThreadMarker::new().ok_or_else(|| "not the main thread".to_string()).and_then(|m| f(m, &handle));
        let _ = tx.send(r);
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_secs(10)).map_err(|e| e.to_string())?
}

pub(crate) fn window(app: &AppHandle) -> Result<Retained<NSWindow>, String> {
    let w = app.get_webview_window(crate::MAIN).ok_or("no window")?;
    let ptr = w.ns_window().map_err(|e| e.to_string())?;
    unsafe { Retained::retain(ptr.cast::<NSWindow>()) }.ok_or_else(|| "no window".into())
}

fn content(app: &AppHandle) -> Result<Retained<NSView>, String> {
    window(app)?.contentView().ok_or_else(|| "the window has no content".into())
}

fn data_store(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    let responds: bool = unsafe { msg_send![WKWebsiteDataStore::class(), respondsToSelector: sel!(dataStoreForIdentifier:)] };
    if !responds {
        // Before macOS 14: nothing is remembered, rather than sharing the app's own store.
        return unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) };
    }
    let scratch = std::env::var_os("TASTENOTE_REFS_DIR").is_some_and(|v| !v.is_empty());
    let id = NSUUID::from_bytes(if scratch { SCRATCH_STORE } else { STORE });
    unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&id, mtm) }
}

/// `live`: a page on the board, whose videos play without sound by themselves, as in any browser.
pub(crate) fn new_page(mtm: MainThreadMarker, app: &AppHandle, panel: bool, live: bool, frame: NSRect) -> Page {
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        config.setWebsiteDataStore(&data_store(mtm));
        config.setApplicationNameForUserAgent(Some(&NSString::from_str(BROWSER_NAME)));
        // A page only plays sound once it is clicked, and the picture view is never clicked.
        config.setMediaTypesRequiringUserActionForPlayback(if live { WKAudiovisualMediaTypes::Audio } else { WKAudiovisualMediaTypes::All });
    }
    // A page opens nothing by itself: what it asks for without a click would replace what is being read.
    unsafe { config.preferences().setJavaScriptCanOpenWindowsAutomatically(false) };
    // Delete outside a text box would go back a page and lose what was typed in a form.
    let preferences = unsafe { config.preferences() };
    if preferences.respondsToSelector(sel!(_setBackspaceKeyNavigationEnabled:)) {
        let _: () = unsafe { msg_send![&preferences, _setBackspaceKeyNavigationEnabled: false] };
    }
    let view = unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), frame, &config) };
    let delegate = PageDelegate::new(mtm, app.clone(), panel);
    unsafe {
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        view.setAllowsBackForwardNavigationGestures(panel);
    }
    Page { view, delegate }
}

pub(crate) fn load(view: &WKWebView, url: &str) -> Result<(), String> {
    if !may_open(url) {
        return Err(ADDRESS_REFUSED.into());
    }
    let at = NSURL::URLWithString(&NSString::from_str(url)).ok_or("not an address")?;
    let request = NSMutableURLRequest::requestWithURL(&at);
    // YouTube's player plays only for an app that says which one it is (else "Error 153").
    if url.starts_with("https://www.youtube.com/embed/") {
        request.setValue_forHTTPHeaderField(Some(ns_string!("https://app.tastenote/")), ns_string!("Referer"));
    }
    unsafe { view.loadRequest(&request) };
    Ok(())
}

/// A place in the app's page, in CSS pixels from the window's top left.
#[derive(Deserialize, Clone, Copy)]
pub struct Rect {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) w: f64,
    pub(crate) h: f64,
}

fn frame_in(content: &NSView, r: Rect) -> NSRect {
    let y = if content.isFlipped() { r.y } else { content.bounds().size.height - r.y - r.h };
    NSRect::new(NSPoint::new(r.x, y), NSSize::new(r.w.max(0.0), r.h.max(0.0)))
}

/// Keys go back to the app's own page.
fn focus_app(app: &AppHandle) -> Result<(), String> {
    let window = window(app)?;
    let ours = |v: &NSView| {
        let same = |p: &RefCell<Option<Page>>| p.borrow().as_ref().is_some_and(|p| std::ptr::eq::<NSView>(&**p.view, v));
        PANEL.with(same) || SHOT.with(same)
    };
    for v in content(app)?.subviews().iter() {
        if v.downcast_ref::<WKWebView>().is_some() && !ours(&v) {
            window.makeFirstResponder(Some(&v));
        }
    }
    Ok(())
}

/// True when the key window's first responder is the web panel's page, a page on the board, or something inside one. Main thread only.
pub fn panel_has_focus(app: &AppHandle) -> bool {
    if crate::live::has_focus() {
        return true;
    }
    let Ok(window) = window(app) else { return false };
    let Some(mut at) = window.firstResponder().and_then(|r| r.downcast::<NSView>().ok()) else { return false };
    PANEL.with(|p| {
        let p = p.borrow();
        let Some(page) = p.as_ref() else { return false };
        let panel: &NSView = &page.view;
        loop {
            if std::ptr::eq::<NSView>(&*at, panel) {
                return true;
            }
            match unsafe { at.superview() } {
                Some(up) => at = up,
                None => return false,
            }
        }
    })
}

fn with_panel<T>(f: impl FnOnce(&Page) -> Result<T, String>) -> Result<T, String> {
    PANEL.with(|p| f(p.borrow().as_ref().ok_or("no page is open")?))
}

#[tauri::command(async)]
pub fn web_open(app: AppHandle, url: String, rect: Rect) -> Result<(), String> {
    on_main(&app, move |mtm, app| {
        let content = content(app)?;
        PANEL.with(|p| {
            let mut p = p.borrow_mut();
            let page = p.get_or_insert_with(|| {
                let page = new_page(mtm, app, true, false, frame_in(&content, rect));
                content.addSubview(&page.view);
                page
            });
            page.view.setFrame(frame_in(&content, rect));
            page.view.setHidden(false);
            load(&page.view, &url)
        })
    })
}

/// Moves the page to `rect`; `None` hides it (something of the app's is drawn where it was).
#[tauri::command(async)]
pub fn web_place(app: AppHandle, rect: Option<Rect>) -> Result<(), String> {
    on_main(&app, move |_, app| {
        let content = content(app)?;
        with_panel(|p| {
            if let Some(r) = rect {
                p.view.setFrame(frame_in(&content, r));
            }
            p.view.setHidden(rect.is_none());
            Ok(())
        })?;
        if rect.is_none() {
            focus_app(app)?;
        }
        Ok(())
    })
}

#[tauri::command(async)]
pub fn web_close(app: AppHandle) -> Result<(), String> {
    on_main(&app, |_, app| {
        let gone = PANEL.with(|p| p.borrow_mut().take());
        drop(gone);
        focus_app(app)
    })
}

#[tauri::command(async)]
pub fn web_go(app: AppHandle, action: String) -> Result<(), String> {
    on_main(&app, move |_, _| {
        with_panel(|p| {
            unsafe {
                match action.as_str() {
                    "back" => drop(p.view.goBack()),
                    "forward" => drop(p.view.goForward()),
                    "reload" => drop(p.view.reload()),
                    other => return Err(format!("unknown action: {other}")),
                }
            }
            Ok(())
        })
    })
}

#[tauri::command(async)]
pub fn web_load(app: AppHandle, url: String) -> Result<(), String> {
    on_main(&app, move |_, _| with_panel(|p| load(&p.view, &url)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageState {
    url: String,
    title: String,
    can_back: bool,
    /// How many pages Back can go: grows when a link is followed, not when a page rewrites its address.
    depth: usize,
    can_forward: bool,
    loading: bool,
    failed: Option<String>,
}

pub(crate) fn state_of(p: &Page) -> PageState {
    unsafe {
        let failed = p.delegate.ivars().failed.borrow().clone();
        let shown = p.view.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
        PageState {
            // A load that fails leaves WebKit's address on the page before: say which one failed.
            url: if failed.is_some() { p.delegate.ivars().wanted.borrow().clone() } else { shown },
            title: p.view.title().map(|s| s.to_string()).unwrap_or_default(),
            can_back: p.view.canGoBack(),
            depth: p.view.backForwardList().backList().count(),
            can_forward: p.view.canGoForward(),
            loading: p.view.isLoading(),
            failed,
        }
    }
}

#[tauri::command(async)]
pub fn web_state(app: AppHandle) -> Result<Option<PageState>, String> {
    on_main(&app, |_, _| Ok(PANEL.with(|p| p.borrow().as_ref().map(state_of))))
}

/// The answer of a WebKit call that takes a completion block.
fn wait<T>(rx: Receiver<Result<T, String>>, limit: Duration) -> Result<T, String> {
    rx.recv_timeout(limit).map_err(|_| "the page did not answer".to_string())?
}

fn png(image: &NSImage) -> Option<Vec<u8>> {
    let tiff = image.TIFFRepresentation()?;
    let rep = NSBitmapImageRep::imageRepWithData(&tiff)?;
    let data = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::<NSString, AnyObject>::new()) }?;
    Some(data.to_vec())
}

type Pick = fn() -> &'static std::thread::LocalKey<RefCell<Option<Page>>>;

/// What of a page a picture is of.
#[derive(Clone, Copy)]
enum Area {
    Whole,
    /// The top, in the shape of a card's picture.
    Top,
    Part(Rect),
}

/// What the view shows now, as a PNG.
fn snapshot(app: &AppHandle, pick: Pick, area: Area) -> Result<Vec<u8>, String> {
    shoot(app, area, move |f| pick().with(|p| f(p.borrow().as_ref().ok_or("no page is open")?)))
}

/// The top of a page, in the shape of a card's picture. `find` hands it the page, on the main thread.
pub(crate) fn picture_of(app: &AppHandle, find: impl FnOnce(&dyn Fn(&Page) -> Result<(), String>) -> Result<(), String> + Send + 'static) -> Result<Vec<u8>, String> {
    shoot(app, Area::Top, find)
}

fn shoot(app: &AppHandle, area: Area, find: impl FnOnce(&dyn Fn(&Page) -> Result<(), String>) -> Result<(), String> + Send + 'static) -> Result<Vec<u8>, String> {
    let (tx, rx) = channel();
    on_main(app, move |mtm, _| {
        find(&|page: &Page| {
            let tx = tx.clone();
            let config = unsafe { WKSnapshotConfiguration::new(mtm) };
            unsafe { config.setSnapshotWidth(Some(&NSNumber::new_f64(PICTURE_W))) };
            let size = page.view.bounds().size;
            // A view's own points start at its top left in WebKit.
            match area {
                Area::Top if size.height > size.width * CARD.1 / CARD.0 => unsafe {
                    config.setRect(NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size.width, size.width * CARD.1 / CARD.0)));
                },
                Area::Part(r) => unsafe { config.setRect(NSRect::new(NSPoint::new(r.x, r.y), NSSize::new(r.w, r.h))) },
                _ => {}
            }
            let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                let r = match unsafe { image.as_ref() } {
                    Some(image) => png(image).ok_or_else(|| "the picture could not be made".to_string()),
                    None => Err(unsafe { error.as_ref() }.map_or_else(|| "no picture".into(), |e| e.localizedDescription().to_string())),
                };
                let _ = tx.send(r);
            });
            unsafe { page.view.takeSnapshotWithConfiguration_completionHandler(Some(&config), &done) };
            Ok(())
        })
    })?;
    wait(rx, Duration::from_secs(5))
}

/// `<root>/<board>/.thumbs/<file>.png`, only inside a board that is there: a picture that comes late
/// never brings a renamed or deleted board back.
fn picture_path(root: &Path, board: &str, file: &str) -> Result<PathBuf, String> {
    crate::store::board_name_ok(board)?;
    if file.starts_with('.') || file.contains(['/', '\\', '\0']) || !file.ends_with(".md") {
        return Err(format!("bad card name: {file:?}"));
    }
    let dir = crate::store::resolve_target(root, board)?;
    if !dir.is_dir() {
        return Err(format!("no such board: {board}"));
    }
    match std::fs::create_dir(dir.join(".thumbs")) {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e.to_string()),
        _ => {}
    }
    crate::store::resolve_target(root, &format!("{board}/.thumbs/{file}.png"))
}

pub(crate) fn write_picture(board: &str, file: &str, bytes: &[u8]) -> Result<(), String> {
    crate::store::write_atomic(&picture_path(&crate::store::root_path()?, board, file)?, bytes)
}

/// The picture of the page in the panel, as it shows now.
#[tauri::command]
pub async fn web_picture(app: AppHandle, board: String, file: String, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let was = expect_page(&app, &url)?;
        let picture = snapshot(&app, || &PANEL, Area::Top)?;
        still_on(&app, &was)?;
        write_picture(&board, &file, &picture)
    })
        .await
        .map_err(|e| e.to_string())?
}

/// Puts `cookies` in the pages' own store; each answers on `done` once it is in. Returns how many were put.
pub(crate) fn put_cookies(mtm: MainThreadMarker, cookies: &[crate::chrome::Cookie], done: std::sync::mpsc::Sender<()>) -> usize {
    let store = unsafe { data_store(mtm).httpCookieStore() };
    let mut put = 0;
    for c in cookies {
        let Some(cookie) = http_cookie(c) else { continue };
        let done = done.clone();
        let then = RcBlock::new(move || {
            let _ = done.send(());
        });
        unsafe { store.setCookie_completionHandler(&cookie, Some(&then)) };
        put += 1;
    }
    put
}

fn http_cookie(c: &crate::chrome::Cookie) -> Option<Retained<NSHTTPCookie>> {
    let text = |s: &str| -> Retained<AnyObject> { NSString::from_str(s).into() };
    let mut of: Vec<(&str, Retained<AnyObject>)> = vec![("Name", text(&c.name)), ("Value", text(&c.value)), ("Domain", text(&c.host)), ("Path", text(&c.path))];
    if c.secure {
        of.push(("Secure", text("TRUE")));
    }
    // Not among the public names, but read: the test below watches that it is.
    if c.http_only {
        of.push(("HttpOnly", text("TRUE")));
    }
    if let Some(s) = c.same_site {
        of.push(("SameSite", text(s)));
    }
    match c.expires {
        Some(t) => of.push(("Expires", NSDate::dateWithTimeIntervalSince1970(t).into())),
        None => of.push(("Discard", text("TRUE"))),
    }
    let names: Vec<Retained<NSString>> = of.iter().map(|(k, _)| NSString::from_str(k)).collect();
    let names: Vec<&NSString> = names.iter().map(|k| &**k).collect();
    let values: Vec<&AnyObject> = of.iter().map(|(_, v)| &**v).collect();
    let all = NSDictionary::<NSString, AnyObject>::from_slices(&names, &values);
    unsafe { NSHTTPCookie::cookieWithProperties(&all) }
}

/// Every cookie and everything sites stored in the panel's own data store. Safari's and Chrome's are theirs.
#[tauri::command]
pub async fn web_clear(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = channel();
        on_main(&app, move |mtm, _| {
            let done = RcBlock::new(move || {
                let _ = tx.send(Ok(()));
            });
            unsafe {
                let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
                data_store(mtm).removeDataOfTypes_modifiedSince_completionHandler(&types, &NSDate::distantPast(), &done);
            }
            Ok(())
        })?;
        wait(rx, Duration::from_secs(30))?;
        // What the open page still holds in memory goes with a reload.
        on_main(&app, |_, _| {
            PANEL.with(|p| {
                if let Some(p) = p.borrow().as_ref() {
                    unsafe { p.view.reload() };
                }
            });
            Ok(())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Which page the panel is on: its view, how many loads it has started, and its address.
type OnPage = (usize, u64, String);

fn on_page(app: &AppHandle) -> Result<OnPage, String> {
    on_main(app, |_, _| with_panel(|p| Ok((Retained::as_ptr(&p.view) as usize, p.delegate.ivars().loads.get(), state_of(p).url))))
}

/// An address without its query and #part: what a page changes while it is scrolled stays the same page.
fn path_of(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

const PAGE_CHANGED: &str = "The page changed. Try again on the page you want.";

/// Errs unless the panel is still on the page `was`.
fn still_on(app: &AppHandle, was: &OnPage) -> Result<(), String> {
    let now = on_page(app)?;
    if (now.0, now.1, path_of(&now.2)) != (was.0, was.1, path_of(&was.2)) {
        return Err(PAGE_CHANGED.to_string());
    }
    Ok(())
}

/// The page the panel is on, which must still be `url`.
fn expect_page(app: &AppHandle, url: &str) -> Result<OnPage, String> {
    let now = on_page(app)?;
    if path_of(&now.2) != path_of(url) {
        return Err(PAGE_CHANGED.to_string());
    }
    Ok(now)
}

/// The panel's picture for the screen only: what stands where the page was while a menu or dialog is over it.
#[tauri::command]
pub async fn web_still(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || snapshot(&app, || &PANEL, Area::Whole).map(tauri::ipc::Response::new))
        .await
        .map_err(|e| e.to_string())?
}

/// Pictures are taken one at a time.
static QUEUE: Mutex<()> = Mutex::new(());

/// A site's own page to take the picture from, and what to take of it (src/web/sites.ts).
#[derive(Deserialize, Clone)]
pub struct Shot {
    url: String,
    w: f64,
    h: f64,
    /// The body of an async function: waits for the part to show and returns a `Part` as JSON, or "" when there is none.
    script: String,
}

#[derive(Deserialize)]
struct Part {
    title: String,
    rect: Rect,
}

/// The part's rectangle inside a `w` by `h` view, or `None` when next to nothing of it is there.
fn inside(r: Rect, w: f64, h: f64) -> Option<Rect> {
    let (x, y) = (r.x.max(0.0), r.y.max(0.0));
    let part = Rect { x, y, w: (r.x + r.w).min(w) - x, h: (r.y + r.h).min(h) - y };
    (part.w >= 40.0 && part.h >= 40.0).then_some(part)
}

fn card_picture(app: &AppHandle, url: String, shot: Option<Shot>, board: &str, file: &str) -> Result<Option<String>, String> {
    let start = Instant::now();
    let (url, size) = shot.as_ref().map_or((url, CARD), |s| (s.url.clone(), (s.w.clamp(200.0, 1600.0), s.h.clamp(200.0, 1600.0))));
    on_main(app, move |mtm, app| {
        let content = content(app)?;
        let page = new_page(mtm, app, false, false, NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size.0, size.1)));
        // Under the app's own page: drawn, but never seen or clicked.
        content.addSubview_positioned_relativeTo(&page.view, NSWindowOrderingMode::Below, None);
        load(&page.view, &url)?;
        SHOT.with(|s| s.replace(Some(page)));
        Ok(())
    })?;
    let title = loop {
        sleep(Duration::from_millis(100));
        let (failed, finished, loading, status, title) = on_main(app, |_, _| {
            SHOT.with(|s| {
                let s = s.borrow();
                let p = s.as_ref().ok_or("the page is gone")?;
                let i = p.delegate.ivars();
                let state = state_of(p);
                Ok((i.failed.borrow().is_some(), i.finished.get(), state.loading, i.status.get(), state.title))
            })
        })?;
        if failed || status >= 400 {
            return Ok(None);
        }
        if finished && !loading {
            break title;
        }
        if start.elapsed() > CARD_LOAD {
            // Something has arrived but a slow part is still loading: take what there is.
            if status == 0 {
                return Ok(None);
            }
            break title;
        }
    };
    if let Some(s) = shot {
        let said = run_in_page(app, || &SHOT, s.script, PART_WAIT)?;
        let Ok(part) = serde_json::from_str::<Part>(&said) else { return Ok(None) };
        let Some(rect) = inside(part.rect, size.0, size.1) else { return Ok(None) };
        write_picture(board, file, &snapshot(app, || &SHOT, Area::Part(rect))?)?;
        return Ok(Some(part.title));
    }
    sleep(SETTLE);
    write_picture(board, file, &snapshot(app, || &SHOT, Area::Top)?)?;
    Ok(Some(title))
}

/// Loads `url` behind the app and keeps its picture for the card `file`. The page's title, or `None`
/// when the page did not load (the card stays a plain link). `shot`: where the site shows it cleanest;
/// when that does not work out, the page itself is pictured.
#[tauri::command]
pub async fn web_card(app: AppHandle, url: String, board: String, file: String, shot: Option<Shot>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = QUEUE.lock().unwrap_or_else(|e| e.into_inner());
        let clean = shot.and_then(|s| {
            card_picture(&app, url.clone(), Some(s), &board, &file).unwrap_or_else(|e| {
                eprintln!("the clean preview did not work, taking the page: {e}");
                None
            })
        });
        let r = if clean.is_some() { Ok(clean) } else { card_picture(&app, url, None, &board, &file) };
        let _ = on_main(&app, |_, _| {
            let gone = SHOT.with(|s| s.borrow_mut().take());
            drop(gone);
            Ok(())
        });
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn a_copied_cookie_keeps_what_guards_it() {
        // macOS keeps none longer than 400 days.
        let soon = (NSDate::now().timeIntervalSince1970() + 86_400.0).floor();
        let c = crate::chrome::Cookie { host: ".example.com".into(), name: "s".into(), value: "a, \"b\";=c".into(), path: "/in".into(), expires: Some(soon), secure: true, http_only: true, same_site: Some("strict") };
        let h = http_cookie(&c).unwrap();
        assert!(h.isHTTPOnly() && h.isSecure() && !h.isSessionOnly());
        assert_eq!((h.value().to_string(), h.domain().to_string(), h.path().to_string()), (c.value.clone(), ".example.com".into(), "/in".into()));
        assert_eq!(h.expiresDate().unwrap().timeIntervalSince1970(), soon);
        assert_eq!(h.sameSitePolicy().unwrap().to_string(), "strict");
        let plain = http_cookie(&crate::chrome::Cookie { host: "www.example.com".into(), expires: None, secure: false, http_only: false, same_site: None, ..c }).unwrap();
        assert!(!plain.isHTTPOnly() && !plain.isSecure() && plain.isSessionOnly());
        // Without the dot it stays with that one host.
        assert_eq!(plain.domain().to_string(), "www.example.com");
    }

    #[test]
    fn a_saved_page_never_replaces_one_and_needs_its_board() {
        let root = std::env::temp_dir().join(format!("tastenote-test-saved-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("A")).unwrap();
        assert_eq!(save_new(&root, "A", "한 페이지", "pdf", b"one").unwrap(), "한 페이지.pdf");
        assert_eq!(save_new(&root, "A", "한 페이지", "pdf", b"two").unwrap(), "한 페이지 (2).pdf");
        assert_eq!(fs::read(root.join("A/Saved pages/한 페이지.pdf")).unwrap(), b"one");
        assert_eq!(fs::read(root.join("A/Saved pages/한 페이지 (2).pdf")).unwrap(), b"two");
        std::fs::remove_file(root.join("A/Saved pages/한 페이지.pdf")).unwrap();
        assert_eq!(save_new(&root, "A", "한 페이지", "pdf", b"three").unwrap(), "한 페이지 (3).pdf");
        assert!(save_new(&root, "Gone", "x", "pdf", b"x").is_err());
        assert!(!root.join("Gone").exists());
        for stem in ["", "../x", ".x", "a/b"] {
            assert!(save_new(&root, "A", stem, "pdf", b"x").is_err(), "{stem}");
        }
        fs::remove_dir_all(&root).unwrap();
    }

    /// Not part of WebKit's public API: if it goes, Delete goes back a page again, and this says so.
    #[test]
    fn delete_can_still_be_kept_from_going_back() {
        assert!(objc2_web_kit::WKPreferences::class().instance_method(sel!(_setBackspaceKeyNavigationEnabled:)).is_some());
    }

    #[test]
    fn a_part_is_cut_to_the_view() {
        let r = inside(Rect { x: -5.0, y: 50.0, w: 400.0, h: 5000.0 }, 300.0, 900.0).expect("a part");
        assert_eq!((r.x, r.y, r.w, r.h), (0.0, 50.0, 300.0, 850.0));
        assert!(inside(Rect { x: 0.0, y: 950.0, w: 300.0, h: 100.0 }, 300.0, 900.0).is_none());
        assert!(inside(Rect { x: 0.0, y: 0.0, w: 0.0, h: 0.0 }, 300.0, 900.0).is_none());
    }

    #[test]
    fn a_picture_goes_only_into_a_board_that_is_there() {
        let root = std::env::temp_dir().join(format!("tastenote-test-web-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("A")).unwrap();
        assert_eq!(picture_path(&root, "A", "x.md").unwrap(), root.join("A/.thumbs/x.md.png"));
        assert!(picture_path(&root, "Gone", "x.md").is_err());
        assert!(!root.join("Gone").exists());
        for (board, file) in [("..", "x.md"), (".thumbs", "x.md"), ("A/B", "x.md"), ("A", "../x.md"), ("A", ".x.md"), ("A", "x.png")] {
            assert!(picture_path(&root, board, file).is_err(), "{board} {file}");
        }
        fs::remove_dir_all(&root).unwrap();
    }
}

// ---------- saving ----------

/** The folder of a board's saved pages. A subfolder: nothing in it is ever a card or an Inbox file. */
const SAVED_DIR: &str = "Saved pages";

fn saved_dir(root: &Path, board: &str, folder: &str) -> Result<PathBuf, String> {
    crate::store::board_name_ok(board)?;
    let dir = crate::store::resolve_target(root, board)?;
    if !dir.is_dir() {
        return Err(format!("no such board: {board}"));
    }
    crate::store::resolve_target(root, &format!("{board}/{folder}"))
}

/// A card's name as the start of a saved file's: one plain name.
fn stem_ok(stem: &str) -> Result<(), String> {
    if stem.is_empty() || stem.starts_with('.') || stem.contains(['/', '\\', '\0']) {
        return Err(format!("bad card name: {stem:?}"));
    }
    Ok(())
}

/// Writes `bytes` as "<stem>.<ext>", or "<stem> (2).<ext>" and on: a file already there is never
/// written over. Only into a board that is there. Returns the name.
fn save_new(root: &Path, board: &str, stem: &str, ext: &str, bytes: &[u8]) -> Result<String, String> {
    save_in(root, board, SAVED_DIR, stem, ext, bytes)
}

/// The same, in another subfolder of the board.
pub(crate) fn save_in(root: &Path, board: &str, folder: &str, stem: &str, ext: &str, bytes: &[u8]) -> Result<String, String> {
    stem_ok(stem)?;
    let dir = saved_dir(root, board, folder)?;
    match std::fs::create_dir(&dir) {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e.to_string()),
        _ => {}
    }
    // After the newest, not into a gap: the highest number is the one shown.
    let first = newest(&dir, stem, ext) + 1;
    for n in first..first + 1000 {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem} ({n}).{ext}") };
        match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(&name)) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes) {
                    // Half a file is not a saved page.
                    let _ = std::fs::remove_file(dir.join(&name));
                    return Err(e.to_string());
                }
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("too many saved files of this name".into())
}

/// The highest number of "<stem>.<ext>" (1) and "<stem> (n).<ext>" in `dir`; 0 without one.
fn newest(dir: &Path, stem: &str, ext: &str) -> u32 {
    let nfc = |s: &str| icu_normalizer::ComposingNormalizerBorrowed::new_nfc().normalize(s).into_owned();
    let (stem, end) = (nfc(stem), format!(".{ext}"));
    let number = |name: String| -> Option<u32> {
        let name = nfc(&name);
        let rest = name.strip_suffix(&end)?.strip_prefix(&stem)?;
        if rest.is_empty() { Some(1) } else { rest.strip_prefix(" (")?.strip_suffix(')')?.parse().ok() }
    };
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries.flatten().filter_map(|e| number(e.file_name().into_string().ok()?)).max().unwrap_or(0)
}

/// Scrolls the whole page so what loads on scrolling is there, then goes back to the top. Runs apart
/// from the page's own scripts. "growing": past the limit, or still not done in time.
const SCROLL: &str = r#"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = Date.now();
const height = () => document.documentElement.scrollHeight;
const was = scrollY;
for (let y = 0; y < height(); y += innerHeight * 0.75) {
  if (height() > 100000 || Date.now() - start > 50000) { scrollTo(0, was); return "growing"; }
  scrollTo(0, y);
  await sleep(90);
}
await Promise.race([
  Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.addEventListener("load", r); i.addEventListener("error", r); }))),
  sleep(5000),
]);
scrollTo(0, 0);
await sleep(200);
return "ok";
"#;

const TOO_LONG: &str = "The page keeps growing. Press Save PDF again to save what has loaded.";

/// The address whose scrolling was given up: the next Save PDF takes it as it is.
static GIVEN_UP: Mutex<Option<String>> = Mutex::new(None);

/// Runs `script` (the body of an async function) in the page of `pick`, in a world of the app's own,
/// and waits for the string it returns.
fn run_in_page(app: &AppHandle, pick: Pick, script: impl Into<String>, limit: Duration) -> Result<String, String> {
    let (tx, rx) = channel();
    let script = script.into();
    on_main(app, move |mtm, _| {
        pick().with(|p| {
            let p = p.borrow();
            let p = p.as_ref().ok_or("no page is open")?;
            let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                let r = match unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>()) {
                    Some(s) => Ok(s.to_string()),
                    None => Err(unsafe { error.as_ref() }.map_or_else(|| "the page did not answer".into(), |e| e.localizedDescription().to_string())),
                };
                let _ = tx.send(r);
            });
            unsafe {
                p.view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(&NSString::from_str(&script), None, None, &WKContentWorld::defaultClientWorld(mtm), Some(&done));
            }
            Ok(())
        })
    })?;
    wait(rx, limit)
}

fn pdf_of_panel(app: &AppHandle) -> Result<Vec<u8>, String> {
    let (tx, rx) = channel();
    on_main(app, move |_, _| {
        with_panel(|p| {
            let done = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
                let r = match unsafe { data.as_ref() } {
                    Some(d) => Ok(d.to_vec()),
                    None => Err(unsafe { error.as_ref() }.map_or_else(|| "no PDF".into(), |e| e.localizedDescription().to_string())),
                };
                let _ = tx.send(r);
            });
            // No rectangle: the whole page, as it is on screen.
            unsafe { p.view.createPDFWithConfiguration_completionHandler(None, &done) };
            Ok(())
        })
    })?;
    wait(rx, Duration::from_secs(30))
}

/// The page in the panel as one long PDF among the board's saved pages; the file's name.
#[tauri::command]
pub async fn web_pdf(app: AppHandle, board: String, stem: String, url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = crate::store::root_path()?;
        saved_dir(&root, &board, SAVED_DIR)?;
        stem_ok(&stem)?;
        let was = expect_page(&app, &url)?;
        let as_it_is = GIVEN_UP.lock().unwrap_or_else(|e| e.into_inner()).take() == Some(url.clone());
        if !as_it_is {
            let scrolled = run_in_page(&app, || &PANEL, SCROLL, Duration::from_secs(60));
            // Moved on while it was being scrolled: not a page that keeps growing.
            still_on(&app, &was)?;
            if !matches!(&scrolled, Ok(s) if s == "ok") {
                GIVEN_UP.lock().unwrap_or_else(|e| e.into_inner()).replace(url);
                return Err(TOO_LONG.to_string());
            }
        }
        let pdf = pdf_of_panel(&app)?;
        still_on(&app, &was)?;
        save_new(&root, &board, &stem, "pdf", &pdf)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The page's address, title and HTML, for the app to take the text from. At most 5 MB of HTML.
const PAGE: &str = "return JSON.stringify({ url: location.href, title: document.title, html: document.documentElement.outerHTML.slice(0, 5000000) });";

#[tauri::command]
pub async fn web_html(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_in_page(&app, || &PANEL, PAGE, Duration::from_secs(20)))
        .await
        .map_err(|e| e.to_string())?
}

/// The page's text, as the app made it, among the board's saved pages; the file's name.
#[tauri::command(async)]
pub fn web_save_text(board: String, stem: String, text: String) -> Result<String, String> {
    save_new(&crate::store::root_path()?, &board, &stem, "md", text.as_bytes())
}

/// Opens a saved PDF in Preview.
#[tauri::command(async)]
pub fn web_open_saved(board: String, name: String) -> Result<(), String> {
    let root = crate::store::root_path()?;
    if !name.ends_with(".pdf") || name.starts_with('.') || name.contains(['/', '\\', '\0']) {
        return Err(format!("not a saved PDF: {name:?}"));
    }
    let path = saved_dir(&root, &board, SAVED_DIR)?.join(&name);
    if !path.is_file() {
        return Err("The PDF is not there any more.".into());
    }
    tauri_plugin_opener::open_path(path, Some("Preview")).map_err(|e| e.to_string())
}
