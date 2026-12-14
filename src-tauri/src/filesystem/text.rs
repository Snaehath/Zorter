//! Extract readable text from documents so the local model can summarize them.
//! Only the start of each document is needed, so reads are capped.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use crate::core::errors::{AppError, Result};

/// Characters sent to the model (~1.5k tokens): plenty to tell what a file is.
pub const MAX_CHARS: usize = 6000;
/// Raw bytes read from plain-text files.
const MAX_TEXT_BYTES: u64 = 256 * 1024;
/// Uncompressed bytes read from one entry of an Office (zip) document.
const MAX_ZIP_ENTRY_BYTES: u64 = 8 * 1024 * 1024;
/// PDFs above this size are skipped rather than parsed in full.
const MAX_PDF_BYTES: u64 = 64 * 1024 * 1024;

pub fn extract_text(path: &Path) -> Result<String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let raw = match ext.as_str() {
        "pdf" => pdf_text(path)?,
        "docx" => zip_xml(path, &["word/document.xml"])?,
        "pptx" => {
            let names = numbered_entries(path, "ppt/slides/slide")?;
            zip_xml(path, &names.iter().map(String::as_str).collect::<Vec<_>>())?
        }
        "xlsx" => zip_xml(path, &["xl/sharedStrings.xml"])?,
        "odt" | "ods" | "odp" => zip_xml(path, &["content.xml"])?,
        "html" | "htm" | "xml" => strip_markup(&plain_text(path)?),
        "rtf" => strip_rtf(&plain_text(path)?),
        _ => plain_text(path)?,
    };
    let text = tidy(&raw);
    if text.chars().filter(|c| c.is_alphanumeric()).count() < 3 {
        return Err(AppError::Validation("No readable text in this file".into()));
    }
    Ok(text)
}

fn plain_text(path: &Path) -> Result<String> {
    let mut bytes = Vec::new();
    File::open(path)?.take(MAX_TEXT_BYTES).read_to_end(&mut bytes)?;
    let text = match bytes.as_slice() {
        [0xFF, 0xFE, rest @ ..] => utf16(rest, u16::from_le_bytes),
        [0xFE, 0xFF, rest @ ..] => utf16(rest, u16::from_be_bytes),
        _ => String::from_utf8_lossy(&bytes).into_owned(),
    };
    // Binary data disguised as text: mostly NULs or invalid sequences.
    let bad = text.chars().filter(|&c| c == '\u{FFFD}' || c == '\0').count();
    if bad * 10 > text.chars().count().max(1) {
        return Err(AppError::Validation("File looks binary, not text".into()));
    }
    Ok(text)
}

fn utf16(bytes: &[u8], f: fn([u8; 2]) -> u16) -> String {
    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| f([c[0], c[1]])).collect();
    String::from_utf16_lossy(&units)
}

fn pdf_text(path: &Path) -> Result<String> {
    if std::fs::metadata(path)?.len() > MAX_PDF_BYTES {
        return Err(AppError::Validation("PDF is too large to read".into()));
    }
    let bytes = std::fs::read(path)?;
    // pdf-extract can panic on malformed files; contain it to this one file.
    std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
        .map_err(|_| AppError::Validation("PDF could not be parsed".into()))?
        .map_err(|e| AppError::Validation(format!("PDF could not be read: {e}")))
}

fn open_zip(path: &Path) -> Result<zip::ZipArchive<File>> {
    zip::ZipArchive::new(File::open(path)?).map_err(|e| AppError::Validation(format!("Not a valid document: {e}")))
}

/// Entries like `ppt/slides/slide1.xml`, `slide2.xml`, … in slide order.
fn numbered_entries(path: &Path, prefix: &str) -> Result<Vec<String>> {
    let zip = open_zip(path)?;
    let mut names: Vec<(u32, String)> = zip
        .file_names()
        .filter_map(|n| {
            let n = n.ok()?;
            let num = n.strip_prefix(prefix)?.strip_suffix(".xml")?.parse().ok()?;
            Some((num, n.to_string()))
        })
        .collect();
    names.sort();
    Ok(names.into_iter().map(|(_, n)| n).collect())
}

fn zip_xml(path: &Path, entries: &[&str]) -> Result<String> {
    let mut zip = open_zip(path)?;
    let mut out = String::new();
    for name in entries {
        let Ok(entry) = zip.by_name(name) else { continue };
        let mut xml = String::new();
        entry.take(MAX_ZIP_ENTRY_BYTES).read_to_string(&mut xml)?;
        out.push_str(&strip_markup(&xml));
        out.push('\n');
        if out.len() > MAX_CHARS * 4 {
            break;
        }
    }
    Ok(out)
}

/// Drop tags from XML/HTML, keeping text. Block-level closing tags become
/// line breaks; `<script>`/`<style>` bodies are skipped.
pub fn strip_markup(src: &str) -> String {
    let mut out = String::with_capacity(src.len() / 2);
    let mut rest = src;
    while let Some(start) = rest.find('<') {
        out.push_str(&decode_entities(&rest[..start]));
        let Some(end) = rest[start..].find('>') else { break };
        let tag = rest[start + 1..start + end].trim().to_ascii_lowercase();
        rest = &rest[start + end + 1..];
        let name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
        if !tag.starts_with('/') && (name == "script" || name == "style") {
            let close = format!("</{name}");
            match rest.to_ascii_lowercase().find(&close) {
                Some(i) => rest = &rest[i..],
                None => break,
            }
            continue;
        }
        let local = name.rsplit(':').next().unwrap_or(name);
        if matches!(local, "p" | "br" | "div" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "si" | "title") {
            out.push('\n');
        } else if matches!(local, "td" | "th" | "tab") {
            out.push(' ');
        }
    }
    out.push_str(&decode_entities(rest));
    out
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(end) = rest.find(';').filter(|&e| e <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ => entity
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Rough RTF to text: drop control words, groups markers and hex escapes.
fn strip_rtf(src: &str) -> String {
    let mut out = String::new();
    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' | '}' => {}
            '\\' => match chars.peek() {
                Some('\\' | '{' | '}') => out.push(chars.next().unwrap_or(' ')),
                Some('\'') => {
                    chars.next();
                    chars.next();
                    chars.next();
                }
                _ => {
                    let mut word = String::new();
                    while let Some(&n) = chars.peek() {
                        if n.is_ascii_alphanumeric() || n == '-' {
                            word.push(n);
                            chars.next();
                        } else {
                            break;
                        }
                    }
                    if chars.peek() == Some(&' ') {
                        chars.next();
                    }
                    if word == "par" || word == "line" {
                        out.push('\n');
                    }
                }
            },
            _ => out.push(c),
        }
    }
    out
}

/// Collapse runs of blank space, keep line structure, cap the length.
fn tidy(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(MAX_CHARS * 4));
    let mut blank_lines = 0;
    for line in raw.lines() {
        let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.is_empty() {
            blank_lines += 1;
            continue;
        }
        if !out.is_empty() {
            out.push_str(if blank_lines > 0 { "\n\n" } else { "\n" });
        }
        blank_lines = 0;
        out.push_str(&line);
        if out.len() >= MAX_CHARS * 4 {
            break;
        }
    }
    match out.char_indices().nth(MAX_CHARS) {
        Some((i, _)) => out[..i].to_string(),
        None => out,
    }
}
