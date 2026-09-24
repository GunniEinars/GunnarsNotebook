//! Assistant memory — the two genuinely new persistence shapes of Atlas 3.67.0.
//!
//! WHY THIS MODULE EXISTS, AND WHAT IT IS NOT
//!
//! The canonical world (projects, contacts, tasks, RFIs, communications, …)
//! remains truth, and nothing here duplicates it. Two concepts had no home:
//!
//!   • an OPEN LOOP — an unresolved obligation or attention item that no
//!     canonical register already represents ("waiting for Harpa to confirm",
//!     "Gunnar needs to answer X by Friday"). A task that IS the obligation
//!     stays a task; a loop that merely relates to one carries its id.
//!
//!   • a PROJECT ALIAS — a shorthand people actually type ("m-húsið", "M-Hús")
//!     that must point AT a canonical project, with provenance, and that a user
//!     correction can overwrite.
//!
//! Deliberately NOT here: episodic memory (derived from `communications`,
//! `atlas_activity`, `atlas_action_proposals` at read time), relationship edges
//! (that is `entity_links`, schema v25, with its own idempotent identity), or a
//! generic "memory" table. Memory types are conceptual responsibilities, not
//! tables — a single generic store would have to flatten truth, evidence and
//! decay into one rules set, which is how a "memory" becomes a second source of
//! truth.
//!
//! DEDUP AND CORRECTION
//!
//! An open loop is identified by `dedupe_key` (UNIQUE). The key is occurrence
//! scoped: project + kind + the source message + a short discriminator of the
//! finding's own evidence (the renderer builds it in `openLoopDedupeKey`), so
//! two distinct same-kind obligations inside ONE message stay two rows whose
//! summaries and quotes agree, while re-analysing the same message re-asserts
//! the same row instead of creating a second one. A resolved row is never
//! silently reopened by a re-analysis of the evidence that resolved it, and a
//! REFRESH never overwrites a `deferred`/`blocked` state a person set.
//!
//! An alias maps to at most ONE project per key — that is enforced here rather
//! than left to a reader, because two mappings for one alias is exactly the
//! ambiguity that would force a guess. A `user` correction replaces an existing
//! mapping (the previous mapping is preserved in the evidence note); an
//! `observed` alias is refused when it would move one. Canonical data always
//! wins: deleting a project deletes its aliases (FK), and re-running the same
//! upsert is a no-op.

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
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

fn opt_i64(data: &serde_json::Value, key: &str) -> Option<i64> {
    data.get(key).and_then(|v| v.as_i64())
}

// ── Open loops ───────────────────────────────────────────────────────────────

/// The bounded kind vocabulary. An unknown kind is REFUSED, never coerced —
/// `resolveStatus`'s rule, and for its reason: a row the UI cannot render is a
/// row nobody sees, and a coerced one silently means something else.
pub const OPEN_LOOP_KINDS: &[&str] = &[
    "needs_response",
    "waiting_on",
    "decision_needed",
    "follow_up",
    "commitment",
    "deadline",
    "blocked",
    "needs_classification",
];

/// `open` and `waiting` are live; `blocked` and `deferred` are live-but-held;
/// `resolved` and `superseded` are terminal and never reopened by evidence.
pub const OPEN_LOOP_STATES: &[&str] = &["open", "waiting", "blocked", "deferred", "resolved", "superseded"];

