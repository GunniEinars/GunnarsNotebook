// Tauri commands - IPC handlers ported from Electron
// Maps 1:1 with existing IpcChannels interface
#![allow(unused_imports)] // shared import block — some names are used only by domain submodules

use crate::database;
use chrono::{Datelike, Timelike};
use rusqlite::types::Null;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use tauri::{command, Manager};
use uuid::Uuid;

// ============================================================================
// Type Definitions (matching src/shared/types)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: String,
    #[serde(rename = "type")]
    pub project_type: String,
    pub status: String,
    #[serde(rename = "startDate")]
    pub start_date: Option<i64>,
    #[serde(rename = "endDate")]
    pub end_date: Option<i64>,
    pub budget: Option<f64>,
    pub color: String,
    pub icon: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
    pub metadata: Option<serde_json::Value>,
    #[serde(rename = "projectNr")]
    pub project_nr: String,
    /// Operational lifecycle — `active` | `frozen` | `closed`. Schema v38.
    ///
    /// This is the axis Atlas AUTHORITY is enforced on, and it is deliberately
    /// separate from `status` above: `status` is a descriptive milestone the
    /// user sets, `lifecycle` is an instruction about whether Atlas may manage
    /// the project at all. Stored as free text like every other status column in
    /// this schema, and normalised by the renderer's `projectLifecycle.ts`, so
    /// an unknown value degrades to `active` rather than to a guess.
    pub lifecycle: String,
    #[serde(rename = "lifecycleChangedAt")]
    pub lifecycle_changed_at: Option<i64>,
    #[serde(rename = "lifecycleChangedBy")]
    pub lifecycle_changed_by: String,
    #[serde(rename = "lifecycleNote")]
    pub lifecycle_note: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Task {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub assignee: Option<String>,
    #[serde(rename = "estimatedHours")]
    pub estimated_hours: Option<f64>,
    #[serde(rename = "actualHours")]
    pub actual_hours: Option<f64>,
    pub dependencies: Vec<String>,
    pub tags: Vec<String>,
    #[serde(rename = "dueDate")]
    pub due_date: Option<i64>,
    #[serde(rename = "startDate")]
    pub start_date: Option<i64>,
    #[serde(rename = "kanbanColumn")]
    pub kanban_column: String,
    #[serde(rename = "sortOrder")]
    pub sort_order: i32,
    #[serde(rename = "completedAt")]
    pub completed_at: Option<i64>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
    pub metadata: Option<serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct Note {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    pub title: String,
    pub content: String,
    #[serde(rename = "plainText")]
    pub plain_text: String,
    pub tags: Vec<String>,
    #[serde(rename = "linkedEntities")]
    pub linked_entities: Vec<serde_json::Value>,
    #[serde(rename = "isPinned")]
    pub is_pinned: bool,
    /// Arbitrary JSON metadata (used by transmittals, etc.)
    pub metadata: Option<serde_json::Value>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CalendarEvent {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "taskId")]
    pub task_id: Option<String>,
    pub title: String,
    pub description: String,
    #[serde(rename = "type")]
    pub event_type: String,
    #[serde(rename = "startDate")]
    pub start_date: i64,
    #[serde(rename = "endDate")]
    pub end_date: i64,
    #[serde(rename = "startTime")]
    pub start_time: i64,
    #[serde(rename = "endTime")]
    pub end_time: i64,
    #[serde(rename = "allDay")]
    pub all_day: bool,
    pub recurrence: Option<serde_json::Value>,
    pub attendees: Vec<String>,
    pub location: Option<String>,
    pub color: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
    /// The RAW provider identity this event was synced from (the Outlook
    /// EntryID). Provenance only: for a recurring occurrence this is the SERIES
    /// EntryID shared by every sibling, so it is never used as occurrence
    /// uniqueness. Never set by a normal chat-time create.
    #[serde(rename = "outlookEntryId")]
    pub outlook_entry_id: Option<String>,
    /// The VERIFIED occurrence identity (M2-B2). For a single appointment this is
    /// its EntryID; for a recurring occurrence it is the composite `occ:v1:…`
    /// key. The partial UNIQUE index `idx_events_project_occurrence` is the
    /// database authority for exactly one row per project per occurrence.
    #[serde(rename = "outlookOccurrenceKey")]
    pub outlook_occurrence_key: Option<String>,
}

