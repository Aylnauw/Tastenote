mod chrome;
mod export;
mod history;
mod inbox;
mod lock;
mod mcp;
mod ingest;
mod live;
pub mod look;
pub mod media;
mod pasteboard;
#[cfg(feature = "probe")]
mod probe;
#[cfg(target_os = "macos")]
mod quit;
pub mod speech;
pub mod stills;
mod store;
mod watch;
mod web;
mod web_rules;
mod wiki;
mod wiki_git;

use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, RunEvent, Runtime, TitleBarStyle, WebviewUrl, WebviewWindowBuilder};

/// 화면을 tauri://localhost 대신 이 포트의 http://localhost에서 띄운다 (YouTube 임베드 오류 153 회피).
const LOCALHOST_PORT: u16 = 14523;
/// The app's own window.
pub(crate) const MAIN: &str = "main";
const QUIT_ID: &str = "quit";
/// Opens the window that copies logins from Chrome.
const CHROME_ID: &str = "chrome-logins";
const MENU_CHROME_EVENT: &str = "menu-chrome";
const UNDO_ID: &str = "undo";
const REDO_ID: &str = "redo";
/// Edit > Undo and Redo tell the window which one was pressed ("undo" or "redo").
const MENU_HISTORY_EVENT: &str = "menu-history";

/// 기본 메뉴와 같되 Quit만 우리 항목이다. 기본 Quit(terminate:)은 창 닫기 이벤트 없이 앱을 끝내서
/// 마지막 0.5초 안의 수정을 잃는다. 우리 Quit은 창을 닫고, 창의 onCloseRequested가 저장을 끝낸 뒤 닫는다.
/// Edit 메뉴(실행 취소·잘라내기·복사·붙여넣기·전체 선택)는 입력칸의 단축키가 이 메뉴를 거치므로 그대로 둔다.
fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let name = app.package_info().name.clone();
    let about = AboutMetadata {
        name: Some(name.clone()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    let quit = MenuItemBuilder::with_id(QUIT_ID, format!("Quit {name}"))
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;
    let chrome = MenuItemBuilder::with_id(CHROME_ID, "Import Logins from Chrome…").build(app)?;
    let app_sub = SubmenuBuilder::new(app, &name)
        .about(Some(about))
        .separator()
        .item(&chrome)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;
    let file = SubmenuBuilder::new(app, "File").close_window().build()?;
    // Undo and Redo are ours: the stock items send `undo:` to the web view, which has nothing to undo
    // on a board. The window runs ⌘Z / ⇧⌘Z for the board, or the text field's own undo.
    let undo = MenuItemBuilder::with_id(UNDO_ID, "Undo").accelerator("CmdOrCtrl+Z").build(app)?;
    let redo = MenuItemBuilder::with_id(REDO_ID, "Redo").accelerator("CmdOrCtrl+Shift+Z").build(app)?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&undo)
        .item(&redo)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View").fullscreen().build()?;
    let window = SubmenuBuilder::with_id(app, tauri::menu::WINDOW_SUBMENU_ID, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;
    MenuBuilder::new(app)
        .items(&[&app_sub, &file, &edit, &view, &window])
        .build()
}

/// Where Edit > Undo / Redo go.
#[derive(Debug, PartialEq, Eq)]
enum HistoryTarget {
    /// A web panel page has the keyboard: the responder chain, as the stock items did (its text field undoes its text).
    Page,
    /// The app's own window: the board, or its text field.
    Window,
}

fn history_target(web_panel_focused: bool) -> HistoryTarget {
    if web_panel_focused { HistoryTarget::Page } else { HistoryTarget::Window }
}

fn history_from_menu(app: &AppHandle, kind: &'static str) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        #[cfg(target_os = "macos")]
        let focused = web::panel_has_focus(&handle);
        #[cfg(not(target_os = "macos"))]
        let focused = false;
        match history_target(focused) {
            #[cfg(target_os = "macos")]
            HistoryTarget::Page => unsafe {
                use objc2::runtime::AnyObject;
                use objc2::{class, msg_send, sel};
                let action = if kind == "undo" { sel!(undo:) } else { sel!(redo:) };
                let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
                let none: *mut AnyObject = std::ptr::null_mut();
                let _handled: bool = msg_send![ns_app, sendAction: action, to: none, from: none];
            },
            _ => {
                if let Err(e) = handle.emit_to(MAIN, MENU_HISTORY_EVENT, kind) {
                    eprintln!("could not pass {kind} to the window: {e}");
                }
            }
        }
    });
}

