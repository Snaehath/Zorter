//! Storage screen: scan a drive or folder, explain what uses the space, and
//! move what the user picks to the Recycle Bin (never deleted outright).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::core::app_state::AppState;
use crate::core::errors::{AppError, Result};
use crate::filesystem::operations::{FileOperationAction, OperationJournalEntry};
use crate::space::duplicates::{find_duplicates, DuplicateSet};
use crate::space::insights::{insights, Insight};
use crate::space::protect::refusal;
use crate::space::scan::{scan, AgeTotal, FileRec, GroupTotal, ScanProgress, SpaceScan};

use super::blocking;

const SCAN_JOB: &str = "space_scan";
const DUPES_JOB: &str = "space_duplicates";
/// Recycle-Bin operations are journaled with this type (not undone by Organize's Undo).
pub const RECYCLE_OP: &str = "recycle";

#[derive(Serialize)]
pub struct Drive {
    pub mount: String,
    pub name: String,
    pub file_system: String,
    pub total: u64,
    pub free: u64,
    pub removable: bool,
    pub ssd: bool,
}

#[tauri::command]
pub async fn space_drives() -> Result<Vec<Drive>> {
    blocking(|| {
        let disks = sysinfo::Disks::new_with_refreshed_list();
        let mut out: Vec<Drive> = disks
            .list()
            .iter()
            .filter(|d| d.total_space() > 0)
            .map(|d| Drive {
                mount: d.mount_point().display().to_string(),
                name: d.name().to_string_lossy().into_owned(),
                file_system: d.file_system().to_string_lossy().into_owned(),
                total: d.total_space(),
                free: d.available_space(),
                removable: d.is_removable(),
                ssd: matches!(d.kind(), sysinfo::DiskKind::SSD),
            })
            .collect();
        out.sort_by(|a, b| a.mount.cmp(&b.mount));
        out.dedup_by(|a, b| a.mount == b.mount);
        Ok(out)
    })
    .await
}

#[derive(Serialize, Clone)]
struct ScanProgressEvent {
    files: u64,
    bytes: u64,
    dirs: u64,
    current: String,
}

#[derive(Serialize)]
pub struct SpaceSummary {
    pub root: String,
    pub size: u64,
    pub files: u64,
    pub dirs: u64,
    pub elapsed_ms: u128,
    pub scanned_at: String,
    /// Online-only cloud files (OneDrive etc.): listed but not stored on this disk.
    pub cloud_bytes: u64,
    pub cloud_files: u64,
    /// Folders Windows didn't let us read.
    pub denied_dirs: u64,
    /// Total and free space of the drive holding the root, when known.
    pub drive_total: Option<u64>,
    pub drive_free: Option<u64>,
    pub groups: Vec<GroupTotal>,
    pub ages: Vec<AgeTotal>,
    pub insights: Vec<Insight>,
}

fn drive_space(root: &Path) -> (Option<u64>, Option<u64>) {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .filter(|d| root.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| (Some(d.total_space()), Some(d.available_space())))
        .unwrap_or((None, None))
}

fn summary(s: &SpaceScan) -> SpaceSummary {
    let (drive_total, drive_free) = drive_space(&s.root);
    SpaceSummary {
        root: s.root.display().to_string(),
        size: s.tree.size,
        files: s.tree.files,
        dirs: s.tree.dirs,
        elapsed_ms: s.elapsed_ms,
        scanned_at: s.scanned_at.clone(),
        cloud_bytes: s.cloud_bytes,
        cloud_files: s.cloud_files,
        denied_dirs: s.denied_dirs,
        drive_total,
        drive_free,
        groups: s.groups.clone(),
        ages: s.ages.clone(),
        insights: insights(s),
    }
}

fn no_scan() -> AppError {
    AppError::Validation("Scan a drive or folder first.".into())
}

#[tauri::command]
pub async fn space_scan(path: String, state: State<'_, AppState>, app: AppHandle) -> Result<Option<SpaceSummary>> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err(AppError::Validation(format!("Folder not found: {path}")));
    }
    let root = std::path::absolute(&root).unwrap_or(root);
    let cancel = state
        .job_manager
        .try_start_job(SCAN_JOB, "Scanning storage")
        .ok_or_else(|| AppError::Validation("A storage scan is already running.".into()))?;
    let store = state.space.clone();

    let result = blocking(move || {
        let progress = Arc::new(ScanProgress::default());
        let finished = Arc::new(AtomicBool::new(false));
        // Report progress a few times per second while the scan runs.
        let reporter = {
            let (progress, finished, app) = (progress.clone(), finished.clone(), app.clone());
            std::thread::spawn(move || {
                while !finished.load(Ordering::Relaxed) {
                    let _ = app.emit(
                        "space:progress",
                        ScanProgressEvent {
                            files: progress.files.load(Ordering::Relaxed),
                            bytes: progress.bytes.load(Ordering::Relaxed),
                            dirs: progress.dirs.load(Ordering::Relaxed),
                            current: progress.current.lock().map(|c| c.clone()).unwrap_or_default(),
                        },
                    );
                    std::thread::sleep(Duration::from_millis(200));
                }
            })
        };
        let scanned = scan(&root, &cancel, &progress);
        finished.store(true, Ordering::Relaxed);
        let _ = reporter.join();

        let Some(scanned) = scanned else { return Ok(None) };
        let out = summary(&scanned);
        *store.lock().unwrap() = Some(scanned);
        Ok(Some(out))
    })
    .await;
    state.job_manager.finish_job(SCAN_JOB);
    result
}

