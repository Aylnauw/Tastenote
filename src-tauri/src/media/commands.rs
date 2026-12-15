//! What the app asks of media downloads.

use super::Problem;
use super::deliver::{self, Delivered};
use super::fetch::{self, Env, Fetched, JobDir, Limits, Progress, Request};
use super::info::Item;
use super::run::{self, Cancel};
use super::tools::{Tools, find_tools};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The jobs running now, and the finished files waiting to be put somewhere, by the app's own ids.
#[derive(Default)]
pub struct Jobs {
    running: Mutex<HashMap<String, Cancel>>,
    held: Mutex<HashMap<String, (JobDir, Fetched)>>,
    /// Files being copied onto a board right now.
    copying: AtomicUsize,
}

/// A copy under way: quitting waits for it rather than leave half a file in a board's folder.
struct Copying<'a>(&'a Jobs);

impl Drop for Copying<'_> {
    fn drop(&mut self) {
        self.0.copying.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Jobs {
    fn running(&self) -> MutexGuard<'_, HashMap<String, Cancel>> {
        self.running.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn held(&self) -> MutexGuard<'_, HashMap<String, (JobDir, Fetched)>> {
        self.held.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// A new job's cancel; `finish` takes it off the list.
    pub(crate) fn start(&self, job: &str) -> Cancel {
        let cancel = Cancel::default();
        self.running().insert(job.to_string(), cancel.clone());
        cancel
    }
    pub(crate) fn finish(&self, job: &str) {
        self.running().remove(job);
    }
    fn delivering(&self) -> Copying<'_> {
        self.copying.fetch_add(1, Ordering::SeqCst);
        Copying(self)
    }
    /// Ends every job before the app goes: ending the processes takes the runner with them, so the
    /// app waits for each job to clear its folder, and clears what is left itself.
    pub fn cancel_all(&self, folders: Option<PathBuf>) {
        self.running().values().for_each(Cancel::cancel);
        let start = Instant::now();
        while !self.running().is_empty() && start.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(20));
        }
        // Quick on the same disk; a board on another one takes as long as its file does.
        while self.copying.load(Ordering::SeqCst) > 0 && start.elapsed() < Duration::from_secs(120) {
            std::thread::sleep(Duration::from_millis(20));
        }
        self.held().clear();
        if let Some(dir) = folders {
            run::remove_own(&dir);
        }
    }
}

fn tools() -> Tools {
    find_tools(|p| p.is_file())
}

pub fn jobs_dir(app: &AppHandle) -> Result<PathBuf, Problem> {
    Ok(app.path().app_cache_dir().map_err(Problem::failed)?.join(run::JOBS))
}

fn env(app: &AppHandle) -> Result<Env, Problem> {
    Ok(Env { tools: tools(), runner: std::env::current_exe().map_err(Problem::failed)?, jobs: jobs_dir(app)?, free: fetch::free_space })
}

/// Runs `f` as the job `job`, which `media_cancel` can end.
async fn as_job<T: Send + 'static>(app: AppHandle, job: String, f: impl FnOnce(Env, Cancel) -> Result<T, Problem> + Send + 'static) -> Result<T, Problem> {
    let cancel = app.state::<Jobs>().start(&job);
    let env = env(&app);
    let out = tauri::async_runtime::spawn_blocking(move || f(env?, cancel)).await.map_err(Problem::failed);
    app.state::<Jobs>().finish(&job);
    out?
}

#[derive(Serialize)]
pub struct Have {
    pub ytdlp: bool,
    pub ffmpeg: bool,
    /// Bytes free where downloads are made.
    pub free: Option<u64>,
}

#[tauri::command(async)]
pub fn media_tools(app: AppHandle) -> Have {
    let t = tools();
    // The cache folder may not be there yet: its disk is the home folder's.
    let free = app.path().home_dir().ok().and_then(|h| fetch::free_space(&h));
    Have { ytdlp: t.has_ytdlp(), ffmpeg: t.has_ffmpeg(), free }
}

#[tauri::command]
pub async fn media_info(app: AppHandle, job: String, url: String) -> Result<Vec<Item>, Problem> {
    as_job(app, job, move |env, cancel| fetch::info(&env, &url, &cancel)).await
}

#[derive(Serialize)]
pub struct Ready {
    pub ext: String,
    pub bytes: u64,
}

#[derive(Serialize, Clone)]
struct Said {
    job: String,
    #[serde(flatten)]
    at: Progress,
}

/// Downloads into the job's own folder and keeps the file there until `media_deliver`.
#[tauri::command]
pub async fn media_fetch(app: AppHandle, job: String, request: Request) -> Result<Ready, Problem> {
    let (handle, id) = (app.clone(), job.clone());
    let (dir, got) = as_job(app.clone(), job.clone(), move |env, cancel| {
        let dir = JobDir::new(&env.jobs)?;
        let got = fetch::fetch(&env, &request, &dir, &Limits::default(), &cancel, &mut |at| {
            if let Err(e) = handle.emit_to(crate::MAIN, "media-progress", Said { job: id.clone(), at }) {
                eprintln!("could not tell the page: {e}");
            }
        })?;
        Ok((dir, got))
    })
    .await?;
    let bytes = std::fs::metadata(&got.path).map_err(Problem::failed)?.len();
    let ext = got.ext.clone();
    app.state::<Jobs>().held().insert(job, (dir, got));
    Ok(Ready { ext, bytes })
}

/// Puts a fetched file on `board`, as that board is called now.
#[tauri::command(async)]
pub fn media_deliver(app: AppHandle, job: String, board: String, title: String, md: String) -> Result<Delivered, Problem> {
    let jobs = app.state::<Jobs>();
    let _copying = jobs.delivering();
    let (_dir, got) = jobs.held().remove(&job).ok_or(Problem::Cancelled)?;
    let root = crate::store::root_path().map_err(|what| Problem::Failed { what })?;
    let inbox = crate::inbox::inbox_dir().ok();
    let downloads = app.path().download_dir().ok();
    // Put nowhere, the file goes with its folder: trying again downloads it again.
    deliver::deliver(&root, &board, &got.path, &got.ext, &title, &md, inbox, downloads)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quitting_waits_for_a_file_being_put_on_a_board() {
        let jobs = std::sync::Arc::new(Jobs::default());
        let copying = jobs.delivering();
        let other = jobs.clone();
        let quit = std::thread::spawn(move || {
            let start = Instant::now();
            other.cancel_all(None);
            start.elapsed()
        });
        std::thread::sleep(Duration::from_millis(400));
        drop(copying);
        let waited = quit.join().unwrap();
        assert!(waited >= Duration::from_millis(350) && waited < Duration::from_secs(2), "{waited:?}");
    }
}

#[tauri::command(async)]
pub fn media_cancel(app: AppHandle, job: String) {
    let jobs = app.state::<Jobs>();
    if let Some(c) = jobs.running().get(&job) {
        c.cancel();
    }
    jobs.held().remove(&job);
}
