//! Find byte-identical files among a scan's candidates (files ≥ 1 MB).
//!
//! Three passes, each on fewer files: same size → same 64 KB head+tail
//! fingerprint → same full BLAKE3 hash. Hashing runs in parallel.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use rayon::prelude::*;
use serde::Serialize;

use super::protect::is_user_content;

const SAMPLE: u64 = 64 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct DuplicateSet {
    pub size: u64,
    /// Bytes freed by keeping one copy.
    pub wasted: u64,
    /// Oldest-modified first (usually the original).
    pub paths: Vec<String>,
}

fn fingerprint(path: &Path, size: u64) -> Option<[u8; 32]> {
    let mut f = File::open(path).ok()?;
    let mut h = blake3::Hasher::new();
    let mut buf = vec![0u8; SAMPLE.min(size) as usize];
    f.read_exact(&mut buf).ok()?;
    h.update(&buf);
    if size > SAMPLE * 2 {
        f.seek(SeekFrom::End(-(SAMPLE as i64))).ok()?;
        f.read_exact(&mut buf).ok()?;
        h.update(&buf);
    }
    Some(*h.finalize().as_bytes())
}

fn full_hash(path: &Path) -> Option<[u8; 32]> {
    let mut h = blake3::Hasher::new();
    h.update_mmap(path).ok()?;
    Some(*h.finalize().as_bytes())
}

fn regroup<K: std::hash::Hash + Eq + Send>(
    groups: Vec<Vec<PathBuf>>,
    key: impl Fn(&Path) -> Option<K> + Sync,
    cancel: &AtomicBool,
    done: &AtomicUsize,
) -> Vec<Vec<PathBuf>> {
    groups
        .into_par_iter()
        .flat_map_iter(|group| {
            let mut by: HashMap<K, Vec<PathBuf>> = HashMap::new();
            for p in group {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                if let Some(k) = key(&p) {
                    by.entry(k).or_default().push(p);
                }
                done.fetch_add(1, Ordering::Relaxed);
            }
            by.into_values().filter(|g| g.len() > 1)
        })
        .collect()
}

/// `on_progress(checked, total)` is called from a polling loop by the caller
/// through `done`; this function only updates the counter.
pub fn find_duplicates(candidates: &[(u64, PathBuf)], cancel: &AtomicBool, done: &AtomicUsize) -> (usize, Vec<DuplicateSet>) {
    let mut by_size: HashMap<u64, Vec<PathBuf>> = HashMap::new();
    for (size, path) in candidates {
        // Only your own files: copies inside apps, caches and environments
        // are managed by those tools (and often hard links).
        if is_user_content(path) {
            by_size.entry(*size).or_default().push(path.clone());
        }
    }
    let sized: Vec<Vec<PathBuf>> = by_size.into_values().filter(|g| g.len() > 1).collect();
    let total = sized.iter().map(Vec::len).sum::<usize>();

    let size_of = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let sampled = regroup(sized, |p| fingerprint(p, size_of(p)), cancel, done);
    let hashed = regroup(sampled, full_hash, cancel, done);

    let mut sets: Vec<DuplicateSet> = hashed
        .into_iter()
        .filter_map(|paths| {
            // Hard links are one file listed twice, not wasted space.
            let mut distinct: Vec<(same_file::Handle, PathBuf)> = Vec::new();
            for p in paths {
                match same_file::Handle::from_path(&p) {
                    Ok(h) if distinct.iter().any(|(d, _)| *d == h) => {}
                    Ok(h) => distinct.push((h, p)),
                    Err(_) => {}
                }
            }
            (distinct.len() > 1).then(|| distinct.into_iter().map(|(_, p)| p).collect::<Vec<_>>())
        })
        .map(|mut paths: Vec<PathBuf>| {
            let modified = |p: &PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
            paths.sort_by_key(|p| modified(p));
            let size = size_of(&paths[0]);
            DuplicateSet {
                size,
                wasted: size * (paths.len() as u64 - 1),
                paths: paths.into_iter().map(|p| p.display().to_string()).collect(),
            }
        })
        .collect();
    sets.sort_by(|a, b| b.wasted.cmp(&a.wasted));
    (total, sets)
}
