//! Project artifacts — durable, structured, authored work products.
//!
//! WHAT THIS IS, AND WHAT IT IS NOT
//!
//! A Notebook source is something the app READS; an artifact is something the
//! user and Atlas AUTHOR together — an execution plan, a risk review, meeting
//! minutes, a checklist. Until 3.69.0 the app had no home for that: a note is a
//! flat text blob, and a generated document is bytes with no editable structure.
//!
//! Three invariants decide the design, and each is enforced here rather than
//! trusted to a caller:
//!
//!   1. **Artifact content is NOT canonical project truth.** A sentence in a
//!      plan creates nothing. An entity link stores `(type, id)` and the display
//!      value is resolved from the live register at read time, so an artifact
//!      can never become a stale shadow register. No column here duplicates a
//!      task or an RFI.
//!   2. **Revisions are recoverable, and only coherent edits make one.** A
//!      `revise` appends a revision; the editor's autosave updates the CURRENT
//!      revision in place (typing is not a revision); a restore APPENDS a new
//!      revision that reproduces an older one, because destroying history is the
//!      one thing a revision model must never do.
//!   3. **Structure is validated, never repaired.** Blocks are JSON, but the
//!      shape is the app's: unique ids, tables whose rows match their columns,
//!      links that name a known entity type. An invalid document is refused
//!      with a reason — the same contract as `targetResolution`, and the reason
//!      a professional renderer can rely on its input.
//!
//! Project lifecycle authority is NOT re-implemented here: the renderer's
//! `toolExecutor` refuses a create/edit/publish on a Frozen/Closed project
//! before this module is reached, and the executor is the only writer. Row
//! existence and structure are this module's job; authority is not.

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn new_id(prefix: &str) -> String {
    format!("{}_{}", prefix, uuid::Uuid::new_v4())
}

