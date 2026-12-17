//! Live web pages on the board, drawn behind the app's own page.
//!
//! `World` is one flipped view under the app's web view. Its bounds are the part of the board that is on
//! screen, so panning and zooming the board is one change of bounds, however many pages there are. The app's
//! web view is see-through where a page is; `route` hands the page in use its clicks, scrolling and keys.
//!
//! A page that is not shown sleeps: its view is gone, and its history and scroll place are kept for when it
//! comes back.

use crate::web::{Page, PageState, Rect, load, new_page, on_main, picture_of, state_of, window};
use crate::web_rules::may_open;
use block2::RcBlock;
use objc2::encode::{Encoding, RefEncode};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{NSColor, NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSView, NSWindow, NSWindowOrderingMode};
use objc2_foundation::{NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, ns_string};
use objc2_web_kit::{WKContentWorld, WKScriptMessage, WKScriptMessageHandler, WKUserContentController, WKUserScript, WKUserScriptInjectionTime, WKWebView};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;
use std::collections::HashMap;
use std::ptr::NonNull;
use tauri::{AppHandle, Emitter};

/// The channel the app's page talks on. Its messages reach the main thread without a round trip.
const CHANNEL: &str = "tastenoteLive";
/// The channel a page's link script talks on, in a world of its own: the page's scripts cannot reach it.
const LINKS: &str = "tastenoteLinks";
/// Says which link is being dragged, in place of WebKit's own drag.
const LINK_SCRIPT: &str = "addEventListener('dragstart', (e) => {
  const a = e.target?.closest?.('a[href]') ?? e.target?.parentElement?.closest('a[href]');
  if (!a || !/^https?:/.test(a.href)) return;
  e.preventDefault();
  webkit.messageHandlers.tastenoteLinks.postMessage(JSON.stringify({ url: a.href, text: (a.innerText || a.title || a.querySelector('img')?.alt || '').trim().slice(0, 200) }));
}, true);";
/// Shows a page's video alone.
const ONLY_SCRIPT: &str = include_str!("only_video.js");
/// Pages asleep that keep their place; the oldest goes first.
const ASLEEP_MAX: usize = 60;

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Message {
    /// Where the board is: the canvas in the window, and the board's offset and zoom in it.
    View { at: Rect, x: f64, y: f64, z: f64 },
    /// Every page that is awake, in board coordinates. One that is not named goes to sleep.
    Pages { list: Vec<Spot> },
    /// Where the pointer goes to a page, and what of the app's lies over it, in window coordinates.
    Hit { on: Vec<Rect>, over: Vec<Rect> },
    /// Back, forward, reload, or another address.
    Go { id: String, action: String },
    /// The board's color, seen around the pages.
    Color { r: f64, g: f64, b: f64 },
    /// The keys go back to the app.
    Keys,
}

#[derive(Deserialize)]
struct Spot {
    id: String,
    url: String,
    at: Rect,
    /// Awake but not drawn: another page fills the window.
    #[serde(default)]
    hidden: bool,
    /// A video alone. It starts afresh when it wakes: there is no place to keep.
    #[serde(default)]
    video: bool,
    /// The address is a whole page, of which only the video is shown.
    #[serde(default)]
    only: bool,
    /// It fills the window: no round corners.
    #[serde(default)]
    full: bool,
}

/// A link being dragged out of a page.
#[derive(Deserialize, Clone)]
struct Link {
    url: String,
    text: String,
}

#[derive(Serialize, Clone)]
struct LinkDrag {
    phase: &'static str,
    id: String,
    url: String,
    text: String,
    x: f64,
    y: f64,
}

struct Placed {
    page: Page,
    /// Rounds the page's corners; the page fills it.
    holder: Retained<NSView>,
    video: bool,
}

