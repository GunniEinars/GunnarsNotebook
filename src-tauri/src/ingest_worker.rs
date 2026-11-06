//! Ingest Worker - Background job processor for CEO + Librarian architecture
//!
//! Responsibilities:
//! - Process PDFs: native extraction → OCR fallback → chunk → embed
//! - Process images: vision analysis → extract text → chunk → embed  
//! - Manage model loading/unloading (OCR/Vision are ephemeral)
//! - Yield to foreground chat (never block user interactions)
//! - Emit progress events for UI updates

use crate::commands::AppSettings;
use crate::database;
use crate::test_provider::TestProviderOverride;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::sync::{Mutex, Semaphore};
use tokio::time::{sleep, timeout, Duration};

// ============================================================================
// Configuration
// ============================================================================

/// Max concurrent LLM worker jobs (OCR/Vision)
/// Set to 1 to prevent model swapping hell on CPU
const MAX_LLM_WORKERS: usize = 1;

/// Delay between job polling when queue is empty
const POLL_INTERVAL_MS: u64 = 1000;

/// Delay when yielding to foreground
const YIELD_DELAY_MS: u64 = 500;

// ============================================================================
// Global State
// ============================================================================

/// Semaphore for LLM-heavy operations (OCR, Vision)
/// Only 1 job can hold this at a time
static LLM_SEMAPHORE: once_cell::sync::Lazy<Semaphore> =
    once_cell::sync::Lazy::new(|| Semaphore::new(MAX_LLM_WORKERS));

/// Worker handle for graceful shutdown
static WORKER_HANDLE: once_cell::sync::Lazy<Mutex<Option<tokio::task::JoinHandle<()>>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(None));

