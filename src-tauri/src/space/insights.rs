//! "Why is my disk full?" — recognise well-known space users in a scan and
//! say what they are, how safe they are to remove, and what to do.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::protect::{is_user_content, refusal};
use super::scan::{is_within, DirNode, SpaceScan};

/// Below this, an insight isn't worth showing.
const MIN_INSIGHT_BYTES: u64 = 50 * 1024 * 1024;
const DAY_MS: u64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Safety {
    /// Rebuilt or re-downloaded automatically when needed.
    Safe,
    /// Probably removable, but the user should look first.
    Review,
    /// Explained only; Zorter won't remove it.
    Info,
}

#[derive(Debug, Clone, Serialize)]
pub struct InsightItem {
    pub path: String,
    pub bytes: u64,
    pub is_dir: bool,
    /// Set when Zorter refuses to remove this item.
    pub locked: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Insight {
    pub id: &'static str,
    pub title: String,
    pub detail: String,
    /// What to do instead, for items Zorter won't remove itself.
    pub hint: Option<String>,
    pub safety: Safety,
    pub bytes: u64,
    pub items: Vec<InsightItem>,
}

struct Rule {
    id: &'static str,
    title: &'static str,
    detail: &'static str,
    hint: Option<&'static str>,
    safety: Safety,
}

const NODE_MODULES: Rule = Rule {
    id: "node_modules",
    title: "Node.js dependencies (node_modules)",
    detail: "Packages installed for JavaScript projects. They are re-created with `npm install` (or pnpm/yarn) when you work on the project again.",
    hint: None,
    safety: Safety::Safe,
};
const RUST_TARGET: Rule = Rule {
    id: "rust_target",
    title: "Rust build output (target)",
    detail: "Compiled files from `cargo build`. They are rebuilt automatically on the next build; old projects keep gigabytes here.",
    hint: None,
    safety: Safety::Safe,
};
const PY_VENV: Rule = Rule {
    id: "python_venv",
    title: "Python virtual environments",
    detail: "Per-project Python installs (venv/.venv). Recreate one with `python -m venv` and `pip install -r requirements.txt`.",
    hint: None,
    safety: Safety::Review,
};
const BUILD_CACHE: Rule = Rule {
    id: "build_cache",
    title: "Web build caches (.next, .turbo, .parcel-cache)",
    detail: "Framework build caches. They are regenerated on the next build.",
    hint: None,
    safety: Safety::Safe,
};
const TEMP: Rule = Rule {
    id: "temp",
    title: "Temporary files",
    detail: "Leftovers from installers and apps in your Temp folder. Files that are still in use are skipped.",
    hint: None,
    safety: Safety::Safe,
};
const BROWSER_CACHE: Rule = Rule {
    id: "browser_cache",
    title: "Browser caches",
    detail: "Cached web pages, images and scripts from Chrome, Edge, Brave and others. Browsers rebuild them; close the browser first.",
    hint: None,
    safety: Safety::Safe,
};
const PKG_CACHE: Rule = Rule {
    id: "package_cache",
    title: "Package manager caches",
    detail: "Downloaded packages kept by npm, Yarn, pnpm, pip, uv, Cargo, Gradle, NuGet and others to speed up future installs. Removing them only means the next install downloads them again (it needs internet once).",
    hint: None,
    // Pure download caches: installed projects and environments keep their own
    // copies (or hard links), so nothing that works today breaks.
    safety: Safety::Safe,
};
const CRASH_DUMPS: Rule = Rule {
    id: "crash_dumps",
    title: "Crash dumps",
    detail: "Memory snapshots saved when apps crashed. Only useful for debugging a specific crash.",
    hint: None,
    safety: Safety::Safe,
};
const AI_MODELS: Rule = Rule {
    id: "ai_models",
    title: "Local AI models",
    detail: "Downloaded model weights (Ollama, Hugging Face, LM Studio). Large, but needed by the apps that use them.",
    hint: Some("Remove models you no longer use from the app itself, e.g. `ollama rm <model>`."),
    safety: Safety::Info,
};
const RECYCLE_BIN: Rule = Rule {
    id: "recycle_bin",
    title: "Recycle Bin",
    detail: "Deleted files still take up space until the Recycle Bin is emptied.",
    hint: Some("Right-click the Recycle Bin on your desktop › Empty Recycle Bin."),
    safety: Safety::Info,
};
const WINDOWS_OLD: Rule = Rule {
    id: "windows_old",
    title: "Previous Windows installation (Windows.old)",
    detail: "Kept after a Windows upgrade so you can roll back. Windows removes it automatically after a while.",
    hint: Some("Settings › System › Storage › Temporary files › Previous Windows installation(s)."),
    safety: Safety::Info,
};
const WINDOWS_UPDATE: Rule = Rule {
    id: "windows_update",
    title: "Windows Update downloads",
    detail: "Update packages Windows already installed.",
    hint: Some("Settings › System › Storage › Temporary files › Windows Update Cleanup."),
    safety: Safety::Info,
};
const SYSTEM_FILES: Rule = Rule {
    id: "system_files",
    title: "Windows memory files",
    detail: "pagefile.sys and swapfile.sys extend your RAM; hiberfil.sys stores memory for hibernate and Fast Startup.",
    hint: Some("To free hiberfil.sys, turn off hibernation: run `powercfg /h off` as administrator (disables Fast Startup)."),
    safety: Safety::Info,
};
const VM_DISKS: Rule = Rule {
    id: "vm_disks",
    title: "Virtual machine disks (WSL, Docker, VMs)",
    detail: "Virtual disks grow as you use them but don't shrink by themselves when files inside are deleted.",
    hint: Some("Docker Desktop: Troubleshoot › Clean / Purge data. WSL: `wsl --shutdown`, then compact the .vhdx with Optimize-VHD or diskpart."),
    safety: Safety::Info,
};
const CONDA_PKGS: Rule = Rule {
    id: "conda_pkgs",
    title: "Conda package cache",
    detail: "Downloaded packages Anaconda/Miniconda keeps after installing them into environments.",
    hint: Some("Run `conda clean --all` in an Anaconda prompt — it removes only what no environment still uses."),
    safety: Safety::Info,
};
const ANDROID: Rule = Rule {
    id: "android",
    title: "Android SDK and emulators",
    detail: "Android build tools, platform images and virtual devices (AVDs) used by Android Studio and Flutter.",
    hint: Some("Android Studio › Device Manager: delete emulators you don't use. SDK Manager: uninstall old platforms and system images."),
    safety: Safety::Info,
};
const OLD_DOWNLOADS: Rule = Rule {
    id: "old_downloads",
    title: "Old installers and archives in Downloads",
    detail: "Setup files and zips downloaded more than 30 days ago. Usually no longer needed once installed or extracted.",
    hint: None,
    safety: Safety::Review,
};
const LARGE_OLD: Rule = Rule {
    id: "large_old_files",
    title: "Large files you haven't touched in a year",
    detail: "Files over 500 MB not modified for more than a year: old videos, disk images, backups, exports.",
    hint: None,
    safety: Safety::Review,
};

#[derive(Default)]
struct Collector {
    found: BTreeMap<&'static str, (&'static Rule, Vec<InsightItem>)>,
}