#[tauri::command]
pub fn space_cancel(state: State<'_, AppState>) -> bool {
    let a = state.job_manager.cancel_job(SCAN_JOB);
    let b = state.job_manager.cancel_job(DUPES_JOB);
    a || b
}

#[derive(Serialize)]
pub struct FolderEntry {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub files: u64,
    pub dirs: u64,
    pub newest_ms: u64,
    pub denied: bool,
    /// The files directly in the folder, shown as one entry.
    pub is_files: bool,
    pub locked: Option<String>,
    /// The largest subfolders, so the size map can show one level deeper.
    pub children: Vec<ChildBrief>,
}

#[derive(Serialize)]
pub struct ChildBrief {
    pub name: String,
    pub size: u64,
}

/// How many subfolders of each entry the size map draws inside its tile.
const MAP_CHILDREN: usize = 12;

#[derive(Serialize)]
pub struct FolderView {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub files: u64,
    pub dirs: u64,
    pub newest_ms: u64,
    pub is_root: bool,
    pub entries: Vec<FolderEntry>,
}

/// One folder of the last scan, with its subfolders (largest first).
#[tauri::command]
pub async fn space_folder(path: Option<String>, state: State<'_, AppState>) -> Result<FolderView> {
    let store = state.space.clone();
    blocking(move || {
        let guard = store.lock().unwrap();
        let s = guard.as_ref().ok_or_else(no_scan)?;
        let dir = path.map(PathBuf::from).unwrap_or_else(|| s.root.clone());
        let node = s.find(&dir).ok_or_else(|| AppError::Validation("That folder isn't in the last scan.".into()))?;
        let mut entries: Vec<FolderEntry> = node
            .children
            .iter()
            .take(300)
            .map(|c| {
                let p = dir.join(&c.name);
                FolderEntry {
                    name: c.name.clone(),
                    locked: refusal(&p),
                    path: p.display().to_string(),
                    size: c.size,
                    files: c.files,
                    dirs: c.dirs,
                    newest_ms: c.newest_ms,
                    denied: c.denied,
                    is_files: false,
                    children: c
                        .children
                        .iter()
                        .filter(|g| g.size > 0)
                        .take(MAP_CHILDREN)
                        .map(|g| ChildBrief { name: g.name.clone(), size: g.size })
                        .collect(),
                }
            })
            .collect();
        if node.own_size > 0 {
            entries.push(FolderEntry {
                name: format!("{} files in this folder", node.files - node.children.iter().map(|c| c.files).sum::<u64>()),
                path: dir.display().to_string(),
                size: node.own_size,
                files: 0,
                dirs: 0,
                newest_ms: 0,
                denied: false,
                is_files: true,
                locked: Some("Pick individual files from the Large files list".into()),
                children: Vec::new(),
            });
            entries.sort_by(|a, b| b.size.cmp(&a.size));
        }
        Ok(FolderView {
            name: dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| dir.display().to_string()),
            path: dir.display().to_string(),
            size: node.size,
            files: node.files,
            dirs: node.dirs,
            newest_ms: node.newest_ms,
            is_root: dir == s.root,
            entries,
        })
    })
    .await
}

#[derive(Serialize)]
pub struct LargeFile {
    #[serde(flatten)]
    pub file: FileRec,
    pub locked: Option<String>,
}

#[tauri::command]
pub async fn space_large_files(limit: usize, state: State<'_, AppState>) -> Result<Vec<LargeFile>> {
    let store = state.space.clone();
    blocking(move || {
        let guard = store.lock().unwrap();
        let s = guard.as_ref().ok_or_else(no_scan)?;
        Ok(s.large
            .iter()
            .take(limit.clamp(1, 2000))
            .map(|f| LargeFile { locked: refusal(Path::new(&f.path)), file: f.clone() })
            .collect())
    })
    .await
}

#[derive(Serialize)]
pub struct DuplicateReport {
    pub candidates: usize,
    pub cancelled: bool,
    pub sets: Vec<DuplicateSet>,
    pub wasted: u64,
}