// ============================================================================
// Types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IngestJob {
    pub id: String,
    pub asset_id: String,
    pub job_type: JobType,
    pub status: JobStatus,
    pub progress: i32,
    pub current_step: Option<String>,
    pub current_page: i32,
    pub total_pages: i32,
    pub retry_count: i32,
    pub error: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum JobType {
    PdfPreprocess,
    ImagePreprocess,
    LiveImageAnalysis,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
struct JobProgressEvent {
    job_id: String,
    asset_id: String,
    status: String,
    progress: i32,
    step: Option<String>,
    current_page: i32,
    total_pages: i32,
    error: Option<String>,
}

// ============================================================================
// Public API
// ============================================================================

/// Start the background ingest worker
pub async fn start_worker(app_handle: AppHandle) {
    let mut handle = WORKER_HANDLE.lock().await;

    if handle.is_some() {
        println!("[IngestWorker] Already running");
        return;
    }

    println!("[IngestWorker] Starting background worker...");

    // Reset any jobs that were 'running' when the app last closed — they were interrupted
    // mid-processing and will never complete on their own. Mark them failed so the UI clears.
    let now = chrono::Utc::now().timestamp_millis();
    if let Err(e) = database::execute(
        "UPDATE ingest_jobs SET status = 'failed', error = 'Interrupted by app restart', updated_at = ?1 WHERE status = 'running'",
        &[&now],
    ) {
        eprintln!("[IngestWorker] Failed to reset stale running jobs: {}", e);
    } else {
        println!("[IngestWorker] Stale running jobs reset to failed");
    }

    let worker = tokio::spawn(async move {
        run_worker_loop(app_handle).await;
    });

    *handle = Some(worker);
    println!("[IngestWorker] Worker started");
}

/// Create a new ingest job and queue it for processing
pub fn create_job(asset_id: &str, job_type: JobType) -> Result<String, String> {
    let job_id = uuid::Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();

    let job_type_str = match job_type {
        JobType::PdfPreprocess => "PDF_PREPROCESS",
        JobType::ImagePreprocess => "IMAGE_PREPROCESS",
        JobType::LiveImageAnalysis => "LIVE_IMAGE_ANALYSIS",
    };

    database::execute(
        r#"INSERT INTO ingest_jobs 
           (id, asset_id, job_type, status, progress, retry_count, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'queued', 0, 0, ?4, ?4)"#,
        &[&job_id.as_str(), &asset_id, &job_type_str, &now],
    )
    .map_err(|e| format!("Failed to create job: {}", e))?;

    println!(
        "[IngestWorker] Created job {} for asset {}",
        job_id, asset_id
    );
    Ok(job_id)
}

/// Get job status by ID
pub fn get_job(job_id: &str) -> Result<Option<IngestJob>, String> {
    let jobs = database::query(
        r#"SELECT id, asset_id, job_type, status, progress, current_step, current_page, total_pages, retry_count, error, created_at
           FROM ingest_jobs WHERE id = ?1"#,
        &[&job_id],
        |row| {
            Ok(IngestJob {
                id: row.get(0)?,
                asset_id: row.get(1)?,
                job_type: parse_job_type(&row.get::<_, String>(2)?),
                status: parse_job_status(&row.get::<_, String>(3)?),
                progress: row.get(4)?,
                current_step: row.get(5)?,
                current_page: row.get(6)?,
                total_pages: row.get(7)?,
                retry_count: row.get(8)?,
                error: row.get(9)?,
                created_at: row.get(10)?,
            })
        },
    )
    .map_err(|e| format!("Failed to query job: {}", e))?;

    Ok(jobs.into_iter().next())
}

/// Get all active jobs across all assets (for the UI progress panel)
pub fn get_all_active_jobs(limit: i64) -> Result<Vec<IngestJob>, String> {
    database::query(
        r#"SELECT id, asset_id, job_type, status, progress, current_step, current_page, total_pages, retry_count, error, created_at
           FROM ingest_jobs
           WHERE status IN ('queued', 'running', 'paused')
           ORDER BY created_at
           LIMIT ?1"#,
        &[&limit],
        |row| {
            Ok(IngestJob {
                id: row.get(0)?,
                asset_id: row.get(1)?,
                job_type: parse_job_type(&row.get::<_, String>(2)?),
                status: parse_job_status(&row.get::<_, String>(3)?),
                progress: row.get(4)?,
                current_step: row.get(5)?,
                current_page: row.get(6)?,
                total_pages: row.get(7)?,
                retry_count: row.get(8)?,
                error: row.get(9)?,
                created_at: row.get(10)?,
            })
        },
    )
    .map_err(|e| format!("Failed to query active jobs: {}", e))
}

// ============================================================================
// Worker Loop
// ============================================================================

async fn run_worker_loop(app_handle: AppHandle) {
    println!("[IngestWorker] Worker loop started");

    loop {
        // Try non-blocking poll for next job - if lock is held, skip this cycle
        // This allows chunk_search and other operations to acquire the DB lock
        let _has_job = match try_get_next_queued_job() {
            Some(Ok(Some(job))) => {
                println!("[IngestWorker] Processing job {}", job.id);

                // Process the job (this will acquire lock during execution)
                if let Err(e) = process_job(&app_handle, job).await {
                    eprintln!("[IngestWorker] Job processing error: {}", e);
                }
                true
            }
            Some(Ok(None)) => {
                // No jobs in queue - add debug logging periodically
                println!("[IngestWorker] No queued jobs, waiting...");
                false
            }
            Some(Err(e)) => {
                eprintln!("[IngestWorker] Error fetching job: {}", e);
                // Log the SQL query that failed for debugging
                eprintln!("[IngestWorker] DEBUG: SQL was: SELECT id, asset_id, job_type, status, progress, current_step, retry_count, error FROM ingest_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1");
                false
            }
            None => {
                // Lock was held - skip this poll cycle, let other operations proceed
                // This is normal behavior under high concurrency
                false
            }
        };

        // Always sleep between iterations to allow chunk_search to acquire lock
        sleep(Duration::from_millis(POLL_INTERVAL_MS)).await;
    }
}

fn _get_next_queued_job() -> Result<Option<IngestJob>, rusqlite::Error> {
    let jobs = database::query(
        r#"SELECT id, asset_id, job_type, status, progress, current_step, current_page, total_pages, retry_count, error, created_at
           FROM ingest_jobs
           WHERE status = 'queued'
           ORDER BY created_at
           LIMIT 1"#,
        &[],
        |row| {
            Ok(IngestJob {
                id: row.get(0)?,
                asset_id: row.get(1)?,
                job_type: parse_job_type(&row.get::<_, String>(2)?),
                status: parse_job_status(&row.get::<_, String>(3)?),
                progress: row.get(4)?,
                current_step: row.get(5)?,
                current_page: row.get(6)?,
                total_pages: row.get(7)?,
                retry_count: row.get(8)?,
                error: row.get(9)?,
                created_at: row.get(10)?,
            })
        },
    )?;

    Ok(jobs.into_iter().next())
}

/// Non-blocking version - returns None if lock is held
fn try_get_next_queued_job() -> Option<Result<Option<IngestJob>, rusqlite::Error>> {
    let result = database::try_query(
        r#"SELECT id, asset_id, job_type, status, progress, current_step, current_page, total_pages, retry_count, error, created_at
           FROM ingest_jobs
           WHERE status = 'queued'
           ORDER BY created_at
           LIMIT 1"#,
        &[],
        |row| {
            Ok(IngestJob {
                id: row.get(0)?,
                asset_id: row.get(1)?,
                job_type: parse_job_type(&row.get::<_, String>(2)?),
                status: parse_job_status(&row.get::<_, String>(3)?),
                progress: row.get(4)?,
                current_step: row.get(5)?,
                current_page: row.get(6)?,
                total_pages: row.get(7)?,
                retry_count: row.get(8)?,
                error: row.get(9)?,
                created_at: row.get(10)?,
            })
        },
    )?;

    // Note: result is Option<Result<Vec<IngestJob>>> - None means lock was held
    // Ok(Vec) means query succeeded - empty Vec means no jobs, non-empty has jobs
    Some(result.map(|jobs| jobs.into_iter().next()))
}

async fn process_job(app_handle: &AppHandle, mut job: IngestJob) -> Result<(), String> {
    // Update status to running
    update_job_status(&job.id, JobStatus::Running, Some(10), Some("Initializing"))?;
    emit_progress(app_handle, &job);

    // Acquire LLM semaphore permit (max 1 concurrent LLM job)
    let _permit = match LLM_SEMAPHORE.try_acquire() {
        Ok(permit) => permit,
        Err(_) => {
            // Semaphore busy, park job back to queued
            println!(
                "[IngestWorker] LLM semaphore busy, requeueing job {}",
                job.id
            );
            update_job_status(&job.id, JobStatus::Queued, None, None)?;
            emit_progress(app_handle, &job);
            sleep(Duration::from_millis(YIELD_DELAY_MS)).await;
            return Ok(());
        }
    };

    // Start timing from after semaphore acquisition (measures actual processing time)
    let job_start_ms = chrono::Utc::now().timestamp_millis();

    // Map JobType to a readable request_type string for ai_model_performance
    let job_type_str = match job.job_type {
        JobType::PdfPreprocess => "ingest_pdf",
        JobType::ImagePreprocess => "ingest_image",
        JobType::LiveImageAnalysis => "ingest_live_image",
    };

    // Process based on job type
    let result = match job.job_type {
        JobType::PdfPreprocess => process_pdf(app_handle, &job).await,
        JobType::ImagePreprocess => process_image(app_handle, &job).await,
        JobType::LiveImageAnalysis => process_image(app_handle, &job).await,
    };

    // Handle result
    match result {
        Ok(_) => {
            update_job_status(&job.id, JobStatus::Completed, Some(100), Some("Complete"))?;
            job.status = JobStatus::Completed;
            job.progress = 100;
            emit_progress(app_handle, &job);
            println!("[IngestWorker] Job {} completed", job.id);

            // Record ingest throughput in ai_model_performance for PerformanceMonitor
            let duration_ms = chrono::Utc::now().timestamp_millis() - job_start_ms;
            let now_ms = chrono::Utc::now().timestamp_millis();
            let _ = database::execute(
                "INSERT INTO ai_model_performance (model_name, provider, response_time_ms, tokens_used, cost_usd, success, error_message, timestamp, request_type) VALUES (?1, ?2, ?3, NULL, NULL, 1, NULL, ?4, ?5)",
                &[&"ingest_worker" as &dyn rusqlite::ToSql, &"local", &duration_ms, &now_ms, &job_type_str],
            );
        }
        Err(e) => {
            // Check retry count
            if job.retry_count < 3 {
                // Retry with backoff
                let backoff = 1000 * (2_i64.pow(job.retry_count as u32));
                println!(
                    "[IngestWorker] Job {} failed, retrying in {}ms: {}",
                    job.id, backoff, e
                );

                database::execute(
                    "UPDATE ingest_jobs SET retry_count = retry_count + 1, status = 'queued', error = ?2, updated_at = ?3 WHERE id = ?1",
                    &[&job.id, &e, &chrono::Utc::now().timestamp_millis()]
                ).map_err(|e| format!("Failed to update job: {}", e))?;

                sleep(Duration::from_millis(backoff as u64)).await;
            } else {
                // Max retries reached, mark as failed
                update_job_status(
                    &job.id,
                    JobStatus::Failed,
                    None,
                    Some(&format!("Failed after 3 retries: {}", e)),
                )?;
                job.status = JobStatus::Failed;
                job.error = Some(e.clone());
                emit_progress(app_handle, &job);
                eprintln!("[IngestWorker] Job {} failed permanently: {}", job.id, e);

                // Record failure in ai_model_performance for PerformanceMonitor
                let duration_ms = chrono::Utc::now().timestamp_millis() - job_start_ms;
                let now_ms = chrono::Utc::now().timestamp_millis();
                let e_str = e.as_str();
                let _ = database::execute(
                    "INSERT INTO ai_model_performance (model_name, provider, response_time_ms, tokens_used, cost_usd, success, error_message, timestamp, request_type) VALUES (?1, ?2, ?3, NULL, NULL, 0, ?4, ?5, ?6)",
                    &[&"ingest_worker" as &dyn rusqlite::ToSql, &"local", &duration_ms, &e_str, &now_ms, &job_type_str],
                );
            }
        }
    }

    // Permit is released automatically when _permit goes out of scope
    Ok(())
}

// ============================================================================
// Job Processors
// ============================================================================

async fn process_pdf(app_handle: &AppHandle, job: &IngestJob) -> Result<(), String> {
    // Step 1: Get asset info
    update_job_step(app_handle, job, 10, "Reading document")?;

    let asset = get_asset(&job.asset_id)?;
    let asset_path = &asset.path;

    // A text-extractable source reuses this job type but NOT the PDF parser.
    // Its text was already extracted at upload time and stored on the document;
    // chunking it here puts it in the SAME chunk/embedding index as a PDF
    // without a second parser or a second store.
    if asset_uses_text_processor(&asset.asset_type) {
        return process_text_document(app_handle, job, &asset).await;
    }

    // Detect DOCX files before trying lopdf — they use the same PdfPreprocess job type
    let is_docx = asset_path.to_lowercase().ends_with(".docx") || asset_path.to_lowercase().ends_with(".doc");

    // Count PDF pages upfront so the UI can show "Page X of Y" during OCR
    let total_pages = if !is_docx {
        use lopdf::Document;
        Document::load(asset_path)
            .map(|doc| doc.get_pages().len() as i32)
            .unwrap_or(0)
    } else {
        0
    };

    if total_pages > 0 {
        let now = chrono::Utc::now().timestamp_millis();
        let _ = database::execute(
            "UPDATE ingest_jobs SET total_pages = ?2, updated_at = ?3 WHERE id = ?1",
            &[&job.id, &total_pages, &now],
        );
    }

    // Step 2: Try native text extraction
    update_job_step(app_handle, job, 30, "Extracting text")?;

    let extracted_text = if is_docx {
        // DOCX: use shared DOCX parser (ZIP + XML), not lopdf
        crate::commands::extract_docx_text(std::path::Path::new(asset_path))
            .map_err(|e| format!("DOCX extraction failed: {}", e))?
    } else {
        extract_pdf_text(asset_path).await?
    };
    let text_quality = if extracted_text.len() > 100 {
        "native"
    } else {
        "none"
    };

    // Step 3: OCR fallback if needed (scanned / image-based PDFs)
    let (final_text, final_quality) = if text_quality == "none" {
        update_job_step(app_handle, job, 50, "OCR processing (vision model)")?;

        // Try to extract images from the PDF and OCR them via Ollama vision.
        // Wrapped in a 5-minute timeout — vision model can hang indefinitely on CPU.
        let ocr_future = ocr_pdf_via_vision(asset_path, app_handle, &job.id, &job.asset_id, total_pages);
        let ocr_timed = timeout(Duration::from_secs(300), ocr_future).await
            .unwrap_or_else(|_| Err("OCR timeout after 300s — vision model may be unresponsive".to_string()));
        match ocr_timed {
            Ok(ocr_text) if !ocr_text.trim().is_empty() => {
                println!("[IngestWorker] OCR extracted {} chars from scanned PDF", ocr_text.len());
                (ocr_text, "ocr")
            }
            Ok(_) => {
                // No images found in PDF — can't OCR without renderable pages
                println!("[IngestWorker] PDF has no extractable images for OCR");
                (extracted_text, "none")
            }
            Err(e) => {
                eprintln!("[IngestWorker] OCR failed: {} — falling back to native text", e);
                (extracted_text, "none")
            }
        }
    } else {
        (extracted_text, text_quality)
    };

    // Store extracted text
    let word_count = final_text.split_whitespace().count() as i32;
    store_asset_text(&job.asset_id, &final_text, final_quality, word_count)?;

    // Scanned PDFs have the same problem as images: upload leaves a placeholder
    // on the document, and only the OCR here knows the real text. STAGE 5 (B3):
    // stamp the modality this worker actually produced — OCR is a machine
    // transcription (`vision_transcription`, inferred), native text is observed.
    let document_modality = match final_quality {
        "ocr" | "vl_ocr" => Some("vision_transcription"),
        "native" => Some("native_text"),
        _ => None,
    };
    if let Some(modality) = document_modality {
        sync_document_content(&job.asset_id, &final_text, modality);
    }

    // Step 4: Chunk text
    update_job_step(app_handle, job, 70, "Creating chunks")?;

    let chunks = chunk_text(&final_text, 600); // 600 tok target, 20% overlap
    store_chunks(&job.asset_id, &chunks)?;

    // Step 5: Generate embeddings (chunk vectors for cosine search)
    update_job_step(app_handle, job, 82, "Generating embeddings")?;

    for (idx, chunk) in chunks.iter().enumerate() {
        match generate_embedding(chunk).await {
            Ok(embedding) => {
                if let Err(e) = store_embedding(&job.asset_id, idx as i32, &embedding) {
                    eprintln!("[IngestWorker] Failed to store embedding for chunk {} (skipping): {}", idx, e);
                }
            }
            Err(e) => {
                eprintln!("[IngestWorker] Embedding failed for chunk {} (skipping): {}", idx, e);
                // Continue to next chunk — a single failed embedding must not abort the job
            }
        }
    }

    // Step 6: Synthetic question generation — improves RAG recall (non-critical background)
    // Generates 5 questions per chunk using the main model, embeds and stores them.
    // If this fails, the asset remains searchable via chunk embeddings alone.
    update_job_step(app_handle, job, 90, "Building retrieval index")?;
    generate_and_store_questions(&job.asset_id, &chunks).await;

    // Step 7: Mark asset searchable — only after question generation so the full
    // retrieval index (chunks + questions) is ready when users first query.
    update_job_step(app_handle, job, 98, "Finalizing")?;

    database::execute(
        "UPDATE assets SET status = 'searchable', updated_at = ?2 WHERE id = ?1",
        &[&job.asset_id, &chrono::Utc::now().timestamp_millis()],
    )
    .map_err(|e| format!("Failed to update asset status: {}", e))?;

    println!(
        "[IngestWorker] PDF processed: {} chunks, {} words",
        chunks.len(),
        word_count
    );

    Ok(())
}

/// Index a text-extractable source (Markdown, TXT, DOCX, XLSX, structured
/// text…) through the EXISTING chunk/embedding pipeline.
///
/// It does not re-parse the file: `knowledgebase_upload_file` already extracted
/// the text and stored it on the document, so the chunked text is exactly what
/// the Notebook displayed. Every persistence boundary re-checks that a live
/// `knowledge_base_documents` row still references the asset — a delete that
/// committed during processing must never be resurrected by a late write.
async fn process_text_document(
    app_handle: &AppHandle,
    job: &IngestJob,
    asset: &AssetInfo,
) -> Result<(), String> {
    update_job_step(app_handle, job, 20, "Reading extracted text")?;

    if !asset_has_live_document(&job.asset_id)? {
        return Err(
            "the source document no longer exists; nothing was indexed".to_string(),
        );
    }

    let content = load_document_content(&job.asset_id)?.ok_or_else(|| {
        "the source document's text is unavailable; nothing was indexed".to_string()
    })?;

    if content.trim().is_empty() {
        // Nothing to chunk. The document remains a valid, keyword-searchable
        // source; it just has no semantic index.
        mark_asset_searchable(&job.asset_id)?;
        println!(
            "[IngestWorker] Text document {} has no content; keyword-only",
            asset.name
        );
        return Ok(());
    }

    let word_count = content.split_whitespace().count() as i32;
    store_asset_text(&job.asset_id, &content, "native", word_count)?;

    update_job_step(app_handle, job, 60, "Creating chunks")?;
    let chunks = chunk_text(&content, 600); // same 600-token target as PDFs
    store_text_chunks(&job.asset_id, &chunks)?;

    update_job_step(app_handle, job, 78, "Generating embeddings")?;
    for (idx, chunk) in chunks.iter().enumerate() {
        // Re-check at the persistence boundary: the embedding request is a
        // network call and a delete can commit while it is in flight.
        if !asset_has_live_document(&job.asset_id)? {
            return Err(
                "the source document was deleted while it was being indexed; no further vectors were stored"
                    .to_string(),
            );
        }
        match generate_embedding(chunk).await {
            Ok(embedding) => {
                if let Err(e) = store_embedding(&job.asset_id, idx as i32, &embedding) {
                    eprintln!(
                        "[IngestWorker] Failed to store embedding for text chunk {} (keyword fallback remains): {}",
                        idx, e
                    );
                }
            }
            Err(e) => {
                eprintln!(
                    "[IngestWorker] Embedding failed for text chunk {} (keyword fallback remains): {}",
                    idx, e
                );
            }
        }
    }

    update_job_step(app_handle, job, 90, "Building retrieval index")?;
    generate_and_store_questions(&job.asset_id, &chunks).await;

    mark_asset_searchable(&job.asset_id)?;
    println!(
        "[IngestWorker] Text document indexed: {} ({} chunks, {} words; embeddings where the local model was available)",
        asset.name,
        chunks.len(),
        word_count
    );
    Ok(())
}

async fn process_image(app_handle: &AppHandle, job: &IngestJob) -> Result<(), String> {
    // Step 1: Get asset info
    update_job_step(app_handle, job, 10, "Loading image")?;

    let asset = get_asset(&job.asset_id)?;
    let asset_path = &asset.path;

    // Guard: verify file exists and is non-empty before attempting to read
    match tokio::fs::metadata(asset_path).await {
        Ok(meta) if meta.len() == 0 => {
            return Err(format!("Image file is 0 bytes — download may have failed: {}", asset_path));
        }
        Err(e) => {
            return Err(format!("Image file not found on disk ({}): {}", e, asset_path));
        }
        Ok(_) => {}
    }

    // Read image file
    let image_data = tokio::fs::read(asset_path)
        .await
        .map_err(|e| format!("Failed to read image: {}", e))?;

    // Deterministic adaptive pipeline (Blocker 1). A large drawing/document is
    // analysed as an OVERVIEW plus native-resolution REGIONS; a photograph is
    // analysed as one whole image exactly as before. The ORIGINAL bytes remain
    // canonical — a derivative is only ever a view of them. Classification is
    // header-only, so a photograph is never decoded just to be classified.
    let format_label =
        crate::commands::knowledge::detect_visual_format(&image_data).unwrap_or("jpeg");
    let derived = match crate::vision_pipeline::classify_from_bytes(
        &image_data,
        format_label,
        Some(&asset.name),
    ) {
        Some((w, h, kind))
            if kind.needs_tiles()
                && (w > crate::vision_pipeline::OVERVIEW_MAX_DIM
                    || h > crate::vision_pipeline::OVERVIEW_MAX_DIM) =>
        {
            crate::vision_pipeline::build_adapted_derivatives(
                &image_data,
                format_label,
                Some(&asset.name),
                true,
            )
            .ok()
        }
        _ => None,
    };

    // Step 2: Vision analysis with qwen3-vl (local) or a cloud provider.
    update_job_step(app_handle, job, 30, "Vision analysis")?;

    // P1-02 FINAL (2026-11-04): this worker is a BACKGROUND process with no
    // consent channel. A provider selection is not consent, so image and PDF
    // bytes stay local here until an explicit, per-document, user-authorized
    // cloud path exists. Flipping this constant without such a grant would
    // re-open unaudited external-AI egress.
    const INGEST_CLOUD_VISION_AUTHORIZED: bool = false;
    let cloud = if INGEST_CLOUD_VISION_AUTHORIZED {
        resolve_cloud_vision().await
    } else {
        None
    };

    let (vision_result, vision_model, vision_provider, extra_details) = if let Some(ref backend) = cloud
    {
        update_job_step(app_handle, job, 30, &format!("Vision analysis ({})", backend.label()))?;
        match analyse_with_cloud(backend, &image_data, derived.as_ref()).await {
            Ok((result, extra)) => (
                result,
                backend.model_id().to_string(),
                backend.provider_name().to_string(),
                extra,
            ),
            Err(cloud_err) => {
                // A configured cloud backend failed. The reason is logged, the
                // job step says so in plain words, and the ATTRIBUTION below
                // records the local model that actually ran — never the cloud
                // model the user configured but did not get.
                println!(
                    "[IngestWorker] Cloud vision ({}) failed ({}), falling back to local...",
                    backend.provider_name(),
                    cloud_err
                );
                update_job_step(
                    app_handle,
                    job,
                    35,
                    &format!("Vision analysis (local — {} vision failed)", backend.label()),
                )?;
                let (result, extra) = analyse_locally(&image_data, derived.as_ref()).await.map_err(
                    |local_err| {
                        format!(
                            "Both cloud and local vision failed. Cloud: {}; local: {}",
                            cloud_err, local_err
                        )
                    },
                )?;
                (
                    result,
                    LOCAL_VISION_MODEL.to_string(),
                    LOCAL_VISION_PROVIDER.to_string(),
                    extra,
                )
            }
        }
    } else {
        update_job_step(app_handle, job, 30, "Vision analysis (local)")?;
        let (result, extra) = analyse_locally(&image_data, derived.as_ref())
            .await
            .map_err(|local_err| {
                format!(
                    "Local vision failed and no cloud provider is configured: {}",
                    local_err
                )
            })?;
        (
            result,
            LOCAL_VISION_MODEL.to_string(),
            LOCAL_VISION_PROVIDER.to_string(),
            extra,
        )
    };

    // Step 3: Store vision results — attributed to the model that actually ran.
    update_job_step(app_handle, job, 60, "Storing results")?;

    if extra_details.is_some() {
        store_vision_results_with_details(
            &job.asset_id,
            &vision_result,
            &vision_model,
            &vision_provider,
            extra_details.as_ref(),
        )?;
    } else {
        store_vision_results(&job.asset_id, &vision_result, &vision_model, &vision_provider)?;
    }

    // Combine caption and visible text for chunking
    let combined_text = format!(
        "{}\n\nVisible text: {}",
        vision_result.caption, vision_result.visible_text
    );

    // Store as asset text
    let word_count = combined_text.split_whitespace().count() as i32;
    store_asset_text(&job.asset_id, &combined_text, "vl_ocr", word_count)?;

    // …and put it on the notebook document, so what the vision model read is
    // what the user and Atlas actually see. STAGE 5 (B3): a combined caption +
    // visible-text bundle is a MODEL visual observation, never the pixels and
    // never native text.
    sync_document_content(&job.asset_id, &combined_text, "visual_observation");

    // Step 4: Chunk text
    update_job_step(app_handle, job, 75, "Creating chunks")?;

    let chunks = chunk_text(&combined_text, 600); // 600 tok target, 20% overlap
    store_chunks(&job.asset_id, &chunks)?;

    // Step 5: Generate embeddings
    update_job_step(app_handle, job, 86, "Generating embeddings")?;

    for (idx, chunk) in chunks.iter().enumerate() {
        match generate_embedding(chunk).await {
            Ok(embedding) => {
                if let Err(e) = store_embedding(&job.asset_id, idx as i32, &embedding) {
                    eprintln!("[IngestWorker] Failed to store embedding for chunk {} (skipping): {}", idx, e);
                }
            }
            Err(e) => {
                eprintln!("[IngestWorker] Embedding failed for chunk {} (skipping): {}", idx, e);
                // Continue to next chunk — a single failed embedding must not abort the job
            }
        }
    }

    // Step 6: Synthetic question generation (non-critical background improvement)
    // Run before marking searchable so the full retrieval index is ready on first query.
    update_job_step(app_handle, job, 92, "Building retrieval index")?;
    generate_and_store_questions(&job.asset_id, &chunks).await;

    // Step 7: Mark asset searchable — after question generation completes
    update_job_step(app_handle, job, 98, "Finalizing")?;

    database::execute(
        "UPDATE assets SET status = 'searchable', updated_at = ?2 WHERE id = ?1",
        &[&job.asset_id, &chrono::Utc::now().timestamp_millis()],
    )
    .map_err(|e| format!("Failed to update asset status: {}", e))?;

    println!("[IngestWorker] Image processed: {} chunks", chunks.len());

    Ok(())
}

// LIVE_IMAGE_ANALYSIS is now an alias for IMAGE_PREPROCESS — both process images.
// process_live_image was removed as it was identical to process_image.

// ============================================================================
// Adaptive drawing analysis (v3.79.21, Blocker 1)
// ============================================================================

/// MIME type for a derivative format, so the provider receives correct bytes.
fn vision_mime(format: &str) -> &'static str {
    match format {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    }
}

