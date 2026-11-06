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
    "visual_evidence",
];

/// The source families a `visual_evidence` block may name.
///
/// Deliberately ONE: a durable Notebook image source. Photo Documentation and
/// chat attachments are not canonical visual sources in this architecture, and
/// pretending otherwise would fake provenance — an unsupported family is an
/// honest refusal, never a substituted image.
pub const ARTIFACT_VISUAL_SOURCE_TYPES: &[&str] = &["source"];

/// The image formats a visual source may carry. Kept in step with the resolver's
/// magic-byte vocabulary (`knowledge::detect_visual_format`).
pub const ARTIFACT_VISUAL_FORMATS: &[&str] = &["png", "jpeg", "gif", "bmp", "webp", "tiff"];

/// Keys a visual block must never carry: a model-supplied filesystem path, URL
/// or inline bytes are not source authority. The refusal is the point — the one
/// supported identity is `sourceId`, resolved by the application.
const FORBIDDEN_VISUAL_KEYS: &[&str] = &["path", "base64", "url", "src", "data"];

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
    // Stage 6 — a durable user assertion (`project_memory_assertions`, v41) may
    // be cited by an artifact revision as `sourceType = 'assertion'`, with the
    // assertion row id as the source id. Additive to `EvidenceSourceType`; it
    // does NOT change `SourceClass`.
    "assertion",
    // The project itself. `contextBuilder` records the project row in every
    // source manifest (the document is grounded in its project), and a link to
    // the project is meaningful in a brief. Its absence here made every
    // Atlas-created artifact refuse with "source manifest entry 1 names an
    // unknown source type" — caught by the native Part 28, not by a fixture.
    "project",
];

pub const ARTIFACT_SOURCE_TYPES: &[&str] = &["source", "communication", "note"];

/// STAGE 5 — the shared evidence vocabulary, kept in step with
/// `src/renderer/lib/evidence/vocabulary.ts`. These are OPTIONAL on a manifest
/// entry: a legacy manifest that omits them stays valid (it reads fail-closed
/// as `unknown` in the application). When PRESENT, an unknown value is refused
/// rather than stored, so a model or a stale writer cannot smuggle an invented
/// semantic into durable provenance.
pub const EVIDENCE_SOURCE_CLASSES: &[&str] = &[
    "application_state",
    "project_evidence",
    "reference_material",
    "work_product",
    "conversation",
    "model_narrative",
    "unknown",
];

pub const EVIDENCE_BASES: &[&str] = &[
    "canonical_application_state",
    "direct_visual_record",
    "direct_site_observation",
    "design_intent",
    "regulatory_requirement",
    "technical_reference",
    "reported_information",
    "user_confirmation",
    "authored_work_product",
    "model_interpretation",
    "historical_precedent",
    "unknown",
];

pub const EVIDENCE_CURRENTNESS: &[&str] = &["current", "superseded", "unknown"];

