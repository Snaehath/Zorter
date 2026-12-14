//! Locations Zorter must never move to the Recycle Bin, whatever the user
//! selects: the OS, installed programs, drive roots and profile roots.

use std::path::{Path, PathBuf};

use super::scan::is_within;

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from)
}

/// Folders whose contents are off-limits.
fn protected_trees() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"]
        .iter()
        .filter_map(|n| env_dir(n))
        .collect();
    // Programs installed per user.
    if let Some(local) = dirs::data_local_dir() {
        v.push(local.join("Programs"));
        v.push(local.join("Microsoft").join("WindowsApps"));
    }
    v
}

/// Exact folders that may contain removable things but must not be removed
/// themselves (the user's home, its standard folders, AppData roots).
fn protected_exact() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(home) = dirs::home_dir() {
        v.push(home.clone());
        for sub in ["AppData", "AppData\\Local", "AppData\\Roaming", "AppData\\LocalLow", "Desktop", "Documents", "Downloads",
            "Pictures", "Videos", "Music", "OneDrive", ".cache"]
        {
            v.push(home.join(sub));
        }
    }
    if let Some(parent) = dirs::home_dir().and_then(|h| h.parent().map(Path::to_path_buf)) {
        v.push(parent); // C:\Users
    }
    if let Some(t) = env_dir("TEMP") {
        v.push(t);
    }
    v
}

const SYSTEM_FILES: &[&str] = &["pagefile.sys", "hiberfil.sys", "swapfile.sys", "bootmgr", "ntuser.dat"];

/// Why `path` can't be moved to the Recycle Bin, or `None` if it can.
pub fn refusal(path: &Path) -> Option<String> {
    let name = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if path.parent().is_none() || name.is_empty() {
        return Some("Drive roots can't be removed".into());
    }
    if SYSTEM_FILES.contains(&name.as_str()) || name.starts_with("ntuser.") {
        return Some("This is a Windows system file".into());
    }
    if name == "$recycle.bin" || name == "system volume information" || name == "windows.old" {
        return Some("Managed by Windows — clean it from Windows Settings › Storage".into());
    }
    if let Some(dir) = protected_trees().into_iter().find(|d| is_within(path, d)) {
        return Some(format!("Inside {} (Windows or installed programs)", dir.display()));
    }
    if protected_exact().iter().any(|d| is_within(d, path)) {
        return Some("This folder holds your personal or system folders".into());
    }
    #[cfg(windows)]
    if let Ok(md) = std::fs::symlink_metadata(path) {
        use std::os::windows::fs::MetadataExt;
        const SYSTEM: u32 = 0x4;
        if md.file_attributes() & SYSTEM != 0 {
            return Some("Marked as a system file by Windows".into());
        }
    }
    None
}

/// Folder names that hold app-managed data (installed tools, environments,
/// caches). Files inside are not "your files", even if they're large or
/// duplicated: removing one copy would break the app.
const APP_MANAGED: &[&str] = &[
    "appdata", "node_modules", "site-packages", "anaconda3", "miniconda3", "miniforge3", "envs", "pkgs", "venv",
    "android", "sdk", "jdks", "flutter", "programs", "windowsapps", "packages",
    // Installed games: their data never changes, but it's needed.
    "games", "steamapps", "steamlibrary", "epic games", "gog games", "xboxgames", "riot games",
    // Build output and generated files inside projects.
    "target", "build", "dist", "out", "obj", "bin", "__pycache__", "pods", "deriveddata", "gradle",
];

/// True for files the user made or downloaded (documents, media, downloads,
/// projects), false for anything inside app-managed or hidden folders.
pub fn is_user_content(path: &Path) -> bool {
    if refusal(path).is_some() {
        return false;
    }
    let Some(home) = dirs::home_dir() else { return true };
    let rel = match path.strip_prefix(&home) {
        Ok(r) => r,
        // Outside the profile (e.g. D:\Media): judge by folder names only.
        Err(_) => path,
    };
    !rel.components().any(|c| {
        let n = c.as_os_str().to_string_lossy().to_ascii_lowercase();
        n.starts_with('.') || n.starts_with('$') || APP_MANAGED.contains(&n.as_str())
    })
}