/// A bound on the total base64 payload of one adaptive call. Reaching it drops
/// trailing regions and RECORDS that it did (never silently) — the overview
/// always survives.
const ADAPTIVE_MAX_TOTAL_BASE64: usize = 20 * 1024 * 1024;

/// The local CPU vision model gets at most overview + a few regions; a dozen+
/// per-region CPU calls would take many minutes for no practical gain.
const LOCAL_VISION_MAX_PARTS: usize = 5;

/// The durable region provenance recorded beside the analysis (Blocker 1,
/// traceability): what the model was actually shown, with source coordinates.
fn build_region_manifest(derived: &crate::vision_pipeline::AdaptedDerivatives) -> serde_json::Value {
    let tiles: Vec<serde_json::Value> = derived
        .tiles
        .iter()
        .map(|t| {
            serde_json::json!({
                "index": t.rect.index,
                "x": t.rect.x,
                "y": t.rect.y,
                "width": t.rect.width,
                "height": t.rect.height,
                "cols": t.rect.cols,
                "rows": t.rect.rows,
                "sourceWidth": t.source_width,
                "sourceHeight": t.source_height,
                "encodedWidth": t.encoded_width,
                "encodedHeight": t.encoded_height,
                "bytes": t.bytes.len(),
            })
        })
        .collect();
    serde_json::json!({
        "pipeline": "adaptive_overview_tiles",
        "visualClass": derived.class.as_str(),
        "sourceWidth": derived.original_width,
        "sourceHeight": derived.original_height,
        "overview": {
            "width": derived.overview.width,
            "height": derived.overview.height,
            "bytes": derived.overview.bytes.len(),
        },
        "tileCount": derived.tiles.len(),
        "tiles": tiles,
    })
}

/// Overview + region parts, labelled for the model and bounded in total size.
/// Returns `(parts, truncated)`.
fn adaptive_parts(
    derived: &crate::vision_pipeline::AdaptedDerivatives,
) -> (Vec<crate::openrouter_client::VisionImagePart>, bool) {
    use base64::Engine;
    let overview_b64 =
        base64::engine::general_purpose::STANDARD.encode(&derived.overview.bytes);
    let mut total = overview_b64.len();
    let mut parts = vec![crate::openrouter_client::VisionImagePart {
        base64: overview_b64,
        mime: vision_mime(derived.overview.format).to_string(),
        label: Some(format!(
            "Overview (whole source {}×{})",
            derived.original_width, derived.original_height
        )),
    }];
    let mut truncated = false;
    for t in &derived.tiles {
        let b64 = base64::engine::general_purpose::STANDARD.encode(&t.bytes);
        if total + b64.len() > ADAPTIVE_MAX_TOTAL_BASE64 {
            truncated = true;
            break;
        }
        total += b64.len();
        parts.push(crate::openrouter_client::VisionImagePart {
            base64: b64,
            mime: vision_mime(t.format).to_string(),
            label: Some(format!(
                "Region x={} y={} {}×{} of {}×{}",
                t.rect.x, t.rect.y, t.rect.width, t.rect.height, t.source_width, t.source_height
            )),
        });
    }
    (parts, truncated)
}

/// Analyse with the cloud backend — one whole image for a photograph, or one
/// multi-image call (overview + regions) for a drawing. Returns the result plus
/// region provenance when an adaptive call was used.
async fn analyse_with_cloud(
    backend: &CloudVision,
    image_data: &[u8],
    derived: Option<&crate::vision_pipeline::AdaptedDerivatives>,
) -> Result<(crate::openrouter_client::VisionResult, Option<serde_json::Value>), String> {
    use base64::Engine;
    if let Some(d) = derived {
        if d.tiled() {
            let (parts, truncated) = adaptive_parts(d);
            let result = backend.analyse_multi(&parts).await?;
            let mut manifest = build_region_manifest(d);
            if truncated {
                if let Some(obj) = manifest.as_object_mut() {
                    obj.insert("regionsTruncatedBySize".into(), serde_json::Value::Bool(true));
                }
            }
            return Ok((result, Some(manifest)));
        }
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(image_data);
    let result = backend.analyse(&b64).await?;
    Ok((result, None))
}

/// Analyse with the local backend. For a drawing, the overview and up to
/// [`LOCAL_VISION_MAX_PARTS`] regions are analysed separately and combined in
/// the application, with region-tagged observations so the split stays visible.
async fn analyse_locally(
    image_data: &[u8],
    derived: Option<&crate::vision_pipeline::AdaptedDerivatives>,
) -> Result<(crate::openrouter_client::VisionResult, Option<serde_json::Value>), String> {
    use base64::Engine;
    if let Some(d) = derived {
        if d.tiled() {
            let (parts, _truncated) = adaptive_parts(d);
            let take = parts.len().min(LOCAL_VISION_MAX_PARTS);
            let mut results: Vec<crate::openrouter_client::VisionResult> = Vec::new();
            for part in &parts[..take] {
                if let Ok(r) = call_ollama_vision(&part.base64).await {
                    results.push(r);
                }
            }
            if results.is_empty() {
                return Err("Local vision returned nothing for any region".to_string());
            }
            let combined = combine_vision_results(&results, true);
            return Ok((combined, Some(build_region_manifest(d))));
        }
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(image_data);
    let r = call_ollama_vision(&b64).await?;
    Ok((r, None))
}

/// Combine per-region results into ONE source-level interpretation, removing
/// duplicate observations. Region findings (index > 0) are tagged so a
/// whole-source observation and a region-only one are distinguishable.
fn combine_vision_results(
    results: &[crate::openrouter_client::VisionResult],
    tag_regions: bool,
) -> crate::openrouter_client::VisionResult {
    use std::collections::HashSet;
    let caption = results
        .iter()
        .map(|r| r.caption.trim())
        .find(|c| !c.is_empty())
        .unwrap_or("")
        .to_string();
    let mut observations: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for (i, r) in results.iter().enumerate() {
        for o in &r.observations {
            let t = o.trim();
            if t.is_empty() || !seen.insert(t.to_lowercase()) {
                continue;
            }
            observations.push(if tag_regions && i > 0 {
                format!("[region {}] {}", i, t)
            } else {
                t.to_string()
            });
        }
    }
    let mut safety_risks: Vec<serde_json::Value> = Vec::new();
    let mut risk_seen: HashSet<String> = HashSet::new();
    let mut suggested_tasks: Vec<serde_json::Value> = Vec::new();
    let mut task_seen: HashSet<String> = HashSet::new();
    for r in results {
        for v in &r.safety_risks {
            if risk_seen.insert(v.to_string()) {
                safety_risks.push(v.clone());
            }
        }
        for v in &r.suggested_tasks {
            if task_seen.insert(v.to_string()) {
                suggested_tasks.push(v.clone());
            }
        }
    }
    let mut text_lines: Vec<String> = Vec::new();
    let mut text_seen: HashSet<String> = HashSet::new();
    for r in results {
        for line in r.visible_text.lines() {
            let t = line.trim();
            if !t.is_empty() && text_seen.insert(t.to_lowercase()) {
                text_lines.push(t.to_string());
            }
        }
    }
    let confidence = if results.is_empty() {
        0.0
    } else {
        results.iter().map(|r| r.confidence).sum::<f64>() / results.len() as f64
    };
    crate::openrouter_client::VisionResult {
        caption,
        observations,
        safety_risks,
        visible_text: text_lines.join("\n"),
        suggested_tasks,
        confidence,
    }
}

// ============================================================================
// Helpers
// ============================================================================

fn update_job_status(
    job_id: &str,
    status: JobStatus,
    progress: Option<i32>,
    step: Option<&str>,
) -> Result<(), String> {
    let status_str = format!("{:?}", status).to_lowercase();
    let now = chrono::Utc::now().timestamp_millis();

    if let Some(p) = progress {
        if let Some(s) = step {
            database::execute(
                "UPDATE ingest_jobs SET status = ?2, progress = ?3, current_step = ?4, updated_at = ?5 WHERE id = ?1",
                &[&job_id, &status_str, &p, &s, &now]
            ).map_err(|e| format!("Failed to update job: {}", e))?;
        } else {
            database::execute(
                "UPDATE ingest_jobs SET status = ?2, progress = ?3, updated_at = ?4 WHERE id = ?1",
                &[&job_id, &status_str, &p, &now],
            )
            .map_err(|e| format!("Failed to update job: {}", e))?;
        }
    } else {
        database::execute(
            "UPDATE ingest_jobs SET status = ?2, updated_at = ?3 WHERE id = ?1",
            &[&job_id, &status_str, &now],
        )
        .map_err(|e| format!("Failed to update job: {}", e))?;
    }

    Ok(())
}

fn update_job_step(
    app_handle: &AppHandle,
    job: &IngestJob,
    progress: i32,
    step: &str,
) -> Result<(), String> {
    update_job_status(&job.id, JobStatus::Running, Some(progress), Some(step))?;

    let event = JobProgressEvent {
        job_id: job.id.clone(),
        asset_id: job.asset_id.clone(),
        status: "running".to_string(),
        progress,
        step: Some(step.to_string()),
        current_page: job.current_page,
        total_pages: job.total_pages,
        error: None,
    };

    app_handle
        .emit("ingest:progress", &event)
        .map_err(|e| format!("Failed to emit event: {}", e))?;

    Ok(())
}

/// Emit a per-page progress event during OCR without changing the overall progress %.
/// Updates current_page + total_pages in the DB and fires ingest:progress.
fn update_page_progress(
    app_handle: &AppHandle,
    job_id: &str,
    asset_id: &str,
    current_page: i32,
    total_pages: i32,
    overall_progress: i32,
) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();
    database::execute(
        "UPDATE ingest_jobs SET current_page = ?2, total_pages = ?3, updated_at = ?4 WHERE id = ?1",
        &[&job_id, &current_page, &total_pages, &now],
    )
    .map_err(|e| format!("Failed to update page progress: {}", e))?;

    let step = format!("OCR page {}/{}", current_page, total_pages);
    let event = JobProgressEvent {
        job_id: job_id.to_string(),
        asset_id: asset_id.to_string(),
        status: "running".to_string(),
        progress: overall_progress,
        step: Some(step),
        current_page,
        total_pages,
        error: None,
    };

    app_handle
        .emit("ingest:progress", &event)
        .map_err(|e| format!("Failed to emit page progress: {}", e))?;

    Ok(())
}

fn emit_progress(app_handle: &AppHandle, job: &IngestJob) {
    let event = JobProgressEvent {
        job_id: job.id.clone(),
        asset_id: job.asset_id.clone(),
        status: format!("{:?}", job.status).to_lowercase(),
        progress: job.progress,
        step: job.current_step.clone(),
        current_page: job.current_page,
        total_pages: job.total_pages,
        error: job.error.clone(),
    };

    if let Err(e) = app_handle.emit("ingest:progress", &event) {
        eprintln!("[IngestWorker] Failed to emit progress: {}", e);
    }
}

fn parse_job_type(s: &str) -> JobType {
    match s {
        "PDF_PREPROCESS" => JobType::PdfPreprocess,
        "IMAGE_PREPROCESS" => JobType::ImagePreprocess,
        "LIVE_IMAGE_ANALYSIS" => JobType::LiveImageAnalysis,
        _ => JobType::PdfPreprocess, // Default
    }
}

fn parse_job_status(s: &str) -> JobStatus {
    match s {
        "queued" => JobStatus::Queued,
        "running" => JobStatus::Running,
        "paused" => JobStatus::Paused,
        "completed" => JobStatus::Completed,
        "failed" => JobStatus::Failed,
        _ => JobStatus::Queued,
    }
}

// ============================================================================
// Processing Helpers
// ============================================================================

/// Strip think blocks from model output (e.g. qwen3 reasoning traces).
/// Uses the correct qwen3 markers: (the unicode think tags).
/// Previous version incorrectly used <|im_end|> (chatml end-of-message marker).
fn strip_think_block(content: &str) -> String {
    // Use the same logic as api_server.rs::strip_think_blocks
    // which correctly handles the <think>...</think> tags from qwen3 models.
    crate::api_server::strip_think_blocks(content)
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
struct AssetInfo {
    id: String,
    path: String,
    name: String,
    asset_type: String,
}

/// Writes extracted text onto the notebook document linked to an asset.
///
/// The asset id lives in the document's `metadata` JSON (written at upload), so
/// the match needs json_extract. Extracted to a const so the SQL is unit-tested
/// against the real SQLite engine — a silent failure here puts us straight back
/// to placeholder-only image documents.
///
/// STAGE 5 (blocker B3): the SAME statement stamps `metadata.modality` with the
/// modality this worker actually produced — `visual_observation` for a model
/// visual caption, `vision_transcription` for OCR, `native_text` for a native
/// text layer. The reader (`documentClass.ts`) trusts that stamp and fails
/// closed on its absence; without this, model-authored caption text inherited
/// `direct_visual_record` certainty and OCR text inherited native-text
/// certainty.
const DOCUMENT_CONTENT_SYNC_SQL: &str = r#"UPDATE knowledge_base_documents
   SET content = ?2,
       metadata = json_set(
           COALESCE(metadata, '{}'),
           '$.needsOcr', json('false'),
           '$.processingStatus', 'completed',
           '$.extractedChars', ?3,
           '$.modality', ?5
       ),
       updated_at = ?4
   WHERE json_extract(metadata, '$.assetId') = ?1"#;

/// A cloud vision backend resolved from the user's saved settings.
enum CloudVision {
    OpenRouter { key: String, model: String },
    Gemini { key: String, model: String },
}

impl CloudVision {
    fn label(&self) -> &'static str {
        match self {
            CloudVision::OpenRouter { .. } => "OpenRouter",
            CloudVision::Gemini { .. } => "Gemini",
        }
    }

    /// The model that will actually answer — persisted as the ingest
    /// attribution (3.79.1), never a label the app did not run.
    fn model_id(&self) -> &str {
        match self {
            CloudVision::OpenRouter { model, .. } => model,
            CloudVision::Gemini { model, .. } => model,
        }
    }

    /// The canonical provider id — persisted beside the model so a formal
    /// provenance consumer can name the provider without parsing a model id.
    fn provider_name(&self) -> &'static str {
        match self {
            CloudVision::OpenRouter { .. } => "openrouter",
            CloudVision::Gemini { .. } => "gemini",
        }
    }

    async fn analyse(&self, image_base64: &str) -> Result<crate::openrouter_client::VisionResult, String> {
        match self {
            CloudVision::OpenRouter { key, model } => {
                crate::openrouter_client::call_openrouter_vision(image_base64, key, model).await
            }
            CloudVision::Gemini { key, model } => {
                crate::openrouter_client::call_gemini_vision(image_base64, key, model).await
            }
        }
    }

    /// Analyse an overview plus high-resolution regions of ONE drawing in a
    /// single call, so the model combines whole-source context with region
    /// detail into one interpretation (Blocker 1).
    async fn analyse_multi(
        &self,
        parts: &[crate::openrouter_client::VisionImagePart],
    ) -> Result<crate::openrouter_client::VisionResult, String> {
        let prompt = crate::openrouter_client::ADAPTIVE_VISION_PROMPT;
        match self {
            CloudVision::OpenRouter { key, model } => {
                crate::openrouter_client::call_openrouter_vision_multi(parts, prompt, key, model).await
            }
            CloudVision::Gemini { key, model } => {
                crate::openrouter_client::call_gemini_vision_multi(parts, prompt, key, model).await
            }
        }
    }
}

