// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let mut args = std::env::args_os().skip(1);
    // Started by the app itself to run yt-dlp or ffmpeg: no window, no Tauri.
    if args.next().is_some_and(|a| a == tastenote_lib::media::run::RUN_FLAG) {
        tastenote_lib::media::run::runner_main(args);
    }
    tastenote_lib::run()
}