#[tauri::command]
pub async fn space_duplicates(state: State<'_, AppState>, app: AppHandle) -> Result<DuplicateReport> {
    let candidates = state.space.lock().unwrap().as_ref().ok_or_else(no_scan)?.dup_candidates.clone();
    let cancel = state
        .job_manager
        .try_start_job(DUPES_JOB, "Finding duplicates")
        .ok_or_else(|| AppError::Validation("Already looking for duplicates.".into()))?;
    let result = blocking(move || {
        let done = Arc::new(AtomicUsize::new(0));
        let finished = Arc::new(AtomicBool::new(false));
        let reporter = {
            let (done, finished, app) = (done.clone(), finished.clone(), app.clone());
            std::thread::spawn(move || {
                while !finished.load(Ordering::Relaxed) {
                    let _ = app.emit("space:duplicates", done.load(Ordering::Relaxed));
                    std::thread::sleep(Duration::from_millis(250));
                }
            })
        };
        let (count, sets) = find_duplicates(&candidates, &cancel, &done);
        finished.store(true, Ordering::Relaxed);
        let _ = reporter.join();
        Ok(DuplicateReport {
            candidates: count,
            cancelled: cancel.load(Ordering::Relaxed),
            wasted: sets.iter().map(|s| s.wasted).sum(),
            sets,
        })
    })
    .await;
    state.job_manager.finish_job(DUPES_JOB);
    result
}

#[derive(Serialize)]
pub struct RecycleFailure {
    pub path: String,
    pub reason: String,
}

#[derive(Serialize)]
pub struct RecycleResult {
    pub recycled: Vec<String>,
    pub freed: u64,
    pub failed: Vec<RecycleFailure>,
    /// Updated totals and insights, when a scan is loaded.
    pub summary: Option<SpaceSummary>,
}

/// Move paths to the Recycle Bin. Protected locations are refused; an item
/// the Recycle Bin can't take (too big, network drive) is left in place.
#[tauri::command]
pub async fn space_recycle(paths: Vec<String>, state: State<'_, AppState>) -> Result<RecycleResult> {
    let store = state.space.clone();
    let repo = state.repository.clone();
    blocking(move || {
        let mut recycled = Vec::new();
        let mut failed = Vec::new();
        let mut freed = 0;
        let mut forgotten: Vec<(PathBuf, u64, bool)> = Vec::new();
        for raw in paths {
            let path = PathBuf::from(&raw);
            if let Some(reason) = refusal(&path) {
                failed.push(RecycleFailure { path: raw, reason });
                continue;
            }
            let Ok(md) = std::fs::symlink_metadata(&path) else {
                failed.push(RecycleFailure { path: raw, reason: "Already gone".into() });
                continue;
            };
            let is_dir = md.is_dir();
            let bytes = if is_dir {
                store.lock().unwrap().as_ref().and_then(|s| s.find(&path).map(|n| n.size)).unwrap_or(0)
            } else {
                md.len()
            };
            match trash::delete(&path) {
                Ok(()) => {
                    freed += bytes;
                    forgotten.push((path, bytes, is_dir));
                    recycled.push(raw);
                }
                Err(e) => failed.push(RecycleFailure { path: raw, reason: recycle_error(&e) }),
            }
        }

        if !recycled.is_empty() {
            let entry = OperationJournalEntry {
                id: uuid::Uuid::new_v4().to_string(),
                timestamp: chrono::Utc::now().to_rfc3339(),
                operation_type: RECYCLE_OP.into(),
                status: "completed".into(),
                actions: recycled
                    .iter()
                    .map(|p| FileOperationAction {
                        file_id: String::new(),
                        source_path: p.clone(),
                        destination_path: "Recycle Bin".into(),
                        action_type: RECYCLE_OP.into(),
                    })
                    .collect(),
            };
            let _ = repo.lock().unwrap().append_operation_journal(&entry);
        }

        let mut guard = store.lock().unwrap();
        let summary = guard.as_mut().map(|s| {
            for (p, bytes, is_dir) in &forgotten {
                s.forget(p, *bytes, *is_dir);
            }
            summary(s)
        });
        Ok(RecycleResult { recycled, freed, failed, summary })
    })
    .await
}

fn recycle_error(e: &trash::Error) -> String {
    let text = e.to_string();
    if text.to_ascii_lowercase().contains("in use") || text.contains("0x80070020") {
        "In use by another program — close it and try again".into()
    } else if text.to_ascii_lowercase().contains("too large") || text.contains("0x80270011") {
        "Too big for the Recycle Bin, so it was left in place".into()
    } else {
        format!("Couldn't move to the Recycle Bin: {text}")
    }
}

#[derive(Serialize)]
pub struct RestoreResult {
    pub restored: usize,
    pub missing: usize,
}

/// Put recycled items back where they were (undo of `space_recycle`).
#[tauri::command]
pub async fn space_restore(paths: Vec<String>) -> Result<RestoreResult> {
    blocking(move || {
        let items = trash::os_limited::list().map_err(|e| AppError::Operation(format!("Couldn't read the Recycle Bin: {e}")))?;
        let mut picked = Vec::new();
        for p in &paths {
            let want = Path::new(p);
            // The most recently deleted item with that original path.
            if let Some(item) = items
                .iter()
                .filter(|i| {
                    let orig = i.original_parent.join(&i.name);
                    orig.to_string_lossy().eq_ignore_ascii_case(&want.to_string_lossy())
                })
                .max_by_key(|i| i.time_deleted)
            {
                picked.push(item.clone());
            }
        }
        let restored = picked.len();
        if restored > 0 {
            trash::os_limited::restore_all(picked).map_err(|e| AppError::Operation(format!("Couldn't restore: {e}")))?;
        }
        Ok(RestoreResult { restored, missing: paths.len() - restored })
    })
    .await
}
