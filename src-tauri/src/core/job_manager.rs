use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::collections::HashMap;

#[derive(Clone, Default)]
pub struct JobManager {
    cancellation_flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    running_jobs: Arc<Mutex<HashMap<String, String>>>,
}

impl JobManager {
    pub fn new() -> Self {
        Self {
            cancellation_flags: Arc::new(Mutex::new(HashMap::new())),
            running_jobs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Start `job_id` unless it is already running. Check and insert happen
    /// under one lock, so two quick clicks can't start the same job twice.
    pub fn try_start_job(&self, job_id: &str, description: &str) -> Option<Arc<AtomicBool>> {
        let mut jobs = self.running_jobs.lock().unwrap();
        if jobs.contains_key(job_id) {
            return None;
        }
        jobs.insert(job_id.to_string(), description.to_string());
        let flag = Arc::new(AtomicBool::new(false));
        self.cancellation_flags.lock().unwrap().insert(job_id.to_string(), flag.clone());
        Some(flag)
    }

    pub fn cancel_job(&self, job_id: &str) -> bool {
        let flags = self.cancellation_flags.lock().unwrap();
        if let Some(flag) = flags.get(job_id) {
            flag.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    pub fn finish_job(&self, job_id: &str) {
        let mut flags = self.cancellation_flags.lock().unwrap();
        flags.remove(job_id);

        let mut jobs = self.running_jobs.lock().unwrap();
        jobs.remove(job_id);
    }
}