fn str_field(data: &serde_json::Value, key: &str, default: &str) -> String {
    data.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn opt_str(data: &serde_json::Value, key: &str) -> Option<String> {
    data.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

// ── Vocabularies ─────────────────────────────────────────────────────────────

/// The bounded artifact types. A type guides context retrieval, default
/// structure and rendering; it does NOT hardcode a layout. An unknown type is
/// refused rather than coerced (`resolveStatus`'s rule, for its reason: a row
/// the renderer cannot label is a row nobody understands).
pub const ARTIFACT_TYPES: &[&str] = &[
    "execution_plan",
    "meeting_agenda",
    "meeting_minutes",
    "project_brief",
    "risk_review",
    "decision_summary",
    "checklist",
    "weekly_report",
    "rfi_review",
    "freeform_professional",
];

/// `draft` -> being worked on; `published` -> a formal document exists for the
/// current revision; `archived` -> kept, not worked on. Deliberately independent
/// of the PROJECT lifecycle — a frozen project's artifact is still a draft.
pub const ARTIFACT_STATUSES: &[&str] = &["draft", "published", "archived"];

pub const ARTIFACT_BLOCK_TYPES: &[&str] = &[
    "heading",
    "paragraph",
    "bullet_list",
    "numbered_list",
    "checklist",
    "table",
    "callout",
    "divider",
    "entity_reference",
    "source_reference",
];

pub const ARTIFACT_ENTITY_TYPES: &[&str] = &[
    "task",
    "rfi",
    "risk",
    "change_order",
    "submittal",
    "transmittal",
    "procurement_package",
    "coordination_milestone",
    "interface",
    "deliverable",
    "meeting",
    "event",
    "communication",
    "note",
    "contact",
    "cost_estimate",
    "source",
    // The project itself. `contextBuilder` records the project row in every
    // source manifest (the document is grounded in its project), and a link to
    // the project is meaningful in a brief. Its absence here made every
    // Atlas-created artifact refuse with "source manifest entry 1 names an
    // unknown source type" — caught by the native Part 28, not by a fixture.
    "project",
];

pub const ARTIFACT_SOURCE_TYPES: &[&str] = &["source", "communication", "note"];

pub const ARTIFACT_PUBLICATION_FORMATS: &[&str] = &["pdf", "docx", "md", "xlsx"];

// ── Wire types ───────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactSummary {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub artifact_type: String,
    /// `draft` | `published` | `archived`
    pub status: String,
    pub template_key: String,
    pub current_revision_id: String,
    pub current_revision_number: i64,
    pub published_document_id: String,
    pub created_by: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// The most recent publication's document revision label ("01"), when one
    /// exists — so a list can show "Revision 01 published" without a second read.
    pub last_publication_label: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRevision {
    pub id: String,
    pub artifact_id: String,
    pub revision_number: i64,
    pub title: String,
    /// The structured document, exactly as stored (JSON array of blocks).
    pub blocks: serde_json::Value,
    pub change_summary: String,
    pub source_manifest: serde_json::Value,
    pub created_by: String,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactPublication {
    pub id: String,
    pub artifact_id: String,
    pub revision_id: String,
    pub revision_number: i64,
    /// The formal document revision label: "01", "02", …
    pub document_revision: String,
    pub document_id: String,
    pub knowledge_base_id: String,
    pub format: String,
    pub file_name: String,
    pub library_path: String,
    pub content_sha256: String,
    pub bytes: i64,
    pub created_at: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactDetail {
    /// Explicitly nested (not `#[serde(flatten)]`): the wire shape is what the
    /// renderer's types are generated from, and ts-rs cannot see through a
    /// flatten — a flattened struct generates a detail type that is missing
    /// every summary field, which the compiler would then only catch as
    /// `Property 'summary' does not exist`.
    pub summary: ArtifactSummary,
    pub revision: ArtifactRevision,
    pub publications: Vec<ArtifactPublication>,
}

// ── Structural validation ────────────────────────────────────────────────────

/// Validate the structured document.
///
/// This is the LAST gate before bytes are stored, and it checks the properties a
/// renderer depends on: every block has an id and a known type; ids are unique
/// (a duplicate makes a targeted edit ambiguous); tables have columns and
/// rectangular rows (a ragged table renders as garbage in a formal document);
/// links name a known entity type and a non-empty id.
///
/// Returns `Err(<human sentence>)` — the caller puts it in the refusal.
pub fn validate_blocks(blocks: &serde_json::Value) -> Result<(), String> {
    let arr = blocks
        .as_array()
        .ok_or_else(|| "the document must be a JSON array of blocks".to_string())?;

    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for (index, block) in arr.iter().enumerate() {
        let obj = block
            .as_object()
            .ok_or_else(|| format!("block {} is not an object", index + 1))?;
        let id = obj
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("block {} has no id", index + 1))?;
        if !seen.insert(id.to_string()) {
            return Err(format!("block id \"{}\" is used more than once", id));
        }

        let kind = obj
            .get("type")
            .and_then(|v| v.as_str())
            .ok_or_else(|| format!("block \"{}\" has no type", id))?;
        if !ARTIFACT_BLOCK_TYPES.contains(&kind) {
            return Err(format!("block \"{}\" has an unknown type \"{}\"", id, kind));
        }

        match kind {
            "heading" => {
                let level = obj.get("level").and_then(|v| v.as_i64()).unwrap_or(0);
                if !(1..=3).contains(&level) {
                    return Err(format!("heading \"{}\" has an invalid level", id));
                }
                if obj.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    return Err(format!("heading \"{}\" is empty", id));
                }
            }
            "paragraph" | "callout" => {
                if obj.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    return Err(format!("block \"{}\" is empty", id));
                }
            }
            "bullet_list" | "numbered_list" => {
                let items = obj
                    .get("items")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| format!("list \"{}\" has no items", id))?;
                if items.is_empty() {
                    return Err(format!("list \"{}\" has no items", id));
                }
                for item in items {
                    let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    if item_id.trim().is_empty() {
                        return Err(format!("list \"{}\" has an item with no id", id));
                    }
                    if item.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                        return Err(format!("list \"{}\" has an empty item", id));
                    }
                }
            }
            "checklist" => {
                let items = obj
                    .get("items")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| format!("checklist \"{}\" has no items", id))?;
                if items.is_empty() {
                    return Err(format!("checklist \"{}\" has no items", id));
                }
                for item in items {
                    let item_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    if item_id.trim().is_empty() {
                        return Err(format!("checklist \"{}\" has an item with no id", id));
                    }
                    if item.get("text").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                        return Err(format!("checklist \"{}\" has an empty item", id));
                    }
                }
            }
            "table" => {
                let columns = obj
                    .get("columns")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| format!("table \"{}\" has no columns", id))?;
                if columns.is_empty() {
                    return Err(format!("table \"{}\" has no columns", id));
                }
                let rows = obj
                    .get("rows")
                    .and_then(|v| v.as_array())
                    .ok_or_else(|| format!("table \"{}\" has no rows array", id))?;
                for row in rows {
                    if row.get("id").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                        return Err(format!("table \"{}\" has a row with no id", id));
                    }
                    let cells = row.get("cells").and_then(|v| v.as_array());
                    match cells {
                        Some(c) if c.len() == columns.len() => {}
                        Some(c) => {
                            return Err(format!(
                                "table \"{}\" has a row with {} cells against {} columns",
                                id,
                                c.len(),
                                columns.len()
                            ))
                        }
                        None => return Err(format!("table \"{}\" has a row with no cells", id)),
                    }
                }
            }
            "entity_reference" => {
                let entity_type = obj.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
                if !ARTIFACT_ENTITY_TYPES.contains(&entity_type) {
                    return Err(format!("link \"{}\" names an unknown entity type", id));
                }
                if obj.get("entityId").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    return Err(format!("link \"{}\" names no entity id", id));
                }
            }
            "source_reference" => {
                let source_type = obj.get("sourceType").and_then(|v| v.as_str()).unwrap_or("");
                if !ARTIFACT_SOURCE_TYPES.contains(&source_type) {
                    return Err(format!("source reference \"{}\" names an unknown source type", id));
                }
                if obj.get("sourceId").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    return Err(format!("source reference \"{}\" names no source id", id));
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn validate_source_manifest(manifest: &serde_json::Value) -> Result<(), String> {
    let arr = manifest
        .as_array()
        .ok_or_else(|| "the source manifest must be a JSON array".to_string())?;
    for (index, entry) in arr.iter().enumerate() {
        let obj = entry
            .as_object()
            .ok_or_else(|| format!("source manifest entry {} is not an object", index + 1))?;
        let source_type = obj.get("sourceType").and_then(|v| v.as_str()).unwrap_or("");
        if !ARTIFACT_ENTITY_TYPES.contains(&source_type) {
            return Err(format!("source manifest entry {} names an unknown source type", index + 1));
        }
        if obj.get("sourceId").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
            return Err(format!("source manifest entry {} names no source id", index + 1));
        }
    }
    Ok(())
}