#[derive(Default)]
struct State {
    app: Option<AppHandle>,
    front: Option<Retained<WKWebView>>,
    world: Option<Retained<World>>,
    /// The page a press began in.
    held: Option<Retained<NSView>>,
    pages: HashMap<String, Placed>,
    on: Vec<Rect>,
    over: Vec<Rect>,
    /// The link on its way out of the page with this id.
    link: Option<(String, Link)>,
    asleep: Vec<(String, Retained<AnyObject>)>,
    ears: Option<Retained<Ears>>,
}

/// A CGColorRef, only ever passed along.
#[repr(C)]
struct CgColor([u8; 0]);

unsafe impl RefEncode for CgColor {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("CGColor", &[]));
}

thread_local! {
    static STATE: RefCell<State> = RefCell::new(State::default());
}

define_class!(
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    struct World;

    impl World {
        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }
    }
);

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    struct Ears;

    unsafe impl NSObjectProtocol for Ears {}

    unsafe impl WKScriptMessageHandler for Ears {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn heard(&self, _c: &WKUserContentController, message: &WKScriptMessage) {
            let Ok(body) = unsafe { message.body() }.downcast::<NSString>() else { return };
            if unsafe { message.name() }.to_string() == LINKS {
                if let Ok(link) = serde_json::from_str::<Link>(&body.to_string()) {
                    link_out(unsafe { message.webView() }, link);
                }
                return;
            }
            match serde_json::from_str::<Message>(&body.to_string()) {
                Ok(m) => {
                    if let Err(e) = obey(m, self.mtm()) {
                        eprintln!("live: {e}");
                    }
                }
                Err(e) => eprintln!("live: not understood: {e}"),
            }
        }
    }
);

fn rect(r: Rect) -> NSRect {
    NSRect::new(NSPoint::new(r.x, r.y), NSSize::new(r.w.max(1.0), r.h.max(1.0)))
}

