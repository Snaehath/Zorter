//! Payloads of events emitted to the frontend during long-running jobs.

use serde::Serialize;

use crate::filesystem::kinds::FileKind;
use crate::storage::repository::FileAnalysis;

/// `scan:progress` and `analyze:indexing`
#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub current: usize,
    pub total: usize,
}

/// `analyze:started`
#[derive(Debug, Clone, Serialize)]
pub struct AnalyzeStartedEvent {
    pub total: usize,
    pub already_analyzed: usize,
    /// Vision model, when this run includes images.
    pub model: Option<String>,
    /// Document model, when this run includes documents.
    pub document_model: Option<String>,
    pub search_model: Option<String>,
}

/// `analyze:file` — one per processed file, success or failure.
#[derive(Debug, Clone, Serialize)]
pub struct AnalyzeFileEvent {
    pub index: usize,
    pub total: usize,
    pub file_id: String,
    pub name: String,
    pub path: String,
    pub hash: String,
    pub kind: FileKind,
    pub analysis: Option<FileAnalysis>,
    pub proposed_name: Option<String>,
    pub error: Option<String>,
}