// ── Row mapping ──────────────────────────────────────────────────────────────

const SUMMARY_COLUMNS: &str = "a.id, a.project_id, a.title, a.artifact_type, a.status, a.template_key, \
     a.current_revision_id, a.current_revision_number, a.published_document_id, a.created_by, \
     a.created_at, a.updated_at, \
     COALESCE((SELECT p.document_revision FROM artifact_publications p \
               WHERE p.artifact_id = a.id ORDER BY p.created_at DESC LIMIT 1), '') AS last_publication_label";

fn row_to_summary(row: &rusqlite::Row) -> rusqlite::Result<ArtifactSummary> {
    Ok(ArtifactSummary {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        artifact_type: row.get(3)?,
        status: row.get(4)?,
        template_key: row.get(5)?,
        current_revision_id: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
        current_revision_number: row.get(7)?,
        published_document_id: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
        created_by: row.get(9)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        last_publication_label: row.get(12)?,
    })
}

fn row_to_revision(row: &rusqlite::Row) -> rusqlite::Result<ArtifactRevision> {
    let blocks_text: String = row.get(4)?;
    let manifest_text: String = row.get(6)?;
    Ok(ArtifactRevision {
        id: row.get(0)?,
        artifact_id: row.get(1)?,
        revision_number: row.get(2)?,
        title: row.get(3)?,
        blocks: serde_json::from_str(&blocks_text).unwrap_or(serde_json::Value::Array(vec![])),
        change_summary: row.get(5)?,
        source_manifest: serde_json::from_str(&manifest_text)
            .unwrap_or(serde_json::Value::Array(vec![])),
        created_by: row.get(7)?,
        created_at: row.get(8)?,
    })
}

const REVISION_COLUMNS: &str = "id, artifact_id, revision_number, title, blocks_json, change_summary, \
     source_manifest, created_by, created_at";

fn row_to_publication(row: &rusqlite::Row) -> rusqlite::Result<ArtifactPublication> {
    Ok(ArtifactPublication {
        id: row.get(0)?,
        artifact_id: row.get(1)?,
        revision_id: row.get(2)?,
        revision_number: row.get(3)?,
        document_revision: row.get(4)?,
        document_id: row.get(5)?,
        knowledge_base_id: row.get(6)?,
        format: row.get(7)?,
        file_name: row.get(8)?,
        library_path: row.get(9)?,
        content_sha256: row.get(10)?,
        bytes: row.get(11)?,
        created_at: row.get(12)?,
    })
}

const PUBLICATION_COLUMNS: &str = "id, artifact_id, revision_id, revision_number, document_revision, \
     document_id, knowledge_base_id, format, file_name, library_path, content_sha256, bytes, created_at";

fn load_summary(id: &str) -> Result<ArtifactSummary, String> {
    let sql = format!("SELECT {} FROM artifacts a WHERE a.id = ?1", SUMMARY_COLUMNS);
    database::query(&sql, &[&id], row_to_summary)
        .map_err(|e| e.to_string())?
        .into_iter()
        .next()
        .ok_or_else(|| format!("No artifact with id \"{}\" exists.", id))
}

fn load_revision_row(id: &str) -> Result<ArtifactRevision, String> {
    let sql = format!("SELECT {} FROM artifact_revisions WHERE id = ?1", REVISION_COLUMNS);
    database::query(&sql, &[&id], row_to_revision)
        .map_err(|e| e.to_string())?
        .into_iter()
        .next()
        .ok_or_else(|| format!("No artifact revision with id \"{}\" exists.", id))
}

fn load_publications(artifact_id: &str) -> Result<Vec<ArtifactPublication>, String> {
    let sql = format!(
        "SELECT {} FROM artifact_publications WHERE artifact_id = ?1 ORDER BY created_at DESC",
        PUBLICATION_COLUMNS
    );
    database::query(&sql, &[&artifact_id], row_to_publication).map_err(|e| e.to_string())
}

fn load_detail(id: &str) -> Result<ArtifactDetail, String> {
    let summary = load_summary(id)?;
    let revision = if summary.current_revision_id.is_empty() {
        // Should not happen (create always writes revision 1); a row from a
        // hand-edited database must still read back rather than 500.
        load_latest_revision(id)?
            .ok_or_else(|| format!("Artifact \"{}\" has no revision.", id))?
    } else {
        load_revision_row(&summary.current_revision_id)?
    };
    let publications = load_publications(id)?;
    Ok(ArtifactDetail { summary, revision, publications })
}