impl Collector {
    fn add(&mut self, rule: &'static Rule, path: &Path, bytes: u64, is_dir: bool) {
        if bytes == 0 {
            return;
        }
        let locked = if rule.safety == Safety::Info { Some("Explained only".into()) } else { refusal(path) };
        self.found
            .entry(rule.id)
            .or_insert_with(|| (rule, Vec::new()))
            .1
            .push(InsightItem { path: path.display().to_string(), bytes, is_dir, locked });
    }

    /// Every entry directly inside `dir` as its own item (so the folder itself stays).
    fn add_contents(&mut self, rule: &'static Rule, dir: &Path, node: &DirNode) {
        for child in &node.children {
            self.add(rule, &dir.join(&child.name), child.size, true);
        }
        if let Ok(entries) = fs::read_dir(dir) {
            for e in entries.flatten() {
                if let (Ok(ft), Ok(md)) = (e.file_type(), e.metadata())
                    && ft.is_file()
                {
                    self.add(rule, &e.path(), md.len(), false);
                }
            }
        }
    }
}

fn lower(p: &Path) -> String {
    p.to_string_lossy().to_ascii_lowercase().replace('/', "\\")
}

fn has_file(dir: &Path, name: &str) -> bool {
    dir.join(name).is_file()
}

const BROWSER_CACHE_DIRS: &[&str] = &["cache", "code cache", "gpucache", "shadercache", "grshadercache", "dawncache", "cachestorage"];
const BROWSERS: &[&str] = &[
    "\\google\\chrome\\user data\\",
    "\\microsoft\\edge\\user data\\",
    "\\bravesoftware\\brave-browser\\user data\\",
    "\\vivaldi\\user data\\",
    "\\opera software\\",
    "\\mozilla\\firefox\\profiles\\",
];