/// 메인 창이 있으면 닫기를 요청한다(저장 후 닫힘). 없으면 바로 끝낸다.
fn close_main_or_exit<R: Runtime>(app: &AppHandle<R>) {
    match app.get_webview_window(MAIN) {
        Some(w) => {
            if let Err(e) = w.close() {
                eprintln!("could not close the window: {e}");
            }
        }
        None => app.exit(0),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .menu(app_menu)
        .on_menu_event(|app, event| {
            if event.id() == QUIT_ID {
                close_main_or_exit(app);
            } else if event.id() == CHROME_ID {
                if let Err(e) = app.emit_to(MAIN, MENU_CHROME_EVENT, ()) {
                    eprintln!("could not open the Chrome window: {e}");
                }
            } else if event.id() == UNDO_ID || event.id() == REDO_ID {
                let kind = if event.id() == UNDO_ID { "undo" } else { "redo" };
                history_from_menu(app, kind);
            }
        })
        .plugin(tauri_plugin_localhost::Builder::new(LOCALHOST_PORT).build())
        .plugin(tauri_plugin_opener::init())
        .manage(history::Locks::default())
        .manage(wiki::Watching::default())
        .manage(media::commands::Jobs::default())
        .invoke_handler(tauri::generate_handler![
            store::refs_root,
            store::list_dir,
            store::read_text,
            store::write_text,
            store::swap_text,
            store::write_bytes,
            store::rename_path,
            store::rename_board,
            store::trash_board,
            store::untrash_board,
            store::read_range,
            store::app_state_read,
            store::app_state_write,
            pasteboard::read_pasteboard,
            pasteboard::write_pasteboard_text,
            mcp::mcp_info,
            ingest::import_file,
            ingest::import_bytes,
            ingest::make_preview,
            ingest::psd_size,
            ingest::save_pasteboard_image,
            inbox::inbox_list,
            inbox::inbox_take,
            history::history_state,
            history::history_start,
            history::history_stage,
            history::history_show,
            history::history_files,
            history::history_commit,
            history::history_log,
            history::history_lock,
            history::history_unlock,
            wiki::wiki_state,
            wiki::wiki_open,
            wiki::wiki_pages,
            wiki::wiki_read,
            wiki::wiki_swap,
            wiki::wiki_rename,
            wiki::wiki_trash,
            wiki::wiki_keep,
            wiki::wiki_changes,
            wiki::wiki_unmake,
            wiki::wiki_commit,
            wiki::wiki_history,
            wiki::wiki_pending,
            wiki::wiki_version,
            live::live_start,
            live::live_states,
            live::live_picture,
            chrome::chrome_profiles,
            chrome::chrome_sites,
            chrome::chrome_import,
            web::web_open,
            web::web_place,
            web::web_close,
            web::web_go,
            web::web_load,
            web::web_state,
            web::web_picture,
            web::web_card,
            web::web_still,
            web::web_clear,
            web::web_save_text,
            web::web_html,
            web::web_open_saved,
            web::web_pdf,
            media::commands::media_tools,
            media::commands::media_info,
            media::commands::media_fetch,
            media::commands::media_deliver,
            media::commands::media_cancel,
            speech::speech_state,
            speech::speech_run,
            speech::speech_save,
            speech::speech_download,
            stills::still_save,
            export::export_pick,
            inbox::inbox_trash,
            inbox::inbox_path,
            export::export_write,
            look::look_run,
        ])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            if let Err(e) = quit::install(app.handle()) {
                eprintln!("quitting from the Dock may skip the last save: {e}");
            }
            // Aside: opening a folder waits while macOS asks the user about it, and the window must not.
            let watching = app.handle().clone();
            std::thread::spawn(move || {
                match watch::start(&watching) {
                    Ok(w) => {
                        watching.manage(w);
                    }
                    Err(e) => eprintln!("not watching the boards: {e}"),
                }
                wiki::start_watching(&watching);
            });
            #[cfg(feature = "probe")]
            probe::start(app.handle());
            // Job folders a run that was killed could not clear.
            if let Ok(jobs) = media::commands::jobs_dir(app.handle()) {
                media::run::sweep(&jobs);
            }
            // dev는 Vite 서버(devUrl)를 그대로 쓰고, 배포 빌드만 localhost 플러그인으로 띄운다.
            let url = if cfg!(dev) {
                WebviewUrl::App("index.html".into())
            } else {
                WebviewUrl::External(format!("http://localhost:{LOCALHOST_PORT}").parse()?)
            };
            WebviewWindowBuilder::new(app, MAIN, url)
                .title("Tastenote")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1280.0, 800.0)
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(LogicalPosition::new(16.0, 17.0))
                // Tauri 드롭 처리기는 모든 드롭을 가로채 브라우저의 URL·이미지 드롭이 페이지에 닿지 않는다. 끄고 대지를 직접 읽는다.
                .disable_drag_drop_handler()
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // The window is gone, so the last save is done: a logout that was waiting for it may go on.
            #[cfg(target_os = "macos")]
            if let RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } = &event
                && label == MAIN
            {
                quit::finish(app);
            }
            if let RunEvent::Exit = &event {
                app.state::<media::commands::Jobs>().cancel_all(media::commands::jobs_dir(app).ok());
            }
            // app.exit() 같은 코드 쪽 종료 요청도 창이 남아 있으면 창 닫기(저장 후 닫힘)로 돌린다.
            // 마지막 창이 닫혀서 오는 요청(code None)은 그대로 끝낸다.
            if let RunEvent::ExitRequested { code: Some(_), api, .. } = &event
                && app.get_webview_window(MAIN).is_some()
            {
                api.prevent_exit();
                close_main_or_exit(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn undo_goes_to_the_page_only_while_the_web_panel_has_the_keyboard() {
        assert_eq!(history_target(true), HistoryTarget::Page);
        assert_eq!(history_target(false), HistoryTarget::Window);
    }

    /// A media request the page has already dropped makes WebKit throw on a worker thread. wry catches it,
    /// which only an unwinding build can do: with `panic = "abort"` the whole app dies (four crashes, 2026-12-15).
    #[test]
    fn the_shipped_build_can_catch_what_webkit_throws() {
        let cargo = include_str!("../Cargo.toml");
        let set: Vec<_> = cargo.lines().filter(|l| l.trim_start().starts_with("panic")).collect();
        assert_eq!(set, [r#"panic = "unwind""#]);
    }
}
