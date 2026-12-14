//! Turn any indexed file into a `FileAnalysis`.
//!
//! Work is split in two steps so they can overlap: `prepare` does the CPU and
//! disk work (decode + downscale an image, extract a document's text) and can
//! run ahead on another thread, while `analyze` makes the model call.

use std::io::Cursor;
use std::path::Path;
use std::sync::Arc;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Utc;
use image::imageops::FilterType;

use crate::ai::provider::{DocumentProvider, VisionProvider};
use crate::core::errors::{AppError, Result};
use crate::filesystem::kinds::{kind_of, type_category, type_label, FileKind};
use crate::filesystem::text::extract_text;
use crate::storage::repository::{FileAnalysis, IndexedFile};

/// Longest image side sent to the vision model; keeps VRAM use low on 4 GB GPUs.
const MAX_IMAGE_SIDE: u32 = 768;

/// Model names used for one run.
#[derive(Debug, Clone)]
pub struct Models {
    pub vision: String,
    pub document: String,
}

/// Input ready for the model call.
pub enum Prepared {
    Image(String),
    Document(String),
    Other,
}

pub struct Analyzer {
    vision: Arc<dyn VisionProvider>,
    documents: Arc<dyn DocumentProvider>,
}

impl Analyzer {
    pub fn new(vision: Arc<dyn VisionProvider>, documents: Arc<dyn DocumentProvider>) -> Self {
        Self { vision, documents }
    }

    /// CPU/disk work for one file. Safe to run on a separate thread.
    pub fn prepare(file: &IndexedFile) -> Result<Prepared> {
        let path = Path::new(&file.current_path);
        Ok(match kind_of(path) {
            FileKind::Image => Prepared::Image(image_base64(path)?),
            FileKind::Document => Prepared::Document(extract_text(path)?),
            FileKind::Other => Prepared::Other,
        })
    }

    /// Model call (or instant type-based result) for a prepared file.
    pub fn analyze(&self, file: &IndexedFile, prepared: Prepared, models: &Models) -> Result<FileAnalysis> {
        let now = Utc::now().to_rfc3339();
        Ok(match prepared {
            Prepared::Image(b64) => {
                let r = self.vision.analyze_image(&models.vision, &b64)?;
                FileAnalysis {
                    file_id: file.id.clone(),
                    description: r.description,
                    subject: r.subject,
                    category: r.category,
                    subcategory: r.subcategory,
                    visual_style: r.style.first().cloned().unwrap_or_else(|| "Digital".into()),
                    tags: r.style,
                    environment: r.environment,
                    lighting: r.lighting,
                    colors: r.colors,
                    orientation: r.orientation,
                    suggested_filename: r.suggested_filename,
                    model: models.vision.clone(),
                    analyzed_at: now,
                    kind: FileKind::Image,
                }
            }
            Prepared::Document(text) => {
                let r = self.documents.analyze_document(&models.document, &file.current_name, &text)?;
                FileAnalysis {
                    file_id: file.id.clone(),
                    description: r.description,
                    subject: r.topics,
                    category: r.category,
                    subcategory: r.subcategory,
                    tags: r.keywords,
                    visual_style: r.doc_type,
                    environment: None,
                    lighting: None,
                    colors: Vec::new(),
                    orientation: None,
                    suggested_filename: r.suggested_filename,
                    model: models.document.clone(),
                    analyzed_at: now,
                    kind: FileKind::Document,
                }
            }
            Prepared::Other => type_analysis(file, now),
        })
    }
}

/// Instant, rule-based result for files AI can't look inside (apps,
/// archives, media, …): sorted by type, original name kept.
fn type_analysis(file: &IndexedFile, now: String) -> FileAnalysis {
    let path = Path::new(&file.current_path);
    let (category, subcategory) = type_category(path);
    let label = type_label(path);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
    FileAnalysis {
        file_id: file.id.clone(),
        description: format!("{label}, {}", human_size(file.size)),
        subject: vec![stem.clone()],
        category: category.to_string(),
        subcategory,
        tags: vec![label.clone()],
        visual_style: label,
        environment: None,
        lighting: None,
        colors: Vec::new(),
        orientation: None,
        suggested_filename: stem,
        model: "file type".into(),
        analyzed_at: now,
        kind: FileKind::Other,
    }
}

fn human_size(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut size = bytes as f64;
    let mut unit = 0;
    while size >= 1024.0 && unit < UNITS.len() - 1 {
        size /= 1024.0;
        unit += 1;
    }
    if unit == 0 { format!("{bytes} B") } else { format!("{size:.1} {}", UNITS[unit]) }
}

/// Decode, downscale to at most `MAX_IMAGE_SIDE`, and encode as base64 JPEG.
fn image_base64(path: &Path) -> Result<String> {
    let img = image::open(path).map_err(|e| AppError::Image(format!("Failed to open image for analysis: {e}")))?;
    let img = if img.width() > MAX_IMAGE_SIDE || img.height() > MAX_IMAGE_SIDE {
        img.resize(MAX_IMAGE_SIDE, MAX_IMAGE_SIDE, FilterType::Triangle)
    } else {
        img
    };
    let mut buf = Vec::new();
    // JPEG has no alpha channel; flatten first so transparent PNGs encode.
    image::DynamicImage::ImageRgb8(img.to_rgb8())
        .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::Jpeg)
        .map_err(|e| AppError::Image(format!("Failed to encode image to JPEG buffer: {e}")))?;
    Ok(STANDARD.encode(&buf))
}