/// Recognise one folder. Returns true when the folder was claimed by a rule,
/// so its contents aren't examined again.
fn visit(c: &mut Collector, path: &Path, node: &DirNode, env: &Env) -> bool {
    let name = node.name.to_ascii_lowercase();
    let lp = lower(path);
    let parent = path.parent().unwrap_or(path);

    match name.as_str() {
        // A project's dependencies — not ones shipped inside an installed app,
        // editor extension or global npm install.
        "node_modules" if has_file(parent, "package.json") && is_user_content(parent) => {
            c.add(&NODE_MODULES, path, node.size, true);
            return true;
        }
        "node_modules" => return true,
        // Cargo marks its build folders with CACHEDIR.TAG.
        "target" if has_file(parent, "Cargo.toml") && has_file(path, "CACHEDIR.TAG") => {
            c.add(&RUST_TARGET, path, node.size, true);
            return true;
        }
        "venv" | ".venv" | "env" if has_file(path, "pyvenv.cfg") => {
            c.add(&PY_VENV, path, node.size, true);
            return true;
        }
        ".next" | ".turbo" | ".parcel-cache" | ".svelte-kit" | ".nuxt" if has_file(parent, "package.json") => {
            c.add(&BUILD_CACHE, path, node.size, true);
            return true;
        }
        "$recycle.bin" if path.parent().is_some_and(|p| p.parent().is_none()) => {
            c.add(&RECYCLE_BIN, path, node.size, true);
            return true;
        }
        "windows.old" if path.parent().is_some_and(|p| p.parent().is_none()) => {
            c.add(&WINDOWS_OLD, path, node.size, true);
            return true;
        }
        "pkgs" if has_file(parent, "conda-meta\\history") || parent.join("conda-meta").is_dir() => {
            c.add(&CONDA_PKGS, path, node.size, true);
            return true;
        }
        "avd" if parent.file_name().is_some_and(|n| n.eq_ignore_ascii_case(".android")) => {
            c.add(&ANDROID, path, node.size, true);
            return true;
        }
        "crashdumps" => {
            c.add_contents(&CRASH_DUMPS, path, node);
            return true;
        }
        _ => {}
    }

    if env.temp.iter().any(|t| lower(t) == lp) {
        c.add_contents(&TEMP, path, node);
        return true;
    }
    if lp.ends_with("\\softwaredistribution\\download") {
        c.add(&WINDOWS_UPDATE, path, node.size, true);
        return true;
    }
    if BROWSER_CACHE_DIRS.contains(&name.as_str()) && BROWSERS.iter().any(|b| lp.contains(b)) {
        c.add(&BROWSER_CACHE, path, node.size, true);
        return true;
    }
    if env.package_caches.iter().any(|p| lower(p) == lp) {
        c.add(&PKG_CACHE, path, node.size, true);
        return true;
    }
    if lp.ends_with("\\android\\sdk") {
        c.add(&ANDROID, path, node.size, true);
        return true;
    }
    if env.model_dirs.iter().any(|p| lower(p) == lp) {
        c.add(&AI_MODELS, path, node.size, true);
        return true;
    }
    false
}

fn walk(c: &mut Collector, path: &Path, node: &DirNode, env: &Env) {
    if visit(c, path, node, env) {
        return;
    }
    for child in &node.children {
        // Tiny folders can't hold anything worth reporting.
        if child.size >= 1024 * 1024 {
            walk(c, &path.join(&child.name), child, env);
        }
    }
}