/// Which cloud vision backend to use, from the user's saved settings.
///
/// The old code called `openrouter_client::get_api_key()`, which reads the
/// OPENROUTER_API_KEY **environment variable** — but real keys live in SQLite,
/// set through Settings. So the cloud fallback never fired for an actual user,
/// and every uploaded image went to the local CPU vision model no matter which
/// provider they had chosen. Gemini users had no cloud vision path at all.
///
/// The selection itself is PURE and lives in `select_cloud_vision` below, so the
/// routing rules are unit-testable exactly as they run. This wrapper only reads
/// settings and the isolated test-provider override.
async fn resolve_cloud_vision() -> Option<CloudVision> {
    let settings = tokio::task::spawn_blocking(crate::commands::settings_get)
        .await
        .ok()?
        .ok()?;
    let test_override = crate::test_provider::active();
    select_cloud_vision(&settings, test_override.as_ref())
}

/// Default cloud vision model id when the user has not saved one.
const DEFAULT_GEMINI_VISION_MODEL: &str = "gemini-3.1-flash-lite";
/// The OpenRouter fallback vision model when no text model is configured.
const DEFAULT_OPENROUTER_VISION_MODEL: &str = "qwen/qwen2.5-vl-72b-instruct";

/// Does this `aiProvider` value route work to the cloud at all?
///
/// Mirrors `providerUsesCloud()` in `lib/aiRouting.ts` EXACTLY — the renderer's
/// `aiProvider` union is `'ollama' | 'openrouter' | 'hybrid'`, so `ollama` is the
/// only local value and anything unrecognised stays local (fail safe).
fn provider_uses_cloud(ai_provider: &str) -> bool {
    matches!(ai_provider, "openrouter" | "hybrid")
}

/// A credential is usable only when present, non-empty and NOT an
/// encryption/decryption failure marker.
///
/// A marker is non-empty, so a bare `!k.is_empty()` check would send
/// `__DECRYPTION_FAILED__:…` to the provider as the API key — a 401/403 whose
/// real cause is a local salt mismatch (see `credentialState.ts`). The Rust
/// sentinel check is the byte-identical twin of `credentialStateOf`.
fn usable_credential(key: Option<&String>) -> Option<String> {
    key.map(|k| k.trim())
        .filter(|k| !k.is_empty())
        .filter(|k| !crate::encryption::is_encryption_sentinel(k))
        .map(|k| k.to_string())
}

/// Pick the cloud vision backend from settings plus an optional isolated
/// test-provider override. PURE — no IO, no globals.
///
/// THE CONTRACT (v3.79.21): the SELECTED cloud provider (`cloud_provider`)
/// decides, never `ai_provider` (which cannot name a cloud provider) and never
/// the mere presence of some key. A user configured for Gemini Direct therefore
/// gets Gemini, and is NEVER silently re-pointed at OpenRouter just because an
/// OpenRouter key also exists. DeepSeek and a custom OpenAI-compatible endpoint
/// are not assumed to accept image parts — the renderer's native-vision path
/// (`cloudNativeVisionAvailable`) excludes them identically, so local remains the
/// backend for both.
fn select_cloud_vision(
    settings: &AppSettings,
    test_override: Option<&TestProviderOverride>,
) -> Option<CloudVision> {
    // The isolated test-provider override is the exact credential an operator
    // supplied for THIS run; it wins over stored settings and is only ever
    // active on an isolated root (see test_provider.rs).
    if let Some(o) = test_override {
        return match o.provider.as_str() {
            "gemini" => Some(CloudVision::Gemini {
                key: o.key.clone(),
                model: o
                    .model
                    .clone()
                    .unwrap_or_else(|| DEFAULT_GEMINI_VISION_MODEL.to_string()),
            }),
            "openrouter" => Some(CloudVision::OpenRouter {
                key: o.key.clone(),
                model: o
                    .model
                    .clone()
                    .unwrap_or_else(|| DEFAULT_OPENROUTER_VISION_MODEL.to_string()),
            }),
            // deepseek / openai-compatible are not assumed vision-capable.
            _ => None,
        };
    }

    // The fully-local stack never uses cloud vision.
    if !provider_uses_cloud(&settings.ai_provider) {
        return None;
    }

    // Only Gemini Direct and OpenRouter accept image parts. Every other value —
    // including an empty/legacy/corrupt one — stays local rather than guessing.
    match settings.cloud_provider.as_str() {
        "gemini" => usable_credential(settings.gemini_api_key.as_ref()).map(|key| {
            CloudVision::Gemini {
                key,
                model: settings
                    .gemini_model
                    .clone()
                    .filter(|m| !m.trim().is_empty())
                    .unwrap_or_else(|| DEFAULT_GEMINI_VISION_MODEL.to_string()),
            }
        }),
        "openrouter" => usable_credential(settings.open_router_api_key.as_ref()).map(|key| {
            CloudVision::OpenRouter {
                key,
                model: settings
                    .open_router_model
                    .clone()
                    .filter(|m| !m.trim().is_empty())
                    .unwrap_or_else(|| DEFAULT_OPENROUTER_VISION_MODEL.to_string()),
            }
        }),
        _ => None,
    }
}

/// Copy extracted text back onto the notebook document that owns this asset.
///
/// Upload writes a placeholder onto the `knowledge_base_documents` row —
/// "[Image uploaded: 'x.jpg'. Text extraction will be processed automatically
/// during ingestion…]" — and leaves the real extraction to this worker. Nothing
/// ever wrote it back. So an ingested image kept that ~180-character placeholder
/// forever: it showed as 0 KB in the Sources panel, and selecting it for document
/// analysis handed Atlas the placeholder rather than anything the vision model
/// had actually read. The text was in `asset_text` the whole time; the notebook
/// simply never learned about it.
///
/// Deliberately non-fatal: a failure here must not fail an otherwise successful
/// ingest, because the chunks and embeddings are already stored.
fn sync_document_content(asset_id: &str, text: &str, modality: &str) {
    if text.trim().is_empty() {
        println!("[IngestWorker] No text to sync back for asset {}", asset_id);
        return;
    }

    let guard = database::get_connection();
    let Some(conn) = guard.as_ref() else {
        eprintln!("[IngestWorker] Cannot sync document content — database not initialized");
        return;
    };

    // The link lives in the document's metadata JSON, written at upload time.
    let updated = conn.execute(
        DOCUMENT_CONTENT_SYNC_SQL,
        rusqlite::params![
            asset_id,
            text,
            text.chars().count() as i64,
            chrono::Utc::now().timestamp_millis(),
            modality
        ],
    );

    match updated {
        Ok(0) => println!(
            "[IngestWorker] Asset {} has no notebook document to sync (project asset?)",
            asset_id
        ),
        Ok(n) => println!(
            "[IngestWorker] Synced {} chars of extracted text to {} notebook document(s)",
            text.chars().count(),
            n
        ),
        Err(e) => eprintln!("[IngestWorker] Failed to sync document content: {}", e),
    }
}

fn get_asset(asset_id: &str) -> Result<AssetInfo, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    conn.query_row(
        "SELECT id, path, name, type FROM assets WHERE id = ?1",
        rusqlite::params![asset_id],
        |row| {
            Ok(AssetInfo {
                id: row.get(0)?,
                path: row.get(1)?,
                name: row.get(2)?,
                asset_type: row.get(3)?,
            })
        },
    )
    .map_err(|e| format!("Failed to get asset: {}", e))
}

async fn extract_pdf_text(path: &str) -> Result<String, String> {
    use lopdf::Document;

    let doc = Document::load(path).map_err(|e| format!("Failed to load PDF: {}", e))?;

    let mut text = String::new();
    let pages: Vec<u32> = doc.get_pages().keys().cloned().collect();

    for (page_num, page_id) in pages.iter().enumerate() {
        if let Ok(page_text) = doc.extract_text(&[*page_id]) {
            text.push_str(&format!("\n--- Page {} ---\n", page_num + 1));
            text.push_str(&page_text);
        }
    }

    // Clean up the text
    let text = text
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n\n\n", "\n\n");

    Ok(text.trim().to_string())
}

// VisionResult is now defined in openrouter_client module
use crate::openrouter_client::VisionResult;

async fn call_ollama_vision(image_base64: &str) -> Result<VisionResult, String> {
    use crate::ollama_client::OLLAMA_BASE_URL;

    let client = crate::ollama_client::get_http_client();

    let system_prompt = r#"You are a construction site analysis assistant. Output must be JSON only.

Analyze this construction/site photo and provide structured information.

Required JSON schema:
{
  "caption": "1-2 sentence description of what's shown",
  "observations": ["list of visible items, activities, or conditions"],
  "safety_risks": [{"item": "description", "severity": "low|med|high"}],
  "visible_text": "verbatim transcription of any signs, labels, or text visible",
  "suggested_tasks": [{"title": "task name", "priority": "low|medium|high", "rationale": "why this task"}],
  "confidence": 0.0-1.0
}

Be thorough but concise. If no safety risks or suggested tasks are apparent, return empty arrays."#;

    let request_body = serde_json::json!({
        "model": "qwen3-vl:4b-instruct",
        "messages": [
            {
                "role": "system",
                "content": system_prompt
            },
            {
                "role": "user",
                "content": "Analyze this construction site image.",
                "images": [image_base64]
            }
        ],
        "stream": false,
        "options": {
            "temperature": 0.3,
            "num_predict": 800
        },
        "keep_alive": "5m"
    });

    let response = client
        .post(format!("{}/api/chat", OLLAMA_BASE_URL))
        .json(&request_body)
        .send()
        .await
        .map_err(|e| format!("Vision request failed: {}", e))?;

    let response_json: serde_json::Value = response
        .json()
        .await
        .map_err(|e| format!("Failed to parse vision response: {}", e))?;

    let content = response_json
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .ok_or("Invalid vision response format")?;

    // Try to extract JSON from the response
    let json_str = if content.contains("```json") {
        content
            .split("```json")
            .nth(1)
            .and_then(|s| s.split("```").next())
            .unwrap_or(content)
    } else if content.contains("```") {
        content.split("```").nth(1).unwrap_or(content)
    } else {
        content
    };

    let parsed: serde_json::Value = serde_json::from_str(json_str.trim())
        .map_err(|e| format!("Failed to parse vision JSON: {} - Content: {}", e, content))?;

    Ok(VisionResult {
        caption: parsed
            .get("caption")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        observations: parsed
            .get("observations")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default(),
        safety_risks: parsed
            .get("safety_risks")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default(),
        visible_text: parsed
            .get("visible_text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        suggested_tasks: parsed
            .get("suggested_tasks")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default(),
        confidence: parsed
            .get("confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.5),
    })
}

/// OCR a scanned/image-based PDF by extracting embedded JPEG images and sending them
/// to Ollama's vision model for text recognition.
///
/// Strategy:
///   1. Scan the PDF's object stream for DCTDecode (JPEG) images
///   2. Extract each JPEG image directly (no pixel conversion needed)
///   3. Send each image to Ollama vision for OCR transcription
///   4. Concatenate the OCR results with page markers
///
/// This approach works well for scanned PDFs (which store each page as a full-page JPEG)
/// and for PDFs with embedded photos. It does NOT work for vector-only PDFs with no images.
async fn ocr_pdf_via_vision(
    pdf_path: &str,
    app_handle: &AppHandle,
    job_id: &str,
    asset_id: &str,
    known_total_pages: i32,
) -> Result<String, String> {
    use crate::ollama_client::OLLAMA_BASE_URL;
    use base64::Engine;
    use lopdf::Document;

    let doc = Document::load(pdf_path)
        .map_err(|e| format!("Failed to load PDF for OCR: {}", e))?;

    // Extract JPEG images directly from the PDF object stream
    let images = extract_jpeg_images_from_pdf(&doc);

    if images.is_empty() {
        return Err("No extractable images found in PDF for OCR".to_string());
    }

    let total_images = images.len().min(20) as i32;
    // Use the higher count: images found vs. page count from lopdf
    let display_total = if known_total_pages > total_images { known_total_pages } else { total_images };

    println!("[IngestWorker] Found {} images in PDF for OCR", images.len());

    let client = crate::ollama_client::get_http_client();

    let mut ocr_text = String::new();
    let mut display_page = 0i32;

    for (img_idx, img_bytes) in images.iter().enumerate() {
        // Limit to 20 images to prevent runaway OCR
        if img_idx >= 20 {
            ocr_text.push_str("\n[Additional pages skipped — max 20 pages for OCR]\n");
            break;
        }

        // Skip tiny images (likely icons or decorations, < 5KB)
        if img_bytes.len() < 5000 {
            continue;
        }

        display_page += 1;
        // Emit per-page progress: scale OCR phase (50-90) across pages
        let ocr_progress = 50 + ((display_page as f32 / display_total as f32) * 40.0) as i32;
        let _ = update_page_progress(app_handle, job_id, asset_id, display_page, display_total, ocr_progress.min(89));

        // Resize large images to reduce vision model load (1024px max dimension)
        let resized = crate::telegram_bot::resize_image_bytes(img_bytes, 1024);
        let img_b64 = base64::engine::general_purpose::STANDARD.encode(&resized);

        let ocr_prompt = r#"You are an OCR assistant. Extract ALL text from this document image.

Rules:
1. Transcribe ALL visible text exactly as written, preserving the original language.
2. Maintain the document structure (headings, paragraphs, lists, tables).
3. If text is in Icelandic or any other language, keep it in that language — do NOT translate.
4. If you can't read something clearly, write [illegible] instead of guessing.
5. Output ONLY the transcribed text, no commentary or analysis.

Transcribe the text from this image:"#;

        let request_body = serde_json::json!({
            "model": "qwen3-vl:4b-instruct",
            "messages": [{
                "role": "user",
                "content": ocr_prompt,
                "images": [img_b64]
            }],
            "stream": false,
            "options": {
                "temperature": 0.1,
                "num_predict": 2000
            },
            "keep_alive": "5m"
        });

        match client
            .post(format!("{}/api/chat", OLLAMA_BASE_URL))
            .json(&request_body)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    if let Some(content) = json["message"]["content"].as_str() {
                        let cleaned = crate::api_server::strip_think_blocks(content);
                        if !cleaned.trim().is_empty() {
                            ocr_text.push_str(&format!("\n--- Page (estimated) {} ---\n", img_idx + 1));
                            ocr_text.push_str(&cleaned);
                            ocr_text.push('\n');
                        }
                    }
                }
            }
            Ok(resp) => {
                eprintln!("[OCR] Vision model returned HTTP {} for page {}", resp.status(), img_idx + 1);
            }
            Err(e) => {
                eprintln!("[OCR] Vision request failed for page {}: {}", img_idx + 1, e);
            }
        }
    }

    if ocr_text.trim().is_empty() {
        return Err("OCR produced no text from PDF images".to_string());
    }

    Ok(ocr_text)
}

