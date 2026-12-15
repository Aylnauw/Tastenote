mod inbox;
mod mcp;
mod ingest;
mod pasteboard;
mod store;

use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, LogicalPosition, Manager, RunEvent, Runtime, TitleBarStyle, WebviewUrl, WebviewWindowBuilder};

/// 화면을 tauri://localhost 대신 이 포트의 http://localhost에서 띄운다 (YouTube 임베드 오류 153 회피).
const LOCALHOST_PORT: u16 = 14523;
const MAIN: &str = "main";
const QUIT_ID: &str = "quit";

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
    let app_sub = SubmenuBuilder::new(app, &name)
        .about(Some(about))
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
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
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
            }
        })
        .plugin(tauri_plugin_localhost::Builder::new(LOCALHOST_PORT).build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            store::refs_root,
            store::list_dir,
            store::read_text,
            store::write_text,
            store::write_bytes,
            store::rename_path,
            store::rename_board,
            store::trash_board,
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
        ])
        .setup(|app| {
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
    /// A media request the page has already dropped makes WebKit throw on a worker thread. wry catches it,
    /// which only an unwinding build can do: with `panic = "abort"` the whole app dies.
    #[test]
    fn the_shipped_build_can_catch_what_webkit_throws() {
        let cargo = include_str!("../Cargo.toml");
        let set: Vec<_> = cargo.lines().filter(|l| l.trim_start().starts_with("panic")).collect();
        assert_eq!(set, [r#"panic = "unwind""#]);
    }
}