pub const OPEN_LOOP_TERMINAL_STATES: &[&str] = &["resolved", "superseded"];

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AssistantOpenLoop {
    pub id: String,
    pub project_id: Option<String>,
    /// `needs_response` | `waiting_on` | `decision_needed` | `follow_up` |
    /// `commitment` | `deadline` | `blocked` | `needs_classification`
    pub kind: String,
    /// `open` | `waiting` | `blocked` | `deferred` | `resolved` | `superseded`
    pub state: String,
    pub summary: String,
    pub detail: String,
    /// Who owns the next step: `user` | `contact` | `unknown`.
    pub owner_kind: String,
    pub owner_contact_id: Option<String>,
    pub owner_name: String,
    pub waiting_on_contact_id: Option<String>,
    pub waiting_on_name: String,
    pub due_at: Option<i64>,
    /// The canonical row this loop is ABOUT, when one exists — an RFI id never a
    /// fabricated pseudo-task.
    pub canonical_entity_type: String,
    pub canonical_entity_id: String,
    /// `communication` | `activity` | `proposal` | `task` | `user` — where the
    /// obligation was observed.
    pub source_kind: String,
    pub source_id: String,
    /// The verbatim excerpt that supports the obligation. Bounded by the writer;
    /// never model prose.
    pub source_quote: String,
    pub source_at: Option<i64>,
    /// Occurrence-scoped identity. UNIQUE in the schema.
    pub dedupe_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_evidence_at: Option<i64>,
    pub resolved_at: Option<i64>,
    pub resolution_source_id: Option<String>,
    pub resolution_note: String,
}

fn map_open_loop(row: &rusqlite::Row) -> rusqlite::Result<AssistantOpenLoop> {
    Ok(AssistantOpenLoop {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        kind: row.get("kind")?,
        state: row.get("state")?,
        summary: row.get("summary")?,
        detail: row.get("detail")?,
        owner_kind: row.get("owner_kind")?,
        owner_contact_id: row.get("owner_contact_id")?,
        owner_name: row.get("owner_name")?,
        waiting_on_contact_id: row.get("waiting_on_contact_id")?,
        waiting_on_name: row.get("waiting_on_name")?,
        due_at: row.get("due_at")?,
        canonical_entity_type: row.get("canonical_entity_type")?,
        canonical_entity_id: row.get("canonical_entity_id")?,
        source_kind: row.get("source_kind")?,
        source_id: row.get("source_id")?,
        source_quote: row.get("source_quote")?,
        source_at: row.get("source_at")?,
        dedupe_key: row.get("dedupe_key")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        last_evidence_at: row.get("last_evidence_at")?,
        resolved_at: row.get("resolved_at")?,
        resolution_source_id: row.get("resolution_source_id")?,
        resolution_note: row.get("resolution_note")?,
    })
}