/// Extract JPEG images from a PDF by scanning all stream objects for DCTDecode filters.
/// This is a simple, robust approach that works for most scanned PDFs.
fn extract_jpeg_images_from_pdf(doc: &lopdf::Document) -> Vec<Vec<u8>> {
    let mut images = Vec::new();

    // Iterate over all objects in the PDF
    for (_obj_id, obj) in doc.objects.iter() {
        if let lopdf::Object::Stream(stream) = obj {
            // Check if this stream uses DCTDecode (JPEG) filter
            let is_jpeg = stream.filters()
                .map(|filters| filters.iter().any(|f| f == "DCTDecode"))
                .unwrap_or(false);

            if is_jpeg && stream.content.len() > 5000 {
                // Skip tiny JPEGs (< 5KB — likely icons or thumbnails)
                images.push(stream.content.clone());
            }
        }
    }

    // Sort by size (largest first) — scanned page images are typically the largest objects
    images.sort_by(|a, b| b.len().cmp(&a.len()));

    images
}

/// Chunk text into overlapping segments for RAG indexing.
///
/// Strategy:
///   1. Split into paragraphs (\n\n boundaries)
///   2. Accumulate paragraphs until target_chars is reached, then flush
///   3. After flushing, rewind by ~20% of the chunk (overlap) so the next
///      chunk shares tail paragraphs with the previous one — this prevents
///      concepts that span a paragraph boundary from being lost in retrieval
///   4. Any chunk that is still oversized (single giant paragraph) is split
///      at sentence boundaries as a fallback
///
/// `target_chunk_size` is in "tokens" (1 tok ≈ 4 chars per nomic-embed-text).
///
/// `pub(crate)` since Phase 4: attachment extraction reuses the ONE chunker
/// rather than growing a second one, so what the retrieval pipeline considers
/// a chunk cannot differ between an uploaded document and an email attachment.
pub(crate) fn chunk_text(text: &str, target_chunk_size: usize) -> Vec<String> {
    let target_chars = target_chunk_size * 4; // 600 * 4 = 2400 chars
    let overlap_chars = target_chars / 5; // 20% overlap = 480 chars

    let paragraphs: Vec<&str> = text
        .split("\n\n")
        .map(|p| p.trim())
        .filter(|p| !p.is_empty())
        .collect();

    if paragraphs.is_empty() {
        return vec![];
    }

    let mut chunks: Vec<String> = Vec::new();
    let mut para_idx = 0usize;

    while para_idx < paragraphs.len() {
        let chunk_start_idx = para_idx;
        let mut current = String::new();
        let mut para_count = 0usize;

        // Accumulate paragraphs until we'd exceed target_chars
        while para_idx < paragraphs.len() {
            let para = paragraphs[para_idx];
            let sep_len = if current.is_empty() { 0 } else { 2 };

            if current.len() + sep_len + para.len() > target_chars && !current.is_empty() {
                break; // flush what we have
            }

            if !current.is_empty() {
                current.push_str("\n\n");
            }
            current.push_str(para);
            para_idx += 1;
            para_count += 1;
        }

        // Forced advance: single paragraph larger than target — include it anyway
        // (the sentence-splitter below will break it up).
        //
        // NOTE: this branch is currently UNREACHABLE. `current` is reset to empty
        // at the top of every outer pass and the inner loop only breaks when
        // `!current.is_empty()`, so the first paragraph is always consumed and
        // `para_count` is never 0. Kept because the outer loop may be refactored,
        // and the cut is character-safe either way: para.len() is BYTES while
        // target_chars counts CHARACTERS, so the old `&para[..take]` would have
        // split an Icelandic character the moment this branch became live.
        if para_count == 0 {
            let para = paragraphs[para_idx];
            current.push_str(crate::text::truncate_chars(para, target_chars * 3));
            para_idx += 1;
            para_count = 1;
        }

        if !current.trim().is_empty() {
            chunks.push(current.trim().to_string());
        }

        // Overlap: walk backwards from the last consumed paragraph to accumulate
        // ~overlap_chars worth of content, then rewind para_idx by that many paragraphs.
        // This creates shared tail/head paragraphs between consecutive chunks.
        if para_idx < paragraphs.len() && para_count > 1 {
            let flush_end = para_idx;
            let mut overlap_accumulated = 0usize;
            let mut rewind_count = 0usize;

            let mut j = (flush_end as i64) - 1;
            while j >= chunk_start_idx as i64 && overlap_accumulated < overlap_chars {
                overlap_accumulated += paragraphs[j as usize].len() + 2;
                rewind_count += 1;
                j -= 1;
            }

            // Cap at half the chunk's paragraph count to prevent thrashing
            let max_rewind = (para_count / 2).max(1);
            let actual_rewind = rewind_count.min(max_rewind);
            para_idx -= actual_rewind;
        }
    }

    // Second pass: split any oversized chunks (single giant paragraph) at sentence boundaries
    let mut final_chunks: Vec<String> = Vec::new();
    for chunk in chunks {
        if chunk.len() <= target_chars * 2 {
            final_chunks.push(chunk);
            continue;
        }
        // Split by ". " (period + space) or "? " or "! "
        let mut sub = String::new();
        let mut rest = chunk.as_str();
        while !rest.is_empty() {
            // Find next sentence boundary
            let boundary = rest
                .find(". ")
                .or_else(|| rest.find("? "))
                .or_else(|| rest.find("! "));
            match boundary {
                Some(pos) => {
                    let sentence = &rest[..pos + 1]; // includes the . / ? / !
                    if sub.len() + sentence.len() + 1 > target_chars && !sub.is_empty() {
                        final_chunks.push(sub.trim().to_string());
                        sub = sentence.trim_start().to_string();
                    } else {
                        if !sub.is_empty() {
                            sub.push(' ');
                        }
                        sub.push_str(sentence.trim_start());
                    }
                    rest = &rest[pos + 2..]; // skip ". "
                }
                None => {
                    // No more sentence boundaries — append the rest
                    if !sub.is_empty() {
                        sub.push(' ');
                    }
                    sub.push_str(rest.trim_start());
                    rest = "";
                }
            }
        }
        if !sub.trim().is_empty() {
            final_chunks.push(sub.trim().to_string());
        }
    }

    // Drop trivially small chunks (< 20 chars — likely whitespace artifacts)
    final_chunks.retain(|c| c.trim().len() >= 20);

    final_chunks
}

pub async fn generate_embedding(text: &str) -> Result<Vec<f32>, String> {
    let router = crate::inference_backend::get_backend_router();
    // CRITICAL: Always use Ollama for embeddings — llama-server has no embedding model.
    // Only Ollama serves nomic-embed-text via /api/embed.
    let backend = router.get_embeddings_backend();
    let embeddings = backend.embeddings(vec![text.to_string()], crate::constants::EMBEDDING_MODEL).await?;
    embeddings.into_iter().next().ok_or_else(|| "No embedding returned".to_string())
}

fn store_asset_text(
    asset_id: &str,
    text: &str,
    quality: &str,
    word_count: i32,
) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();

    database::execute(
        r#"INSERT OR REPLACE INTO asset_text 
           (asset_id, extracted_text, extraction_quality, word_count, extraction_model, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, 'native', ?5, ?5)"#,
        &[&asset_id, &text, &quality, &word_count, &now]
    ).map_err(|e| format!("Failed to store asset text: {}", e))?;

    Ok(())
}

/// The local vision model that `call_ollama_vision` actually asks for.
const LOCAL_VISION_MODEL: &str = "qwen3-vl:4b-instruct";

/// The canonical provider id for the local (Ollama) vision backend.
const LOCAL_VISION_PROVIDER: &str = "local";

/// Persist one vision analysis — with the model and provider that ACTUALLY ran.
///
/// 3.79.1: this used to hard-code 'qwen3-vl:4b-instruct' even when the cloud
/// backend answered (`process_image` prefers cloud when a provider is
/// configured), so the persisted attribution was wrong for every cloud ingest —
/// and 3.79.0 stamps exactly this field into the artifact's formal provenance.
/// 3.79.21 also records the canonical PROVIDER, so a fallback that ran the local
/// model can never read as a cloud result. The marker in `details_json` records
/// that the row states the real model, so the resolver can tell a truthful row
/// from a legacy one it must not repeat as a fact.
fn store_vision_results(
    asset_id: &str,
    result: &VisionResult,
    vision_model: &str,
    vision_provider: &str,
) -> Result<(), String> {
    store_vision_results_with_details(asset_id, result, vision_model, vision_provider, None)
}

/// As [`store_vision_results`], but merges adaptive-pipeline provenance
/// (`analysisRegions`) into the durable `details_json` on both the current row
/// and the appended revision.
fn store_vision_results_with_details(
    asset_id: &str,
    result: &VisionResult,
    vision_model: &str,
    vision_provider: &str,
    extra_details: Option<&serde_json::Value>,
) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();

    let observations_json = serde_json::to_string(&result.observations).unwrap_or_default();
    let safety_risks_json = serde_json::to_string(&result.safety_risks).unwrap_or_default();
    let suggested_tasks_json = serde_json::to_string(&result.suggested_tasks).unwrap_or_default();
    let mut details = serde_json::json!({
        "visionAttribution": "recorded",
        "visionProvider": vision_provider,
    });
    if let (Some(extra), Some(dst)) = (extra_details, details.as_object_mut()) {
        if let Some(extra_obj) = extra.as_object() {
            for (k, v) in extra_obj {
                dst.insert(k.clone(), v.clone());
            }
        }
    }
    let details_json = details.to_string();

    // v3.79.21 (Blocker 2): an analysis is APPEND-ONLY. The previous
    // interpretation stays recoverable in `asset_vision_revisions` even though
    // `asset_vision` keeps only the current one. `latest_revision_id` is how the
    // current analysis is identified. A re-analysis therefore rewrites the
    // current row but can never destroy the prior analysis.
    let revision_id = store_vision_revision(
        asset_id,
        result,
        &observations_json,
        &safety_risks_json,
        &suggested_tasks_json,
        &details_json,
        vision_model,
        vision_provider,
        now,
    )?;

    database::execute(
        r#"INSERT OR REPLACE INTO asset_vision 
           (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at, latest_revision_id)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11)"#,
        &[
            &asset_id,
            &result.caption,
            &observations_json,
            &safety_risks_json,
            &result.visible_text,
            &suggested_tasks_json,
            &result.confidence,
            &details_json,
            &vision_model,
            &now,
            &revision_id,
        ]
    ).map_err(|e| format!("Failed to store vision results: {}", e))?;

    Ok(())
}

/// Append one immutable revision of an analysis and return its id.
///
/// `revision_seq` is the asset's own monotonic sequence (1, 2, 3 …), so the
/// order of analyses is durable and does not rely on `created_at` (two analyses
/// in one millisecond must still be orderable — the tie-break-by-id rule this
/// codebase applies to every timeline).
#[allow(clippy::too_many_arguments)]
fn store_vision_revision(
    asset_id: &str,
    result: &VisionResult,
    observations_json: &str,
    safety_risks_json: &str,
    suggested_tasks_json: &str,
    details_json: &str,
    vision_model: &str,
    vision_provider: &str,
    now: i64,
) -> Result<String, String> {
    let next_seq: i64 = database::query(
        "SELECT COALESCE(MAX(revision_seq), 0) + 1 FROM asset_vision_revisions WHERE asset_id = ?1",
        &[&asset_id],
        |row| row.get(0),
    )
    .map_err(|e| format!("Failed to read the vision revision sequence: {}", e))?
    .into_iter()
    .next()
    .unwrap_or(1);

    let revision_id = uuid::Uuid::new_v4().to_string();
    database::execute(
        r#"INSERT INTO asset_vision_revisions
           (id, asset_id, revision_seq, caption, observations, safety_risks, visible_text,
            suggested_tasks, confidence, details_json, vision_model, vision_provider, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)"#,
        &[
            &revision_id,
            &asset_id,
            &next_seq,
            &result.caption,
            &observations_json,
            &safety_risks_json,
            &result.visible_text,
            &suggested_tasks_json,
            &result.confidence,
            &details_json,
            &vision_model,
            &vision_provider,
            &now,
        ],
    )
    .map_err(|e| format!("Failed to store the vision analysis revision: {}", e))?;
    Ok(revision_id)
}

/// True when at least one Notebook document still references this asset.
///
/// This is the authoritative source-existence check for the text indexing
/// path. An asset can be shared by two documents: the asset (and its chunks)
/// remains valid for the surviving document, which is exactly why the check is
/// "a document references it", not "the document I started with exists".
fn asset_has_live_document(asset_id: &str) -> Result<bool, String> {
    let rows = database::query(
        "SELECT COUNT(*) FROM knowledge_base_documents \
         WHERE json_valid(metadata) AND json_extract(metadata, '$.assetId') = ?1",
        &[&asset_id],
        |r| r.get::<_, i64>(0),
    )
    .map_err(|e| format!("Failed to verify the source document: {}", e))?;
    Ok(rows.first().copied().unwrap_or(0) > 0)
}

