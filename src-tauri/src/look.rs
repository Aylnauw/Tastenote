//! What a board's pictures look like (`tastenote-look`), for finding by look. Reads only; the app
//! keeps the answers in the board's `.thumbs`.

use crate::media::commands::Jobs;
use crate::media::fetch::JobDir;
use crate::media::run::{self, Cancel, Spec};
use crate::speech::{program, why, Why};
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Manager};

pub struct Env {
    pub runner: PathBuf,
    pub jobs: PathBuf,
    pub helper: PathBuf,
}

/// A picture of a board: one of its files, or a preview in ".thumbs". Nothing else is read.
fn picture(root: &Path, board: &str, rel: &str) -> Option<PathBuf> {
    let name = rel.strip_prefix(".thumbs/").unwrap_or(rel);
    if name.is_empty() || name.starts_with('.') || name.contains(['/', '\\', '\0']) {
        return None;
    }
    crate::store::board_name_ok(board).ok()?;
    let path = crate::store::resolve_target(root, &format!("{board}/{rel}")).ok()?;
    path.is_file().then_some(path)
}

/// One answer per picture, in order; null for one that cannot be read.
pub fn look(env: &Env, root: &Path, board: &str, pictures: &[String], cancel: &Cancel) -> Result<Vec<Value>, Why> {
    let mut out = vec![Value::Null; pictures.len()];
    let found: Vec<(usize, PathBuf)> = pictures.iter().enumerate().filter_map(|(i, rel)| Some((i, picture(root, board, rel)?))).collect();
    if found.is_empty() {
        return Ok(out);
    }
    let dir = JobDir::new(&env.jobs).map_err(|_| why("failed"))?;
    let args: Vec<OsString> = found.iter().map(|(_, p)| p.into()).collect();
    let vars: [(&str, OsString); 2] = [("HOME", dir.path().into()), ("PATH", "/usr/bin:/bin".into())];
    let spec = Spec { runner: &env.runner, dir: dir.path(), program: &env.helper, args: &args, env: &vars, timeout: Some(std::time::Duration::from_secs(120)) };
    let ran = run::run(
        &spec,
        cancel,
        &mut |line| {
            let Ok(mut said) = serde_json::from_str::<Value>(line) else { return };
            let Some((at, _)) = said["i"].as_u64().and_then(|i| found.get(i as usize)) else { return };
            if said["print"].is_string() {
                let mut one = serde_json::json!({ "colors": said["colors"].take(), "print": said["print"].take() });
                if said["rev"].is_number() {
                    one["rev"] = said["rev"].take();
                }
                out[*at] = one;
            }
        },
        &mut || false,
    )
    .map_err(|_| why("failed"))?;
    if !ran.ok {
        return Err(why("failed"));
    }
    Ok(out)
}

fn app_env(app: &AppHandle) -> Result<Env, Why> {
    Ok(Env {
        runner: std::env::current_exe().map_err(|_| why("failed"))?,
        jobs: crate::media::commands::jobs_dir(app).map_err(|_| why("failed"))?,
        helper: program(app, "mcp/tastenote-look", "../mcp/dist/tastenote-look")?,
    })
}

static NUMBER: AtomicU32 = AtomicU32::new(0);

#[tauri::command]
pub async fn look_run(app: AppHandle, board: String, pictures: Vec<String>) -> Result<Vec<Value>, Why> {
    let root = crate::store::root_path().map_err(|_| why("failed"))?;
    let env = app_env(&app)?;
    let job = format!("look-{}", NUMBER.fetch_add(1, Ordering::SeqCst));
    let cancel = app.state::<Jobs>().start(&job);
    let out = tauri::async_runtime::spawn_blocking(move || look(&env, &root, &board, &pictures, &cancel)).await;
    app.state::<Jobs>().finish(&job);
    out.map_err(|_| why("failed"))?
}