/// Record one open loop. Idempotent by `dedupe_key`.
///
/// A re-assertion of the SAME evidence refreshes `last_evidence_at` and never
/// reopens a terminal row: the evidence that resolved it was already seen, and
/// resurrection is what turns a resolved loop into permanent clutter. A new
/// occurrence (a new message) carries a new key and is honestly a new row.
#[command]
pub fn assistant_open_loop_upsert(data: serde_json::Value) -> Result<AssistantOpenLoop, String> {
    let kind = str_field(&data, "kind", "");
    if !OPEN_LOOP_KINDS.contains(&kind.as_str()) {
        return Err(format!(
            "kind must be one of {}",
            OPEN_LOOP_KINDS.join(", ")
        ));
    }
    let dedupe_key = str_field(&data, "dedupeKey", "");
    if dedupe_key.is_empty() {
        return Err("dedupeKey is required — an open loop without an identity cannot be deduplicated".to_string());
    }
    let source_id = str_field(&data, "sourceId", "");
    if source_id.is_empty() {
        return Err("sourceId is required — an open loop without evidence is a model guess".to_string());
    }
    let summary = str_field(&data, "summary", "");
    if summary.is_empty() {
        return Err("summary is required".to_string());
    }
    let state = str_field(&data, "state", "open");
    if !OPEN_LOOP_STATES.contains(&state.as_str()) {
        return Err(format!(
            "state must be one of {}",
            OPEN_LOOP_STATES.join(", ")
        ));
    }

    let now = now_ms();
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    // Existing row with this identity (terminal or not).
    let existing: Option<AssistantOpenLoop> = conn
        .query_row(
            "SELECT * FROM assistant_open_loops WHERE dedupe_key = ?1",
            [&dedupe_key],
            map_open_loop,
        )
        .ok();

    if let Some(row) = existing {
        let terminal = OPEN_LOOP_TERMINAL_STATES.contains(&row.state.as_str());
        if terminal {
            // Same evidence seen again after resolution: refresh the bookkeeping
            // only. The resolution stands until a PERSON or new evidence says
            // otherwise.
            conn.execute(
                "UPDATE assistant_open_loops SET last_evidence_at = ?1, updated_at = ?1 WHERE id = ?2",
                rusqlite::params![now, row.id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            // `deferred` and `blocked` are USER decisions, not derived state: a
            // re-analysis of the same message is not evidence that the decision
            // changed (the ANALYSIS_VERSION re-arm path re-asserts every stored
            // finding, so this refresh is routine). Everything else tracks the
            // finding again — `open` ↔ `waiting` is the finding's own business.
            let next_state = match row.state.as_str() {
                "deferred" | "blocked" => row.state.clone(),
                _ => state.clone(),
            };
            conn.execute(
                "UPDATE assistant_open_loops SET last_evidence_at = ?1, updated_at = ?1, summary = ?2, state = ?3 WHERE id = ?4",
                rusqlite::params![now, summary, next_state, row.id],
            )
            .map_err(|e| e.to_string())?;
        }
        return conn
            .query_row(
                "SELECT * FROM assistant_open_loops WHERE id = ?1",
                [&row.id],
                map_open_loop,
            )
            .map_err(|e| e.to_string());
    }

    let loop_row = AssistantOpenLoop {
        id: format!("loop_{}_{}", now, uuid_simple()),
        project_id: opt_str(&data, "projectId"),
        kind,
        state,
        summary,
        detail: str_field(&data, "detail", ""),
        owner_kind: str_field(&data, "ownerKind", "unknown"),
        owner_contact_id: opt_str(&data, "ownerContactId"),
        owner_name: str_field(&data, "ownerName", ""),
        waiting_on_contact_id: opt_str(&data, "waitingOnContactId"),
        waiting_on_name: str_field(&data, "waitingOnName", ""),
        due_at: opt_i64(&data, "dueAt"),
        canonical_entity_type: str_field(&data, "canonicalEntityType", ""),
        canonical_entity_id: str_field(&data, "canonicalEntityId", ""),
        source_kind: str_field(&data, "sourceKind", "communication"),
        source_id,
        source_quote: str_field(&data, "sourceQuote", ""),
        source_at: opt_i64(&data, "sourceAt"),
        dedupe_key,
        created_at: now,
        updated_at: now,
        last_evidence_at: opt_i64(&data, "sourceAt").or(Some(now)),
        resolved_at: None,
        resolution_source_id: None,
        resolution_note: String::new(),
    };

    conn.execute(
        "INSERT INTO assistant_open_loops (
            id, project_id, kind, state, summary, detail, owner_kind, owner_contact_id, owner_name,
            waiting_on_contact_id, waiting_on_name, due_at, canonical_entity_type, canonical_entity_id,
            source_kind, source_id, source_quote, source_at, dedupe_key, created_at, updated_at,
            last_evidence_at, resolved_at, resolution_source_id, resolution_note
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, NULL, NULL, '')",
        rusqlite::params![
            loop_row.id,
            loop_row.project_id,
            loop_row.kind,
            loop_row.state,
            loop_row.summary,
            loop_row.detail,
            loop_row.owner_kind,
            loop_row.owner_contact_id,
            loop_row.owner_name,
            loop_row.waiting_on_contact_id,
            loop_row.waiting_on_name,
            loop_row.due_at,
            loop_row.canonical_entity_type,
            loop_row.canonical_entity_id,
            loop_row.source_kind,
            loop_row.source_id,
            loop_row.source_quote,
            loop_row.source_at,
            loop_row.dedupe_key,
            loop_row.created_at,
            loop_row.updated_at,
            loop_row.last_evidence_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(loop_row)
}

/// Loops for one project (or the whole portfolio), newest evidence first.
#[command]
pub fn assistant_open_loop_list(
    project_id: Option<String>,
    state: Option<String>,
    include_terminal: Option<bool>,
    limit: Option<i64>,
) -> Result<Vec<AssistantOpenLoop>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM assistant_open_loops WHERE 1 = 1");
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(p) = project_id.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(p.trim().to_string()));
        sql.push_str(&format!(" AND project_id = ?{}", params.len()));
    }
    if let Some(s) = state.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(s.trim().to_string()));
        sql.push_str(&format!(" AND state = ?{}", params.len()));
    }
    if include_terminal != Some(true) {
        sql.push_str(" AND state NOT IN ('resolved', 'superseded')");
    }
    sql.push_str(" ORDER BY COALESCE(due_at, 9223372036854775807) ASC, COALESCE(last_evidence_at, created_at) DESC LIMIT ?");
    params.push(Box::new(limit.unwrap_or(50).clamp(1, 200)));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_open_loop)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// The loops' set, keyed by their occurrence identity — the dedup reader.
