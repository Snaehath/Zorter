//! AI Analysis screen: describe images and documents with local models, and
//! sort everything else by file type.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::mpsc::sync_channel;
use std::time::Instant;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::ai::analyzer::{Analyzer, Models};
use crate::ai::embedding::build_semantic_text;
use crate::ai::provider::{model_installed, EmbeddingProvider, RuntimeProvider};
use crate::core::app_state::AppState;
use crate::core::errors::{AppError, Result};
use crate::core::events::{AnalyzeFileEvent, AnalyzeStartedEvent, ProgressEvent};
use crate::filesystem::kinds::{kind_of, FileKind};
use crate::organization::naming::proposed_name;
use crate::storage::repository::{FileAnalysis, IndexedFile};

use super::scan::index_directory;
use super::{blocking, folder};

const JOB_ID: &str = "analyze";
/// Results are written to disk in batches rather than after every file.
const SAVE_EVERY: usize = 10;
/// Files prepared ahead of the model (decoded images / extracted text).
const PREFETCH: usize = 2;

#[derive(Serialize, Clone, Copy)]
pub struct KindCount {
    pub kind: FileKind,
    /// Unique files (byte-identical copies count once).
    pub total: usize,
    pub analyzed: usize,
}

/// How much of a folder is already analyzed, per kind, so the UI can offer
/// "analyze the remaining files" instead of redoing everything.
#[derive(Serialize)]
pub struct AnalyzePreview {
    pub kinds: Vec<KindCount>,
}

#[derive(Serialize)]
pub struct KindTiming {
    pub kind: FileKind,
    pub count: usize,
    pub ms: u128,
}

#[derive(Serialize)]
pub struct AnalyzeSummary {
    pub total: usize,
    pub analyzed: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub search_indexed: usize,
    pub elapsed_ms: u128,
    /// Time spent per kind, so the UI can estimate future runs.
    pub timing: Vec<KindTiming>,
}

/// First file per content hash: duplicates share one analysis.
fn unique(files: &[IndexedFile]) -> Vec<&IndexedFile> {
    let mut seen = HashSet::new();
    files.iter().filter(|f| seen.insert(f.id.as_str())).collect()
}

#[tauri::command]
pub async fn analyze_preview(dir: String, state: State<'_, AppState>) -> Result<AnalyzePreview> {
    let dir = folder(&dir)?;
    let repo = state.repository.clone();
    blocking(move || {
        let files = index_directory(&repo, &dir, |_, _| {})?;
        let r = repo.lock().unwrap();
        let kinds = FileKind::ALL
            .into_iter()
            .map(|kind| {
                let of_kind: Vec<_> = unique(&files).into_iter().filter(|f| kind_of(Path::new(&f.current_path)) == kind).collect();
                KindCount { kind, total: of_kind.len(), analyzed: of_kind.iter().filter(|f| r.get_analysis(&f.id).is_some()).count() }
            })
            .collect();
        Ok(AnalyzePreview { kinds })
    })
    .await
}

#[tauri::command]
pub fn cancel_analysis(state: State<'_, AppState>) -> bool {
    state.job_manager.cancel_job(JOB_ID)
}