/// Well-known locations, resolved for this user.
struct Env {
    temp: Vec<PathBuf>,
    package_caches: Vec<PathBuf>,
    model_dirs: Vec<PathBuf>,
    downloads: Option<PathBuf>,
}

impl Env {
    fn detect() -> Self {
        let home = dirs::home_dir().unwrap_or_default();
        let local = dirs::data_local_dir().unwrap_or_else(|| home.join("AppData").join("Local"));
        let roaming = dirs::data_dir().unwrap_or_else(|| home.join("AppData").join("Roaming"));
        let mut temp: Vec<PathBuf> = std::env::var_os("TEMP").map(PathBuf::from).into_iter().collect();
        temp.push(local.join("Temp"));
        Self {
            temp,
            package_caches: vec![
                local.join("npm-cache"),
                roaming.join("npm-cache"),
                local.join("Yarn").join("Cache"),
                local.join("pnpm").join("store"),
                local.join("pnpm-cache"),
                local.join("pip").join("cache"),
                local.join("pip").join("Cache"),
                local.join("uv").join("cache"),
                home.join(".cargo").join("registry"),
                home.join(".gradle").join("caches"),
                home.join(".nuget").join("packages"),
                home.join(".m2").join("repository"),
                local.join("go-build"),
                local.join("NuGet").join("v3-cache"),
                local.join("electron").join("Cache"),
            ],
            model_dirs: [
                std::env::var_os("OLLAMA_MODELS").map(PathBuf::from),
                Some(home.join(".ollama").join("models")),
                Some(home.join(".cache").join("huggingface")),
                Some(home.join(".cache").join("lm-studio")),
                Some(home.join(".lmstudio").join("models")),
            ]
            .into_iter()
            .flatten()
            .collect(),
            downloads: dirs::download_dir(),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Build the insight list for a scan, largest first.
pub fn insights(scan: &SpaceScan) -> Vec<Insight> {
    let env = Env::detect();
    let mut c = Collector::default();
    walk(&mut c, &scan.root, &scan.tree, &env);

    // File-level rules use the large-files list (≥ 50 MB).
    let now = now_ms();
    let claimed: Vec<PathBuf> = c.found.values().flat_map(|(_, items)| items.iter().map(|i| PathBuf::from(&i.path))).collect();
    for f in &scan.large {
        let path = Path::new(&f.path);
        let name = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if claimed.iter().any(|d| is_within(path, d)) {
            continue;
        }
        if matches!(name.as_str(), "pagefile.sys" | "hiberfil.sys" | "swapfile.sys") {
            c.add(&SYSTEM_FILES, path, f.size, false);
        } else if matches!(ext.as_str(), "vhdx" | "vhd" | "vmdk" | "vdi" | "qcow2") {
            c.add(&VM_DISKS, path, f.size, false);
        } else if f.size >= 500 * 1024 * 1024
            && now.saturating_sub(f.modified_ms) > 365 * DAY_MS
            && is_user_content(path)
        {
            c.add(&LARGE_OLD, path, f.size, false);
        }
    }

    // Old installers and archives in Downloads (any size).
    if let Some(dl) = &env.downloads
        && is_within(dl, &scan.root)
    {
        for path in crate::filesystem::kinds::walk_files(dl) {
            let (category, _) = crate::filesystem::kinds::type_category(&path);
            if !matches!(category, "Installers" | "Archives") {
                continue;
            }
            if let Ok(md) = fs::metadata(&path) {
                let modified = md.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
                if modified.is_some_and(|m| now.saturating_sub(m) > 30 * DAY_MS) {
                    c.add(&OLD_DOWNLOADS, &path, md.len(), false);
                }
            }
        }
    }

    let mut out: Vec<Insight> = c
        .found
        .into_values()
        .map(|(rule, mut items)| {
            items.sort_by(|a, b| b.bytes.cmp(&a.bytes));
            Insight {
                id: rule.id,
                title: rule.title.to_string(),
                detail: rule.detail.to_string(),
                hint: rule.hint.map(str::to_string),
                safety: rule.safety,
                bytes: items.iter().map(|i| i.bytes).sum(),
                items,
            }
        })
        .filter(|i| i.bytes >= MIN_INSIGHT_BYTES)
        .collect();
    out.sort_by(|a, b| b.bytes.cmp(&a.bytes));
    out
}
