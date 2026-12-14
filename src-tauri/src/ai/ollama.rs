use std::time::Duration;
use reqwest::blocking::Client;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::ai::prompts::{DOCUMENT_SYSTEM_PROMPT, VISION_SYSTEM_PROMPT};
use crate::ai::provider::{
    DocumentAnalysisResponse, DocumentProvider, EmbeddingProvider, ModelInfo, RuntimeProvider, VisionAnalysisResponse,
    VisionProvider,
};
use crate::core::errors::{AppError, Result};

pub struct OllamaClient {
    base_url: String,
    client: Client,
}

impl OllamaClient {
    pub fn new(base_url: &str) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(300)) // the first call also loads the model
            .build()
            .unwrap_or_else(|_| Client::new());

        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            client,
        }
    }
}

impl RuntimeProvider for OllamaClient {
    fn health_check(&self) -> Result<bool> {
        let url = format!("{}/api/version", self.base_url);
        let res = self.client.get(&url).send();
        match res {
            Ok(resp) => Ok(resp.status().is_success()),
            Err(_) => Ok(false),
        }
    }
}

#[derive(Deserialize)]
struct OllamaTagsResponse {
    models: Option<Vec<OllamaModelTag>>,
}

#[derive(Deserialize)]
struct OllamaModelTag {
    name: String,
    size: Option<u64>,
    modified_at: Option<String>,
}

impl OllamaClient {
    pub fn fetch_models(&self) -> Result<Vec<ModelInfo>> {
        let url = format!("{}/api/tags", self.base_url);
        let resp = self
            .client
            .get(&url)
            .send()
            .map_err(|e| AppError::Ollama(format!("Failed to connect to Ollama: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Ollama(format!(
                "Ollama tags request returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: OllamaTagsResponse = resp
            .json()
            .map_err(|e| AppError::Ollama(format!("Failed to parse Ollama models response: {}", e)))?;

        let mut models = Vec::new();
        if let Some(list) = parsed.models {
            for m in list {
                let name_lower = m.name.to_lowercase();
                let is_embedding = name_lower.contains("embed")
                    || name_lower.contains("bge")
                    || name_lower.contains("nomic");
                let is_vision = name_lower.contains("vision")
                    || name_lower.contains("llava")
                    || name_lower.contains("qwen")
                    || name_lower.contains("ministral")
                    || name_lower.contains("minicpm")
                    || name_lower.contains("gemma")
                    || name_lower.contains("fable")
                    || name_lower.contains("granite");

                models.push(ModelInfo {
                    name: m.name,
                    size_bytes: m.size.unwrap_or(0),
                    modified_at: m.modified_at.unwrap_or_default(),
                    is_vision,
                    is_embedding,
                });
            }
        }

        Ok(models)
    }
}

impl OllamaClient {
    /// One non-streaming `/api/generate` call that must return a JSON object.
    fn generate_json(&self, model: &str, system: &str, prompt: &str, image: Option<&str>) -> Result<Value> {
        let mut body = json!({
            "model": model,
            "system": system,
            "prompt": prompt,
            "stream": false,
            "format": "json",
            // Reasoning models would otherwise spend the budget thinking.
            "think": false,
            "options": { "num_predict": 1024, "temperature": 0.1, "num_ctx": 4096 }
        });
        if let Some(img) = image {
            body["images"] = json!([img]);
        }

        let resp = self
            .client
            .post(format!("{}/api/generate", self.base_url))
            .json(&body)
            .send()
            .map_err(|e| AppError::Ollama(format!("Ollama generate call failed: {e}")))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let err_text = resp.text().unwrap_or_default();
            return Err(AppError::Ollama(format!("Ollama responded with HTTP {status}: {err_text}")));
        }
        let json_resp: Value = resp.json().map_err(|e| AppError::Ollama(format!("Failed to parse response: {e}")))?;
        let text = json_resp
            .get("response")
            .and_then(|r| r.as_str())
            .ok_or_else(|| AppError::Ollama("Response field missing from Ollama output".into()))?;
        parse_model_json(text)
    }
}

/// Parse a model's JSON reply, tolerating code fences or text around it.
fn parse_model_json(text: &str) -> Result<Value> {
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        return Ok(v);
    }
    if let (Some(start), Some(end)) = (text.find('{'), text.rfind('}'))
        && start < end
        && let Ok(v) = serde_json::from_str::<Value>(&text[start..=end])
    {
        return Ok(v);
    }
    let preview: String = text.chars().take(300).collect();
    Err(AppError::Validation(format!("Model output was not valid JSON: {preview}")))
}

fn str_field(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Array(a) => a.iter().find_map(|i| i.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        _ => None,
    }
}

/// The model's suggested name without any extension it added.
fn filename_stem(v: &Value) -> String {
    let raw = str_field(v, "suggested_filename").unwrap_or_default().replace(' ', "_");
    std::path::Path::new(&raw).file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string()
}

impl VisionProvider for OllamaClient {
    fn check_availability(&self) -> Result<bool> {
        self.health_check()
    }