pub const EVIDENCE_MODALITIES: &[&str] = &[
    "native_text",
    "vision_transcription",
    "visual_observation",
    "mixed",
    "unknown",
];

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
            "visual_evidence" => {
                // The block names ONE canonical source and nothing else. A path,
                // a URL or inline bytes is refused here — the last gate — so a
                // hand-edited database or a future caller cannot smuggle one in.
                for key in FORBIDDEN_VISUAL_KEYS {
                    if obj.contains_key(*key) {
                        return Err(format!(
                            "visual evidence \"{}\" carries \"{}\" — image evidence names a source id, never a path, url or bytes",
                            id, key
                        ));
                    }
                }
                let source_type = obj.get("sourceType").and_then(|v| v.as_str()).unwrap_or("");
                if !ARTIFACT_VISUAL_SOURCE_TYPES.contains(&source_type) {
                    return Err(format!(
                        "visual evidence \"{}\" names an unsupported source type (only a Notebook image source is supported)",
                        id
                    ));
                }
                if obj.get("sourceId").and_then(|v| v.as_str()).unwrap_or("").trim().is_empty() {
                    return Err(format!("visual evidence \"{}\" names no source id", id));
                }
                if let Some(caption) = obj.get("caption") {
                    match caption.as_str() {
                        Some(text) if text.chars().count() <= 512 => {}
                        _ => return Err(format!("visual evidence \"{}\" has an invalid caption", id)),
                    }
                }
                if let Some(label) = obj.get("viewLabel") {
                    match label.as_str() {
                        Some(text) if text.chars().count() <= 160 => {}
                        _ => return Err(format!("visual evidence \"{}\" has an invalid view label", id)),
                    }
                }
                if let Some(sha) = obj.get("contentSha256") {
                    let valid = sha
                        .as_str()
                        .map(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
                        .unwrap_or(false);
                    if !valid {
                        return Err(format!("visual evidence \"{}\" has an invalid content hash", id));
                    }
                }
                if let Some(format) = obj.get("imageFormat") {
                    let valid = format
                        .as_str()
                        .map(|s| ARTIFACT_VISUAL_FORMATS.contains(&s))
                        .unwrap_or(false);
                    if !valid {
                        return Err(format!("visual evidence \"{}\" has an unknown image format", id));
                    }
                }
                for key in ["imageWidth", "imageHeight"] {
                    if let Some(value) = obj.get(key) {
                        let valid = value
                            .as_i64()
                            .map(|n| n > 0 && n <= 100_000)
                            .unwrap_or(false);
                        if !valid {
                            return Err(format!("visual evidence \"{}\" has an invalid image dimension", id));
                        }
                    }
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
        // STAGE 5 — optional additive semantics. Present ⇒ must be a real
        // vocabulary member; absent ⇒ legacy and valid.
        for (key, allowed) in [
            ("sourceClass", EVIDENCE_SOURCE_CLASSES),
            ("evidenceBasis", EVIDENCE_BASES),
            ("currentness", EVIDENCE_CURRENTNESS),
            ("modality", EVIDENCE_MODALITIES),
        ] {
            if let Some(value) = obj.get(key) {
                let valid = value
                    .as_str()
                    .map(|s| allowed.contains(&s))
                    .unwrap_or(false);
                if !valid {
                    return Err(format!(
                        "source manifest entry {} has an invalid {} value",
                        index + 1,
                        key
                    ));
                }
            }
        }
        // 3.79.0 — the app-written visual-evidence record. It extends provenance,
        // never identity: same refusal for a path/url/bytes key as the block
        // itself, and a bounded analysis vocabulary.
        if let Some(visual) = obj.get("visual") {
            let Some(visual) = visual.as_object() else {
                return Err(format!("source manifest entry {} has an invalid visual record", index + 1));
            };
            for key in FORBIDDEN_VISUAL_KEYS {
                if visual.contains_key(*key) {
                    return Err(format!(
                        "source manifest entry {} carries \"{}\" — visual evidence names a source id, never a path, url or bytes",
                        index + 1,
                        key
                    ));
                }
            }
            if let Some(analysis) = visual.get("analysis") {
                let valid = analysis
                    .as_str()
                    .map(|s| s == "ingest_vision" || s == "none_recorded")
                    .unwrap_or(false);
                if !valid {
                    return Err(format!("source manifest entry {} has an invalid visual analysis state", index + 1));
                }
            }
            if let Some(sha) = visual.get("contentSha256") {
                let valid = sha
                    .as_str()
                    .map(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
                    .unwrap_or(false);
                if !valid {
                    return Err(format!("source manifest entry {} has an invalid visual content hash", index + 1));
                }
            }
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

fn load_publication(id: &str) -> Result<ArtifactPublication, String> {
    let sql = format!("SELECT {} FROM artifact_publications WHERE id = ?1", PUBLICATION_COLUMNS);
    database::query(&sql, &[&id], row_to_publication)
        .map_err(|e| e.to_string())?
        .into_iter()
        .next()
        .ok_or_else(|| format!("No publication with id \"{}\" exists.", id))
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

struct NewArtifactInput<'a> {
    project_id: &'a str,
    title: &'a str,
    artifact_type: &'a str,
    blocks: &'a serde_json::Value,
    manifest: &'a serde_json::Value,
    created_by: &'a str,
    template_key: &'a str,
}

/// Insert an artifact and its first revision inside the CALLER'S transaction.
///
/// The caller MUST already hold `BEGIN IMMEDIATE` (`database::with_transaction`
/// does): the project check, the template-series check and both inserts have to
/// be one database-authoritative step. Two app processes that both saw an empty
/// series will otherwise both insert, creating two artifacts and two revision
/// chains for one weekly report. SQLite's write lock serialises them, so the
/// second transaction sees the first row and refuses instead of duplicating it.
fn create_artifact_row(
    conn: &rusqlite::Connection,
    input: &NewArtifactInput<'_>,
) -> Result<String, String> {
    let exists: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM projects WHERE id = ?1",
            rusqlite::params![input.project_id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if exists == 0 {
        return Err(format!(
            "No project with id \"{}\" exists — nothing was created.",
            input.project_id
        ));
    }

    // A non-empty template key is a SERIES identity (the weekly report uses
    // `weekly_status_v1:<project>:<period>`). Exactly one artifact per project
    // and series may exist; the check and the insert share one write lock.
    if !input.template_key.is_empty() {
        let duplicate: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM artifacts WHERE project_id = ?1 AND template_key = ?2",
                rusqlite::params![input.project_id, input.template_key],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        if duplicate > 0 {
            return Err(
                "A work product with this template key already exists for this project. \
                 Nothing was created."
                    .to_string(),
            );
        }
    }

    let artifact_id = new_id("art");
    let revision_id = new_id("rev");
    let now = now_ms();
    let blocks_json = serde_json::to_string(input.blocks).map_err(|e| e.to_string())?;
    let manifest_json = serde_json::to_string(input.manifest).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO artifacts (id, project_id, title, artifact_type, status, template_key, \
         current_revision_id, current_revision_number, published_document_id, created_by, \
         created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, 'draft', ?5, ?6, 1, '', ?7, ?8, ?8)",
        rusqlite::params![
            artifact_id,
            input.project_id,
            input.title,
            input.artifact_type,
            input.template_key,
            revision_id,
            input.created_by,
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
            input.title,
            blocks_json,
            manifest_json,
            input.created_by,
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(artifact_id)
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

    let created_by = str_field(&data, "createdBy", "user");
    let template_key = str_field(&data, "templateKey", "");

    let artifact_id = database::with_transaction(|conn| {
        create_artifact_row(
            conn,
            &NewArtifactInput {
                project_id: &project_id,
                title: &title,
                artifact_type: &artifact_type,
                blocks: &blocks,
                manifest: &manifest,
                created_by: &created_by,
                template_key: &template_key,
            },
        )
    })?;

    load_detail(&artifact_id)
}

/// The artifact's pointer and state, read INSIDE a transaction.
///
/// Every mutation below reads through this rather than `load_summary`, because
/// `load_summary` takes the connection lock, releases it, and the transaction
/// then takes it again: another write can land in between, and a decision made
/// on the stale read ("the current revision is 4, append 5") is exactly the
/// race a compare-and-swap exists to close. Under `with_transaction` the global
/// connection mutex is held for the whole read → decide → write.
struct CurrentState {
    title: String,
    status: String,
    revision_id: String,
    revision_number: i64,
}

fn current_state(conn: &rusqlite::Connection, id: &str) -> Result<CurrentState, String> {
    let (title, status, revision_id, revision_number): (String, String, String, i64) = conn
        .query_row(
            "SELECT title, status, current_revision_id, current_revision_number FROM artifacts WHERE id = ?1",
            rusqlite::params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, Option<String>>(2)?.unwrap_or_default(), r.get(3)?)),
        )
        .map_err(|_| format!("No artifact with id \"{}\" exists.", id))?;
    Ok(CurrentState { title, status, revision_id, revision_number })
}

/// The one refusal for a write computed against a document that has moved on.
///
/// A caller that read revision N and saves after an edit made N+1 would, without
/// this, silently overwrite the newer content — the editor's autosave erasing an
/// Atlas edit it never displayed, or an Atlas patch reverting typing it never
/// read. `baseRevisionId` is optional so a caller that genuinely does not care
/// (the timing probe in the native suite) is unaffected; every UI and tool path
/// passes it.
fn refuse_if_stale(data: &serde_json::Value, state: &CurrentState) -> Result<(), String> {
    if let Some(base) = opt_str(data, "baseRevisionId") {
        if base != state.revision_id {
            return Err(format!(
                "The document changed since it was read (it is now revision {}). Nothing was changed.",
                state.revision_number
            ));
        }
    }
    Ok(())
}

/// Is this revision the source of a formal document?
///
/// A published revision is a RECORD: the publication's content hash and file
/// were produced from exactly these blocks, and the revision must keep saying
/// what was published for as long as the publication exists.
fn revision_is_published(conn: &rusqlite::Connection, revision_id: &str) -> Result<Option<String>, String> {
    let label: Option<String> = conn
        .query_row(
            "SELECT document_revision FROM artifact_publications WHERE revision_id = ?1 \
             ORDER BY created_at DESC LIMIT 1",
            rusqlite::params![revision_id],
            |r| r.get(0),
        )
        .map(Some)
        .or_else(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Ok(None),
            other => Err(other.to_string()),
        })?;
    Ok(label)
}

/// `published` means "a formal document exists for the CURRENT revision". The
/// moment a new revision is appended that stops being true, so the status goes
/// back to `draft`; `archived` is a user decision and is kept.
fn status_after_new_revision(status: &str) -> &str {
    if status == "published" {
        "draft"
    } else {
        status
    }
}

/// Append one revision and move the pointer, inside the caller's transaction.
#[allow(clippy::too_many_arguments)]
fn append_revision(
    conn: &rusqlite::Connection,
    id: &str,
    state: &CurrentState,
    title: &str,
    blocks_json: &str,
    change_summary: &str,
    manifest_json: &str,
    created_by: &str,
) -> Result<String, String> {
    let revision_id = new_id("rev");
    let revision_number = state.revision_number + 1;
    let now = now_ms();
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
    // The pointer only moves if it still points where this transaction read it.
    let moved = conn
        .execute(
            "UPDATE artifacts SET title = ?2, current_revision_id = ?3, current_revision_number = ?4, \
             status = ?5, updated_at = ?6 WHERE id = ?1 AND current_revision_id = ?7",
            rusqlite::params![
                id,
                title,
                revision_id,
                revision_number,
                status_after_new_revision(&state.status),
                now,
                state.revision_id
            ],
        )
        .map_err(|e| e.to_string())?;
    if moved != 1 {
        return Err("The document changed while it was being saved. Nothing was changed.".to_string());
    }
    Ok(revision_id)
}

/// Append a revision — the edit that is meant to be recoverable.
///
/// `data`: `{ id, blocks?, title?, changeSummary?, sourceManifest?, createdBy?, baseRevisionId? }`
/// The current title is the fallback, never the model's memory of it.
#[command]
pub fn artifact_update(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let id = str_field(&data, "id", "");
    if id.is_empty() {
        return Err("artifact_update needs the artifact id (or resolve it by name first).".to_string());
    }
    // Validate what the caller supplied before taking the lock.
    if let Some(blocks) = data.get("blocks") {
        validate_blocks(blocks)?;
    }
    if let Some(manifest) = data.get("sourceManifest") {
        validate_source_manifest(manifest)?;
    }
    let change_summary = str_field(&data, "changeSummary", "Edited");
    let created_by = str_field(&data, "createdBy", "user");

    database::with_transaction(|conn| {
        let state = current_state(conn, &id)?;
        refuse_if_stale(&data, &state)?;
        let (current_blocks, current_manifest): (String, String) = conn
            .query_row(
                "SELECT blocks_json, source_manifest FROM artifact_revisions WHERE id = ?1",
                rusqlite::params![state.revision_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| format!("Artifact \"{}\" has no current revision.", id))?;
        let title = opt_str(&data, "title").unwrap_or_else(|| state.title.clone());
        let blocks_json = match data.get("blocks") {
            Some(b) => serde_json::to_string(b).map_err(|e| e.to_string())?,
            None => current_blocks,
        };
        let manifest_json = match data.get("sourceManifest") {
            Some(m) => serde_json::to_string(m).map_err(|e| e.to_string())?,
            None => current_manifest,
        };
        append_revision(conn, &id, &state, &title, &blocks_json, &change_summary, &manifest_json, &created_by)?;
        Ok(())
    })?;

    load_detail(&id)
}

/// Update the CURRENT revision in place — the editor's autosave.
///
/// Typing is not a revision: a revision per keystroke-batch would make the
/// history unreadable and the "compare" feature useless. So a draft revision is
/// updated in place — its identity and number are unchanged; only its content
/// and title move, which is exactly what "the draft I am still writing" means.
///
/// Two exceptions, both about a revision that is no longer a private draft:
///
///   • **A published revision is never rewritten.** The publication's file and
///     content hash were produced from exactly these blocks. Typing after a
///     publication APPENDS a new working revision ("Edited after publication
///     01") and later autosaves update that one — so Document Revision 01 keeps
///     pointing at what was actually issued.
///   • **A moved document is never overwritten.** With `baseRevisionId`, a save
///     computed against revision N while the document is at N+1 (an Atlas edit
///     the editor had not loaded) is refused instead of erasing N+1.
#[command]
pub fn artifact_autosave(data: serde_json::Value) -> Result<ArtifactDetail, String> {
    let id = str_field(&data, "id", "");
    if id.is_empty() {
        return Err("artifact_autosave needs the artifact id.".to_string());
    }
    let blocks = data
        .get("blocks")
        .cloned()
        .ok_or_else(|| "autosave needs the document blocks.".to_string())?;
    validate_blocks(&blocks)?;
    let blocks_json = serde_json::to_string(&blocks).map_err(|e| e.to_string())?;

    database::with_transaction(|conn| {
        let state = current_state(conn, &id)?;
        if state.revision_id.is_empty() {
            return Err(format!("Artifact \"{}\" has no current revision to autosave.", id));
        }
        refuse_if_stale(&data, &state)?;
        let title = opt_str(&data, "title").unwrap_or_else(|| state.title.clone());

        if let Some(label) = revision_is_published(conn, &state.revision_id)? {
            let manifest_json: String = conn
                .query_row(
                    "SELECT source_manifest FROM artifact_revisions WHERE id = ?1",
                    rusqlite::params![state.revision_id],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            append_revision(
                conn,
                &id,
                &state,
                &title,
                &blocks_json,
                &format!("Edited after publication {}", label),
                &manifest_json,
                "user",
            )?;
            return Ok(());
        }

        let now = now_ms();
        conn.execute(
            "UPDATE artifact_revisions SET blocks_json = ?2, title = ?3 WHERE id = ?1",
            rusqlite::params![state.revision_id, blocks_json, title],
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
    let source = load_revision_row(&revision_id)?;
    if source.artifact_id != artifact_id {
        return Err(format!(
            "Revision \"{}\" belongs to a different artifact — nothing was changed.",
            revision_id
        ));
    }

    let created_by = str_field(&data, "createdBy", "user");
    let blocks_json = serde_json::to_string(&source.blocks).map_err(|e| e.to_string())?;
    let manifest_json = serde_json::to_string(&source.source_manifest).map_err(|e| e.to_string())?;
    let change_summary = format!("Restored revision {}", source.revision_number);

    database::with_transaction(|conn| {
        let state = current_state(conn, &artifact_id)?;
        append_revision(
            conn,
            &artifact_id,
            &state,
            &source.title,
            &blocks_json,
            &change_summary,
            &manifest_json,
            &created_by,
        )?;
        Ok(())
    })?;

    load_detail(&artifact_id)
}

// ── Publication ──────────────────────────────────────────────────────────────

/// What one publication stored — the file, the searchable document row and the
/// publication record, all three or none.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ArtifactPublishCommit {
    pub publication: ArtifactPublication,
    pub document_id: String,
    pub file_name: String,
    pub library_path: String,
}

/// The file name a publication is stored under: `<stem> <label>.<ext>`.
///
/// The stem is truncated on its own, BEFORE the label and extension are
/// appended. The previous shape sanitised the whole string to 120 characters,
/// so a long Icelandic title ("Framkvæmdaáætlun fyrir breytingar á
/// framleiðslugólfi — undirbúningur, niðurrif og framkvæmdir") lost the
/// revision label and the `.docx` extension, and two revisions of one document
/// collapsed onto the same file name.
pub fn publication_file_name(stem: &str, label: &str, ext: &str) -> String {
    let safe_stem = super::knowledge::sanitize_library_file_name(stem);
    let short: String = safe_stem.chars().take(100).collect::<String>().trim_end().to_string();
    let base = if short.is_empty() { "Skjal".to_string() } else { short };
    format!("{} {}.{}", base, label, ext)
}

/// Commit a publication: the bytes on disk, the `knowledge_base_documents` row,
/// the `artifact_publications` row and the artifact's status — as ONE unit.
///
/// Before this the renderer ran four separate IPC calls and reported "Nothing
/// was changed." when a later one failed, although the file (and sometimes the
/// document row) already existed; and a failed read-back after the record was
/// committed said the same about an artifact already marked published. Here:
///
///   • everything the database stores is written inside one `BEGIN IMMEDIATE`
///     transaction, so a failure leaves no document row, no publication and no
///     status change;
///   • the file is written INSIDE that transaction with `create_new` — a
///     formal document is never overwritten, even by a same-titled artifact in
///     the same library — and removed again if the transaction does not commit;
///   • the revision must still be the artifact's CURRENT revision, so an edit
///     that lands while the document is rendered is never silently published
///     under a label that describes different content;
///   • the label ("01", "02") is derived inside the transaction and must equal
///     the one the caller rendered into the document's own header and footer.
///
/// The content hash is computed HERE, from the bytes actually stored.
pub fn publish_commit_in(
    library_root: &std::path::Path,
    data: &serde_json::Value,
) -> Result<ArtifactPublishCommit, String> {
    use base64::Engine;
    use sha2::{Digest, Sha256};
    use std::io::Write;

    let artifact_id = str_field(data, "artifactId", "");
    let revision_id = str_field(data, "revisionId", "");
    let kb_id = str_field(data, "knowledgeBaseId", "");
    if artifact_id.is_empty() || revision_id.is_empty() || kb_id.is_empty() {
        return Err(
            "A publication must name the artifact, the revision it renders and the document library. Nothing was published."
                .to_string(),
        );
    }
    let format = str_field(data, "format", "docx");
    if !ARTIFACT_PUBLICATION_FORMATS.contains(&format.as_str()) {
        return Err(format!(
            "\"{}\" is not a supported document format. Valid values: {}. Nothing was published.",
            format,
            ARTIFACT_PUBLICATION_FORMATS.join(", ")
        ));
    }
    let expected_label = str_field(data, "expectedDocumentRevision", "");
    let stem = str_field(data, "fileStem", "Skjal");
    let b64 = data.get("base64Content").and_then(|v| v.as_str()).unwrap_or("");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("The document bytes were not valid base64 ({}). Nothing was published.", e))?;
    if bytes.is_empty() {
        return Err("The rendered document was empty. Nothing was published.".to_string());
    }
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let search_text = crate::text::truncate_chars(
        data.get("documentContent").and_then(|v| v.as_str()).unwrap_or(""),
        200_000,
    );
    let mime = str_field(
        data,
        "documentType",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    let extra_metadata = data
        .get("metadata")
        .cloned()
        .filter(|m| m.is_object())
        .unwrap_or_else(|| serde_json::json!({}));

    let written: std::cell::RefCell<Option<std::path::PathBuf>> = std::cell::RefCell::new(None);

    let result = database::with_transaction(|conn| {
        let state = current_state(conn, &artifact_id)?;
        if state.revision_id != revision_id {
            return Err(format!(
                "The document changed while it was being published (it is now revision {}). Nothing was published — publish again.",
                state.revision_number
            ));
        }
        let revision_number: i64 = conn
            .query_row(
                "SELECT revision_number FROM artifact_revisions WHERE id = ?1 AND artifact_id = ?2",
                rusqlite::params![revision_id, artifact_id],
                |r| r.get(0),
            )
            .map_err(|_| format!("Revision \"{}\" does not belong to this artifact. Nothing was published.", revision_id))?;
        let kb_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM knowledge_bases WHERE id = ?1",
                rusqlite::params![kb_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if kb_exists == 0 {
            return Err("The project document library does not exist. Nothing was published.".to_string());
        }
        // A new document revision with no change is a misleading formal
        // document: a reader of "02" expects something to have changed since
        // "01". Live, a failed edit followed by "publish 02" issued the same
        // revision twice under two labels.
        let already: Option<String> = conn
            .query_row(
                "SELECT document_revision FROM artifact_publications WHERE revision_id = ?1 ORDER BY created_at LIMIT 1",
                rusqlite::params![revision_id],
                |r| r.get(0),
            )
            .ok();
        if let Some(label) = already {
            return Err(format!(
                "This version of the document is already published as Document Revision {} — nothing has changed since. Edit the document first; a new document revision must render a new version. Nothing was published.",
                label
            ));
        }

        // The label is derived here, under the lock — never supplied.
        let prior: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM artifact_publications WHERE artifact_id = ?1",
                rusqlite::params![artifact_id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        let label = format!("{:02}", prior + 1);
        if !expected_label.is_empty() && expected_label != label {
            return Err(format!(
                "Another publication of this document landed at the same time (the next one is {}). Nothing was published — publish again.",
                label
            ));
        }

        // The file: never over an existing one.
        let dir = library_root.join(super::knowledge::sanitize_library_file_name(&kb_id));
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("The document library folder could not be created ({}). Nothing was published.", e))?;
        let primary = publication_file_name(&stem, &label, &format);
        let short_id: String = artifact_id.chars().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect();
        let mut candidates = vec![primary.clone()];
        let stem_only = primary.trim_end_matches(&format!(" {}.{}", label, format)).to_string();
        candidates.push(format!("{} ({}) {}.{}", stem_only, short_id, label, format));
        for n in 2..10 {
            candidates.push(format!("{} ({}-{}) {}.{}", stem_only, short_id, n, label, format));
        }
        let mut chosen: Option<(String, std::path::PathBuf)> = None;
        for name in candidates {
            let path = dir.join(&name);
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(mut file) => {
                    *written.borrow_mut() = Some(path.clone());
                    file.write_all(&bytes)
                        .and_then(|_| file.sync_all())
                        .map_err(|e| format!("The document file could not be written ({}). Nothing was published.", e))?;
                    chosen = Some((name, path));
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => {
                    return Err(format!("The document file could not be written ({}). Nothing was published.", e))
                }
            }
        }
        let (file_name, path) = chosen.ok_or_else(|| {
            "Every candidate file name for this document is already taken. Nothing was published.".to_string()
        })?;
        let library_path = path.to_string_lossy().to_string();

        // The searchable document row.
        let document_id = uuid::Uuid::new_v4().to_string();
        let now = now_ms();
        let mut metadata = extra_metadata.clone();
        if let Some(obj) = metadata.as_object_mut() {
            obj.insert("generated".into(), serde_json::json!(true));
            obj.insert("artifactId".into(), serde_json::json!(artifact_id));
            obj.insert("artifactRevisionId".into(), serde_json::json!(revision_id));
            obj.insert("artifactRevisionNumber".into(), serde_json::json!(revision_number));
            obj.insert("documentRevision".into(), serde_json::json!(label));
            obj.insert("format".into(), serde_json::json!(format));
            obj.insert("fileName".into(), serde_json::json!(file_name));
            obj.insert("libraryPath".into(), serde_json::json!(library_path));
            obj.insert("bytes".into(), serde_json::json!(bytes.len()));
            obj.insert("contentSha256".into(), serde_json::json!(sha));
        }
        conn.execute(
            "INSERT INTO knowledge_base_documents (id, knowledge_base_id, name, content, type, metadata, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
            rusqlite::params![
                document_id,
                kb_id,
                file_name,
                search_text,
                mime,
                serde_json::to_string(&metadata).map_err(|e| e.to_string())?,
                now
            ],
        )
        .map_err(|e| format!("The document could not be filed ({}). Nothing was published.", e))?;

        // The publication record.
        let publication_id = new_id("pub");
        conn.execute(
            "INSERT INTO artifact_publications (id, artifact_id, revision_id, revision_number, \
             document_revision, document_id, knowledge_base_id, format, file_name, library_path, \
             content_sha256, bytes, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            rusqlite::params![
                publication_id,
                artifact_id,
                revision_id,
                revision_number,
                label,
                document_id,
                kb_id,
                format,
                file_name,
                library_path,
                sha,
                bytes.len() as i64,
                now
            ],
        )
        .map_err(|e| format!("The publication could not be recorded ({}). Nothing was published.", e))?;

        let moved = conn
            .execute(
                "UPDATE artifacts SET status = 'published', published_document_id = ?2, updated_at = ?3 \
                 WHERE id = ?1 AND current_revision_id = ?4",
                rusqlite::params![artifact_id, document_id, now, revision_id],
            )
            .map_err(|e| format!("The artifact could not be marked published ({}). Nothing was published.", e))?;
        if moved != 1 {
            return Err("The document changed while it was being published. Nothing was published — publish again.".to_string());
        }

        let publication = conn
            .query_row(
                &format!("SELECT {} FROM artifact_publications WHERE id = ?1", PUBLICATION_COLUMNS),
                rusqlite::params![publication_id],
                row_to_publication,
            )
            .map_err(|e| format!("The publication could not be read back ({}). Nothing was published.", e))?;

        Ok(ArtifactPublishCommit { publication, document_id, file_name, library_path })
    });

    if result.is_err() {
        // The transaction rolled back; the file it wrote must not outlive it.
        if let Some(path) = written.borrow().as_ref() {
            let _ = std::fs::remove_file(path);
        }
    }
    result
}

/// The command half of `publish_commit_in`: resolves the app's library root.
///
/// `data`: `{ artifactId, revisionId, knowledgeBaseId, expectedDocumentRevision,
///            fileStem, format, base64Content, documentContent?, documentType?, metadata? }`
#[command]
pub fn artifact_publish_commit(
    app: tauri::AppHandle,
    data: serde_json::Value,
) -> Result<ArtifactPublishCommit, String> {
    use tauri::Manager;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}. Nothing was published.", e))?;
    let root = crate::paths::resolve_data_dir(&app_data).join("library");
    publish_commit_in(&root, &data)
}

#[command]
pub fn artifact_publication_list(
    artifact_id: String,
) -> Result<Vec<ArtifactPublication>, String> {
    load_publications(&artifact_id)
}

/// The security-relevant half of `artifact_publication_export`, pulled out as
/// a pure function (no `AppHandle`, so it is unit-testable): a stored
/// `library_path` is only ever read after it is canonicalized and proven to
/// sit inside the canonicalized library root — the same mandatory-root,
/// canonicalize-both-sides discipline `validate_path` (system.rs) uses for
/// the folder tools, so a tampered or future-refactored row can never be used
/// to read a file outside the app's own document library.
fn canonicalize_within_library(
    library_path: &str,
    library_root: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let canonical_root = std::fs::canonicalize(library_root)
        .map_err(|e| format!("The document library could not be located ({}).", e))?;
    let canonical_path = std::fs::canonicalize(library_path).map_err(|_| {
        "The published file is missing from disk — it may have been moved or deleted outside the app.".to_string()
    })?;
    if !canonical_path.starts_with(&canonical_root) {
        return Err("Refused: the publication's file is outside the app's document library.".to_string());
    }
    Ok(canonical_path)
}

/// Save a copy of an already-published document to a location the user
/// chooses, via the OS save dialog.
///
/// `artifact_publish_commit` files the DOCX into the app's own internal
/// library with no UI path back out to it — this closes that gap. It never
/// re-renders: it reads the EXACT bytes already on disk for that publication,
/// so what the user saves is byte-identical to what "01"/"02" actually is,
/// not a fresh render that could drift from the filed, versioned document.
#[command]
pub fn artifact_publication_export(
    app: tauri::AppHandle,
    publication_id: String,
) -> Result<serde_json::Value, String> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;

    let publication = load_publication(&publication_id)?;

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {}", e))?;
    let root = crate::paths::resolve_data_dir(&app_data).join("library");
    let canonical_path = canonicalize_within_library(&publication.library_path, &root)?;

    let bytes = std::fs::read(&canonical_path)
        .map_err(|e| format!("Failed to read the published file: {}", e))?;

    let filter_name = match publication.format.as_str() {
        "docx" => "Word Document",
        "pdf" => "PDF Document",
        _ => "Document",
    };

    let chosen = app
        .dialog()
        .file()
        .set_file_name(&publication.file_name)
        .add_filter(filter_name, &[publication.format.as_str()])
        .blocking_save_file();

    match chosen {
        Some(p) => {
            let dest = p.to_string();
            std::fs::write(&dest, &bytes).map_err(|e| format!("Failed to save file: {}", e))?;
            Ok(serde_json::json!({ "success": true, "path": dest }))
        }
        None => Ok(serde_json::json!({ "success": false, "cancelled": true })),
    }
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
    // `published` is a FACT — "a formal document exists for the current
    // revision" — and only `artifact_publish_commit` may assert it. Setting it by
    // hand would show a published badge with no document behind it.
    if status == "published" {
        return Err(
            "An artifact becomes published only by publishing it; the status cannot be set directly. Nothing was changed."
                .to_string(),
        );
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
pub fn artifact_delete(id: String) -> Result<usize, String> {
    // `load_summary` is the positive existence check (a fabricated id errors
    // here); rows affected makes the removal provable. 0 rows != success.
    load_summary(&id)?;
    database::execute("DELETE FROM artifacts WHERE id = ?1", &[&id])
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

    /// The same migrated on-disk database, but exposes the path so a test can
    /// open a SECOND real connection and contend for the write lock.
    fn with_db_path<T>(name: &str, f: impl FnOnce(&str) -> T) -> T {
        let path = std::env::temp_dir().join(format!(
            "gn_artifacts_concurrent_{}_{}.db",
            name,
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("init");
        let result = f(path.to_str().unwrap());
        let _ = std::fs::remove_file(&path);
        result
    }

    fn open_second_connection(path: &str) -> rusqlite::Connection {
        let conn = rusqlite::Connection::open(path).expect("second connection");
        conn.busy_timeout(std::time::Duration::from_millis(5000)).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )
        .unwrap();
        conn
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

    /// Two independent connections each believe the series is empty, exactly as
    /// two app processes do. The first insert holds the write lock; the second
    /// transaction must SEE the committed row and refuse. Result: one artifact,
    /// one revision, no orphaned revision chain.
    #[test]
    fn concurrent_creation_of_one_template_series_is_exactly_once() {
        with_db_path("template", |path| {
            seed_project("p1");
            let blocks = blocks_fixture();
            let manifest = serde_json::json!([]);
            let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
            let mut handles = Vec::new();

            for _ in 0..2 {
                let path = path.to_string();
                let blocks = blocks.clone();
                let manifest = manifest.clone();
                let barrier = barrier.clone();
                handles.push(std::thread::spawn(move || {
                    let conn = open_second_connection(&path);
                    barrier.wait();
                    conn.execute_batch("BEGIN IMMEDIATE").expect("begin immediate");
                    let result = create_artifact_row(
                        &conn,
                        &NewArtifactInput {
                            project_id: "p1",
                            title: "Weekly status report — Synthetic — 2026-11-06",
                            artifact_type: "weekly_report",
                            blocks: &blocks,
                            manifest: &manifest,
                            created_by: "user",
                            template_key: "weekly_status_v1:p1:2026-10-30:2026-11-06",
                        },
                    );
                    if result.is_ok() {
                        conn.execute_batch("COMMIT").expect("commit");
                    } else {
                        conn.execute_batch("ROLLBACK").expect("rollback");
                    }
                    result
                }));
            }

            let results: Vec<Result<String, String>> =
                handles.into_iter().map(|h| h.join().expect("thread")).collect();
            let created = results.iter().filter(|r| r.is_ok()).count();
            let refused = results.iter().filter(|r| r.is_err()).count();
            assert_eq!(created, 1, "exactly one create must win: {:?}", results);
            assert_eq!(refused, 1, "exactly one create must be refused: {:?}", results);
            assert!(
                results
                    .iter()
                    .filter_map(|r| r.as_ref().err())
                    .any(|e| e.contains("already exists")),
                "the loser must be refused by the series check, not by a generic failure: {:?}",
                results
            );

            let artifacts: i64 = database::query(
                "SELECT COUNT(*) FROM artifacts WHERE project_id = 'p1'",
                &[],
                |row| row.get(0),
            )
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
            let revisions: i64 = database::query(
                "SELECT COUNT(*) FROM artifact_revisions",
                &[],
                |row| row.get(0),
            )
            .unwrap()
            .into_iter()
            .next()
            .unwrap();
            assert_eq!(artifacts, 1, "one artifact series, never two");
            assert_eq!(revisions, 1, "one initial revision, never an orphaned chain");
        });
    }

    /// A template key is scoped to its project, and the empty key (every other
    /// artifact type) is never treated as one shared series.
    #[test]
    fn template_series_is_scoped_to_project_and_empty_keys_never_conflict() {
        with_db("template-scope", || {
            seed_project("p1");
            seed_project("p2");
            let make = |project: &str, key: &str| {
                artifact_create(serde_json::json!({
                    "projectId": project,
                    "title": format!("Report {}", key),
                    "artifactType": "weekly_report",
                    "templateKey": key,
                    "blocks": blocks_fixture()
                }))
            };
            make("p1", "weekly_status_v1:p1:2026-10-30:2026-11-06").expect("p1 series");
            make("p2", "weekly_status_v1:p1:2026-10-30:2026-11-06")
                .expect("the same key in another project is a different series");
            make("p1", "").expect("empty key 1");
            make("p1", "").expect("empty key 2");
            assert_eq!(artifact_list(Some("p1".into())).unwrap().len(), 3);
            assert_eq!(artifact_list(Some("p2".into())).unwrap().len(), 1);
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
    fn visual_evidence_names_one_source_and_refuses_paths() {
        with_db("visual", || {
            seed_project("p1");
            let detail = artifact_create(serde_json::json!({
                "projectId": "p1",
                "title": "Existing Conditions Survey",
                "artifactType": "freeform_professional",
                "blocks": [
                    { "id": "v1", "type": "visual_evidence", "sourceType": "source", "sourceId": "doc-1",
                      "caption": "West wall, existing condition", "viewLabel": "West",
                      "contentSha256": "a".repeat(64), "imageFormat": "png", "imageWidth": 1200, "imageHeight": 900 },
                    { "id": "p1b", "type": "paragraph", "text": "Survey before demolition." }
                ]
            }))
            .expect("a valid visual block must persist");
            assert_eq!(detail.revision.blocks[0]["type"], "visual_evidence");
            assert_eq!(detail.revision.blocks[0]["sourceId"], "doc-1");

            let cases = vec![
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "source" }]),
                    "names no source id",
                ),
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "communication", "sourceId": "x" }]),
                    "unsupported source type",
                ),
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "source", "sourceId": "x", "path": "C:/x.png" }]),
                    "carries \"path\"",
                ),
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "source", "sourceId": "x", "base64": "AAAA" }]),
                    "carries \"base64\"",
                ),
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "source", "sourceId": "x", "contentSha256": "not-a-hash" }]),
                    "invalid content hash",
                ),
                (
                    serde_json::json!([{ "id": "v", "type": "visual_evidence", "sourceType": "source", "sourceId": "x", "imageFormat": "exe" }]),
                    "unknown image format",
                ),
            ];
            for (blocks, needle) in cases {
                let err = artifact_create(serde_json::json!({
                    "projectId": "p1", "title": "X", "blocks": blocks
                }))
                .unwrap_err();
                assert!(err.contains(needle), "expected {:?} in: {}", needle, err);
            }
            // Only the one valid artifact may exist.
            assert_eq!(artifact_list(Some("p1".into())).unwrap().len(), 1);
        });
    }

    #[test]
    fn a_visual_source_manifest_entry_is_validated() {
        with_db("visual-manifest", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1",
                "title": "Survey",
                "blocks": [{ "id": "v1", "type": "visual_evidence", "sourceType": "source", "sourceId": "doc-1" }],
                "sourceManifest": [{
                    "sourceType": "source",
                    "sourceId": "doc-1",
                    "label": "wall-west.png",
                    "note": "included as visual evidence",
                    "visual": {
                        "contentSha256": "b".repeat(64),
                        "format": "png",
                        "width": 1200,
                        "height": 900,
                        "analysis": "ingest_vision",
                        "visionModel": "qwen3-vl:4b-instruct"
                    }
                }]
            }))
            .expect("a visual manifest entry must persist");
            let manifest = &created.revision.source_manifest;
            assert_eq!(manifest[0]["visual"]["analysis"], "ingest_vision");

            let bad = artifact_create(serde_json::json!({
                "projectId": "p1",
                "title": "Bad",
                "blocks": [{ "id": "v1", "type": "visual_evidence", "sourceType": "source", "sourceId": "doc-1" }],
                "sourceManifest": [{
                    "sourceType": "source",
                    "sourceId": "doc-1",
                    "visual": { "path": "C:/x.png" }
                }]
            }))
            .unwrap_err();
            assert!(bad.contains("carries \"path\""), "{}", bad);
        });
    }

    #[test]
    fn stage5_manifest_fields_validate_and_old_revisions_stay_immutable() {
        with_db("stage5-manifest", || {
            seed_project("p1");
            // A Stage-5 entry persists every optional semantic; a legacy entry
            // without them stays valid (backward compatible).
            let created = artifact_create(serde_json::json!({
                "projectId": "p1",
                "title": "Plan",
                "blocks": blocks_fixture(),
                "sourceManifest": [
                    {
                        "sourceType": "rfi", "sourceId": "rfi-1", "label": "RFI-031",
                        "note": "[reported]",
                        "sourceClass": "application_state",
                        "evidenceBasis": "canonical_application_state",
                        "currentness": "current",
                        "modality": "native_text"
                    },
                    { "sourceType": "source", "sourceId": "doc-legacy", "label": "Old drawing" }
                ]
            }))
            .expect("Stage-5 and legacy manifest entries must both persist");
            let rev1_manifest = created.revision.source_manifest.clone();
            assert_eq!(rev1_manifest[0]["sourceClass"], "application_state");
            assert_eq!(rev1_manifest[0]["note"], "[reported]");
            assert!(rev1_manifest[1].get("sourceClass").is_none(), "legacy entry stays as written");

            // An unknown value in any new field is refused, never stored.
            for (key, value, needle) in [
                ("sourceClass", "truth", "invalid sourceClass"),
                ("evidenceBasis", "vibes", "invalid evidenceBasis"),
                ("currentness", "fresh", "invalid currentness"),
                ("modality", "telepathy", "invalid modality"),
            ] {
                let mut entry = serde_json::json!({ "sourceType": "rfi", "sourceId": "rfi-1" });
                entry[key] = serde_json::json!(value);
                let err = artifact_create(serde_json::json!({
                    "projectId": "p1", "title": "Bad", "blocks": blocks_fixture(),
                    "sourceManifest": [entry]
                }))
                .unwrap_err();
                assert!(err.contains(needle), "expected {:?} in: {}", needle, err);
            }

            // A later revision's manifest does not rewrite the earlier snapshot.
            let _ = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "blocks": blocks_fixture(),
                "changeSummary": "Moved on",
                "sourceManifest": [{ "sourceType": "task", "sourceId": "t-9" }]
            }))
            .expect("revision 2 persists");
            let reread = artifact_revision_get(created.revision.id.clone()).unwrap().unwrap();
            assert_eq!(reread.source_manifest, rev1_manifest, "revision 1's manifest is immutable");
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

    // ── Publication (3.69.1: one transactional commit) ──────────────────────

    fn seed_kb(id: &str) {
        database::execute(
            "INSERT OR IGNORE INTO knowledge_bases (id, name, description, created_at, updated_at) \
             VALUES (?1, 'Skjöl', '', 1, 1)",
            &[&id],
        )
        .unwrap();
    }

    fn library_root(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("gn_artifact_lib_{}_{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        root
    }

    fn b64(bytes: &[u8]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn commit(root: &std::path::Path, artifact: &ArtifactDetail, label: &str, stem: &str, body: &[u8]) -> Result<ArtifactPublishCommit, String> {
        publish_commit_in(
            root,
            &serde_json::json!({
                "artifactId": artifact.summary.id,
                "revisionId": artifact.revision.id,
                "knowledgeBaseId": "kb1",
                "expectedDocumentRevision": label,
                "fileStem": stem,
                "format": "docx",
                "base64Content": b64(body),
                "documentContent": "Framkvæmdaáætlun — undirbúningur",
            }),
        )
    }

    fn count(sql: &str) -> i64 {
        database::query(sql, &[], |r| r.get(0)).unwrap().into_iter().next().unwrap_or(0)
    }

    fn files_in(root: &std::path::Path) -> Vec<String> {
        let dir = root.join("kb1");
        let mut names: Vec<String> = std::fs::read_dir(&dir)
            .map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).collect())
            .unwrap_or_default();
        names.sort();
        names
    }

    #[test]
    fn publication_labels_are_derived_and_every_document_is_kept() {
        with_db("publish", || {
            seed_project("p1");
            seed_kb("kb1");
            let root = library_root("labels");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();

            let p1 = commit(&root, &created, "01", "Plan — Framkvæmdaáætlun", b"rev-1 bytes").unwrap();
            assert_eq!(p1.publication.document_revision, "01");
            assert_eq!(p1.publication.revision_number, 1);
            assert_eq!(p1.file_name, "Plan — Framkvæmdaáætlun 01.docx");
            let after = artifact_get(created.summary.id.clone()).unwrap().unwrap();
            assert_eq!(after.summary.status, "published");
            assert_eq!(after.summary.last_publication_label, "01");
            assert_eq!(after.summary.published_document_id, p1.document_id);
            // The hash is computed from the stored bytes, not supplied.
            use sha2::{Digest, Sha256};
            assert_eq!(p1.publication.content_sha256, format!("{:x}", Sha256::digest(b"rev-1 bytes")));
            assert_eq!(std::fs::read(&p1.library_path).unwrap(), b"rev-1 bytes");

            let revised = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "v2" }],
                "changeSummary": "v2"
            }))
            .unwrap();
            assert_eq!(revised.summary.status, "draft", "a new revision is no longer the published one");

            let p2 = commit(&root, &revised, "02", "Plan — Framkvæmdaáætlun", b"rev-2 bytes").unwrap();
            assert_eq!(p2.publication.document_revision, "02");
            assert_eq!(p2.publication.revision_number, 2);
            // Both formal documents coexist, byte-for-byte.
            assert_eq!(std::fs::read(&p1.library_path).unwrap(), b"rev-1 bytes");
            assert_eq!(std::fs::read(&p2.library_path).unwrap(), b"rev-2 bytes");
            assert_eq!(files_in(&root).len(), 2);
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents WHERE knowledge_base_id = 'kb1'"), 2);
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn an_unchanged_version_is_never_issued_again_under_a_new_label() {
        // Live: a failed edit, then "publish 02", issued the same revision as
        // Document 01 and Document 02 — two formal revisions, no change.
        with_db("publish_no_change", || {
            seed_project("p1");
            seed_kb("kb1");
            let root = library_root("no_change");
            let created = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let p1 = commit(&root, &created, "01", "Plan — Framkvæmdaáætlun", b"rev-1 bytes").unwrap();
            let again = commit(&root, &created, "02", "Plan — Framkvæmdaáætlun", b"rev-1 bytes");
            let err = again.expect_err("the same revision must not be published twice");
            assert!(err.contains("already published as Document Revision 01"), "{}", err);
            assert!(err.ends_with("Nothing was published."), "{}", err);
            assert_eq!(count("SELECT COUNT(*) FROM artifact_publications"), 1);
            assert_eq!(files_in(&root).len(), 1, "no second file");
            assert_eq!(std::fs::read(&p1.library_path).unwrap(), b"rev-1 bytes");
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn a_same_titled_artifact_never_overwrites_another_formal_document() {
        with_db("publish_collision", || {
            seed_project("p1");
            seed_kb("kb1");
            let root = library_root("collision");
            let a = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let b = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let pa = commit(&root, &a, "01", "Plan — Framkvæmdaáætlun", b"A").unwrap();
            let pb = commit(&root, &b, "01", "Plan — Framkvæmdaáætlun", b"B").unwrap();
            assert_ne!(pa.library_path, pb.library_path, "the second document must get its own file");
            assert_eq!(std::fs::read(&pa.library_path).unwrap(), b"A", "the first formal document is untouched");
            assert_eq!(std::fs::read(&pb.library_path).unwrap(), b"B");
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn a_long_icelandic_title_keeps_its_revision_label_and_extension() {
        let stem = "Framkvæmdaáætlun fyrir breytingar á framleiðslugólfi í átöppunarsal — undirbúningur, niðurrif og framkvæmdir — Framkvæmdaáætlun";
        assert!(stem.chars().count() > 112, "the fixture must be long enough to have broken the old cut");
        let first = publication_file_name(stem, "01", "docx");
        let second = publication_file_name(stem, "02", "docx");
        assert!(first.ends_with(" 01.docx"), "{}", first);
        assert!(second.ends_with(" 02.docx"), "{}", second);
        assert_ne!(first, second);
        // The old whole-string cut is what lost the label: prove it would have.
        let old: String = format!("{} 01.docx", stem).chars().take(120).collect();
        assert!(!old.ends_with(".docx"), "the pre-fix shape really did truncate the extension");
    }

    #[test]
    fn a_failure_at_any_stage_publishes_nothing_and_leaves_no_file() {
        with_db("publish_failures", || {
            seed_project("p1");
            let root = library_root("failures");
            let created = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let before_docs = count("SELECT COUNT(*) FROM knowledge_base_documents");

            // 1. No library.
            let err = commit(&root, &created, "01", "Plan", b"x").unwrap_err();
            assert!(err.contains("library does not exist") && err.contains("Nothing was published"), "{}", err);
            seed_kb("kb1");

            // 2. A label the caller did not render.
            let err = commit(&root, &created, "02", "Plan", b"x").unwrap_err();
            assert!(err.contains("landed at the same time"), "{}", err);

            // 3. A revision that is no longer current.
            let stale = created.clone();
            let _ = artifact_update(serde_json::json!({
                "id": created.summary.id, "blocks": [{ "id": "p9", "type": "paragraph", "text": "moved on" }]
            }))
            .unwrap();
            let err = commit(&root, &stale, "01", "Plan", b"x").unwrap_err();
            assert!(err.contains("changed while it was being published"), "{}", err);
            let current = artifact_get(created.summary.id.clone()).unwrap().unwrap();

            // 4. The document row fails AFTER the file was written.
            database::execute(
                "CREATE TEMP TRIGGER inject_doc_failure BEFORE INSERT ON knowledge_base_documents \
                 BEGIN SELECT RAISE(ABORT, 'injected document failure'); END;",
                &[],
            )
            .unwrap();
            let err = commit(&root, &current, "01", "Plan", b"x").unwrap_err();
            assert!(err.contains("could not be filed") && err.contains("injected"), "{}", err);
            database::execute("DROP TRIGGER inject_doc_failure", &[]).unwrap();

            // 5. The publication row fails AFTER the file and the document row.
            database::execute(
                "CREATE TEMP TRIGGER inject_pub_failure BEFORE INSERT ON artifact_publications \
                 BEGIN SELECT RAISE(ABORT, 'injected publication failure'); END;",
                &[],
            )
            .unwrap();
            let err = commit(&root, &current, "01", "Plan", b"x").unwrap_err();
            assert!(err.contains("could not be recorded") && err.contains("injected"), "{}", err);
            database::execute("DROP TRIGGER inject_pub_failure", &[]).unwrap();

            // 6. The status update fails last.
            database::execute(
                "CREATE TEMP TRIGGER inject_status_failure BEFORE UPDATE OF status ON artifacts \
                 BEGIN SELECT RAISE(ABORT, 'injected status failure'); END;",
                &[],
            )
            .unwrap();
            let err = commit(&root, &current, "01", "Plan", b"x").unwrap_err();
            assert!(err.contains("could not be marked published"), "{}", err);
            database::execute("DROP TRIGGER inject_status_failure", &[]).unwrap();

            // Nothing from any of the six attempts survived.
            assert!(files_in(&root).is_empty(), "no orphan file: {:?}", files_in(&root));
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents"), before_docs, "no orphan document row");
            assert_eq!(count("SELECT COUNT(*) FROM artifact_publications"), 0, "no publication record");
            let after = artifact_get(created.summary.id.clone()).unwrap().unwrap();
            assert_eq!(after.summary.status, "draft", "the artifact was never marked published");
            assert_eq!(after.summary.published_document_id, "");

            // And the path still works afterwards.
            let ok = commit(&root, &after, "01", "Plan", b"x").unwrap();
            assert_eq!(ok.publication.document_revision, "01");
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn a_published_revision_is_never_rewritten_by_autosave() {
        with_db("published_immutable", || {
            seed_project("p1");
            seed_kb("kb1");
            let root = library_root("immutable");
            let created = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let published = commit(&root, &created, "01", "Plan", b"issued").unwrap();
            let issued_revision = artifact_revision_get(published.publication.revision_id.clone()).unwrap().unwrap();

            // The user keeps typing after the publication.
            let typed = artifact_autosave(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": created.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Typed after issue." }]
            }))
            .unwrap();
            assert_eq!(typed.summary.current_revision_number, 2, "typing after a publication starts a new working revision");
            assert_eq!(typed.revision.change_summary, "Edited after publication 01");
            assert_eq!(typed.summary.status, "draft");

            // Document Revision 01 still describes exactly what was issued.
            let still = artifact_revision_get(published.publication.revision_id.clone()).unwrap().unwrap();
            assert_eq!(still.blocks, issued_revision.blocks);
            assert_eq!(still.blocks, blocks_fixture());
            let publications = artifact_publication_list(created.summary.id.clone()).unwrap();
            assert_eq!(publications.len(), 1);
            assert_eq!(publications[0].revision_id, created.revision.id);
            assert_eq!(std::fs::read(&published.library_path).unwrap(), b"issued");

            // Further typing updates the NEW working revision in place.
            let more = artifact_autosave(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": typed.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Typed more." }]
            }))
            .unwrap();
            assert_eq!(more.summary.current_revision_number, 2);
            assert_eq!(more.revision.id, typed.revision.id);
            let _ = std::fs::remove_dir_all(&root);
        });
    }

    #[test]
    fn a_save_computed_against_an_older_revision_is_refused() {
        with_db("stale", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            // Atlas appends revision 2 while the editor still holds revision 1.
            let atlas = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": created.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Atlas moved the section." }],
                "createdBy": "atlas"
            }))
            .unwrap();
            // The editor's autosave, based on revision 1, must not erase it.
            let err = artifact_autosave(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": created.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Stale typing." }]
            }))
            .unwrap_err();
            assert!(err.contains("changed since it was read") && err.contains("Nothing was changed"), "{}", err);
            let err = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": created.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Stale revision." }]
            }))
            .unwrap_err();
            assert!(err.contains("changed since it was read"), "{}", err);
            let now = artifact_get(created.summary.id.clone()).unwrap().unwrap();
            assert_eq!(now.revision.id, atlas.revision.id);
            assert_eq!(now.revision.blocks[0]["text"], "Atlas moved the section.");
            assert_eq!(artifact_revision_list(created.summary.id).unwrap().len(), 2);
        });
    }

    #[test]
    fn published_is_a_fact_not_a_setting() {
        with_db("status_published", || {
            seed_project("p1");
            let created = artifact_create(serde_json::json!({ "projectId": "p1", "title": "Plan", "blocks": blocks_fixture() })).unwrap();
            let err = artifact_set_status(serde_json::json!({ "id": created.summary.id, "status": "published" })).unwrap_err();
            assert!(err.contains("only by publishing"), "{}", err);
            assert_eq!(artifact_get(created.summary.id.clone()).unwrap().unwrap().summary.status, "draft");
            // Archiving is still a user decision, and survives a new revision.
            artifact_set_status(serde_json::json!({ "id": created.summary.id, "status": "archived" })).unwrap();
            let revised = artifact_update(serde_json::json!({
                "id": created.summary.id, "blocks": [{ "id": "p1", "type": "paragraph", "text": "x" }]
            }))
            .unwrap();
            assert_eq!(revised.summary.status, "archived");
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
    fn deleting_a_work_product_removes_its_history_and_keeps_published_documents() {
        with_db("delete_chain", || {
            seed_project("p1");
            seed_kb("kb1");
            let root = library_root("delete_chain");
            let created = artifact_create(serde_json::json!({
                "projectId": "p1", "title": "Plan", "blocks": blocks_fixture()
            }))
            .unwrap();
            let second = artifact_update(serde_json::json!({
                "id": created.summary.id,
                "baseRevisionId": created.revision.id,
                "blocks": [{ "id": "p1", "type": "paragraph", "text": "Second revision." }],
                "changeSummary": "Second"
            }))
            .unwrap();
            let published = commit(&root, &second, "01", "Plan", b"issued").unwrap();
            assert_eq!(count("SELECT COUNT(*) FROM artifact_revisions"), 2);
            assert_eq!(count("SELECT COUNT(*) FROM artifact_publications"), 1);

            // Rows affected is the removal's proof — 1, never a silent no-op.
            let removed = artifact_delete(created.summary.id.clone()).unwrap();
            assert_eq!(removed, 1);
            assert!(artifact_get(created.summary.id.clone()).unwrap().is_none());
            assert_eq!(count("SELECT COUNT(*) FROM artifacts"), 0);
            assert_eq!(
                count("SELECT COUNT(*) FROM artifact_revisions"),
                0,
                "the revision history must not outlive the document"
            );
            assert_eq!(count("SELECT COUNT(*) FROM artifact_publications"), 0);

            // A PUBLISHED document is a project record: the library row and its
            // file stay, which is exactly what the delete confirmation says.
            assert_eq!(count("SELECT COUNT(*) FROM knowledge_base_documents"), 1);
            assert_eq!(std::fs::read(&published.library_path).unwrap(), b"issued");

            // Deleting an id that no longer exists is REFUSED, not "0 rows = done".
            let err = artifact_delete(created.summary.id).unwrap_err();
            assert!(err.starts_with("No artifact with id"), "{}", err);
            let _ = std::fs::remove_dir_all(&root);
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

    /// `canonicalize_within_library` — the security boundary
    /// `artifact_publication_export` refuses to read past. No `AppHandle`
    /// needed, so this proves the real check, not a stand-in for it.
    #[test]
    fn canonicalize_within_library_accepts_a_file_actually_inside_the_root() {
        let root = std::env::temp_dir().join(format!("gn_lib_ok_{}", std::process::id()));
        let kb_dir = root.join("kb_1");
        std::fs::create_dir_all(&kb_dir).unwrap();
        let file = kb_dir.join("Gátlisti — 01.docx");
        std::fs::write(&file, b"docx bytes").unwrap();

        let result = canonicalize_within_library(file.to_str().unwrap(), &root);

        std::fs::remove_dir_all(&root).unwrap();
        assert!(result.is_ok(), "a real file inside the library root must be accepted");
    }

    /// The exact class of bug `validate_path`'s own history warns about
    /// (CLAUDE.md, 3.64.1): a string-prefix check would accept
    /// `.../library-evil/x` as inside `.../library`. A sibling directory that
    /// merely SHARES the root's name as a prefix must still be refused.
    #[test]
    fn canonicalize_within_library_refuses_a_sibling_directory_sharing_the_prefix() {
        let root = std::env::temp_dir().join(format!("gn_lib_sib_{}", std::process::id()));
        let evil_root = std::env::temp_dir().join(format!("gn_lib_sib_{}-evil", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&evil_root).unwrap();
        let outside_file = evil_root.join("not-really-published.docx");
        std::fs::write(&outside_file, b"not a real publication").unwrap();

        let result = canonicalize_within_library(outside_file.to_str().unwrap(), &root);

        std::fs::remove_dir_all(&root).unwrap();
        std::fs::remove_dir_all(&evil_root).unwrap();
        assert!(result.is_err(), "a sibling directory sharing the root's name as a prefix must be refused");
        assert!(result.unwrap_err().contains("outside the app's document library"));
    }

    /// A publication row whose file has since been moved or deleted outside
    /// the app must fail with a reason a user can act on, never a panic.
    #[test]
    fn canonicalize_within_library_reports_a_missing_file_honestly() {
        let root = std::env::temp_dir().join(format!("gn_lib_missing_{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let never_written = root.join("never-written.docx");

        let result = canonicalize_within_library(never_written.to_str().unwrap(), &root);

        std::fs::remove_dir_all(&root).unwrap();
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("missing from disk"));
    }
}