fn obey(m: Message, mtm: MainThreadMarker) -> Result<(), String> {
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        let s = &mut *s;
        let world = s.world.clone().ok_or("not started")?;
        match m {
            Message::View { at, x, y, z } => {
                let up = unsafe { world.superview() }.ok_or("no window")?;
                let top = if up.isFlipped() { at.y } else { up.bounds().size.height - at.y - at.h };
                let frame = NSRect::new(NSPoint::new(at.x, top), NSSize::new(at.w, at.h));
                if world.frame() != frame {
                    world.setFrame(frame);
                }
                world.setBounds(NSRect::new(NSPoint::new(-x / z, -y / z), NSSize::new(at.w / z, at.h / z)));
            }
            Message::Pages { list } => {
                let gone: Vec<String> = s.pages.keys().filter(|id| !list.iter().any(|w| &&w.id == id)).cloned().collect();
                for id in gone {
                    let Some(p) = s.pages.remove(&id) else { continue };
                    p.holder.removeFromSuperview();
                    s.asleep.retain(|(x, _)| *x != id);
                    if !p.video && let Some(place) = unsafe { p.page.view.interactionState() } {
                        s.asleep.push((id, place));
                    }
                }
                if s.asleep.len() > ASLEEP_MAX {
                    s.asleep.drain(..s.asleep.len() - ASLEEP_MAX);
                }
                let app = s.app.clone().ok_or("not started")?;
                let ears = s.ears.clone().ok_or("not started")?;
                for w in list {
                    let size = rect(Rect { x: 0.0, y: 0.0, ..w.at });
                    if let Some(p) = s.pages.get(&w.id) {
                        if p.holder.frame() != rect(w.at) {
                            p.holder.setFrame(rect(w.at));
                            p.page.view.setFrame(size);
                        }
                        unsafe {
                            let layer: *mut AnyObject = msg_send![&*p.holder, layer];
                            let _: () = msg_send![layer, setCornerRadius: if w.full { 0.0f64 } else { 12.0 }];
                        }
                        p.holder.setHidden(w.hidden);
                        continue;
                    }
                    if !may_open(&w.url) {
                        continue;
                    }
                    let holder = NSView::initWithFrame(NSView::alloc(mtm), rect(w.at));
                    holder.setWantsLayer(true);
                    unsafe {
                        let layer: *mut AnyObject = msg_send![&*holder, layer];
                        let _: () = msg_send![layer, setCornerRadius: 12.0f64];
                        let _: () = msg_send![layer, setMasksToBounds: true];
                    }
                    let page = new_page(mtm, &app, true, true, size);
                    unsafe {
                        let own = WKContentWorld::worldWithName(ns_string!("tastenote"), mtm);
                        let c = page.view.configuration().userContentController();
                        for source in std::iter::once(LINK_SCRIPT).chain(w.only.then_some(ONLY_SCRIPT)) {
                            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                                WKUserScript::alloc(mtm),
                                &NSString::from_str(source),
                                WKUserScriptInjectionTime::AtDocumentStart,
                                true,
                                &own,
                            );
                            c.addUserScript(&script);
                        }
                        c.addScriptMessageHandler_contentWorld_name(ProtocolObject::from_ref(&*ears), &own, &NSString::from_str(LINKS));
                    }
                    holder.addSubview(&page.view);
                    holder.setHidden(w.hidden);
                    world.addSubview(&holder);
                    match s.asleep.iter().position(|(id, _)| *id == w.id) {
                        Some(i) => unsafe { page.view.setInteractionState(Some(&*s.asleep.remove(i).1)) },
                        None => load(&page.view, &w.url)?,
                    }
                    s.pages.insert(w.id, Placed { page, holder, video: w.video });
                }
            }
            Message::Hit { on, over } => {
                s.on = on;
                s.over = over;
            }
            Message::Go { id, action } => {
                let view = &s.pages.get(&id).ok_or("no such page")?.page.view;
                unsafe {
                    match action.as_str() {
                        "back" => drop(view.goBack()),
                        "forward" => drop(view.goForward()),
                        // A page that never loaded has nothing to reload.
                        "reload" if view.URL().is_some() => drop(view.reload()),
                        "reload" => {}
                        url => load(view, url)?,
                    }
                }
            }
            Message::Color { r, g, b } => {
                let color = NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, 1.0);
                // The floor the pages lie on must be solid: the view that pictures links works under it.
                unsafe {
                    let layer: *mut AnyObject = msg_send![&*world, layer];
                    let cg: *const CgColor = msg_send![&*color, CGColor];
                    let _: () = msg_send![layer, setBackgroundColor: cg];
                }
                if let Some(w) = world.window() {
                    w.setBackgroundColor(Some(&color));
                }
            }
            Message::Keys => {
                if let Some(front) = &s.front
                    && let Some(w) = front.window()
                {
                    w.makeFirstResponder(Some(front));
                }
            }
        }
        Ok(())
    })
}

fn inside(r: &Rect, x: f64, y: f64) -> bool {
    x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h
}

const ESC: u16 = 53;
const K: u16 = 40;

/// The page in use gets the pointer, except under something of the app's.
fn goes_to_page(on: &[Rect], over: &[Rect], x: f64, y: f64) -> bool {
    on.iter().any(|r| inside(r, x, y)) && !over.iter().any(|r| inside(r, x, y))
}

/// A page's script says its link is being dragged. Only the page the pointer was pressed in may.
fn link_out(from: Option<Retained<WKWebView>>, link: Link) {
    let Some(from) = from else { return };
    if !may_open(&link.url) {
        return;
    }
    STATE.with(|s| {
        let mut s = s.borrow_mut();
        if !s.held.as_ref().is_some_and(|h| h.isDescendantOf(&from)) {
            return;
        }
        let id = s.pages.iter().find(|(_, p)| std::ptr::eq(&*p.page.view, &*from)).map(|(id, _)| id.clone());
        s.link = id.map(|id| (id, link));
    });
}

