use crate::filesystem::kinds::FileKind;
use crate::storage::repository::{FileAnalysis, IndexedFile};

/// The name a file gets under `convention`. Type-sorted files (apps,
/// archives, media) and the `original` convention keep the current name.
pub fn proposed_name(analysis: &FileAnalysis, file: &IndexedFile, convention: &str) -> String {
    if convention == "original" || analysis.kind == FileKind::Other {
        return file.current_name.clone();
    }
    let ext = std::path::Path::new(&file.current_name).extension().and_then(|e| e.to_str()).unwrap_or("");
    generate_deterministic_filename(analysis, ext, convention)
}

/// Keep the first `n` meaningful words of a snake_case phrase, so a model
/// answer like "mountains and celestial body" becomes "mountains_celestial_body".
fn first_words(snake: &str, n: usize) -> String {
    const FILLER: &[&str] = &["a", "an", "the", "and", "or", "of", "with", "in", "on", "at", "for"];
    snake.split('_').filter(|w| !w.is_empty() && !FILLER.contains(w)).take(n).collect::<Vec<_>>().join("_")
}

/// `stem.ext`, or just `stem` when there is no extension.
pub fn with_extension(stem: &str, ext: &str) -> String {
    let ext = ext.trim_start_matches('.');
    if ext.is_empty() { stem.to_string() } else { format!("{stem}.{ext}") }
}

const GENERIC_STOP_WORDS: &[&str] = &[
    "image",
    "photo",
    "photography",
    "picture",
    "pic",
    "wallpaper",
    "wallpapers",
    "digital",
    "art",
    "digital_art",
    "artwork",
    "visual",
    "illustration",
    "graphic",
    "graphics",
    "scene",
    "none",
    "blank",
    "general",
    "uncategorized",
    "background",
    "unknown",
];

pub fn is_generic_word(word: &str) -> bool {
    let lower = word.trim().to_lowercase();
    GENERIC_STOP_WORDS.contains(&lower.as_str())
}

pub fn sanitize_filename_component(raw: &str) -> String {
    // Letters and digits only (any script); everything else separates words.
    let filtered: String = raw.chars().map(|c| if c.is_alphanumeric() { c } else { '_' }).collect();

    // Replace multiple consecutive underscores/spaces with single underscore
    let mut result = String::new();
    let mut last_was_underscore = false;
    for c in filtered.chars() {
        if c == '_' || c == ' ' || c == '-' {
            if !last_was_underscore {
                result.push('_');
                last_was_underscore = true;
            }
        } else {
            result.push(c);
            last_was_underscore = false;
        }
    }

    result.trim_matches('_').to_lowercase()
}

pub fn generate_deterministic_filename(
    analysis: &FileAnalysis,
    original_extension: &str,
    convention: &str,
) -> String {
    let mut components: Vec<String> = Vec::new();

    // 1. Check suggested filename from AI first if convention is "ai_suggested"
    if convention == "ai_suggested" && !analysis.suggested_filename.is_empty() {
        let stem = std::path::Path::new(&analysis.suggested_filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let clean = sanitize_filename_component(stem);
        if !clean.is_empty() && !is_generic_word(&clean) {
            return with_extension(&clean, original_extension);
        }
    }

    // Documents: the model's suggested name ("invoice_acme_2024") describes
    // them far better than topic phrases do.
    if analysis.kind == FileKind::Document {
        let clean = sanitize_filename_component(&analysis.suggested_filename);
        let clean: String = clean.split('_').filter(|w| !w.is_empty()).take(6).collect::<Vec<_>>().join("_");
        if !clean.is_empty() && !is_generic_word(&clean) {
            components.push(clean);
        }
    }
    // A document named from its suggestion needs nothing more.
    let named = !components.is_empty();

    // 2. Extract meaningful Subject keywords (e.g. "pyramids", "waterfall", "lion", "forest")
    for subj in analysis.subject.iter().filter(|_| !named) {
        let clean = first_words(&sanitize_filename_component(subj), 3);
        if !clean.is_empty() && !is_generic_word(&clean) && !components.contains(&clean) {
            components.push(clean);
            if components.len() >= 2 {
                break;
            }
        }
    }

    // 3. Extract Environment / Location (e.g. "egypt", "forest", "desert", "cliff")
    if !named && components.len() < 2
        && let Some(env) = &analysis.environment {
            let clean_env = first_words(&sanitize_filename_component(env), 2);
            if !clean_env.is_empty() && !is_generic_word(&clean_env) && !components.contains(&clean_env) {
                components.push(clean_env);
            }
        }

    // 4. Extract Subcategory if components is still sparse (e.g. "Egypt", "Waterfalls", "Forest")
    if !named && components.len() < 2 {
        let subcat_clean = first_words(&sanitize_filename_component(&analysis.subcategory), 2);
        if !subcat_clean.is_empty() && !is_generic_word(&subcat_clean) && !components.contains(&subcat_clean) {
            components.push(subcat_clean);
        }
    }

    // 5. Fallback to AI suggested filename if components is empty
    if components.is_empty() && !analysis.suggested_filename.is_empty() {
        let stem = std::path::Path::new(&analysis.suggested_filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let clean = sanitize_filename_component(stem);
        if !clean.is_empty() && !is_generic_word(&clean) {
            components.push(clean);
        }
    }

    // 6. Fallback to Category
    if components.is_empty() {
        let cat_clean = sanitize_filename_component(&analysis.category);
        if !cat_clean.is_empty() && !is_generic_word(&cat_clean) {
            components.push(cat_clean);
        } else {
            components.push(if analysis.kind == FileKind::Image { "wallpaper" } else { "document" }.to_string());
        }
    }

    // Limit to max 2 most descriptive words for clean names like pyramids_egypt or forest_waterfall
    if components.len() > 2 && convention != "detailed" && !named {
        components.truncate(2);
    }

    let joined = components.join("_");

    let base_name = match convention {
        "kebab-case" => joined.replace('_', "-"),
        "title_case" => {
            joined
                .split('_')
                .map(|word| {
                    let mut c = word.chars();
                    match c.next() {
                        None => String::new(),
                        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    }
                })
                .collect::<Vec<_>>()
                .join("_")
        }
        _ => joined, // clean_snake_case (e.g. pyramids_egypt, waterfalls, forest)
    };

    with_extension(&base_name, original_extension)
}
