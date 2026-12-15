//! Dock의 Quit처럼 앱 밖에서 오는 종료 요청을 창 닫기로 돌린다.
//!
//! 그런 요청은 `applicationShouldTerminate:`로 오는데 tao의 대리자에는 이 메서드가 없어서 AppKit이 바로
//! 앱을 끝냈다. 그러면 창의 onCloseRequested가 돌지 않아 마지막 0.5초 안의 수정이 저장되지 않는다.

use std::ffi::CStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use objc2::ffi::class_addMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, sel};
use tauri::{AppHandle, Emitter, Manager};

const TERMINATE_CANCEL: usize = 0;
const TERMINATE_NOW: usize = 1;
/// kAEQuitReason. 로그아웃·재시동·종료 때만 Quit 이벤트에 붙는다.
const QUIT_REASON: u32 = u32::from_be_bytes(*b"why?");

static APP: OnceLock<AppHandle> = OnceLock::new();

const TERMINATE_LATER: usize = 2;
/// 로그아웃 때 저장을 기다리는 최대 시간. 넘으면 저장 여부와 상관없이 로그아웃을 보내 준다.
const LOGOUT_WAIT: Duration = Duration::from_secs(6);
/// 화면에 저장하고 끝내라고 알리는 이벤트.
pub const LOGOUT_EVENT: &str = "logout-save";

/// 종료 요청에 앱이 하는 일.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Verdict {
    /// Dock의 Quit: 종료를 취소하고 창을 닫는다(저장 후 창이 스스로 닫힌다).
    CloseWindow,
    /// 로그아웃·재시동·종료: 취소하면 macOS가 그 자체를 멈추므로, 화면이 저장하는 동안 "나중에"로 답한다.
    SaveThenLeave,
    /// 창이 없다: 바로 끝낸다.
    Now,
}

fn verdict(window_open: bool, logout: bool) -> Verdict {
    match (window_open, logout) {
        (false, _) => Verdict::Now,
        (true, false) => Verdict::CloseWindow,
        (true, true) => Verdict::SaveThenLeave,
    }
}

/// 로그아웃에 "나중에"로 답한 뒤 답을 한 번만 보내게 하는 표시.
#[derive(Default)]
struct Waiting(AtomicBool);

impl Waiting {
    /// 처음 시작했으면 true.
    fn begin(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }
    /// 답을 보내야 하면 true. 한 번만 true가 된다.
    fn take(&self) -> bool {
        self.0.swap(false, Ordering::SeqCst)
    }
}

static WAITING: OnceLock<Waiting> = OnceLock::new();

fn waiting() -> &'static Waiting {
    WAITING.get_or_init(Waiting::default)
}

/// 로그아웃은 취소하면 macOS가 로그아웃 자체를 멈추므로 막지 않는다.
fn is_logout() -> bool {
    unsafe {
        let manager: *mut AnyObject = msg_send![class!(NSAppleEventManager), sharedAppleEventManager];
        let event: *mut AnyObject = msg_send![manager, currentAppleEvent];
        if event.is_null() {
            return false;
        }
        let reason: *mut AnyObject = msg_send![event, attributeDescriptorForKeyword: QUIT_REASON];
        !reason.is_null()
    }
}

/// 기다리던 로그아웃에 "끝내도 된다"고 답한다. 기다리는 게 없으면 아무 일도 하지 않는다.
pub fn finish(app: &AppHandle) {
    if !waiting().take() {
        return;
    }
    let _ = app.run_on_main_thread(|| unsafe {
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![ns_app, replyToApplicationShouldTerminate: true];
    });
}

extern "C-unwind" fn should_terminate(_this: *mut AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> usize {
    let Some(app) = APP.get() else { return TERMINATE_NOW };
    match verdict(app.get_webview_window(crate::MAIN).is_some(), is_logout()) {
        Verdict::Now => TERMINATE_NOW,
        Verdict::CloseWindow => {
            // 저장이 끝나면 창이 닫히고, 마지막 창이 닫히면 앱이 스스로 끝난다.
            crate::close_main_or_exit(app);
            TERMINATE_CANCEL
        }
        Verdict::SaveThenLeave => {
            if waiting().begin() {
                let _ = app.emit_to(crate::MAIN, LOGOUT_EVENT, ());
                let handle = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(LOGOUT_WAIT);
                    finish(&handle);
                });
            }
            TERMINATE_LATER
        }
    }
}

/// tao의 앱 대리자에 `applicationShouldTerminate:`를 더한다. 메인 스레드(setup)에서 한 번 부른다.
pub fn install(app: &AppHandle) -> Result<(), &'static str> {
    const TYPES: &CStr = c"Q@:@";
    let _ = APP.set(app.clone());
    unsafe {
        let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let delegate: *mut AnyObject = msg_send![ns_app, delegate];
        if delegate.is_null() {
            return Err("the app has no delegate");
        }
        let class: &AnyClass = (*delegate).class();
        let imp: Imp = std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize, Imp>(should_terminate);
        // false: tao가 나중에 이 메서드를 직접 갖게 되면 그쪽을 둔다.
        if !class_addMethod((class as *const AnyClass).cast_mut(), sel!(applicationShouldTerminate:), imp, TYPES.as_ptr()).as_bool() {
            return Err("the delegate already handles quitting");
        }
        // AppKit은 대리자를 정할 때 어떤 메서드가 있는지 기억해 두므로 다시 정해 준다.
        let none: *mut AnyObject = std::ptr::null_mut();
        let _: () = msg_send![ns_app, setDelegate: none];
        let _: () = msg_send![ns_app, setDelegate: delegate];
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dock_quit_closes_the_window() {
        assert_eq!(verdict(true, false), Verdict::CloseWindow);
    }

    #[test]
    fn logout_with_a_window_waits_for_the_save_and_is_not_cancelled() {
        assert_eq!(verdict(true, true), Verdict::SaveThenLeave);
    }

    #[test]
    fn no_window_ends_at_once() {
        assert_eq!(verdict(false, false), Verdict::Now);
        assert_eq!(verdict(false, true), Verdict::Now);
    }

    #[test]
    fn the_reply_goes_out_once_however_many_things_ask() {
        let w = Waiting::default();
        assert!(!w.take(), "nothing is waiting yet");
        assert!(w.begin());
        assert!(!w.begin(), "a second logout request does not start a second wait");
        assert!(w.take());
        assert!(!w.take(), "the timer after the window's own reply sends nothing");
    }

    #[test]
    fn the_wait_is_short_enough_for_macos_to_keep_logging_out() {
        assert!(LOGOUT_WAIT >= Duration::from_secs(4) && LOGOUT_WAIT <= Duration::from_secs(10));
    }
}