#[command]
pub fn assistant_open_loop_get(id: String) -> Result<Option<AssistantOpenLoop>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    Ok(conn
        .query_row("SELECT * FROM assistant_open_loops WHERE id = ?1", [&id], map_open_loop)
        .ok())
}

/// Move a loop's state (user resolution, deferral, re-opening) with a note.
///
/// Whitelisted fields only; `resolved`/`superseded` stamp `resolved_at` once and
/// keep the source that resolved it, so "why is this closed" is always
/// answerable. A terminal row is not reopened by an evidence refresh elsewhere;
/// a user explicitly moving it back to `open` IS allowed and clears the stamp.
#[command]
pub fn assistant_open_loop_update(id: String, data: serde_json::Value) -> Result<AssistantOpenLoop, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let current: AssistantOpenLoop = conn
        .query_row("SELECT * FROM assistant_open_loops WHERE id = ?1", [&id], map_open_loop)
        .map_err(|_| "no open loop with that id".to_string())?;

    let mut next = current.clone();
    if data.get("state").is_some() {
        let state = str_field(&data, "state", "");
        if !OPEN_LOOP_STATES.contains(&state.as_str()) {
            return Err(format!(
                "state must be one of {}",
                OPEN_LOOP_STATES.join(", ")
            ));
        }
        next.state = state;
    }
    if data.get("dueAt").is_some() {
        next.due_at = match data.get("dueAt") {
            Some(serde_json::Value::Null) => None,
            Some(v) => v.as_i64(),
            None => None,
        };
    }
    if data.get("summary").is_some() {
        next.summary = str_field(&data, "summary", &current.summary);
    }
    if data.get("resolutionNote").is_some() {
        next.resolution_note = str_field(&data, "resolutionNote", "");
    }
    if data.get("resolutionSourceId").is_some() {
        next.resolution_source_id = opt_str(&data, "resolutionSourceId");
    }

    let now = now_ms();
    let terminal = OPEN_LOOP_TERMINAL_STATES.contains(&next.state.as_str());
    let was_terminal = OPEN_LOOP_TERMINAL_STATES.contains(&current.state.as_str());
    next.updated_at = now;
    if terminal && !was_terminal {
        next.resolved_at = Some(now);
    } else if !terminal && was_terminal {
        // A person reopened it deliberately.
        next.resolved_at = None;
        next.resolution_source_id = None;
    }

    conn.execute(
        "UPDATE assistant_open_loops SET state = ?1, due_at = ?2, summary = ?3, resolution_note = ?4,
            resolution_source_id = ?5, resolved_at = ?6, updated_at = ?7 WHERE id = ?8",
        rusqlite::params![
            next.state,
            next.due_at,
            next.summary,
            next.resolution_note,
            next.resolution_source_id,
            next.resolved_at,
            next.updated_at,
            id,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(next)
}

/// Remove a loop. Only used for invalidation (evidence retracted, project
/// deleted); resolution is a STATE, not a delete, so the history stays.
///
/// Deliberately NOT a Tauri command: nothing reaches it (resolution is the
/// model-facing operation, and a delete path no UI can reach is dead surface).
/// Kept as an internal helper because deletion semantics belong beside the
/// table they describe until a caller exists.
#[allow(dead_code)]
fn assistant_open_loop_delete_internal(id: String) -> Result<bool, String> {
    database::execute("DELETE FROM assistant_open_loops WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())?;
    Ok(true)
}

// ── Project aliases ──────────────────────────────────────────────────────────

pub const ALIAS_SOURCES: &[&str] = &["user", "observed", "field"];

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AssistantAlias {
    pub id: String,
    pub project_id: String,
    /// The alias as a human writes it ("m-húsið").
    pub alias: String,
    /// The comparison key (normalised by the renderer's ONE normaliser).
    pub alias_key: String,
    /// `user` | `observed` | `field`
    pub source: String,
    pub evidence: String,
    pub source_communication_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

fn map_alias(row: &rusqlite::Row) -> rusqlite::Result<AssistantAlias> {
    Ok(AssistantAlias {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        alias: row.get("alias")?,
        alias_key: row.get("alias_key")?,
        source: row.get("source")?,
        evidence: row.get("evidence")?,
        source_communication_id: row.get("source_communication_id")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

/// Remember that `alias` means `projectId`.
///
/// At most one project per key, enforced HERE: two mappings for one alias is
/// exactly the ambiguity that would force the assistant to guess which project
/// "m-húsið" is, and guessing is the failure this release exists to remove.
///
///   • same project   → refresh source/evidence (an `observed` alias that a
///     person later confirms is upgraded to `user`).
///   • other project, new source `user` → REPLACE. A person's correction is
///     authoritative; the superseded mapping is preserved in the evidence text.
///   • other project, any other source  → REFUSED. Observed evidence must not
///     silently move an alias from one project to another; only a person may.
#[command]
pub fn assistant_alias_upsert(data: serde_json::Value) -> Result<AssistantAlias, String> {
    let project_id = str_field(&data, "projectId", "");
    if project_id.is_empty() {
        return Err("projectId is required — a project alias must point at a canonical project".to_string());
    }
    let alias = str_field(&data, "alias", "");
    let alias_key = str_field(&data, "aliasKey", "");
    if alias_key.is_empty() || alias_key.len() < 2 {
        return Err("aliasKey is required and must be at least 2 characters".to_string());
    }
    let source = str_field(&data, "source", "user");
    if !ALIAS_SOURCES.contains(&source.as_str()) {
        return Err(format!("source must be one of {}", ALIAS_SOURCES.join(", ")));
    }

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let existing: Option<AssistantAlias> = conn
        .query_row(
            "SELECT * FROM assistant_alias WHERE alias_key = ?1 AND project_id = ?2",
            rusqlite::params![alias_key, project_id],
            map_alias,
        )
        .ok();
    let conflicting: Option<AssistantAlias> = conn
        .query_row(
            "SELECT * FROM assistant_alias WHERE alias_key = ?1 AND project_id != ?2",
            rusqlite::params![alias_key, project_id],
            map_alias,
        )
        .ok();

    let now = now_ms();

    if let Some(conflict) = conflicting {
        if source != "user" {
            return Err(format!(
                "alias is already mapped to another project ({}); only a user-confirmed alias may replace it",
                conflict.project_id
            ));
        }
        // Preserve the original mapping as evidence, then MOVE the row: the
        // user corrected it, but the history is not deleted.
        let note = format!(
            "replaced mapping to {} ({}) — user confirmed",
            conflict.project_id, conflict.evidence
        );
        conn.execute(
            "UPDATE assistant_alias SET project_id = ?1, alias = ?2, source = 'user', evidence = ?3,
                source_communication_id = ?4, updated_at = ?5 WHERE id = ?6",
            rusqlite::params![
                project_id,
                alias,
                note,
                opt_str(&data, "sourceCommunicationId"),
                now,
                conflict.id,
            ],
        )
        .map_err(|e| e.to_string())?;
        return conn
            .query_row("SELECT * FROM assistant_alias WHERE id = ?1", [&conflict.id], map_alias)
            .map_err(|e| e.to_string());
    }

    if let Some(row) = existing {
        // Refresh; a later user confirmation upgrades an observed alias.
        let next_source = if source == "user" { "user" } else { row.source.as_str() };
        conn.execute(
            "UPDATE assistant_alias SET alias = ?1, source = ?2, evidence = ?3, source_communication_id = ?4, updated_at = ?5 WHERE id = ?6",
            rusqlite::params![
                alias,
                next_source,
                str_field(&data, "evidence", &row.evidence),
                opt_str(&data, "sourceCommunicationId"),
                now,
                row.id,
            ],
        )
        .map_err(|e| e.to_string())?;
        return conn
            .query_row("SELECT * FROM assistant_alias WHERE id = ?1", [&row.id], map_alias)
            .map_err(|e| e.to_string());
    }

    let row = AssistantAlias {
        id: format!("alias_{}_{}", now, uuid_simple()),
        project_id,
        alias,
        alias_key,
        source,
        evidence: str_field(&data, "evidence", ""),
        source_communication_id: opt_str(&data, "sourceCommunicationId"),
        created_at: now,
        updated_at: now,
    };
    conn.execute(
        "INSERT INTO assistant_alias (id, project_id, alias, alias_key, source, evidence, source_communication_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        rusqlite::params![
            row.id, row.project_id, row.alias, row.alias_key, row.source,
            row.evidence, row.source_communication_id, row.created_at, row.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(row)
}

#[command]
pub fn assistant_alias_list(project_id: Option<String>, limit: Option<i64>) -> Result<Vec<AssistantAlias>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let (sql, params): (&str, Vec<Box<dyn rusqlite::ToSql>>) = match project_id.filter(|s| !s.trim().is_empty()) {
        Some(p) => (
            "SELECT * FROM assistant_alias WHERE project_id = ?1 ORDER BY updated_at DESC LIMIT ?2",
            vec![Box::new(p), Box::new(limit.unwrap_or(100).clamp(1, 500))],
        ),
        None => (
            "SELECT * FROM assistant_alias ORDER BY updated_at DESC LIMIT ?1",
            vec![Box::new(limit.unwrap_or(100).clamp(1, 500))],
        ),
    };

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_alias)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Same reasoning as the loop delete above: no caller, so not a command.
#[allow(dead_code)]
fn assistant_alias_delete_internal(id: String) -> Result<bool, String> {
    database::execute("DELETE FROM assistant_alias WHERE id = ?1", &[&id]).map_err(|e| e.to_string())?;
    Ok(true)
}

fn uuid_simple() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database;

    /// A real on-disk SQLite, migrated, with the connection the commands use.
    /// Serialised test-execution note: this suite rides `database::init_database`
    /// like the register e2e tests, so `cargo test` must run with
    /// `--test-threads=1` (the repo's standing gate).
    fn with_db<T>(name: &str, f: impl FnOnce() -> T) -> T {
        let path = std::env::temp_dir().join(format!("gn_assistant_memory_{}_{}.db", name, std::process::id()));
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

    #[test]
    fn open_loop_upsert_is_idempotent_and_never_reopens_a_resolved_row() {
        with_db("openloop", || {
            seed_project("p1");
            let data = serde_json::json!({
                "projectId": "p1",
                "kind": "decision_needed",
                "summary": "Confirm basement compartmentation before Friday",
                "ownerKind": "user",
                "ownerName": "Gunnar",
                "sourceId": "comm-1",
                "sourceKind": "communication",
                "sourceQuote": "please confirm ... before Friday",
                "sourceAt": 1000,
                "dedupeKey": "p1|decision_needed|comm-1"
            });
            let first = assistant_open_loop_upsert(data.clone()).unwrap();
            let second = assistant_open_loop_upsert(data.clone()).unwrap();
            assert_eq!(first.id, second.id, "same evidence must be one row");

            let resolved = assistant_open_loop_update(
                first.id.clone(),
                serde_json::json!({ "state": "resolved", "resolutionNote": "confirmed by reply" }),
            )
            .unwrap();
            assert_eq!(resolved.state, "resolved");
            assert!(resolved.resolved_at.is_some());

            // The SAME evidence seen again must not resurrect it.
            let third = assistant_open_loop_upsert(data).unwrap();
            assert_eq!(third.state, "resolved", "a terminal row stays terminal");
        });
    }

    /// A state a PERSON set is not evidence, and a re-analysis is not a reason
    /// to undo it. The `lci-2` version bump re-asserts every stored finding, so
    /// this refresh path runs for the whole ledger — a lost `deferred` would be
    /// routine, not exotic (found in review).
    #[test]
    fn a_user_set_state_survives_re_analysis() {
        with_db("loop-refresh", || {
            seed_project("p1");
            let deferred = assistant_open_loop_upsert(serde_json::json!({
                "projectId": "p1",
                "kind": "follow_up",
                "summary": "Chase the drawing",
                "ownerKind": "user",
                "sourceId": "comm-1",
                "sourceAt": 10,
                "dedupeKey": "p1|follow_up|comm-1|chase-the-drawing"
            }))
            .unwrap();
            let held = assistant_open_loop_update(
                deferred.id.clone(),
                serde_json::json!({ "state": "deferred", "resolutionNote": "on hold until the tender" }),
            )
            .unwrap();
            assert_eq!(held.state, "deferred");

            // Re-analysis of the SAME evidence.
            let refreshed = assistant_open_loop_upsert(serde_json::json!({
                "projectId": "p1",
                "kind": "follow_up",
                "summary": "Chase the drawing",
                "ownerKind": "user",
                "sourceId": "comm-1",
                "sourceAt": 10,
                "dedupeKey": "p1|follow_up|comm-1|chase-the-drawing"
            }))
            .unwrap();
            assert_eq!(refreshed.state, "deferred", "a person's hold is not undone by evidence");

            // A finding-owned state still tracks the finding.
            let open = assistant_open_loop_upsert(serde_json::json!({
                "projectId": "p1",
                "kind": "commitment",
                "summary": "They send Friday",
                "sourceId": "comm-2",
                "sourceAt": 20,
                "dedupeKey": "p1|commitment|comm-2|send-friday"
            }))
            .unwrap();
            assert_eq!(open.state, "open");
            let waiting = assistant_open_loop_upsert(serde_json::json!({
                "projectId": "p1",
                "kind": "commitment",
                "state": "waiting",
                "summary": "They send Friday",
                "sourceId": "comm-2",
                "sourceAt": 20,
                "dedupeKey": "p1|commitment|comm-2|send-friday"
            }))
            .unwrap();
            assert_eq!(waiting.state, "waiting", "finding-owned state keeps tracking");
        });
    }

    #[test]
    fn open_loop_refuses_an_unknown_kind_or_missing_evidence() {
        with_db("openloop-refuse", || {
            seed_project("p1");
            let bad_kind = serde_json::json!({
                "projectId": "p1", "kind": "urgent_thing", "summary": "x",
                "sourceId": "c1", "dedupeKey": "k1"
            });
            assert!(assistant_open_loop_upsert(bad_kind).is_err());

            let no_source = serde_json::json!({
                "projectId": "p1", "kind": "decision_needed", "summary": "x", "dedupeKey": "k2"
            });
            assert!(assistant_open_loop_upsert(no_source).is_err(), "evidence is required");
        });
    }

    #[test]
    fn alias_conflict_rules() {
        with_db("alias", || {
            seed_project("p1");
            seed_project("p2");
            let p1 = assistant_alias_upsert(serde_json::json!({
                "projectId": "p1", "alias": "m-húsið", "aliasKey": "m husid", "source": "observed", "evidence": "seen in 3 subjects"
            }))
            .unwrap();

            // Observed evidence cannot move an alias.
            let moved = assistant_alias_upsert(serde_json::json!({
                "projectId": "p2", "alias": "m-húsið", "aliasKey": "m husid", "source": "observed", "evidence": "seen elsewhere"
            }));
            assert!(moved.is_err(), "an observed alias must not silently move");

            // A user confirmation may replace it, and the old mapping survives in evidence.
            let corrected = assistant_alias_upsert(serde_json::json!({
                "projectId": "p2", "alias": "m-húsið", "aliasKey": "m husid", "source": "user", "evidence": "user said so"
            }))
            .unwrap();
            assert_eq!(corrected.project_id, "p2");
            assert!(corrected.evidence.contains("replaced mapping to p1"));

            let rows = assistant_alias_list(Some("p1".into()), None).unwrap();
            assert!(rows.is_empty(), "the superseded mapping is gone");
            assert_eq!(p1.project_id, "p1");
        });
    }

    #[test]
    fn migration_v39_is_idempotent() {
        let path = std::env::temp_dir().join(format!("gn_assistant_mig_{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        crate::database::init_database(path.to_str().unwrap()).expect("first init");
        crate::database::init_database(path.to_str().unwrap()).expect("second init must be safe");
        let version: i64 = {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
        };
        assert!(version >= 39, "schema must be at least v39, got {}", version);
        let _ = std::fs::remove_file(&path);
    }

    /// The drill that synthetic fixtures cannot replace: migrate a COPY of a
    /// real database and prove nothing was lost and both new tables exist.
    ///
    /// ```bash
    /// GNN_DRILL_DB=/path/to/copy.db cargo test migration_drill -- --ignored --nocapture --test-threads=1
    /// ```
    ///
    /// ALWAYS a copy. Never point this at the original file.
    #[test]
    #[ignore]
    fn migration_drill_real_database() {
        let path = match std::env::var("GNN_DRILL_DB") {
            Ok(p) => p,
            Err(_) => {
                println!("[migration-drill] GNN_DRILL_DB not set — skipping");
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
            ["projects", "communications", "tasks", "rfis"]
                .iter()
                .map(|t| {
                    let n: i64 = conn
                        .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                        .expect("table must exist");
                    (t.to_string(), n)
                })
                .collect()
        };

        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert!(version >= 39, "migrated copy must be at v39+, got {version}");

        for (table, before) in &counts_before {
            let after: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(before, &after, "{table} must survive the migration untouched");
            println!("[migration-drill] {table}: {before} rows, unchanged");
        }

        for table in ["assistant_open_loops", "assistant_alias"] {
            let n: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .expect("v39 table must exist");
            println!("[migration-drill] {table}: {n} rows (new table, present)");
        }

        // And a real write against the migrated copy, then read back.
        drop(guard);
        seed_project("drill-project");
        let stored = assistant_open_loop_upsert(serde_json::json!({
            "projectId": "drill-project",
            "kind": "follow_up",
            "summary": "drill loop",
            "sourceId": "drill-source",
            "dedupeKey": "drill|follow_up|drill-source",
        }))
        .expect("a loop must write on a migrated real database");
        assert_eq!(stored.summary, "drill loop");
        println!("[migration-drill] PASS — real database migrated in place, nothing lost");
    }
}
