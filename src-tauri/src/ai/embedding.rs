use crate::filesystem::kinds::FileKind;
use crate::storage::repository::FileAnalysis;

/// Rich text describing an analysis, used as the input for search embeddings.
/// The file name is included so names and IDs in it are searchable too.
pub fn build_semantic_text(analysis: &FileAnalysis, file_name: &str) -> String {
    match analysis.kind {
        FileKind::Image => format!(
            "Image: {name}. {style} in {tags} style. Subject: {subject}. Category: {cat} / {sub}. Setting: {env}. Lighting: {light}. Colors: {colors}. Description: {desc}",
            name = file_name,
            style = analysis.visual_style,
            tags = analysis.tags.join(", "),
            subject = analysis.subject.join(", "),
            cat = analysis.category,
            sub = analysis.subcategory,
            env = analysis.environment.as_deref().unwrap_or("general scene"),
            light = analysis.lighting.as_deref().unwrap_or("natural"),
            colors = analysis.colors.join(", "),
            desc = analysis.description,
        ),
        FileKind::Document | FileKind::Other => format!(
            "{kind}: {name}. Type: {doc_type}. Category: {cat} / {sub}. Topics: {topics}. Keywords: {keywords}. Description: {desc}",
            kind = if analysis.kind == FileKind::Document { "Document" } else { "File" },
            name = file_name,
            doc_type = analysis.visual_style,
            cat = analysis.category,
            sub = analysis.subcategory,
            topics = analysis.subject.join(", "),
            keywords = analysis.tags.join(", "),
            desc = analysis.description,
        ),
    }
}