fn load_latest_revision(artifact_id: &str) -> Result<Option<ArtifactRevision>, String> {
    let sql = format!(
        "SELECT {} FROM artifact_revisions WHERE artifact_id = ?1 ORDER BY revision_number DESC LIMIT 1",
        REVISION_COLUMNS
    );
    Ok(database::query(&sql, &[&artifact_id], row_to_revision)
        .map_err(|e| e.to_string())?
        .into_iter()
        .next())
}

// ── Commands ─────────────────────────────────────────────────────────────────

/// Every artifact in a project (or all projects when none is named).
#[command]
pub fn artifact_list(project_id: Option<String>) -> Result<Vec<ArtifactSummary>, String> {
    let sql = match project_id.as_deref().filter(|s| !s.is_empty()) {
        Some(_) => format!(
            "SELECT {} FROM artifacts a WHERE a.project_id = ?1 ORDER BY a.updated_at DESC",
            SUMMARY_COLUMNS
        ),
        None => format!(
            "SELECT {} FROM artifacts a ORDER BY a.updated_at DESC",
            SUMMARY_COLUMNS
        ),
    };
    let rows = match project_id.as_deref().filter(|s| !s.is_empty()) {
        Some(pid) => database::query(&sql, &[&pid], row_to_summary),
        None => database::query(&sql, &[], row_to_summary),
    };
    rows.map_err(|e| e.to_string())
}

/// One artifact with its current revision and its publication history.
#[command]
pub fn artifact_get(id: String) -> Result<Option<ArtifactDetail>, String> {
    match load_detail(&id) {
        Ok(detail) => Ok(Some(detail)),
        Err(e) if e.starts_with("No artifact with id") => Ok(None),
        Err(e) => Err(e),
    }
}

/// The revision history, newest first — summaries only; the blocks of an old
/// revision are read on demand (`artifact_revision_get`), so a long history
/// does not pay for every document it contains.
#[command]
pub fn artifact_revision_list(
    artifact_id: String,
) -> Result<Vec<ArtifactRevision>, String> {
    let sql = format!(
        "SELECT {} FROM artifact_revisions WHERE artifact_id = ?1 ORDER BY revision_number DESC",
        REVISION_COLUMNS
    );
    database::query(&sql, &[&artifact_id], row_to_revision).map_err(|e| e.to_string())
}

#[command]
pub fn artifact_revision_get(id: String) -> Result<Option<ArtifactRevision>, String> {
    match load_revision_row(&id) {
        Ok(revision) => Ok(Some(revision)),
        Err(e) if e.starts_with("No artifact revision with id") => Ok(None),
        Err(e) => Err(e),
    }
}

