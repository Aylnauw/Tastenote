//! For checking a built app by hand, never in a release: `TASTENOTE_SPEECH_PROBE` is
//! "board|file|locale|out file|quit after ms (0: when done)". Writes what happened and when to the
//! out file, then quits the app the usual way.

use crate::media::commands::Jobs;
use std::io::Write;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// `TASTENOTE_STILL_PROBE` is "board|file|seconds|out.png": one frame, read as Save frame reads it.
fn still(app: &AppHandle, wanted: String) {
    let parts: Vec<String> = wanted.split('|').map(str::to_string).collect();
    let [board, file, time, out] = <[String; 4]>::try_from(parts).expect("board|file|seconds|out");
    let app = app.clone();
    let cancel = app.state::<Jobs>().start("still-probe");
    std::thread::spawn(move || {
        let start = Instant::now();
        let got = crate::stills::app_env(&app).and_then(|env| {
            let source = crate::speech::board_file(&crate::store::root_path()?, &board, &file)?;
            crate::stills::grab(&env, &source, time.parse().map_err(|_| "time")?, &cancel)
        });
        let said = match got {
            Ok(png) => std::fs::write(&out, png).map(|()| "ok".to_string()).unwrap_or_else(|e| e.to_string()),
            Err(code) => code,
        };
        let _ = std::fs::write(format!("{out}.txt"), format!("{said} in {} ms\n", start.elapsed().as_millis()));
        app.state::<Jobs>().finish("still-probe");
        app.exit(0);
    });
}

pub fn start(app: &AppHandle) {
    if let Ok(wanted) = std::env::var("TASTENOTE_STILL_PROBE") {
        return still(app, wanted);
    }
    let Ok(wanted) = std::env::var("TASTENOTE_SPEECH_PROBE") else { return };
    let parts: Vec<String> = wanted.split('|').map(str::to_string).collect();
    let [board, file, locale, out, after] = <[String; 5]>::try_from(parts).expect("board|file|locale|out|ms");
    let app = app.clone();
    let cancel = app.state::<Jobs>().start("probe");
    let quit = after.parse::<u64>().unwrap_or(0);
    if quit > 0 {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(quit));
            app.exit(0);
        });
    }
    std::thread::spawn(move || {
        let mut log = std::fs::File::create(out).expect("out file");
        let start = Instant::now();
        let got = crate::speech::app_env(&app).and_then(|env| {
            let root = crate::store::root_path()?;
            let source = crate::speech::board_file(&root, &board, &file)?;
            crate::speech::transcribe(&env, &source, &locale, &cancel, &mut |p| {
                let _ = writeln!(log, "progress {p} at {} ms", start.elapsed().as_millis());
            })
        });
        let _ = writeln!(log, "done at {} ms", start.elapsed().as_millis());
        let _ = match got {
            Ok(lines) => lines.iter().try_for_each(|l| writeln!(log, "{:.2} {:.2} {}", l.s, l.e, l.text)),
            Err(code) => writeln!(log, "error {code}"),
        };
        app.state::<Jobs>().finish("probe");
        if quit == 0 {
            app.exit(0);
        }
    });
}
