//! Whole-drive (or folder) size scan.
//!
//! Directories are read in parallel (rayon), one `read_dir` per folder. On
//! Windows the size, date and attributes come with the directory listing, so
//! no extra system call is made per file. Only folders are kept as a tree;
//! files are folded into totals, except large ones (kept for the "large
//! files" list) and duplicate candidates (paths only).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use serde::Serialize;

/// Files at least this big are listed individually.
pub const LARGE_FILE_MIN: u64 = 50 * 1024 * 1024;
/// Files at least this big are considered for duplicate detection.
pub const DUPLICATE_MIN: u64 = 1024 * 1024;
const MAX_LARGE_FILES: usize = 2000;

/// Windows attributes of OneDrive/cloud files that aren't stored locally.
#[cfg(windows)]
const CLOUD_ONLY: u32 = 0x0004_0000 | 0x0040_0000 | 0x0000_1000; // RECALL_ON_OPEN | RECALL_ON_DATA_ACCESS | OFFLINE

#[derive(Debug, Clone)]
pub struct DirNode {
    pub name: String,
    /// Total bytes below this folder.
    pub size: u64,
    /// Bytes of the files directly inside this folder.
    pub own_size: u64,
    pub files: u64,
    pub dirs: u64,
    /// Newest modification time below this folder (ms since epoch).
    pub newest_ms: u64,
    /// The folder couldn't be read (permission denied).
    pub denied: bool,
    /// Subfolders, largest first.
    pub children: Vec<DirNode>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FileRec {
    pub path: String,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct GroupTotal {
    pub group: &'static str,
    pub bytes: u64,
    pub files: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgeTotal {
    pub label: &'static str,
    pub bytes: u64,
    pub files: u64,
}

#[derive(Default)]
struct Totals {
    groups: HashMap<&'static str, (u64, u64)>,
    ages: [(u64, u64); 5],
    cloud_bytes: u64,
    cloud_files: u64,
    denied: u64,
    large: Vec<FileRec>,
    dup_candidates: Vec<(u64, PathBuf)>,
}

pub struct SpaceScan {
    pub root: PathBuf,
    pub tree: DirNode,
    pub large: Vec<FileRec>,
    pub dup_candidates: Vec<(u64, PathBuf)>,
    pub groups: Vec<GroupTotal>,
    pub ages: Vec<AgeTotal>,
    pub cloud_bytes: u64,
    pub cloud_files: u64,
    pub denied_dirs: u64,
    pub elapsed_ms: u128,
    pub scanned_at: String,
}

/// Live counters a progress reporter can read while the scan runs.
#[derive(Default)]
pub struct ScanProgress {
    pub files: AtomicU64,
    pub bytes: AtomicU64,
    pub dirs: AtomicU64,
    pub current: Mutex<String>,
}

const AGE_LABELS: [&str; 5] = ["Last 30 days", "1–6 months", "6–12 months", "1–3 years", "Older than 3 years"];

fn age_bucket(modified_ms: u64, now_ms: u64) -> usize {
    let days = now_ms.saturating_sub(modified_ms) / 86_400_000;
    match days {
        0..=30 => 0,
        31..=182 => 1,
        183..=365 => 2,
        366..=1095 => 3,
        _ => 4,
    }
}

/// Broad group for the storage breakdown, by extension.
pub fn group_of(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" | "heic" | "heif" | "tif" | "tiff" | "svg" | "ico" | "avif"
        | "psd" | "raw" | "cr2" | "cr3" | "nef" | "arw" | "dng" => "Images",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "flv" | "m4v" | "mpg" | "mpeg" | "3gp" => "Videos",
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "opus" | "aiff" => "Audio",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "odt" | "ods" | "odp" | "rtf" | "txt" | "md" | "csv"
        | "epub" => "Documents",
        "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "zst" | "cab" => "Archives",
        "iso" | "img" | "vhd" | "vhdx" | "vmdk" | "vdi" | "qcow2" => "Disk images & VMs",
        "exe" | "msi" | "msix" | "appx" | "dll" | "sys" | "so" | "dylib" | "jar" | "pak" | "dat" | "bin" => "Programs & data",
        "gguf" | "safetensors" | "ckpt" | "pt" | "pth" | "onnx" | "h5" | "tflite" => "AI models",
        "db" | "sqlite" | "sqlite3" | "mdb" | "accdb" | "ldb" | "log" => "Databases & logs",
        "rs" | "py" | "js" | "ts" | "tsx" | "jsx" | "java" | "kt" | "c" | "h" | "cpp" | "hpp" | "cs" | "go" | "rb" | "php"
        | "swift" | "json" | "yaml" | "yml" | "toml" | "xml" | "html" | "css" | "map" | "node" | "pdb" | "obj" | "o"
        | "a" | "lib" | "rlib" | "rmeta" | "class" | "pyc" => "Code & build files",
        _ => "Other",
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn modified_ms(md: &fs::Metadata) -> u64 {
    md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(windows)]
fn is_cloud_only(md: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    md.file_attributes() & CLOUD_ONLY != 0
}
#[cfg(not(windows))]
fn is_cloud_only(_md: &fs::Metadata) -> bool {
    false
}

struct Ctx<'a> {
    cancel: &'a AtomicBool,
    progress: &'a ScanProgress,
    totals: Mutex<Totals>,
    now_ms: u64,
}

pub fn scan(root: &Path, cancel: &AtomicBool, progress: &ScanProgress) -> Option<SpaceScan> {
    let started = Instant::now();
    let ctx = Ctx { cancel, progress, totals: Mutex::new(Totals::default()), now_ms: now_ms() };
    let mut tree = scan_dir(root, root.display().to_string(), &ctx);
    if cancel.load(Ordering::Relaxed) {
        return None;
    }
    tree.name = root.display().to_string();

    let mut t = ctx.totals.into_inner().unwrap_or_default();
    t.large.sort_by(|a, b| b.size.cmp(&a.size));
    t.large.truncate(MAX_LARGE_FILES);
    let mut groups: Vec<GroupTotal> =
        t.groups.into_iter().map(|(group, (bytes, files))| GroupTotal { group, bytes, files }).collect();
    groups.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    let ages = AGE_LABELS
        .iter()
        .zip(t.ages)
        .map(|(label, (bytes, files))| AgeTotal { label, bytes, files })
        .collect();

    Some(SpaceScan {
        root: root.to_path_buf(),
        tree,
        large: t.large,
        dup_candidates: t.dup_candidates,
        groups,
        ages,
        cloud_bytes: t.cloud_bytes,
        cloud_files: t.cloud_files,
        denied_dirs: t.denied,
        elapsed_ms: started.elapsed().as_millis(),
        scanned_at: chrono::Utc::now().to_rfc3339(),
    })
}

fn scan_dir(path: &Path, name: String, ctx: &Ctx) -> DirNode {
    let mut node = DirNode { name, size: 0, own_size: 0, files: 0, dirs: 0, newest_ms: 0, denied: false, children: Vec::new() };
    if ctx.cancel.load(Ordering::Relaxed) {
        return node;
    }
    let entries = match fs::read_dir(path) {
        Ok(e) => e,
        Err(_) => {
            node.denied = true;
            ctx.totals.lock().unwrap().denied += 1;
            return node;
        }
    };

    let mut subdirs: Vec<(PathBuf, String)> = Vec::new();
    let mut local = Totals::default();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        // Symlinks and junctions point elsewhere: counting them would count twice.
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            subdirs.push((entry.path(), entry.file_name().to_string_lossy().into_owned()));
            continue;
        }
        let Ok(md) = entry.metadata() else { continue };
        let size = md.len();
        if is_cloud_only(&md) {
            local.cloud_bytes += size;
            local.cloud_files += 1;
            continue;
        }
        let modified = modified_ms(&md);
        node.own_size += size;
        node.files += 1;
        node.newest_ms = node.newest_ms.max(modified);
        let p = entry.path();
        let g = local.groups.entry(group_of(&p)).or_default();
        g.0 += size;
        g.1 += 1;
        let a = &mut local.ages[age_bucket(modified, ctx.now_ms)];
        a.0 += size;
        a.1 += 1;
        if size >= LARGE_FILE_MIN {
            local.large.push(FileRec { path: p.to_string_lossy().into_owned(), size, modified_ms: modified });
        }
        if size >= DUPLICATE_MIN {
            local.dup_candidates.push((size, p));
        }
    }

    ctx.progress.files.fetch_add(node.files, Ordering::Relaxed);
    ctx.progress.bytes.fetch_add(node.own_size, Ordering::Relaxed);
    if ctx.progress.dirs.fetch_add(1, Ordering::Relaxed).is_multiple_of(64)
        && let Ok(mut c) = ctx.progress.current.try_lock()
    {
        *c = path.display().to_string();
    }
    merge(&mut ctx.totals.lock().unwrap(), local);

    let mut children: Vec<DirNode> =
        subdirs.into_par_iter().map(|(p, name)| scan_dir(&p, name, ctx)).collect();
    children.sort_by(|a, b| b.size.cmp(&a.size));
    node.size = node.own_size + children.iter().map(|c| c.size).sum::<u64>();
    node.files += children.iter().map(|c| c.files).sum::<u64>();
    node.dirs = children.len() as u64 + children.iter().map(|c| c.dirs).sum::<u64>();
    node.newest_ms = children.iter().map(|c| c.newest_ms).fold(node.newest_ms, u64::max);
    node.children = children;
    node
}

fn merge(into: &mut Totals, from: Totals) {
    for (k, (b, f)) in from.groups {
        let e = into.groups.entry(k).or_default();
        e.0 += b;
        e.1 += f;
    }
    for (i, (b, f)) in from.ages.into_iter().enumerate() {
        into.ages[i].0 += b;
        into.ages[i].1 += f;
    }
    into.cloud_bytes += from.cloud_bytes;
    into.cloud_files += from.cloud_files;
    into.denied += from.denied;
    into.large.extend(from.large);
    into.dup_candidates.extend(from.dup_candidates);
}

impl SpaceScan {
    /// The folder node at `path` (must be inside the scanned root).
    pub fn find(&self, path: &Path) -> Option<&DirNode> {
        let rel = path.strip_prefix(&self.root).ok()?;
        let mut node = &self.tree;
        for part in rel.components() {
            let name = part.as_os_str().to_string_lossy();
            node = node.children.iter().find(|c| c.name.eq_ignore_ascii_case(&name))?;
        }
        Some(node)
    }