#[tauri::command]
pub async fn analyze_folder(
    dir: String,
    force: bool,
    kinds: Option<Vec<String>>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<AnalyzeSummary> {
    let dir = folder(&dir)?;
    let kinds: HashSet<FileKind> = match kinds {
        Some(list) => list
            .iter()
            .map(|k| FileKind::parse(k).ok_or_else(|| AppError::Validation(format!("Unknown file kind: {k}"))))
            .collect::<Result<_>>()?,
        None => FileKind::ALL.into_iter().collect(),
    };
    if kinds.is_empty() {
        return Err(AppError::Validation("Choose at least one kind of file to analyze.".into()));
    }
    let cancel = state
        .job_manager
        .try_start_job(JOB_ID, "Analyzing files")
        .ok_or_else(|| AppError::Validation("An analysis is already running.".into()))?;
    let repo = state.repository.clone();
    let ollama = state.ollama.clone();
    let analyzer = state.analyzer.clone();

    let result = blocking(move || {
        let files = index_directory(&repo, &dir, |current, total| {
            let _ = app.emit("analyze:indexing", ProgressEvent { current, total });
        })?;
        let (settings, analyzed): (_, HashSet<String>) = {
            let r = repo.lock().unwrap();
            (r.get_settings(), r.get_all_analyses().into_iter().map(|a| a.file_id).collect())
        };

        let all_unique = unique(&files);
        let mut targets: Vec<(&IndexedFile, FileKind)> = all_unique
            .iter()
            .map(|f| (*f, kind_of(Path::new(&f.current_path))))
            .filter(|(f, k)| kinds.contains(k) && (force || !analyzed.contains(&f.id)))
            .collect();
        // Instant type-sorted files first, then one model at a time so a small
        // GPU never has to swap models back and forth.
        targets.sort_by_key(|(_, k)| match k {
            FileKind::Other => 0,
            FileKind::Document => 1,
            FileKind::Image => 2,
        });
        let needs = |kind| targets.iter().any(|(_, k)| *k == kind);

        let needs_ai = needs(FileKind::Image) || needs(FileKind::Document);
        let online = ollama.health_check().unwrap_or(false);
        if needs_ai && !online {
            return Err(AppError::Ollama("Ollama is not running. Start it with `ollama serve`.".into()));
        }
        let installed = if online { ollama.fetch_models().unwrap_or_default() } else { Vec::new() };
        let models = Models { vision: settings.vision_model.clone(), document: settings.document_model.clone() };
        for (kind, model, label) in
            [(FileKind::Image, &models.vision, "Vision"), (FileKind::Document, &models.document, "Document")]
        {
            if needs(kind) && !model_installed(&installed, model) {
                return Err(AppError::Model(format!(
                    "{label} model '{model}' is not installed. Run `ollama pull {model}`, pick another model in Status, or leave {}s out of this run.",
                    kind.as_str()
                )));
            }
        }
        let embed_model = Some(settings.preferred_embedding_model.clone()).filter(|m| model_installed(&installed, m));

        let total = targets.len();
        let _ = app.emit(
            "analyze:started",
            AnalyzeStartedEvent {
                total,
                already_analyzed: all_unique.iter().filter(|f| kinds.contains(&kind_of(Path::new(&f.current_path)))).count() - total,
                model: needs(FileKind::Image).then(|| models.vision.clone()),
                document_model: needs(FileKind::Document).then(|| models.document.clone()),
                search_model: embed_model.clone(),
            },
        );

        let started = Instant::now();
        let mut run = Run::new(&repo, &ollama, embed_model.as_deref());
        let mut timing: HashMap<FileKind, (usize, u128)> = HashMap::new();

        // Prepare (decode / extract) the next files on a helper thread while
        // the model works on the current one.
        std::thread::scope(|scope| -> Result<()> {
            let (tx, rx) = sync_channel(PREFETCH);
            let jobs: Vec<&IndexedFile> = targets.iter().map(|(f, _)| *f).collect();
            let cancel_flag = &cancel;
            scope.spawn(move || {
                for file in jobs {
                    if cancel_flag.load(Ordering::SeqCst) || tx.send((file, Analyzer::prepare(file))).is_err() {
                        break;
                    }
                }
            });

            let mut waited = Instant::now();
            for (i, ((file, prepared), (_, kind))) in rx.into_iter().zip(&targets).enumerate() {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                let result = prepared.and_then(|p| analyzer.analyze(file, p, &models));
                let t = timing.entry(*kind).or_default();
                t.0 += 1;
                t.1 += waited.elapsed().as_millis();
                waited = Instant::now();

                let mut event = AnalyzeFileEvent {
                    index: i + 1,
                    total,
                    file_id: file.id.clone(),
                    name: file.current_name.clone(),
                    path: file.current_path.clone(),
                    hash: file.hash.clone(),
                    kind: *kind,
                    analysis: None,
                    proposed_name: None,
                    error: None,
                };
                match result {
                    Ok(analysis) => {
                        event.proposed_name = Some(proposed_name(&analysis, file, &settings.default_naming_convention));
                        run.add(analysis.clone(), &file.current_name)?;
                        event.analysis = Some(analysis);
                    }
                    Err(e) => {
                        run.failed += 1;
                        event.error = Some(e.to_string());
                    }
                }
                let _ = app.emit("analyze:file", event);
            }
            Ok(())
        })?;
        run.flush()?;

        // Backfill search vectors for files analyzed earlier without one.
        if embed_model.is_some() && !cancel.load(Ordering::SeqCst) {
            let missing: Vec<(FileAnalysis, String)> = {
                let r = repo.lock().unwrap();
                all_unique
                    .iter()
                    .filter(|f| !r.embeddings().contains_key(&f.id))
                    .filter_map(|f| r.get_analysis(&f.id).map(|a| (a, f.current_name.clone())))
                    .collect()
            };
            for (a, name) in missing {
                if cancel.load(Ordering::SeqCst) {
                    break;
                }
                run.embed(&a, &name)?;
            }
            run.flush()?;
        }

        let mut timing: Vec<KindTiming> = timing.into_iter().map(|(kind, (count, ms))| KindTiming { kind, count, ms }).collect();
        timing.sort_by_key(|t| t.kind.as_str());
        Ok(AnalyzeSummary {
            total,
            analyzed: run.analyzed,
            failed: run.failed,
            cancelled: cancel.load(Ordering::SeqCst),
            search_indexed: run.search_indexed,
            elapsed_ms: started.elapsed().as_millis(),
            timing,
        })
    })
    .await;

    state.job_manager.finish_job(JOB_ID);
    result
}

/// Results of a run, buffered and saved in batches.
struct Run<'a> {
    repo: &'a std::sync::Arc<std::sync::Mutex<crate::storage::repository::Repository>>,
    ollama: &'a crate::ai::ollama::OllamaClient,
    embed_model: Option<&'a str>,
    analyses: Vec<FileAnalysis>,
    vectors: Vec<(String, Vec<f32>)>,
    analyzed: usize,
    failed: usize,
    search_indexed: usize,
}

