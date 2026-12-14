use std::path::Path;

use crate::core::errors::Result;

/// BLAKE3 content hash of a file. Memory-maps large files (falls back to
/// buffered reads for small or unmappable ones), so big videos and installers
/// hash at disk speed.
pub fn calculate_blake3_hash(path: &Path) -> Result<String> {
    let mut hasher = blake3::Hasher::new();
    hasher.update_mmap(path)?;
    Ok(hasher.finalize().to_hex().to_string())
}