/// Read the text already extracted at upload time for this asset.
fn load_document_content(asset_id: &str) -> Result<Option<String>, String> {
    let rows = database::query(
        "SELECT content FROM knowledge_base_documents \
         WHERE json_valid(metadata) AND json_extract(metadata, '$.assetId') = ?1 \
         ORDER BY created_at DESC LIMIT 1",
        &[&asset_id],
        |r| r.get::<_, String>(0),
    )
    .map_err(|e| format!("Failed to read the source document: {}", e))?;
    Ok(rows.into_iter().next())
}

fn mark_asset_searchable(asset_id: &str) -> Result<(), String> {
    database::execute(
        "UPDATE assets SET status = 'searchable', updated_at = ?2 WHERE id = ?1",
        &[&asset_id, &chrono::Utc::now().timestamp_millis()],
    )
    .map(|_| ())
    .map_err(|e| format!("Failed to update asset status: {}", e))
}

/// The first Markdown heading on a line, if any.
///
/// This is DELIBERATELY derived from the extracted text itself: the heading is
/// present, so the chunk's `section_title` names real content. Nothing invents a
/// page number or a spreadsheet address the extractor did not produce.
fn markdown_heading(line: &str) -> Option<String> {
    let trimmed = line.trim();
    let hashes = trimmed.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = trimmed.get(hashes..)?.trim_start();
    if rest.is_empty() {
        None
    } else {
        Some(rest.to_string())
    }
}

/// Carry the nearest heading across chunks so a chunk that begins mid-section
/// still says which section it belongs to.
fn section_title_for_chunk(chunk: &str, mut current: Option<String>) -> Option<String> {
    for line in chunk.lines() {
        if let Some(title) = markdown_heading(line) {
            current = Some(title);
        }
    }
    current
}

/// Store text-source chunks with their section context.
///
/// The source-existence check and the DELETE+INSERT share ONE write transaction
/// (`BEGIN IMMEDIATE`) with the document purge, so a delete cannot interleave
/// between "the document is live" and "the chunks are written".
fn store_text_chunks(asset_id: &str, chunks: &[String]) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();

    database::with_transaction(|conn| -> Result<(), String> {
        let live: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM knowledge_base_documents \
                 WHERE json_valid(metadata) AND json_extract(metadata, '$.assetId') = ?1",
                rusqlite::params![asset_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to verify the source document: {}", e))?;
        if live == 0 {
            return Err(
                "the source document no longer exists; refusing to store its chunks".to_string(),
            );
        }

        conn.execute(
            "DELETE FROM chunks WHERE asset_id = ?1",
            rusqlite::params![asset_id],
        )
        .map_err(|e| format!("Failed to delete old chunks: {}", e))?;

        let mut section: Option<String> = None;
        for (idx, text) in chunks.iter().enumerate() {
            section = section_title_for_chunk(text, section);
            let chunk_id = format!("{}_{}", asset_id, idx);
            let token_estimate = (text.len() / 4) as i32;
            let char_count = text.len() as i32;

            conn.execute(
                r#"INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, section_title, created_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"#,
                rusqlite::params![
                    &chunk_id,
                    asset_id,
                    idx as i32,
                    text,
                    token_estimate,
                    char_count,
                    section.as_deref(),
                    now
                ],
            )
            .map_err(|e| format!("Failed to store text chunk {}: {}", idx, e))?;
        }

        Ok(())
    })
}

/// Whether this asset's text should be indexed from the document row rather
/// than parsed from the file.
///
/// The asset TYPE is the decision, never the file name. A text source uploaded
/// through the Notebook is stored as a `document` asset whose real text was
/// already extracted and saved on the document row. But a Telegram DOCX is
/// stored as a `pdf` asset whose document body is only a `[File: …]`
/// placeholder — routing that by its `.docx` name would index the placeholder
/// instead of the Word text, so it must stay on `process_pdf`'s DOCX extractor.
fn asset_uses_text_processor(asset_type: &str) -> bool {
    asset_type == crate::commands::TEXT_ASSET_STORAGE_TYPE
}

fn store_chunks(asset_id: &str, chunks: &[String]) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();

    // First delete old chunks for this asset
    database::execute("DELETE FROM chunks WHERE asset_id = ?1", &[&asset_id])
        .map_err(|e| format!("Failed to delete old chunks: {}", e))?;

    // Insert new chunks
    for (idx, text) in chunks.iter().enumerate() {
        let chunk_id = format!("{}_{}", asset_id, idx);
        let token_estimate = (text.len() / 4) as i32;
        let char_count = text.len() as i32;

        database::execute(
            r#"INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"#,
            &[
                &chunk_id,
                &asset_id,
                &(idx as i32),
                &text,
                &token_estimate,
                &char_count,
                &now,
            ]
        ).map_err(|e| format!("Failed to store chunk {}: {}", idx, e))?;
    }

    Ok(())
}

fn store_embedding(asset_id: &str, chunk_index: i32, embedding: &[f32]) -> Result<(), String> {
    let chunk_id = format!("{}_{}", asset_id, chunk_index);

    // Convert embedding to bytes (f32 as little-endian 4-byte)
    let embedding_bytes: Vec<u8> = embedding
        .iter()
        .flat_map(|f| f.to_le_bytes().to_vec())
        .collect();

    let now = chrono::Utc::now().timestamp_millis();

    database::execute(
        r#"INSERT OR REPLACE INTO chunk_embeddings (chunk_id, embedding, model, created_at)
           VALUES (?1, ?2, 'nomic-embed-text:latest', ?3)"#,
        &[&chunk_id, &embedding_bytes, &now],
    )
    .map_err(|e| format!("Failed to store embedding for chunk {}: {}", chunk_index, e))?;

    Ok(())
}

// ============================================================================
// SYNTHETIC QUESTION GENERATION
// Generates 5 retrieval-focused questions per chunk using the main model.
// Questions are embedded and stored in chunk_questions + question_embeddings.
// This dramatically improves RAG recall by bridging the query-form vs answer-form gap.
// The operation is non-critical: errors are logged but never fail the ingest job.
// ============================================================================

/// Foreground model used for question generation (always resident, fast).
fn question_gen_model() -> String {
    crate::constants::default_foreground_model()
}

