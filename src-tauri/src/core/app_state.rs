use std::sync::{Arc, Mutex};
use crate::ai::ollama::OllamaClient;
use crate::ai::analyzer::Analyzer;
use crate::core::job_manager::JobManager;
use crate::space::scan::SpaceScan;
use crate::storage::repository::Repository;

pub struct AppState {
    pub repository: Arc<Mutex<Repository>>,
    pub ollama: Arc<OllamaClient>,
    pub analyzer: Arc<Analyzer>,
    pub job_manager: JobManager,
    /// The last storage scan, kept in memory for drill-down and cleanup.
    pub space: Arc<Mutex<Option<SpaceScan>>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

impl AppState {
    pub fn new() -> Self {
        let repo = Repository::new(None).expect("Failed to initialize repository");
        let settings = repo.get_settings();
        let ollama = Arc::new(OllamaClient::new(&settings.ollama_endpoint));

        let analyzer = Arc::new(Analyzer::new(ollama.clone(), ollama.clone()));


        Self {
            repository: Arc::new(Mutex::new(repo)),
            ollama,
            analyzer,
            job_manager: JobManager::new(),
            space: Arc::new(Mutex::new(None)),
        }
    }
}