impl CalendarEvent {
    fn expands_to(&self, start: i64, end: i64) -> Vec<CalendarEvent> {
        let mut occurrences = Vec::new();

        // If not recurring, check if it falls in range
        if self.recurrence.is_none() {
            if self.start_date >= start && self.start_date <= end {
                occurrences.push(self.clone());
            }
            return occurrences;
        }

        // Parse recurrence rule
        let rule = self.recurrence.as_ref().unwrap();
        let freq = rule.get("freq").and_then(|v| v.as_str()).unwrap_or("");
        let until = rule.get("until").and_then(|v| v.as_i64());

        let mut current_start = self.start_date;
        let original_duration = self.end_date - self.start_date;

        // Safety limit to prevent infinite loops
        let mut count = 0;
        let max_count = 730; // Max 2 years of daily events

        while current_start <= end && count < max_count {
            // Stop if past the "ends on" date
            if let Some(until_ms) = until {
                if current_start > until_ms {
                    break;
                }
            }
            if current_start >= start {
                let mut instance = self.clone();
                instance.id = format!("{}_{}", self.id, current_start); // Virtual ID
                instance.start_date = current_start;
                instance.end_date = current_start + original_duration;
                // Update time components if needed, though they are usually derived

                occurrences.push(instance);
            }

            // Advance time — use unwrap_or to avoid panics on invalid dates
            // (e.g. Jan 31 + 1 month = "Feb 31" doesn't exist, Feb 29 + 1 year in non-leap year)
            let Some(dt) = chrono::DateTime::from_timestamp_millis(current_start) else {
                break; // Corrupted timestamp — stop expansion
            };
            let naive_date = dt.naive_utc().date();
            let next_date = match freq {
                "daily" => dt + chrono::Duration::days(1),
                "weekly" => dt + chrono::Duration::weeks(1),
                "monthly" => {
                    let (next_year, next_month) = if naive_date.month() == 12 {
                        (naive_date.year() + 1, 1)
                    } else {
                        (naive_date.year(), naive_date.month() + 1)
                    };
                    // Try exact day first; if it doesn't exist (e.g. Feb 31), fall back
                    // to the last day of target month by using day 28 (safe for all months)
                    let safe_day = naive_date.day().min(28);
                    match chrono::NaiveDate::from_ymd_opt(next_year, next_month, safe_day) {
                        Some(d) => {
                            if let Some(ndt) = d.and_hms_opt(dt.hour(), dt.minute(), dt.second()) {
                                chrono::DateTime::from_naive_utc_and_offset(ndt, chrono::Utc)
                            } else {
                                dt + chrono::Duration::days(30)
                            }
                        }
                        None => dt + chrono::Duration::days(30),
                    }
                }
                "yearly" => {
                    // Feb 29 in non-leap year → Feb 28
                    let next_year = naive_date.year() + 1;
                    let safe_day = naive_date.day().min(
                        if next_year % 4 == 0 && (next_year % 100 != 0 || next_year % 400 == 0) {
                            29
                        } else {
                            28
                        },
                    );
                    match chrono::NaiveDate::from_ymd_opt(next_year, naive_date.month(), safe_day) {
                        Some(d) => {
                            if let Some(ndt) = d.and_hms_opt(dt.hour(), dt.minute(), dt.second()) {
                                chrono::DateTime::from_naive_utc_and_offset(ndt, chrono::Utc)
                            } else {
                                dt + chrono::Duration::days(365)
                            }
                        }
                        None => dt + chrono::Duration::days(365),
                    }
                }
                _ => break, // Unknown frequency
            };

            current_start = next_date.timestamp_millis();
            count += 1;
        }

        occurrences
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct KnowledgeBase {
    pub id: String,
    pub name: String,
    pub description: String,
    #[serde(rename = "documentCount")]
    pub document_count: i32,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct KnowledgeBaseDocument {
    pub id: String,
    #[serde(rename = "knowledgeBaseId")]
    pub knowledge_base_id: String,
    pub name: String,
    pub content: String,
    #[serde(rename = "type")]
    pub doc_type: String,
    pub metadata: Option<serde_json::Value>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct AppSettings {
    pub theme: String,
    #[serde(rename = "aiProvider")]
    pub ai_provider: String,
    #[serde(rename = "cloudProvider")]
    pub cloud_provider: String,
    #[serde(rename = "openRouterApiKey")]
    pub open_router_api_key: Option<String>,
    #[serde(rename = "openRouterModel")]
    pub open_router_model: Option<String>,
    #[serde(rename = "anthropicApiKey")]
    pub anthropic_api_key: Option<String>,
    #[serde(rename = "geminiApiKey")]
    pub gemini_api_key: Option<String>,
    #[serde(rename = "geminiModel")]
    pub gemini_model: Option<String>,
    #[serde(rename = "ollamaCloudModel")]
    pub ollama_cloud_model: Option<String>,
    #[serde(rename = "foregroundModel")]
    pub foreground_model: Option<String>,
    #[serde(rename = "openaiApiKey")]
    pub openai_api_key: Option<String>,
    /// DeepSeek Direct credentials (schema v37). Encrypted at rest exactly like
    /// every other provider key; never in localStorage, logs or diagnostics.
    #[serde(rename = "deepseekApiKey")]
    pub deepseek_api_key: Option<String>,
    /// Canonical DeepSeek model id — `deepseek-flash` (DeepSeek-V4.1-Flash).
    #[serde(rename = "deepseekModel")]
    pub deepseek_model: Option<String>,
    #[serde(rename = "llamaServerBinary")]
    pub llama_server_binary: Option<String>,
    #[serde(rename = "ggufModelFolder")]
    pub gguf_model_folder: Option<String>,
    #[serde(rename = "autoSave")]
    pub auto_save: bool,
    #[serde(rename = "autoSaveInterval")]
    pub auto_save_interval: i32,
    #[serde(rename = "defaultProjectType")]
    pub default_project_type: String,
    #[serde(rename = "dateFormat")]
    pub date_format: String,
    #[serde(rename = "timeFormat")]
    pub time_format: String,
    pub language: String,
    #[serde(rename = "strictLocalMode")]
    pub strict_local_mode: bool,
    #[serde(rename = "backupEnabled")]
    pub backup_enabled: bool,
    #[serde(rename = "backupFrequency")]
    pub backup_frequency: String,
    #[serde(rename = "backupLocation")]
    pub backup_location: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CostEstimate {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    pub title: String,
    pub version: i32,
    pub status: String,
    pub currency: String,
    #[serde(rename = "grandTotal")]
    pub grand_total: f64,
    #[serde(rename = "sheetCount")]
    pub sheet_count: i32,
    #[serde(rename = "rowCount")]
    pub row_count: i32,
    #[serde(rename = "itemCount")]
    pub item_count: i32,
    #[serde(rename = "dataJson")]
    pub data_json: String,
    pub notes: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct CostAnalytics {
    pub id: String,
    #[serde(rename = "projectId")]
    pub project_id: Option<String>,
    #[serde(rename = "estimateId")]
    pub estimate_id: Option<String>,
    #[serde(rename = "periodStart")]
    pub period_start: i64,
    #[serde(rename = "periodEnd")]
    pub period_end: i64,
    #[serde(rename = "budgetAmount")]
    pub budget_amount: f64,
    #[serde(rename = "actualAmount")]
    pub actual_amount: f64,
    #[serde(rename = "varianceAmount")]
    pub variance_amount: f64,
    #[serde(rename = "variancePercentage")]
    pub variance_percentage: f64,
    pub category: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
pub struct PerformanceMetric {
    pub id: String,
    pub timestamp: i64,
    #[serde(rename = "metricType")]
    pub metric_type: String,
    pub value: f64,
    #[serde(rename = "metadataJson")]
    pub metadata_json: Option<String>,
    #[serde(rename = "sessionId")]
    pub session_id: Option<String>,
}

// ── Domain command modules (split from the former 13.5k-line commands.rs) ──
mod activity;
mod ai;
mod artifacts;
mod assertions;
mod assistant_memory;
mod attachment;
mod communications;
mod entities;
mod file_tools;
mod finance;
mod jarvis_local;
pub(crate) mod knowledge;
mod meeting_proposals;
mod operator;
mod outlook_session;
mod proposals;
mod registers;
mod settings;
mod system;
mod telegram;

pub use activity::*;
pub use ai::*;
pub use artifacts::*;
pub use assertions::*;
pub use assistant_memory::*;
pub use attachment::*;
pub use communications::*;
pub use entities::*;
pub use file_tools::*;
pub use finance::*;
pub use jarvis_local::*;
pub use knowledge::*;
pub use meeting_proposals::*;
pub use operator::*;
pub use outlook_session::*;
pub use proposals::*;
pub use registers::*;
pub use settings::*;
pub use system::*;
pub use telegram::*;