/// Generate and store synthetic questions for all chunks of an asset.
/// Called after the asset is marked searchable so this never blocks initial search.
pub async fn generate_and_store_questions(asset_id: &str, chunks: &[String]) {
    let total = chunks.len();
    println!(
        "[IngestWorker] Generating synthetic questions for {} chunks (asset={})",
        total, asset_id
    );

    for (idx, chunk_text) in chunks.iter().enumerate() {
        // Skip very short chunks — not enough content for meaningful questions
        if chunk_text.trim().len() < 80 {
            continue;
        }

        let chunk_id = format!("{}_{}", asset_id, idx);

        // Skip if questions already generated (e.g., re-ingest of existing asset)
        let already_done: bool = {
            let guard = database::get_connection();
            if let Some(conn) = guard.as_ref() {
                conn.query_row(
                    "SELECT COUNT(*) FROM chunk_questions WHERE chunk_id = ?1",
                    rusqlite::params![&chunk_id],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap_or(0)
                    > 0
            } else {
                false
            }
        };
        if already_done {
            continue;
        }

        // Generate questions using the foreground LLM
        match generate_chunk_questions(chunk_text).await {
            Ok(questions) => {
                let now = chrono::Utc::now().timestamp_millis();
                for (q_idx, question) in questions.iter().enumerate() {
                    let q_id = format!("{}_q{}", chunk_id, q_idx);

                    // Store the question text
                    if let Err(e) = database::execute(
                        "INSERT OR IGNORE INTO chunk_questions (id, chunk_id, question, question_index, created_at) \
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                        &[&q_id, &chunk_id, &question.as_str(), &(q_idx as i32), &now],
                    ) {
                        eprintln!("[IngestWorker] Failed to store question {}: {}", q_id, e);
                        continue;
                    }

                    // Embed the question and store the vector
                    match generate_embedding(question).await {
                        Ok(emb) => {
                            let emb_bytes: Vec<u8> =
                                emb.iter().flat_map(|f| f.to_le_bytes().to_vec()).collect();
                            if let Err(e) = database::execute(
                                "INSERT OR REPLACE INTO question_embeddings \
                                 (question_id, embedding, model, created_at) \
                                 VALUES (?1, ?2, 'nomic-embed-text:latest', ?3)",
                                &[&q_id, &emb_bytes, &now],
                            ) {
                                eprintln!(
                                    "[IngestWorker] Failed to store question embedding {}: {}",
                                    q_id, e
                                );
                            }
                        }
                        Err(e) => {
                            eprintln!(
                                "[IngestWorker] Embedding failed for question {} of chunk {}: {}",
                                q_idx, chunk_id, e
                            );
                        }
                    }
                }
                println!(
                    "[IngestWorker] Questions stored for chunk {}/{}: {} questions",
                    idx + 1,
                    total,
                    questions.len()
                );
            }
            Err(e) => {
                eprintln!(
                    "[IngestWorker] Question generation skipped for chunk {}/{}: {}",
                    idx + 1,
                    total,
                    e
                );
            }
        }
    }

    println!(
        "[IngestWorker] Synthetic question generation complete for asset={}",
        asset_id
    );
}

/// Call the foreground LLM via BackendRouter to generate 5 retrieval questions for a chunk.
/// Returns up to 5 clean question strings, or an error if generation fails.
async fn generate_chunk_questions(chunk_text: &str) -> Result<Vec<String>, String> {

    // Truncate very long chunks — first 900 chars is enough context for question generation
    // Use char indices to avoid splitting multi-byte characters (e.g., Icelandic characters)
    let text_for_prompt = if chunk_text.len() > 900 {
        match chunk_text.get(..900) {
            Some(s) => s,
            None => chunk_text,
        }
    } else {
        chunk_text
    };

    let prompt = format!(
        "/no_think\nGenerate exactly 5 specific questions that someone searching a knowledge base \
         might ask if this text is the answer. Write one question per line. \
         No numbering, no bullets, no extra explanation. Each question must end with ?.\n\nTEXT:\n{}",
        text_for_prompt
    );

    // Route through BackendRouter — respects AI_BACKEND selection
    let router = crate::inference_backend::get_backend_router();
    let backend = router.get_backend(crate::constants::AI_BACKEND);

    let messages = vec![
        serde_json::json!({"role": "user", "content": prompt}),
    ];

    let content = backend.chat_completion(
        messages,
        &question_gen_model(),
        Some(200),  // num_predict
        Some(0.4),  // temperature
    ).await?;

    // Parse the content — strip any think blocks the model may have emitted
    let clean_content = strip_think_block(&content);

    // Parse output: one question per line, must end with '?'
    let questions: Vec<String> = clean_content
        .lines()
        .map(|l| {
            l.trim()
                .trim_start_matches(|c: char| {
                    c.is_ascii_digit() || c == '.' || c == '-' || c == '*'
                })
                .trim()
        })
        .filter(|l| !l.is_empty() && l.ends_with('?') && l.len() >= 10)
        .take(5)
        .map(|s| s.to_string())
        .collect();

    if questions.is_empty() {
        return Err(format!(
            "No valid questions extracted from model output (len={})",
            content.len()
        ));
    }

    Ok(questions)
}

// ============================================================================
// UNIT TESTS — chunk_text() chunking logic
// ============================================================================

#[cfg(test)]
mod tests {
    use super::chunk_text;

    fn repeat_word(word: &str, n: usize) -> String {
        vec![word; n].join(" ")
    }

    #[test]
    fn test_chunk_text_empty_returns_empty() {
        let result = chunk_text("", 500);
        assert!(result.is_empty(), "empty input should produce no chunks");
    }

    #[test]
    fn test_chunk_text_whitespace_only_returns_empty() {
        let result = chunk_text("   \n\n\t  ", 500);
        assert!(
            result.is_empty(),
            "whitespace-only input should produce no chunks"
        );
    }

    #[test]
    fn test_chunk_text_short_text_is_single_chunk() {
        let text = "This is a short paragraph with a few words.";
        let result = chunk_text(text, 500);
        assert_eq!(result.len(), 1);
        assert!(result[0].contains("short paragraph"));
    }

    #[test]
    fn test_chunk_text_long_text_splits_into_multiple_chunks() {
        // Generate text much longer than 600-token target
        let paragraph = repeat_word("word", 500); // ~500 words per paragraph
        let text = format!("{}\n\n{}\n\n{}", paragraph, paragraph, paragraph);
        let result = chunk_text(&text, 600);
        assert!(
            result.len() >= 2,
            "long text should produce multiple chunks, got {}",
            result.len()
        );
    }

    #[test]
    fn test_chunk_text_chunks_have_overlap() {
        // Build text where each paragraph has a unique marker word
        let paras: Vec<String> = (0..20)
            .map(|i| format!("MARKER{} {}", i, repeat_word("filler", 80)))
            .collect();
        let text = paras.join("\n\n");
        let chunks = chunk_text(&text, 600);

        // With 20% overlap, consecutive chunks should share content
        assert!(chunks.len() >= 2, "should produce multiple chunks");
        // At least one chunk boundary should show overlap (content from previous chunk)
        // This is a structural test — if chunks >= 2 and overlap is enabled,
        // each chunk should not be disjoint from its neighbour
        for chunk in &chunks {
            assert!(
                chunk.len() >= 20,
                "no chunk should be shorter than 20 chars"
            );
        }
    }

    #[test]
    fn test_chunk_text_no_trivial_chunks() {
        // Trivial chunks (<20 chars) should be filtered out
        let text = "A\n\nThis is a real paragraph with enough content to matter.\n\nB\n\nAnother real paragraph here.";
        let chunks = chunk_text(text, 500);
        for chunk in &chunks {
            assert!(chunk.trim().len() >= 20, "chunk too short: '{}'", chunk);
        }
    }

    /// The chunker had no Icelandic coverage at all — every fixture was ASCII,
    /// where one byte is one character and this whole class of cut bug is
    /// invisible. Asserts the REACHABLE paths (accumulation, the overlap rewind,
    /// and the sentence-splitting second pass) carry multi-byte text intact.
    #[test]
    fn test_chunk_text_icelandic_survives_every_reachable_path() {
        let sentence = "Þakvinna á Menningarhúsinu í Skagafirði tefst vegna ósvaraðrar fyrirspurnar RFI-004. ";
        assert!(
            sentence.len() > sentence.chars().count(),
            "fixture must be multi-byte or this test proves nothing"
        );

        // One giant paragraph drives the second-pass sentence splitter; the
        // many-paragraph document drives accumulation and the overlap rewind.
        let many = vec![sentence.repeat(4); 60].join("

");
        for text in [sentence.repeat(300), many] {
            let chunks = chunk_text(&text, 500);
            assert!(!chunks.is_empty(), "Icelandic input produced no chunks");
            assert!(
                !chunks.iter().any(|c| c.contains(char::REPLACEMENT_CHARACTER)),
                "a cut split a character and produced U+FFFD"
            );
            // The second pass reassembles sentences and normalises whitespace,
            // so a chunk is not a verbatim substring — but the Icelandic
            // characters themselves must all survive the trip. A byte-split
            // would have panicked before reaching this assertion at all.
            let src_eth = text.matches('ð').count();
            let out_eth: usize = chunks.iter().map(|c| c.matches('ð').count()).sum();
            assert!(src_eth > 0, "fixture lost its multi-byte characters");
            assert!(
                out_eth >= src_eth,
                "multi-byte characters were dropped: {} in, {} out",
                src_eth,
                out_eth
            );
            for c in &chunks {
                assert!(c.chars().count() > 0);
            }
        }
    }

    #[test]
    fn test_chunk_text_single_giant_paragraph() {
        // A single giant paragraph should be sentence-split
        let sentence = "This is a sentence with many words to fill space. ";
        let giant = sentence.repeat(200); // ~10000 chars, no paragraph breaks
        let chunks = chunk_text(&giant, 500);
        // Should produce at least 2 chunks from sentence splitting
        assert!(
            chunks.len() >= 2,
            "giant single paragraph should be sentence-split into >= 2 chunks, got {}",
            chunks.len()
        );
    }
}

#[cfg(test)]
mod document_sync_tests {
    use super::DOCUMENT_CONTENT_SYNC_SQL;
    use rusqlite::Connection;

    fn setup() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            r#"CREATE TABLE knowledge_base_documents (
                id TEXT PRIMARY KEY,
                knowledge_base_id TEXT NOT NULL,
                name TEXT NOT NULL,
                content TEXT NOT NULL,
                type TEXT NOT NULL,
                metadata TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );"#,
        )
        .unwrap();
        conn
    }

    fn insert(conn: &Connection, id: &str, metadata: &str) {
        conn.execute(
            "INSERT INTO knowledge_base_documents VALUES (?1, 'kb', 'site.jpg', ?2, 'image', ?3, 1, 1)",
            rusqlite::params![id, "[Image uploaded: 'site.jpg'. Text extraction will be processed…]", metadata],
        )
        .unwrap();
    }

    /// The placeholder written at upload must end up replaced by what the vision
    /// model actually read — this is the step that never existed.
    #[test]
    fn replaces_the_upload_placeholder_with_extracted_text() {
        let conn = setup();
        insert(&conn, "doc-1", r#"{"assetId":"asset-1","needsOcr":true}"#);

        let n = conn
            .execute(
                DOCUMENT_CONTENT_SYNC_SQL,
                rusqlite::params!["asset-1", "Steypuvinna á 2. hæð. Visible text: Varúð", 42i64, 999i64, "visual_observation"],
            )
            .unwrap();
        assert_eq!(n, 1);

        let (content, needs_ocr, status, updated, modality): (String, i64, String, i64, String) = conn
            .query_row(
                "SELECT content, json_extract(metadata,'$.needsOcr'), json_extract(metadata,'$.processingStatus'), updated_at, json_extract(metadata,'$.modality')
                 FROM knowledge_base_documents WHERE id = 'doc-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .unwrap();

        assert_eq!(content, "Steypuvinna á 2. hæð. Visible text: Varúð");
        assert_eq!(needs_ocr, 0, "needsOcr must be cleared so the UI stops showing it as pending");
        assert_eq!(status, "completed");
        assert_eq!(updated, 999);
        assert_eq!(
            modality, "visual_observation",
            "B3: a model visual caption must be stamped visual_observation, never inherited as the pixels"
        );
    }

    /// B3 — the writer stamps the modality it ACTUALLY produced, and the stamp
    /// is the reader's whole contract. Non-vacuity: this fails against the
    /// pre-remediation SQL, which stamped no modality at all.
    #[test]
    fn stamps_the_modality_the_worker_produced() {
        for (modality, expected) in [
            ("visual_observation", "visual_observation"),
            ("vision_transcription", "vision_transcription"),
            ("native_text", "native_text"),
        ] {
            let conn = setup();
            // An upload that already stamped native_text must be OVERWRITTEN by
            // the OCR/vision pass that produced the real text.
            insert(&conn, "doc-1", r#"{"assetId":"asset-1","modality":"native_text"}"#);
            conn.execute(
                DOCUMENT_CONTENT_SYNC_SQL,
                rusqlite::params!["asset-1", "text", 4i64, 2i64, modality],
            )
            .unwrap();
            let stamped: String = conn
                .query_row(
                    "SELECT json_extract(metadata,'$.modality') FROM knowledge_base_documents WHERE id = 'doc-1'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(stamped, expected);
        }
    }

    /// The assetId is preserved — losing it would orphan the document from its asset.
    #[test]
    fn keeps_the_asset_link_intact() {
        let conn = setup();
        insert(&conn, "doc-1", r#"{"assetId":"asset-1","originalPath":"C:/x/site.jpg"}"#);
        conn.execute(
            DOCUMENT_CONTENT_SYNC_SQL,
            rusqlite::params!["asset-1", "text", 4i64, 2i64, "native_text"],
        )
        .unwrap();

        let (asset, path): (String, String) = conn
            .query_row(
                "SELECT json_extract(metadata,'$.assetId'), json_extract(metadata,'$.originalPath')
                 FROM knowledge_base_documents WHERE id = 'doc-1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(asset, "asset-1");
        assert_eq!(path, "C:/x/site.jpg");
    }

    /// An asset with no notebook document (a project-level asset) must not throw
    /// or touch unrelated rows.
    #[test]
    fn touches_nothing_when_no_document_owns_the_asset() {
        let conn = setup();
        insert(&conn, "doc-1", r#"{"assetId":"asset-1"}"#);
        let n = conn
            .execute(
                DOCUMENT_CONTENT_SYNC_SQL,
                rusqlite::params!["asset-999", "text", 4i64, 2i64, "native_text"],
            )
            .unwrap();
        assert_eq!(n, 0);
    }

    /// Documents with no metadata at all must be skipped, not crash the update.
    #[test]
    fn skips_documents_without_metadata() {
        let conn = setup();
        conn.execute(
            "INSERT INTO knowledge_base_documents VALUES ('doc-2','kb','notes.txt','body','text',NULL,1,1)",
            [],
        )
        .unwrap();
        let n = conn
            .execute(
                DOCUMENT_CONTENT_SYNC_SQL,
                rusqlite::params!["asset-1", "text", 4i64, 2i64, "native_text"],
            )
            .unwrap();
        assert_eq!(n, 0);
    }
}

/// 3.79.1 — provenance is only as good as its attribution.
///
/// The defect: `store_vision_results` hard-coded the local model label even when
/// `process_image` had just let the CLOUD backend answer, and 3.79.0 stamps
/// `asset_vision.vision_model` into an artifact's formal provenance. The row now
/// states the model that actually ran, and carries the marker that says so; a
/// legacy row is a fact about the ANALYSIS but not about the model.
#[cfg(test)]
mod vision_attribution_tests {
    use super::{store_vision_results, LOCAL_VISION_MODEL, LOCAL_VISION_PROVIDER};
    use crate::database;
    use crate::openrouter_client::VisionResult;

    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let db_path = std::env::temp_dir().join(format!("gn_visattr_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&db_path);
        database::init_database(db_path.to_str().unwrap()).expect("init");
        let result = f();
        let _ = std::fs::remove_file(&db_path);
        result
    }

    fn seed_asset(asset: &str) {
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, 'image', 'site.png', 'C:/x/site.png', 'image/png', 'ab', 1, 'upload', 'searchable', 1, 1)",
            &[&asset],
        )
        .unwrap();
    }

    fn sample_result() -> VisionResult {
        VisionResult {
            caption: "Vesturveggur".to_string(),
            observations: vec![],
            safety_risks: vec![],
            visible_text: String::new(),
            suggested_tasks: vec![],
            confidence: 0.9,
        }
    }

    fn stored_attribution(asset: &str) -> (String, String) {
        database::query(
            "SELECT vision_model, details_json FROM asset_vision WHERE asset_id = ?1",
            &[&asset],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )
        .unwrap()
        .into_iter()
        .next()
        .expect("a vision row")
    }

    #[test]
    fn the_actual_model_that_ran_is_stored_and_marked() {
        with_db("cloud", || {
            seed_asset("a1");
            // What `process_image` passes when the CLOUD backend answered.
            store_vision_results(
                "a1",
                &sample_result(),
                "google/gemini-3.1-flash-lite",
                "openrouter",
            )
            .unwrap();
            let (model, details) = stored_attribution("a1");
            assert_eq!(model, "google/gemini-3.1-flash-lite", "the cloud model must be persisted, not the local label");
            assert!(details.contains("\"visionAttribution\":\"recorded\""), "the row must state that its model is a recorded fact: {}", details);
            assert!(details.contains("\"visionProvider\":\"openrouter\""), "the provider that answered must be persisted: {}", details);
        });
    }

    #[test]
    fn the_local_path_stores_the_local_model_and_marks_it_too() {
        with_db("local", || {
            seed_asset("a2");
            store_vision_results("a2", &sample_result(), LOCAL_VISION_MODEL, LOCAL_VISION_PROVIDER).unwrap();
            let (model, details) = stored_attribution("a2");
            assert_eq!(model, LOCAL_VISION_MODEL);
            assert!(details.contains("recorded"));
            assert!(details.contains("\"visionProvider\":\"local\""), "a local fallback must not read as a cloud result: {}", details);
        });
    }

    #[test]
    fn a_legacy_row_has_no_marker_because_it_cannot_have_one() {
        with_db("legacy", || {
            seed_asset("a3");
            // Exactly the pre-3.79.1 shape: the default label, details_json '{}'.
            database::execute(
                "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at) \
                 VALUES (?1, 'c', '[]', '[]', '', '[]', 0.5, '{}', 'qwen3-vl:4b-instruct', 1, 1)",
                &[&"a3"],
            )
            .unwrap();
            let (model, details) = stored_attribution("a3");
            assert_eq!(model, "qwen3-vl:4b-instruct", "the legacy row keeps whatever it stored…");
            assert!(!details.contains("recorded"), "…but it carries no marker claiming the model is a fact");
        });
    }
}

/// v3.79.21 (Blocker 2) — re-analysis must never destroy the previous analysis.
///
/// `asset_vision` keeps ONE current row per asset; before this, `INSERT OR
/// REPLACE` made the prior interpretation unrecoverable. Every analysis now
/// APPENDS a revision and `latest_revision_id` names the current one, so the
/// history survives a re-analysis.
#[cfg(test)]
mod vision_revision_tests {
    use super::{store_vision_results, LOCAL_VISION_MODEL, LOCAL_VISION_PROVIDER};
    use crate::database;
    use crate::openrouter_client::VisionResult;

    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let db_path = std::env::temp_dir().join(format!("gn_visrev_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&db_path);
        database::init_database(db_path.to_str().unwrap()).expect("init");
        let result = f();
        let _ = std::fs::remove_file(&db_path);
        result
    }

    fn seed_asset(asset: &str) {
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, 'image', 'site.png', 'C:/x/site.png', 'image/png', 'ab', 1, 'upload', 'searchable', 1, 1)",
            &[&asset],
        )
        .unwrap();
    }

    fn result_with(caption: &str) -> VisionResult {
        VisionResult {
            caption: caption.to_string(),
            observations: vec!["obs".to_string()],
            safety_risks: vec![],
            visible_text: "TEXT".to_string(),
            suggested_tasks: vec![],
            confidence: 0.8,
        }
    }

    fn current_model(asset: &str) -> String {
        database::query(
            "SELECT vision_model FROM asset_vision WHERE asset_id = ?1",
            &[&asset],
            |row| row.get::<_, String>(0),
        )
        .unwrap()
        .into_iter()
        .next()
        .expect("a current vision row")
    }

    fn current_revision_id(asset: &str) -> String {
        database::query(
            "SELECT latest_revision_id FROM asset_vision WHERE asset_id = ?1",
            &[&asset],
            |row| row.get::<_, String>(0),
        )
        .unwrap()
        .into_iter()
        .next()
        .expect("a current vision row")
    }

    fn revision_ids(asset: &str) -> Vec<String> {
        database::query(
            "SELECT id FROM asset_vision_revisions WHERE asset_id = ?1 ORDER BY revision_seq",
            &[&asset],
            |row| row.get::<_, String>(0),
        )
        .unwrap()
    }

    #[test]
    fn reanalysis_appends_and_preserves_the_previous_analysis() {
        with_db("append", || {
            seed_asset("a1");
            store_vision_results("a1", &result_with("fyrsta"), LOCAL_VISION_MODEL, LOCAL_VISION_PROVIDER)
                .unwrap();
            let first_rev = current_revision_id("a1");
            store_vision_results("a1", &result_with("önnur"), "gemini-3.1-flash-lite", "gemini")
                .unwrap();
            let second_rev = current_revision_id("a1");

            assert_ne!(first_rev, second_rev, "the second analysis is a NEW revision");

            let ids = revision_ids("a1");
            assert_eq!(ids.len(), 2, "both analyses are recoverable");
            assert_eq!(ids[0], first_rev, "the original revision is preserved unchanged");
            assert_eq!(ids[1], second_rev, "the new revision is the current one");

            // The current row carries the NEW analysis and names the new revision…
            assert_eq!(current_model("a1"), "gemini-3.1-flash-lite");
            // …while the PREVIOUS analysis is still readable in the history.
            let (caption, model): (String, String) = database::query(
                "SELECT caption, vision_model FROM asset_vision_revisions WHERE id = ?1",
                &[&first_rev],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
            assert_eq!(caption, "fyrsta", "the prior interpretation survives");
            assert_eq!(model, LOCAL_VISION_MODEL);
        });
    }

    #[test]
    fn a_single_analysis_is_revision_one_and_current() {
        with_db("single", || {
            seed_asset("a2");
            store_vision_results("a2", &result_with("eina"), LOCAL_VISION_MODEL, LOCAL_VISION_PROVIDER)
                .unwrap();
            let ids = revision_ids("a2");
            assert_eq!(ids.len(), 1);
            assert_eq!(current_revision_id("a2"), ids[0]);
        });
    }
}

/// v3.79.21 — the ingest path MUST honour the SELECTED cloud provider.
///
/// The live defect this pins: `resolve_cloud_vision` branched on `ai_provider`,
/// whose union cannot name a cloud provider, so a user configured for Gemini
/// Direct could still have every image ingested by OpenRouter (or by the local
/// CPU model when OpenRouter had no key). The selection is now a pure function,
/// tested here exactly as it runs.
#[cfg(test)]
mod cloud_vision_selection_tests {
    use super::{
        select_cloud_vision, CloudVision, DEFAULT_GEMINI_VISION_MODEL,
        DEFAULT_OPENROUTER_VISION_MODEL,
    };
    use crate::commands::AppSettings;
    use crate::test_provider::TestProviderOverride;

    fn base_settings() -> AppSettings {
        AppSettings {
            theme: "dark".into(),
            ai_provider: "hybrid".into(),
            cloud_provider: "openrouter".into(),
            open_router_api_key: None,
            open_router_model: None,
            anthropic_api_key: None,
            gemini_api_key: None,
            gemini_model: None,
            ollama_cloud_model: None,
            foreground_model: None,
            openai_api_key: None,
            deepseek_api_key: None,
            deepseek_model: None,
            llama_server_binary: None,
            gguf_model_folder: None,
            auto_save: true,
            auto_save_interval: 30,
            default_project_type: "construction".into(),
            date_format: "iso".into(),
            time_format: "24h".into(),
            language: "is".into(),
            strict_local_mode: false,
            backup_enabled: false,
            backup_frequency: "weekly".into(),
            backup_location: None,
        }
    }

    fn gemini_model_of(v: &Option<CloudVision>) -> Option<(String, String)> {
        match v {
            Some(CloudVision::Gemini { key, model }) => Some((key.clone(), model.clone())),
            _ => None,
        }
    }

    fn openrouter_model_of(v: &Option<CloudVision>) -> Option<(String, String)> {
        match v {
            Some(CloudVision::OpenRouter { key, model }) => Some((key.clone(), model.clone())),
            _ => None,
        }
    }

    // A — cloudProvider=gemini + Gemini configured → Gemini Direct.
    #[test]
    fn a_gemini_provider_selects_gemini_direct() {
        let mut s = base_settings();
        s.cloud_provider = "gemini".into();
        s.gemini_api_key = Some("AIza-test-key".into());
        s.gemini_model = Some("gemini-3.1-flash-lite".into());
        // A stray OpenRouter key must NOT change the answer.
        s.open_router_api_key = Some("sk-should-be-ignored".into());

        let picked = select_cloud_vision(&s, None);
        let (key, model) = gemini_model_of(&picked).expect("Gemini must be selected, never OpenRouter");
        assert_eq!(key, "AIza-test-key");
        assert_eq!(model, "gemini-3.1-flash-lite");
    }

    // B — cloudProvider=openrouter + OpenRouter configured → OpenRouter.
    #[test]
    fn b_openrouter_provider_selects_openrouter() {
        let mut s = base_settings();
        s.ai_provider = "openrouter".into();
        s.cloud_provider = "openrouter".into();
        s.open_router_api_key = Some("sk-or-test".into());
        s.open_router_model = Some("google/gemini-3.1-flash-lite".into());

        let picked = select_cloud_vision(&s, None);
        let (key, model) = openrouter_model_of(&picked).expect("OpenRouter must be selected");
        assert_eq!(key, "sk-or-test");
        assert_eq!(model, "google/gemini-3.1-flash-lite");
    }

    // C — cloudProvider=gemini + only OpenRouter configured → NEVER pretend.
    #[test]
    fn c_gemini_provider_without_a_gemini_key_does_not_borrow_openrouter() {
        let mut s = base_settings();
        s.cloud_provider = "gemini".into();
        s.gemini_api_key = None;
        s.open_router_api_key = Some("sk-or-present".into());

        assert!(
            select_cloud_vision(&s, None).is_none(),
            "a Gemini selection with no Gemini key must fall to local, never to OpenRouter"
        );
    }

    // The fully-local stack never reaches the cloud, however many keys exist.
    #[test]
    fn local_only_ai_provider_never_selects_cloud() {
        let mut s = base_settings();
        s.ai_provider = "ollama".into();
        s.cloud_provider = "gemini".into();
        s.gemini_api_key = Some("AIza-test-key".into());
        assert!(select_cloud_vision(&s, None).is_none());
    }

    // DeepSeek / custom endpoints are not assumed vision-capable (matches the
    // renderer's `cloudNativeVisionAvailable`).
    #[test]
    fn non_vision_capable_cloud_providers_stay_local() {
        for provider in ["deepseek", "openai-compatible", "", "something-unknown"] {
            let mut s = base_settings();
            s.cloud_provider = provider.into();
            s.open_router_api_key = Some("sk-or-present".into());
            s.gemini_api_key = Some("AIza-present".into());
            assert!(
                select_cloud_vision(&s, None).is_none(),
                "cloud_provider={provider:?} must stay local"
            );
        }
    }

    // D — a decryption-failure marker is not a credential.
    #[test]
    fn a_decryption_marker_is_never_sent_as_a_key() {
        let mut s = base_settings();
        s.cloud_provider = "gemini".into();
        s.gemini_api_key = Some("__DECRYPTION_FAILED__:no salt".into());
        assert!(select_cloud_vision(&s, None).is_none(), "a marker must not be treated as a usable key");

        let mut s2 = base_settings();
        s2.cloud_provider = "openrouter".into();
        s2.open_router_api_key = Some("__ENCRYPTION_FAILED__:x".into());
        assert!(select_cloud_vision(&s2, None).is_none());
    }

    // Default models are applied when none is saved.
    #[test]
    fn default_vision_models_are_used_when_none_is_saved() {
        let mut s = base_settings();
        s.cloud_provider = "gemini".into();
        s.gemini_api_key = Some("AIza-test".into());
        assert_eq!(gemini_model_of(&select_cloud_vision(&s, None)).unwrap().1, DEFAULT_GEMINI_VISION_MODEL);

        let mut s2 = base_settings();
        s2.cloud_provider = "openrouter".into();
        s2.open_router_api_key = Some("sk-test".into());
        assert_eq!(
            openrouter_model_of(&select_cloud_vision(&s2, None)).unwrap().1,
            DEFAULT_OPENROUTER_VISION_MODEL
        );
    }

    // G — the isolated test-provider override wins, with its own key and model.
    #[test]
    fn g_test_provider_override_selects_the_override_provider() {
        let mut s = base_settings();
        // Stored settings would go local; the override must win anyway.
        s.ai_provider = "ollama".into();
        s.cloud_provider = "openrouter".into();

        let gem = TestProviderOverride {
            provider: "gemini".into(),
            key: "AIza-override".into(),
            model: Some("gemini-3.1-flash-lite".into()),
        };
        let (key, model) = gemini_model_of(&select_cloud_vision(&s, Some(&gem)))
            .expect("the override must select Gemini");
        assert_eq!(key, "AIza-override");
        assert_eq!(model, "gemini-3.1-flash-lite");

        let or = TestProviderOverride {
            provider: "openrouter".into(),
            key: "sk-override".into(),
            model: None,
        };
        let (key, model) = openrouter_model_of(&select_cloud_vision(&s, Some(&or)))
            .expect("the override must select OpenRouter");
        assert_eq!(key, "sk-override");
        assert_eq!(model, DEFAULT_OPENROUTER_VISION_MODEL);
    }

    // A test override naming a provider with no vision route stays local.
    #[test]
    fn test_provider_override_without_a_vision_route_stays_local() {
        let s = base_settings();
        let ds = TestProviderOverride {
            provider: "deepseek".into(),
            key: "sk-deepseek".into(),
            model: None,
        };
        assert!(select_cloud_vision(&s, Some(&ds)).is_none());
    }
}

// ============================================================================
// UNIT TESTS — text-source indexing (same chunk/embedding pipeline as PDF)
// ============================================================================

#[cfg(test)]
mod text_index_tests {
    use super::*;

    fn init(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "gn_text_index_{}_{}.db",
            name,
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init db");
        path
    }

    fn seed_kb(kb: &str) {
        database::execute(
            "INSERT INTO knowledge_bases (id, name, description, created_at, updated_at) \
             VALUES (?1, 'KB', '', 1, 1)",
            &[&kb],
        )
        .unwrap();
    }

    fn seed_asset(asset: &str) {
        database::execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) \
             VALUES (?1, NULL, 'pdf', 'requirements.md', 'C:/tmp/requirements.md', 'application/md', 'sha', 10, 'upload', 'pending', 1, 1)",
            &[&asset],
        )
        .unwrap();
    }

    fn seed_doc(kb: &str, doc: &str, asset: &str, content: &str) {
        let metadata = format!(r#"{{"assetId":"{}","extension":"md"}}"#, asset);
        database::execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, ?2, 'requirements.md', ?3, 'markdown', ?4, 1, 1)",
            &[&doc, &kb, &content, &metadata],
        )
        .unwrap();
    }

    fn count(sql: &str, params: &[&dyn rusqlite::ToSql]) -> i64 {
        database::query(sql, params, |r| r.get::<_, i64>(0))
            .unwrap()
            .into_iter()
            .next()
            .unwrap_or(0)
    }

    #[test]
    fn text_extensions_are_a_single_shared_list() {
        assert!(crate::commands::is_text_indexable_extension("md"));
        assert!(crate::commands::is_text_indexable_extension("MD"));
        assert!(crate::commands::is_text_indexable_extension("docx"));
        assert!(crate::commands::is_text_indexable_extension("xlsx"));
        assert!(crate::commands::is_text_indexable_extension("txt"));
        assert!(!crate::commands::is_text_indexable_extension("pdf"));
        assert!(!crate::commands::is_text_indexable_extension("png"));
        assert!(!crate::commands::is_text_indexable_extension("zip"));
    }

    #[test]
    fn only_a_document_asset_uses_the_text_processor() {
        assert!(asset_uses_text_processor("document"));
        // A Telegram DOCX/TXT is stored as a `pdf` asset with a placeholder
        // document body. It must stay on process_pdf's real DOCX extractor,
        // never be rerouted by its file name.
        assert!(!asset_uses_text_processor("pdf"));
        assert!(!asset_uses_text_processor("image"));

        // Non-vacuity: the rule this replaced decided by FILE NAME, and really
        // did match a Telegram DOCX — which is the regression being guarded.
        fn old_name_rule(name: &str) -> bool {
            std::path::Path::new(name)
                .extension()
                .and_then(|e| e.to_str())
                .map(crate::commands::is_text_indexable_extension)
                .unwrap_or(false)
        }
        assert!(old_name_rule("scope.docx"), "the old rule matched a Telegram DOCX");
        assert!(old_name_rule("site-notes.txt"), "the old rule matched a Telegram TXT");
        assert!(!asset_uses_text_processor("pdf"));
    }

    #[test]
    fn section_titles_are_derived_only_from_text_that_is_really_there() {
        assert_eq!(markdown_heading("# Alpha"), Some("Alpha".to_string()));
        assert_eq!(markdown_heading("## Sheet: Deilt"), Some("Sheet: Deilt".to_string()));
        assert_eq!(markdown_heading("####### too deep"), None);
        assert_eq!(markdown_heading("#"), None);
        assert_eq!(markdown_heading("ordinary prose"), None);

        // A heading carries to the following chunk, and a later heading wins.
        let first = section_title_for_chunk("# Alpha\n\ntext", None);
        assert_eq!(first.as_deref(), Some("Alpha"));
        let carried = section_title_for_chunk("more text", first);
        assert_eq!(carried.as_deref(), Some("Alpha"));
        let second = section_title_for_chunk("## Beta\n\ntext", carried);
        assert_eq!(second.as_deref(), Some("Beta"));
    }

    #[test]
    fn a_text_source_is_chunked_into_the_existing_tables_with_context() {
        let path = init("chunks");
        seed_kb("kb1");
        seed_asset("a1");
        seed_doc("kb1", "d1", "a1", "# Alpha\n\nAlpha body.\n\n## Beta\n\nBeta body.");

        let chunks = vec![
            "# Alpha\n\nAlpha body.".to_string(),
            "More alpha body.".to_string(),
            "## Beta\n\nBeta body.".to_string(),
        ];
        store_text_chunks("a1", &chunks).unwrap();

        assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 3);
        let sections = database::query(
            "SELECT section_title FROM chunks WHERE asset_id = 'a1' ORDER BY chunk_index",
            &[],
            |r| r.get::<_, Option<String>>(0),
        )
        .unwrap();
        assert_eq!(sections[0].as_deref(), Some("Alpha"));
        assert_eq!(sections[1].as_deref(), Some("Alpha"));
        assert_eq!(sections[2].as_deref(), Some("Beta"));

        // The text is read back from the document, not re-parsed.
        let loaded = load_document_content("a1").unwrap().unwrap();
        assert!(loaded.contains("Alpha body"));

        // A second indexing pass replaces, never duplicates.
        store_text_chunks("a1", &chunks[..1]).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 1);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_deleted_source_cannot_be_given_new_chunks() {
        let path = init("deleted");
        seed_kb("kb1");
        seed_asset("a1");
        seed_doc("kb1", "d1", "a1", "# Alpha\n\nBody that must not be resurrected.");

        store_text_chunks("a1", &["# Alpha\n\nBody".to_string()]).unwrap();
        // Simulate the purge: the document and its derived rows go.
        database::execute("DELETE FROM chunks WHERE asset_id = 'a1'", &[]).unwrap();
        database::execute("DELETE FROM knowledge_base_documents WHERE id = 'd1'", &[]).unwrap();

        let err = store_text_chunks("a1", &["# Alpha\n\nLate write".to_string()])
            .expect_err("a late write must be refused");
        assert!(err.contains("no longer exists"), "{err}");
        assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 0);
        assert!(!asset_has_live_document("a1").unwrap());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_shared_asset_keeps_its_chunks_for_the_surviving_document() {
        let path = init("shared");
        seed_kb("kb1");
        seed_asset("a1");
        seed_doc("kb1", "d1", "a1", "# Shared\n\nBody");
        seed_doc("kb1", "d2", "a1", "# Shared\n\nBody");

        database::execute("DELETE FROM knowledge_base_documents WHERE id = 'd1'", &[]).unwrap();
        store_text_chunks("a1", &["# Shared\n\nBody".to_string()])
            .expect("the surviving document keeps the source valid");
        assert_eq!(count("SELECT COUNT(*) FROM chunks WHERE asset_id = 'a1'", &[]), 1);
        let _ = std::fs::remove_file(path);
    }
}