impl<'a> Run<'a> {
    fn new(
        repo: &'a std::sync::Arc<std::sync::Mutex<crate::storage::repository::Repository>>,
        ollama: &'a crate::ai::ollama::OllamaClient,
        embed_model: Option<&'a str>,
    ) -> Self {
        Self { repo, ollama, embed_model, analyses: Vec::new(), vectors: Vec::new(), analyzed: 0, failed: 0, search_indexed: 0 }
    }

    fn add(&mut self, analysis: FileAnalysis, file_name: &str) -> Result<()> {
        self.embed(&analysis, file_name)?;
        self.analyses.push(analysis);
        self.analyzed += 1;
        if self.analyses.len() >= SAVE_EVERY {
            self.flush()?;
        }
        Ok(())
    }

    /// Queue a search vector (skipped quietly if embedding fails).
    fn embed(&mut self, analysis: &FileAnalysis, file_name: &str) -> Result<()> {
        if let Some(m) = self.embed_model
            && let Ok(v) = self.ollama.embed_text(m, &build_semantic_text(analysis, file_name))
        {
            self.vectors.push((analysis.file_id.clone(), v));
            if self.vectors.len() >= SAVE_EVERY {
                self.flush()?;
            }
        }
        Ok(())
    }

    fn flush(&mut self) -> Result<()> {
        let mut r = self.repo.lock().unwrap();
        if !self.analyses.is_empty() {
            r.save_analyses(&std::mem::take(&mut self.analyses))?;
        }
        if let (Some(m), Some(dims)) = (self.embed_model, self.vectors.first().map(|(_, v)| v.len())) {
            let batch = std::mem::take(&mut self.vectors);
            self.search_indexed += batch.len();
            r.save_embeddings(m, dims, &batch)?;
        }
        Ok(())
    }
}

impl Drop for Run<'_> {
    /// Never lose finished work, even when the run ends with an error.
    fn drop(&mut self) {
        if !self.analyses.is_empty() || !self.vectors.is_empty() {
            let _ = self.flush();
        }
    }
}