    /// Forget `path` after it was moved to the Recycle Bin: subtract its size
    /// from every parent folder and drop it from the lists.
    pub fn forget(&mut self, path: &Path, bytes: u64, is_dir: bool) {
        let Ok(rel) = path.strip_prefix(&self.root) else { return };
        let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        let mut node = &mut self.tree;
        node.size = node.size.saturating_sub(bytes);
        for (i, part) in parts.iter().enumerate() {
            let last = i + 1 == parts.len();
            if last && is_dir {
                node.children.retain(|c| !c.name.eq_ignore_ascii_case(part));
                break;
            }
            if last {
                node.own_size = node.own_size.saturating_sub(bytes);
                node.files = node.files.saturating_sub(1);
                break;
            }
            match node.children.iter_mut().position(|c| c.name.eq_ignore_ascii_case(part)) {
                Some(idx) => {
                    node = &mut node.children[idx];
                    node.size = node.size.saturating_sub(bytes);
                }
                None => break,
            }
        }
        let p = path.to_string_lossy();
        let inside = |q: &str| q.eq_ignore_ascii_case(&p) || (is_dir && is_within(Path::new(q), path));
        self.large.retain(|f| !inside(&f.path));
        self.dup_candidates.retain(|(_, q)| !inside(&q.to_string_lossy()));
    }
}

/// Case-insensitive "is `path` inside `dir`" (Windows paths ignore case).
pub fn is_within(path: &Path, dir: &Path) -> bool {
    let p = path.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
    let d = dir.to_string_lossy().to_ascii_lowercase().replace('/', "\\");
    let d = d.trim_end_matches('\\');
    p == d || p.starts_with(&format!("{d}\\"))
}