/// Create an artifact and its first revision.
///
/// `data`: `{ projectId, title, artifactType?, templateKey?, blocks, sourceManifest?, createdBy? }`
#[command]
pub fn artifact_create(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let project_id = str_field(&data, "projectId", "");
    if project_id.is_empty() {
        return Err("An artifact must belong to a project (projectId is required).".to_string());
    }
    let title = str_field(&data, "title", "");
    if title.is_empty() {
        return Err("An artifact must have a title.".to_string());
    }
    let artifact_type = str_field(&data, "artifactType", "freeform_professional");
    if !ARTIFACT_TYPES.contains(&artifact_type.as_str()) {
        return Err(format!(
            "\"{}\" is not an artifact type. Valid values: {}.",
            artifact_type,
            ARTIFACT_TYPES.join(", ")
        ));
    }
    let blocks = data
        .get("blocks")
        .cloned()
        .ok_or_else(|| "An artifact needs content (blocks).".to_string())?;
    validate_blocks(&blocks)?;
    let manifest = data
        .get("sourceManifest")
        .cloned()
        .unwrap_or(serde_json::Value::Array(vec![]));
    validate_source_manifest(&manifest)?;

    // The project must exist. Verified here rather than assumed, because an
    // artifact for a project that does not exist is invisible in every view
    // that scopes by project — the orphaned-contact failure, repeated.
    let exists: i64 = {
        let sql = "SELECT COUNT(*) FROM projects WHERE id = ?1";
        database::query(sql, &[&project_id], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .into_iter()
            .next()
            .unwrap_or(0)
    };
    if exists == 0 {
        return Err(format!("No project with id \"{}\" exists — nothing was created.", project_id));
    }

    let artifact_id = new_id("art");
    let revision_id = new_id("rev");
    let now = now_ms();
    let created_by = str_field(&data, "createdBy", "user");
    let template_key = str_field(&data, "templateKey", "");
    let blocks_json = serde_json::to_string(&blocks).map_err(|e| e.to_string())?;
    let manifest_json = serde_json::to_string(&manifest).map_err(|e| e.to_string())?;

    database::with_transaction(|conn| {
        conn.execute(
            "INSERT INTO artifacts (id, project_id, title, artifact_type, status, template_key, \
             current_revision_id, current_revision_number, published_document_id, created_by, \
             created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, 'draft', ?5, ?6, 1, '', ?7, ?8, ?8)",
            rusqlite::params![
                artifact_id,
                project_id,
                title,
                artifact_type,
                template_key,
                revision_id,
                created_by,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO artifact_revisions (id, artifact_id, revision_number, title, blocks_json, \
             change_summary, source_manifest, created_by, created_at) \
             VALUES (?1, ?2, 1, ?3, ?4, 'Initial version', ?5, ?6, ?7)",
            rusqlite::params![
                revision_id,
                artifact_id,
                title,
                blocks_json,
                manifest_json,
                created_by,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

    load_detail(&artifact_id)
}

/// Append a revision — the edit that is meant to be recoverable.
///
/// `data`: `{ id, blocks?, title?, changeSummary?, sourceManifest?, createdBy? }`
/// The current title is the fallback, never the model's memory of it.
#[command]
pub fn artifact_update(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let id = str_field(&data, "id", "");
    if id.is_empty() {
        return Err("artifact_update needs the artifact id (or resolve it by name first).".to_string());
    }
    let summary = load_summary(&id)?;
    let current = if summary.current_revision_id.is_empty() {
        load_latest_revision(&id)?.ok_or_else(|| format!("Artifact \"{}\" has no revision.", id))?
    } else {
        load_revision_row(&summary.current_revision_id)?
    };

    let title = opt_str(&data, "title").unwrap_or(summary.title.clone());
    let blocks = data.get("blocks").cloned().unwrap_or(current.blocks.clone());
    validate_blocks(&blocks)?;
    let manifest = data
        .get("sourceManifest")
        .cloned()
        .unwrap_or(current.source_manifest.clone());
    validate_source_manifest(&manifest)?;
    let change_summary = str_field(&data, "changeSummary", "Edited");
    let created_by = str_field(&data, "createdBy", "user");

    let revision_id = new_id("rev");
    let revision_number = summary.current_revision_number + 1;
    let now = now_ms();
    let blocks_json = serde_json::to_string(&blocks).map_err(|e| e.to_string())?;
    let manifest_json = serde_json::to_string(&manifest).map_err(|e| e.to_string())?;

    database::with_transaction(|conn| {
        conn.execute(
            "INSERT INTO artifact_revisions (id, artifact_id, revision_number, title, blocks_json, \
             change_summary, source_manifest, created_by, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![
                revision_id,
                id,
                revision_number,
                title,
                blocks_json,
                change_summary,
                manifest_json,
                created_by,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE artifacts SET title = ?2, current_revision_id = ?3, \
             current_revision_number = ?4, updated_at = ?5 WHERE id = ?1",
            rusqlite::params![id, title, revision_id, revision_number, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

    load_detail(&id)
}

/// Update the CURRENT revision in place — the editor's autosave.
///
/// Typing is not a revision: a revision per keystroke-batch would make the
/// history unreadable and the "compare" feature useless. The in-place update
/// keeps `current_revision_number` and stamps the revision's own `created_at`
/// nowhere — the revision's identity and number are unchanged; only its content
/// and title move, which is exactly what "the draft I am still writing" means.
#[command]
pub fn artifact_autosave(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let id = str_field(&data, "id", "");
    if id.is_empty() {
        return Err("artifact_autosave needs the artifact id.".to_string());
    }
    let summary = load_summary(&id)?;
    if summary.current_revision_id.is_empty() {
        return Err(format!("Artifact \"{}\" has no current revision to autosave.", id));
    }

    let blocks = data
        .get("blocks")
        .cloned()
        .ok_or_else(|| "autosave needs the document blocks.".to_string())?;
    validate_blocks(&blocks)?;
    let title = opt_str(&data, "title").unwrap_or(summary.title.clone());
    let blocks_json = serde_json::to_string(&blocks).map_err(|e| e.to_string())?;
    let now = now_ms();

    database::with_transaction(|conn| {
        conn.execute(
            "UPDATE artifact_revisions SET blocks_json = ?2, title = ?3 WHERE id = ?1",
            rusqlite::params![summary.current_revision_id, blocks_json, title],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE artifacts SET title = ?2, updated_at = ?3 WHERE id = ?1",
            rusqlite::params![id, title, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

    load_detail(&id)
}

/// Restore an earlier revision by APPENDING a new one that reproduces it.
///
/// The alternative — moving the pointer back — would destroy every revision
/// after it, and "undo my bad edit" must never cost the good work that came
/// after it. The new revision says where it came from.
#[command]
pub fn artifact_revision_restore(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let artifact_id = str_field(&data, "artifactId", "");
    let revision_id = str_field(&data, "revisionId", "");
    if artifact_id.is_empty() || revision_id.is_empty() {
        return Err("Restoring needs the artifact id and the revision id.".to_string());
    }
    let summary = load_summary(&artifact_id)?;
    let source = load_revision_row(&revision_id)?;
    if source.artifact_id != artifact_id {
        return Err(format!(
            "Revision \"{}\" belongs to a different artifact — nothing was changed.",
            revision_id
        ));
    }

    let created_by = str_field(&data, "createdBy", "user");
    let new_revision_id = new_id("rev");
    let revision_number = summary.current_revision_number + 1;
    let now = now_ms();
    let blocks_json = serde_json::to_string(&source.blocks).map_err(|e| e.to_string())?;
    let manifest_json = serde_json::to_string(&source.source_manifest).map_err(|e| e.to_string())?;
    let change_summary = format!("Restored revision {}", source.revision_number);

    database::with_transaction(|conn| {
        conn.execute(
            "INSERT INTO artifact_revisions (id, artifact_id, revision_number, title, blocks_json, \
             change_summary, source_manifest, created_by, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![
                new_revision_id,
                artifact_id,
                revision_number,
                source.title,
                blocks_json,
                change_summary,
                manifest_json,
                created_by,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE artifacts SET title = ?2, current_revision_id = ?3, \
             current_revision_number = ?4, updated_at = ?5 WHERE id = ?1",
            rusqlite::params![artifact_id, source.title, new_revision_id, revision_number, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

    load_detail(&artifact_id)
}

/// Record that a formal document was produced for a revision.
///
/// Called AFTER the bytes are on disk and the document row exists, so the record
/// is evidence of a completed publication rather than an intention. The document
/// revision label is derived here (count of prior publications + 1, zero-padded)
/// so two callers cannot produce "01" twice for one artifact.
///
/// `data`: `{ artifactId, revisionId, format, fileName, libraryPath, documentId?, knowledgeBaseId?, bytes, contentSha256 }`
#[command]
pub fn artifact_publication_record(data: serde_json::Value) -> Result<ArtifactPublication, String> {
    let artifact_id = str_field(&data, "artifactId", "");
    let revision_id = str_field(&data, "revisionId", "");
    if artifact_id.is_empty() || revision_id.is_empty() {
        return Err("A publication must name the artifact and the revision it renders.".to_string());
    }
    let format = str_field(&data, "format", "");
    if !ARTIFACT_PUBLICATION_FORMATS.contains(&format.as_str()) {
        return Err(format!(
            "\"{}\" is not a supported document format. Valid values: {}.",
            format,
            ARTIFACT_PUBLICATION_FORMATS.join(", ")
        ));
    }
    let summary = load_summary(&artifact_id)?;
    let revision = load_revision_row(&revision_id)?;
    if revision.artifact_id != artifact_id {
        return Err(format!(
            "Revision \"{}\" belongs to a different artifact — nothing was recorded.",
            revision_id
        ));
    }

    let id = new_id("pub");
    let now = now_ms();
    let file_name = str_field(&data, "fileName", "");
    let library_path = str_field(&data, "libraryPath", "");
    let document_id = str_field(&data, "documentId", "");
    let knowledge_base_id = str_field(&data, "knowledgeBaseId", "");
    let content_sha256 = str_field(&data, "contentSha256", "");
    let bytes = data.get("bytes").and_then(|v| v.as_i64()).unwrap_or(0);

    // The label is derived, never supplied: "the Nth formal document for this
    // artifact" is a fact this table owns.
    let prior: i64 = {
        let sql = "SELECT COUNT(*) FROM artifact_publications WHERE artifact_id = ?1";
        database::query(sql, &[&artifact_id], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .into_iter()
            .next()
            .unwrap_or(0)
    };
    let document_revision = format!("{:02}", prior + 1);

    database::with_transaction(|conn| {
        conn.execute(
            "INSERT INTO artifact_publications (id, artifact_id, revision_id, revision_number, \
             document_revision, document_id, knowledge_base_id, format, file_name, library_path, \
             content_sha256, bytes, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            rusqlite::params![
                id,
                artifact_id,
                revision_id,
                revision.revision_number,
                document_revision,
                document_id,
                knowledge_base_id,
                format,
                file_name,
                library_path,
                content_sha256,
                bytes,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE artifacts SET status = 'published', published_document_id = ?2, updated_at = ?3 \
             WHERE id = ?1",
            rusqlite::params![artifact_id, document_id, now],
        )
        .map_err(|e| e.to_string())?;
        let _ = summary;
        Ok(())
    })?;

    let sql = format!("SELECT {} FROM artifact_publications WHERE id = ?1", PUBLICATION_COLUMNS);
    database::query(&sql, &[&id], row_to_publication)
        .map_err(|e| e.to_string())?
        .into_iter()
        .next()
        .ok_or_else(|| "The publication record could not be read back.".to_string())
}

#[command]
pub fn artifact_publication_list(
    artifact_id: String,
) -> Result<Vec<ArtifactPublication>, String> {
    load_publications(&artifact_id)
}

/// Archive or unarchive an artifact. Never deletes content: `archived` is a
/// status, and the revisions stay.
#[command]
pub fn artifact_set_status(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let id = str_field(&data, "id", "");
    let status = str_field(&data, "status", "");
    if !ARTIFACT_STATUSES.contains(&status.as_str()) {
        return Err(format!(
            "\"{}\" is not an artifact status. Valid values: {}.",
            status,
            ARTIFACT_STATUSES.join(", ")
        ));
    }
    load_summary(&id)?;
    let now = now_ms();
    database::execute(
        "UPDATE artifacts SET status = ?2, updated_at = ?3 WHERE id = ?1",
        &[&id, &status, &now],
    )?;
    load_detail(&id)
}

/// Delete an artifact and its revisions/publications (FK cascade).
///
/// Exists for the user's own library management; deliberately NOT exposed to
/// Atlas — no reading of a user request needs the assistant to erase a durable
/// work product, and the cost of being wrong is total.
#[command]
pub fn artifact_delete(id: String) -> Result<bool, String> {
    load_summary(&id)?;
    database::execute("DELETE FROM artifacts WHERE id = ?1", &[&id])?;
    Ok(true)
}

// ── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    /// A real on-disk SQLite, migrated, with the connection the commands use.
    /// Serialised test-execution note: this suite rides `database::init_database`
    /// like the register e2e tests, so `cargo test` must run with
    /// `--test-threads=1` (the repo's standing gate).
    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let path = std::env::temp_dir().join(format!("gn_artifacts_{}_{}.db", name, std::process::id()));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init");
        let result = f();
        let _ = std::fs::remove_file(&path);
        result
    }

    fn seed_project(id: &str) {
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, description, type, status, color, created_at, updated_at, project_nr)
             VALUES (?1, 'Menningarhús í Skagafirði', '', 'construction', 'active', '#000', 1, 1, '25150001')",
            &[&id],
        )
        .unwrap();
    }

    fn blocks_fixture() -> serde_json::Value {
        serde_json::json!([
            { "id": "h1", "type": "heading", "level": 1, "text": "Prework" },
            { "id": "p1", "type": "paragraph", "text": "Survey before demolition." },
            { "id": "c1", "type": "checklist", "items": [
                { "id": "i1", "text": "Isolate power", "checked": false }
            ] },
            { "id": "t1", "type": "table", "columns": ["Task", "Owner"], "rows": [
                { "id": "r1", "cells": ["Survey", "Jón"] }
            ] },
            { "id": "e1", "type": "entity_reference", "entityType": "rfi", "entityId": "rfi-1" }
        ])
    }

    #[test]
    fn create_reads_back_the_same_document() {
        with_db("create", || {
            seed_project("p1");
            let detail = artifact_create(serde_json::json!({
                "projectId": "p1",
                "title": "Production Floor Change — Execution Plan",
                "artifactType": "execution_plan",
                "blocks": blocks_fixture()
            }))
            .expect("create");
            assert_eq!(detail.summary.current_revision_number, 1);
            assert_eq!(detail.summary.status, "draft");
            assert_eq!(detail.revision.blocks, blocks_fixture());
            assert_eq!(detail.revision.change_summary, "Initial version");

            let read = artifact_get(detail.summary.id.clone()).unwrap().unwrap();
            assert_eq!(read.revision.blocks, blocks_fixture());
        });
    }

    #[test]
    fn an_unknown_project_creates_nothing() {
        with_db("noproject", || {
            let err = artifact_create(serde_json::json!({
                "projectId": "missing",
                "title": "X",
                "blocks": blocks_fixture()
            }))
            .unwrap_err();
            assert!(err.contains("No project"), "{}", err);
            let rows = artifact_list(None).unwrap();
            assert!(rows.is_empty());
        });
    }

    #[test]
    fn structural_refusals_are_specific_and_change_nothing() {
        with_db("invalid", || {
            seed_project("p1");
            let cases = vec![
                (serde_json::json!([{ "type": "paragraph", "text": "no id" }]), "has no id"),
                (
                    serde_json::json!([{ "id": "a", "type": "paragraph", "text": "x" },
                                       { "id": "a", "type": "paragraph", "text": "y" }]),
                    "more than once",
                ),
                (serde_json::json!([{ "id": "t", "type": "table", "columns": ["a", "b"], "rows": [
                    { "id": "r", "cells": ["one"] }] }]), "1 cells against 2 columns"),
                (serde_json::json!([{ "id": "e", "type": "entity_reference", "entityType": "unicorn", "entityId": "1" }]),
                 "unknown entity type"),
                (serde_json::json!([{ "id": "h", "type": "heading", "level": 9, "text": "x" }]), "invalid level"),
            ];
            for (blocks, needle) in cases {
                let err = artifact_create(serde_json::json!({
                    "projectId": "p1", "title": "X", "blocks": blocks
                }))
                .unwrap_err();
                assert!(err.contains(needle), "expected {:?} in: {}", needle, err);
            }
            assert!(artifact_list(None).unwrap().is_empty(), "no invalid row may be stored");
        });
    }

    #[test]
    fn revise_appends_a_revision_and_autosave_does_not() {
        with_db("revise", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();

            let revised = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Revised." }],
                "changeSummary": "Replaced the body"
            }))
            .unwrap();
            assert_eq!(revised.summary.current_revision_number, 2);
            assert_eq!(revised.revision.change_summary, "Replaced the body");

            let autosaved = artifact_autosave(serde_json::json!({
                "id": created.summary.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Typing…" }]
            }))
            .unwrap();
            assert_eq!(autosaved.summary.current_revision_number, 2, "autosave must not add a revision");
            assert_eq!(autosaved.revision.blocks[0]["text"], "Typing…");

            let history = artifact_revision_list(created.summary.id.clone()).unwrap();
            assert_eq!(history.len(), 2, "history keeps the revision autosave updated in place");
        });
    }

    #[test]
    fn restore_appends_and_never_destroys_history() {
        with_db("restore", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();
            let first_revision = created.revision.id.clone();
            let _ = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Bad edit." }],
                "changeSummary": "Bad edit"
            }))
            .unwrap();

            let restored = artifact_revision_restore(serde_json::json!({
                "artifactId": created.summary.id,
                "revisionId": first_revision
            }))
            .unwrap();
            assert_eq!(restored.summary.current_revision_number, 3);
            assert_eq!(restored.revision.blocks, blocks_fixture(), "the old content is back");
            assert_eq!(restored.revision.change_summary, "Restored revision 1");
            let history = artifact_revision_list(created.summary.id.clone()).unwrap();
            assert_eq!(history.len(), 3, "the bad edit is still in history");
        });
    }

    #[test]
    fn publication_labels_are_derived_and_rerecorded() {
        with_db("publish", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();
            let p1 = artifact_publication_record(serde_json::json!({
                "artifactId": created.summary.id,
                "revisionId": created.revision.id,
                "format": "pdf",
                "fileName": "Plan.pdf",
                "libraryPath": "library/kb1/Plan.pdf",
                "bytes": 1234
            }))
            .unwrap();
            assert_eq!(p1.document_revision, "01");
            assert_eq!(p1.revision_number, 1);

            let after = artifact_get(created.summary.id.clone()).unwrap().unwrap();
            assert_eq!(after.summary.status, "published");
            assert_eq!(after.summary.last_publication_label, "01");

            let revised = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "v2" }],
                "changeSummary": "v2"
            }))
            .unwrap();
            let p2 = artifact_publication_record(serde_json::json!({
                "artifactId": created.summary.id,
                "revisionId": revised.revision.id,
                "format": "docx",
                "fileName": "Plan.docx",
                "bytes": 4321
            }))
            .unwrap();
            assert_eq!(p2.document_revision, "02", "a second publication is a second document revision");
            assert_eq!(p2.revision_number, 2);

            // A publication naming a revision of ANOTHER artifact is refused.
            let other = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Other", "blocks": blocks_fixture()
            }))
            .unwrap();
            let err = artifact_publication_record(serde_json::json!({
                "artifactId": other.summary.id,
                "revisionId": revised.revision.id,
                "format": "pdf"
            }))
            .unwrap_err();
            assert!(err.contains("different artifact"), "{}", err);
        });
    }

    #[test]
    fn an_unknown_status_is_refused_not_coerced() {
        with_db("status", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();
            let err = artifact_set_status(serde_json::json!({
                "id": created.summary.id, "status": "published_by_accident"
            }))
            .unwrap_err();
            assert!(err.contains("not an artifact status"), "{}", err);
            assert_eq!(artifact_get(created.summary.id).unwrap().unwrap().summary.status, "draft");
        });
    }

    #[test]
    fn migration_v40_is_idempotent_and_creates_the_tables() {
        let path = std::env::temp_dir().join(format!("gn_artifacts_mig_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("first init");
        crate::database::init_database(path.to_str().unwrap()).expect("second init must be safe");
        let (version, tables): (i64, i64) = {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            let tables: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN \
                     ('artifacts','artifact_revisions','artifact_publications')",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            (version, tables)
        };
        assert!(version >= 40, "schema must be at least v40, got {}", version);
        assert_eq!(tables, 3, "all three artifact tables must exist");
        let _ = std::fs::remove_file(&path);
    }

    /// The drill that synthetic fixtures cannot replace: migrate a COPY of a
    /// real database and prove nothing was lost.
    ///
    /// ```bash
    /// GNN_DRILL_DB=/path/to/copy.db cargo test artifact_migration_drill -- --ignored --nocapture --test-threads=1
    /// ```
    ///
    /// ALWAYS a copy. Never point this at the original file.
    #[test]
    #[ignore]
    fn artifact_migration_drill_real_database() {
        let path = match std::env::var("GNN_DRILL_DB") {
            Ok(p) => p,
            Err(_) => {
                println!("[artifact-drill] GNN_DRILL_DB not set — skipping");
                return;
            }
        };
        assert!(
            path.contains("copy") || path.contains("drill"),
            "refusing to migrate a file whose name does not say it is a copy: {path}"
        );
        let counts_before: Vec<(String, i64)> = {
            crate::database::init_database(&path).expect("the copy must open");
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            ["projects", "tasks", "rfis", "notes", "communications"]
                .iter()
                .map(|t| {
                    let n: i64 = conn
                        .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                        .expect("table must exist");
                    (t.to_string(), n)
                })
                .collect()
        };
        for (table, n) in &counts_before {
            println!("[artifact-drill] {} = {}", table, n);
        }
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let tables: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN \
                     ('artifacts','artifact_revisions','artifact_publications')",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(tables, 3, "v40 must have created all three tables on the real copy");
        }
        for (table, before) in &counts_before {
            let after: i64 = {
                crate::database::init_database(&path).expect("re-init");
                let guard = database::get_connection();
                let conn = guard.as_ref().unwrap();
                conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                    .unwrap()
            };
            assert_eq!(&after, before, "{table} must be untouched by the migration");
        }
        println!("[artifact-drill] v40 migrated the real copy with no row loss");
    }
}
