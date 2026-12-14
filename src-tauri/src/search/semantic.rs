use serde::{Deserialize, Serialize};

use crate::search::vector_index::rank_by_similarity;
use crate::storage::repository::{FileAnalysis, IndexedFile, Repository};

/// Scores below this are noise rather than matches.
const MIN_SIMILARITY: f32 = 0.05;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResultItem {
    pub file: IndexedFile,
    pub analysis: Option<FileAnalysis>,
    pub score: f32,
}

/// Rank indexed files against an already-embedded query. Takes the
/// repository by reference and only clones the files it returns, so the
/// lock is held briefly and the embedding call happens before it.
pub fn rank(repository: &Repository, query_vector: &[f32], limit: usize) -> Vec<SearchResultItem> {
    rank_by_similarity(query_vector, repository.embeddings(), MIN_SIMILARITY)
        .into_iter()
        .filter_map(|(file_id, score)| {
            Some(SearchResultItem {
                file: repository.get_file(file_id)?,
                analysis: repository.get_analysis(file_id),
                score,
            })
        })
        .take(limit)
        .collect()
}