    fn list_models(&self) -> Result<Vec<ModelInfo>> {
        let all = self.fetch_models()?;
        Ok(all.into_iter().filter(|m| m.is_vision).collect())
    }

    fn analyze_image(&self, model: &str, image_base64: &str) -> Result<VisionAnalysisResponse> {
        let v = self.generate_json(
            model,
            VISION_SYSTEM_PROMPT,
            "Analyze this image and describe its subject, aesthetic style, category, lighting, colors, and environment in the requested JSON structure. Output strictly valid JSON immediately.",
            Some(image_base64),
        )?;
        Ok(VisionAnalysisResponse {
            description: str_field(&v, "description").unwrap_or_else(|| "Visual image".into()),
            subject: parse_string_array(v.get("subject")),
            category: str_field(&v, "category").unwrap_or_else(|| "Wallpapers".into()),
            subcategory: str_field(&v, "subcategory").unwrap_or_else(|| "General".into()),
            style: parse_string_array(v.get("style")),
            environment: str_field(&v, "environment"),
            lighting: str_field(&v, "lighting"),
            colors: parse_string_array(v.get("colors")),
            orientation: str_field(&v, "orientation"),
            suggested_filename: filename_stem(&v),
        })
    }
}

impl DocumentProvider for OllamaClient {
    fn analyze_document(&self, model: &str, file_name: &str, text: &str) -> Result<DocumentAnalysisResponse> {
        let prompt = format!("File name: {file_name}\n\n--- Document text (may be truncated) ---\n{text}");
        let v = self.generate_json(model, DOCUMENT_SYSTEM_PROMPT, &prompt, None)?;
        Ok(DocumentAnalysisResponse {
            description: str_field(&v, "description").unwrap_or_else(|| "Document".into()),
            topics: parse_string_array(v.get("topics")),
            category: str_field(&v, "category").unwrap_or_else(|| "Documents".into()),
            subcategory: str_field(&v, "subcategory").unwrap_or_else(|| "General".into()),
            doc_type: str_field(&v, "doc_type").unwrap_or_else(|| "Document".into()),
            keywords: parse_string_array(v.get("keywords")),
            suggested_filename: filename_stem(&v),
        })
    }
}

fn parse_string_array(val: Option<&Value>) -> Vec<String> {
    match val {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|item| item.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        Some(Value::String(s)) => s
            .split(',')
            .map(|item| item.trim().to_string())
            .filter(|item| !item.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

impl EmbeddingProvider for OllamaClient {
    fn check_availability(&self) -> Result<bool> {
        self.health_check()
    }

    fn list_models(&self) -> Result<Vec<ModelInfo>> {
        let all = self.fetch_models()?;
        Ok(all.into_iter().filter(|m| m.is_embedding).collect())
    }

    fn embed_text(&self, model: &str, text: &str) -> Result<Vec<f32>> {
        // Try modern /api/embed first
        let embed_url = format!("{}/api/embed", self.base_url);
        let body = json!({
            "model": model,
            "input": text
        });

        if let Ok(resp) = self.client.post(&embed_url).json(&body).send()
            && resp.status().is_success()
                && let Ok(val) = resp.json::<Value>()
                    && let Some(embeddings) = val.get("embeddings").and_then(|e: &Value| e.as_array())
                        && let Some(first) = embeddings.first().and_then(|f: &Value| f.as_array()) {
                            let vec: Vec<f32> = first
                                .iter()
                                .filter_map(|v: &Value| v.as_f64().map(|f| f as f32))
                                .collect();
                            if !vec.is_empty() {
                                return Ok(vec);
                            }
                        }

        // Fallback to legacy /api/embeddings
        let legacy_url = format!("{}/api/embeddings", self.base_url);
        let legacy_body = json!({
            "model": model,
            "prompt": text
        });

        let resp = self
            .client
            .post(&legacy_url)
            .json(&legacy_body)
            .send()
            .map_err(|e| AppError::Ollama(format!("Ollama embedding request failed: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Ollama(format!(
                "Ollama embeddings returned HTTP {}",
                resp.status()
            )));
        }

        let val: Value = resp
            .json()
            .map_err(|e| AppError::Ollama(format!("Failed to parse embedding response: {}", e)))?;

        let embedding_arr = val
            .get("embedding")
            .and_then(|e: &Value| e.as_array())
            .ok_or_else(|| AppError::Ollama("Missing embedding array in response".to_string()))?;

        let vec: Vec<f32> = embedding_arr
            .iter()
            .filter_map(|v: &Value| v.as_f64().map(|f| f as f32))
            .collect();

        if vec.is_empty() {
            return Err(AppError::Ollama("Empty embedding vector received".to_string()));
        }

        Ok(vec)
    }

    fn embed_batch(&self, model: &str, texts: &[String]) -> Result<Vec<Vec<f32>>> {
        let mut results = Vec::with_capacity(texts.len());
        for t in texts {
            results.push(self.embed_text(model, t)?);
        }
        Ok(results)
    }
}