/// Tells the app where the dragged link is.
fn link_at(phase: &'static str, event: &NSEvent) {
    let Some((app, front, (id, link))) = STATE.with(|s| {
        let s = s.borrow();
        Some((s.app.clone()?, s.front.clone()?, s.link.clone()?))
    }) else { return };
    let at = front.convertPoint_fromView(event.locationInWindow(), None);
    if let Err(e) = app.emit_to(crate::MAIN, "live-link", LinkDrag { phase, id, url: link.url, text: link.text, x: at.x, y: at.y }) {
        eprintln!("could not tell of the link: {e}");
    }
    if phase != "move" {
        STATE.with(|s| s.borrow_mut().link = None);
    }
}

/// The page in use under the pointer, if it is the page's turn.
fn page_under(event: &NSEvent) -> Option<Retained<NSView>> {
    let (world, front) = STATE.with(|s| {
        let s = s.borrow();
        Some((s.world.clone()?, s.front.clone()?))
    })?;
    if event.window(MainThreadMarker::new()?) != front.window() {
        return None;
    }
    // The app's view is flipped and fills the window, so its points are the page's own (CSS) points.
    let at = front.convertPoint_fromView(event.locationInWindow(), None);
    if !STATE.with(|s| goes_to_page(&s.borrow().on, &s.borrow().over, at.x, at.y)) {
        return None;
    }
    let up = unsafe { world.superview() }?;
    let found = world.hitTest(up.convertPoint_fromView(event.locationInWindow(), None))?;
    (!std::ptr::eq(&*found, &**world)).then_some(found)
}

/// Every pointer and key event of the app comes by here first. One for the page in use goes straight to it.
/// (A `hitTest:` added to the app's web view at run time is not asked for clicks.)
fn route(event: &NSEvent) -> bool {
    let kind = event.r#type();
    match kind {
        NSEventType::LeftMouseDown | NSEventType::RightMouseDown => {
            let Some(page) = page_under(event) else { return false };
            if let Some(w) = page.window() {
                w.makeFirstResponder(Some(&page));
            }
            STATE.with(|s| s.borrow_mut().held = Some(page.clone()));
            if kind == NSEventType::LeftMouseDown { page.mouseDown(event) } else { page.rightMouseDown(event) }
            true
        }
        NSEventType::LeftMouseDragged | NSEventType::RightMouseDragged | NSEventType::LeftMouseUp | NSEventType::RightMouseUp => {
            // A press that began in a page ends in it, wherever the pointer went.
            let Some(page) = STATE.with(|s| s.borrow().held.clone()) else { return false };
            let linked = STATE.with(|s| s.borrow().link.is_some());
            match kind {
                NSEventType::LeftMouseDragged if linked => link_at("move", event),
                NSEventType::LeftMouseDragged => page.mouseDragged(event),
                NSEventType::RightMouseDragged => page.rightMouseDragged(event),
                _ => {
                    STATE.with(|s| s.borrow_mut().held = None);
                    if linked {
                        link_at("drop", event);
                    }
                    if kind == NSEventType::LeftMouseUp { page.mouseUp(event) } else { page.rightMouseUp(event) }
                }
            }
            true
        }
        NSEventType::ScrollWheel if !event.modifierFlags().contains(NSEventModifierFlags::Command) => {
            let Some(page) = page_under(event) else { return false };
            page.scrollWheel(event);
            true
        }
        NSEventType::KeyDown => {
            if event.keyCode() == ESC && STATE.with(|s| s.borrow().link.is_some()) {
                link_at("cancel", event);
                return true;
            }
            // Search is the app's, wherever the keys are.
            let find = event.modifierFlags().contains(NSEventModifierFlags::Command) && event.keyCode() == K;
            keys_to_app(find);
            false
        }
        _ => false,
    }
}

fn in_page(w: &NSWindow, world: &World) -> bool {
    w.firstResponder().and_then(|r| r.downcast::<NSView>().ok()).is_some_and(|v| v.isDescendantOf(world))
}

/// True when the keys go to a page on the board. Main thread only.
pub fn has_focus() -> bool {
    let Some(world) = STATE.with(|s| s.borrow().world.clone()) else { return false };
    world.window().is_some_and(|w| in_page(&w, &world))
}

