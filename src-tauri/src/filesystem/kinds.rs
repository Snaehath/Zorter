//! What kind of file is this, and how is it handled?
//!
//! - **Image**: described by the local vision model.
//! - **Document**: text is extracted and summarized by the local document model.
//! - **Other** (apps, archives, media, …): sorted instantly by file type, no AI.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Image,
    Document,
    Other,
}

impl FileKind {
    pub const ALL: [FileKind; 3] = [FileKind::Image, FileKind::Document, FileKind::Other];

    pub fn as_str(self) -> &'static str {
        match self {
            FileKind::Image => "image",
            FileKind::Document => "document",
            FileKind::Other => "other",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.as_str() == s)
    }
}

/// Images the vision model can read (decoded by the `image` crate).
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif"];

/// Files whose text Zorter can extract (see `filesystem::text`).
pub const DOCUMENT_EXTENSIONS: &[&str] = &[
    // Office / rich documents
    "pdf", "docx", "pptx", "xlsx", "odt", "ods", "odp", "rtf",
    // Plain text and data
    "txt", "md", "markdown", "rst", "log", "csv", "tsv", "json", "yaml", "yml", "toml", "xml", "ini", "cfg",
    "html", "htm", "tex",
    // Source code
    "rs", "py", "js", "jsx", "ts", "tsx", "java", "kt", "c", "h", "cpp", "hpp", "cs", "go", "rb", "php", "swift",
    "sh", "ps1", "bat", "sql", "css", "scss", "lua", "r", "dart", "vue", "svelte",
];

/// Names that belong to the OS or another tool and must never be moved.
const PROTECTED_NAMES: &[&str] = &["desktop.ini", "thumbs.db", "node_modules", "appdata", "system volume information"];

fn ext_of(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase()
}

pub fn kind_of(path: &Path) -> FileKind {
    let ext = ext_of(path);
    if IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        FileKind::Image
    } else if DOCUMENT_EXTENSIONS.contains(&ext.as_str()) {
        FileKind::Document
    } else {
        FileKind::Other
    }
}

/// Walk `dir` recursively, skipping hidden entries (`.git`, …), `$`-prefixed
/// system folders, and protected names. The root itself is always walked.
pub fn walk_files(dir: &Path) -> impl Iterator<Item = PathBuf> {
    WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            e.depth() == 0
                || !(name.starts_with('.')
                    || name.starts_with('$')
                    || name.starts_with("~$") // Office lock files
                    || PROTECTED_NAMES.contains(&name.to_ascii_lowercase().as_str()))
        })
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
}

/// Folder and subfolder for a file sorted by type alone, e.g.
/// `("Installers", "Windows")` for `setup.exe`.
pub fn type_category(path: &Path) -> (&'static str, String) {
    let ext = ext_of(path);
    let upper = || if ext.is_empty() { "No Extension".to_string() } else { ext.to_ascii_uppercase() };
    let group: (&str, Option<&str>) = match ext.as_str() {
        "exe" | "msi" | "msix" | "msixbundle" | "appx" | "appxbundle" => ("Installers", Some("Windows")),
        "dmg" | "pkg" => ("Installers", Some("macOS")),
        "deb" | "rpm" | "appimage" | "flatpak" | "snap" => ("Installers", Some("Linux")),
        "apk" | "xapk" | "aab" => ("Installers", Some("Android")),
        "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "zst" | "cab" => ("Archives", None),
        "iso" | "img" | "vhd" | "vhdx" => ("Archives", Some("Disk Images")),
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "flv" | "m4v" | "mpg" | "mpeg" | "3gp" => ("Videos", None),
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "opus" | "aiff" | "mid" | "midi" => ("Audio", None),
        "ttf" | "otf" | "woff" | "woff2" | "fon" => ("Fonts", None),
        "doc" | "dot" => ("Documents", Some("Word")),
        "xls" | "xlsm" | "numbers" => ("Documents", Some("Spreadsheets")),
        "ppt" | "pps" | "key" => ("Documents", Some("Presentations")),
        "epub" | "mobi" | "azw" | "azw3" | "djvu" => ("Documents", Some("Ebooks")),
        "heic" | "heif" | "tif" | "tiff" | "svg" | "ico" | "avif" | "psd" | "ai" | "xcf" | "raw" | "cr2" | "cr3"
        | "nef" | "arw" | "dng" | "orf" | "rw2" => ("Images", None),
        "obj" | "fbx" | "stl" | "blend" | "glb" | "gltf" | "3mf" | "dae" => ("3D Models", None),
        "lnk" | "url" | "webloc" => ("Shortcuts", None),
        "torrent" => ("Torrents", None),
        "dll" | "sys" | "so" | "dylib" | "jar" | "wasm" => ("Libraries", None),
        "db" | "sqlite" | "sqlite3" | "mdb" | "accdb" => ("Databases", None),
        "ics" | "vcf" => ("Contacts & Calendars", None),
        "srt" | "vtt" | "ass" => ("Subtitles", None),
        _ => ("Other Files", None),
    };
    (group.0, group.1.map(str::to_string).unwrap_or_else(upper))
}

/// Human label for a type-sorted file, e.g. "Windows installer (EXE)".
pub fn type_label(path: &Path) -> String {
    let (category, sub) = type_category(path);
    let ext = ext_of(path).to_ascii_uppercase();
    match category {
        "Installers" => format!("{sub} installer ({ext})"),
        "Other Files" if ext.is_empty() => "File without an extension".into(),
        "Other Files" => format!("{ext} file"),
        _ => format!("{} ({ext})", category.trim_end_matches('s')),
    }
}

#[derive(Debug, Default, Clone, Serialize)]
pub struct Census {
    pub total: usize,
    pub images: usize,
    pub documents: usize,
    pub other: usize,
}

impl Census {
    pub fn add(&mut self, kind: FileKind) {
        self.total += 1;
        match kind {
            FileKind::Image => self.images += 1,
            FileKind::Document => self.documents += 1,
            FileKind::Other => self.other += 1,
        }
    }
}