/// A page may take the keyboard by itself, as when it loads with a field in focus. Unless it is in use, the app takes it back.
fn keys_to_app(always: bool) {
    let Some((world, front)) = STATE.with(|s| {
        let s = s.borrow();
        if always || s.on.is_empty() { Some((s.world.clone()?, s.front.clone()?)) } else { None }
    }) else { return };
    let Some(w) = front.window() else { return };
    if in_page(&w, &world) {
        w.makeFirstResponder(Some(&front));
    }
}

/// What every page that is awake says of itself, by id.
#[tauri::command(async)]
pub fn live_states(app: AppHandle) -> Result<HashMap<String, PageState>, String> {
    on_main(&app, |_, _| Ok(STATE.with(|s| s.borrow().pages.iter().map(|(id, p)| (id.clone(), state_of(&p.page))).collect())))
}

/// The page as it shows now becomes the picture of the card `file`.
#[tauri::command]
pub async fn live_picture(app: AppHandle, id: String, board: String, file: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let png = picture_of(&app, move |f| STATE.with(|s| f(&s.borrow().pages.get(&id).ok_or("no such page")?.page)))?;
        crate::web::write_picture(&board, &file, &png)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Puts the layer behind the app's page and makes the page see-through. Asked again, it starts over.
#[tauri::command(async)]
pub fn live_start(app: AppHandle) -> Result<(), String> {
    on_main(&app, |mtm, app| {
        let content = window(app)?.contentView().ok_or("the window has no content")?;
        if STATE.with(|s| s.borrow().world.is_some()) {
            return obey(Message::Pages { list: vec![] }, mtm);
        }
        let front = content.subviews().iter().find_map(|v| v.downcast::<WKWebView>().ok()).ok_or("no web view")?;
        unsafe {
            let no: Retained<AnyObject> = msg_send![objc2::class!(NSNumber), numberWithBool: false];
            let _: () = msg_send![&*front, setValue: &*no, forKey: ns_string!("drawsBackground")];
        }
        let world: Retained<World> = unsafe { msg_send![World::alloc(mtm), initWithFrame: content.bounds()] };
        world.setWantsLayer(true);
        world.setClipsToBounds(true);
        content.addSubview_positioned_relativeTo(&world, NSWindowOrderingMode::Below, Some(&front));

        let ears: Retained<Ears> = unsafe { msg_send![Ears::alloc(mtm), init] };
        unsafe {
            front.configuration().userContentController().addScriptMessageHandler_name(ProtocolObject::from_ref(&*ears), &NSString::from_str(CHANNEL));
            let hear = RcBlock::new(|event: NonNull<NSEvent>| if route(event.as_ref()) { std::ptr::null_mut() } else { event.as_ptr() });
            let mask = NSEventMask::LeftMouseDown | NSEventMask::LeftMouseUp | NSEventMask::LeftMouseDragged | NSEventMask::RightMouseDown
                | NSEventMask::RightMouseUp | NSEventMask::RightMouseDragged | NSEventMask::ScrollWheel | NSEventMask::KeyDown;
            // Kept for as long as the app runs.
            std::mem::forget(NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &hear));
        }
        STATE.with(|s| {
            let mut s = s.borrow_mut();
            s.app = Some(app.clone());
            s.ears = Some(ears);
            s.front = Some(front);
            s.world = Some(world);
        });
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn only_the_page_in_use_gets_the_pointer_and_not_under_the_apps_own_parts() {
        let on = [r(100.0, 100.0, 200.0, 200.0)];
        let over = [r(150.0, 250.0, 400.0, 40.0)];
        assert!(goes_to_page(&on, &over, 120.0, 120.0));
        assert!(!goes_to_page(&on, &over, 160.0, 260.0), "a toolbar over the page");
        assert!(!goes_to_page(&on, &over, 300.0, 120.0), "just past the edge");
        assert!(!goes_to_page(&[], &over, 120.0, 120.0), "no page in use");
    }
}
