/**
 * Live Communications Intelligence — the communications ledger.
 *
 * One normalized read model over the external communications Atlas is allowed to
 * read (classic Outlook, read-only). It answers a question no existing table
 * could:
 *
 *   "Which external message is this, and what has Atlas already concluded
 *    about it for which project?"
 *
 * Why its own table:
 *   - `email_intel` is the USER-VISIBLE Email Register. Auto-filing every message
 *     into it would flood a project record the PM is meant to trust, which is
 *     why the inbox watcher deliberately never writes there. It also carries no
 *     provider identity, no thread id and no analysis state, so it cannot be the
 *     dedup boundary — the same mail seen ten times would be ten rows.
 *   - `atlas_activity` records what Atlas DID or OBSERVED. A communication is
 *     evidence, not a ledger entry, and it must survive independently of whether
 *     anything was concluded from it.
 *
 * The exactly-once property lives HERE, in a UNIQUE index over
 * `(provider, external_id)` — canonical provider identity, never subject or body
 * text. A restart, a re-poll over an overlapping window and a catch-up after the
 * app was closed all collapse onto one row.
 *
 * This module stores only what the product needs (identity, subject, a normalized
 * body, participants, project association, analysis state). It never writes to
 * the external account: every read comes from `fetch_inbox` / calendar commands,
 * which are strictly read-only.
 */

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

/// `email` | `meeting` — the two normalized shapes the product reasons about.
/// A meeting carries `end_timestamp`; an email does not use it.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct Communication {
    pub id: String,
    /// `'outlook'` — the only external source in v1.
    pub provider: String,
    /// Mailbox identity when the provider reports one, else `''`.
    pub account: String,
    /// Canonical provider identity (Outlook EntryID).
    pub external_id: String,
    /// Conversation identity (Outlook ConversationID) — the thread-memory key.
    pub thread_id: String,
    /// `'email'` | `'meeting'`
    pub kind: String,
    pub subject: String,
    /// Normalized content: the message body, or a meeting's body/agenda text.
    pub body_text: String,
    /// Received time (email) / start time (meeting), epoch ms.
    pub timestamp: i64,
    /// Meeting end. `None` for email.
    pub end_timestamp: Option<i64>,
    pub sender_name: String,
    pub sender_email: String,
    /// JSON array of `{ name, email }`.
    pub participants: String,
    pub project_id: Option<String>,
    /// `trusted` | `ambiguous` | `unresolved` | `none`.
    /// `none` means the user said it is not project-related; it is never asked again.
    pub association_state: String,
    /// Why it matched (the `matchedOn` reason) — inspectable, never model prose.
    pub association_evidence: String,
    /// `number` | `name` | `token` | `abbreviation` | `contact` | `thread` | `entity` | `user` | `none`
    pub association_source: String,
    /// JSON array of candidate projects when `ambiguous`.
    pub association_candidates: String,
    /// `pending` | `analyzed` | `failed` | `skipped`
    pub analysis_state: String,
    /// The analysis contract version that produced `analysis_json`.
    pub analysis_version: String,
    /// The VALIDATED analysis result (summary + findings). `''` before an analysis.
    pub analysis_json: String,
    pub analysis_error: String,
    pub analysis_attempts: i64,
    pub analysis_at: Option<i64>,
    /// The user classified this as not project-related.
    pub dismissed: bool,
    /// Bounded provider detail kept for audit (sender list, attachment NAMES, …).
    /// Never the full provider response.
    pub raw_metadata: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// The result of an ingest: the row (new or existing) plus whether this call
/// actually created it. The caller needs the distinction to report truthfully —
/// "already known" is not "ingested again".
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct CommunicationUpsertResult {
    pub record: Communication,
    pub created: bool,
}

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

fn map_communication(row: &rusqlite::Row) -> rusqlite::Result<Communication> {
    Ok(Communication {
        id: row.get("id")?,
        provider: row.get("provider")?,
        account: row.get("account")?,
        external_id: row.get("external_id")?,
        thread_id: row.get("thread_id")?,
        kind: row.get("kind")?,
        subject: row.get("subject")?,
        body_text: row.get("body_text")?,
        timestamp: row.get("timestamp")?,
        end_timestamp: row.get("end_timestamp")?,
        sender_name: row.get("sender_name")?,
        sender_email: row.get("sender_email")?,
        participants: row.get("participants")?,
        project_id: row.get("project_id")?,
        association_state: row.get("association_state")?,
        association_evidence: row.get("association_evidence")?,
        association_source: row.get("association_source")?,
        association_candidates: row.get("association_candidates")?,
        analysis_state: row.get("analysis_state")?,
        analysis_version: row.get("analysis_version")?,
        analysis_json: row.get("analysis_json")?,
        analysis_error: row.get("analysis_error")?,
        analysis_attempts: row.get("analysis_attempts")?,
        analysis_at: row.get("analysis_at")?,
        dismissed: row.get::<_, i64>("dismissed")? != 0,
        raw_metadata: row.get("raw_metadata")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
    })
}

fn fetch_one(conn: &rusqlite::Connection, sql: &str, param: &str) -> Result<Communication, String> {
    conn.query_row(sql, [param], map_communication).map_err(|e| e.to_string())
}

/// Record one external communication. Idempotent by `(provider, externalId)`.
///
/// A re-seen message is NOT a new communication: the row is returned unchanged
/// except when the provider's own content actually differs, in which case the
/// analysis is re-armed (`pending`, attempts reset) so the conclusion is
/// recomputed from the new content rather than left attached to the old.
///
/// Association and dismissal are USER/APP state and are never overwritten by an
/// ingest — re-polling a message the PM already classified must not silently
/// undo their decision.
#[command]
pub fn communication_upsert(data: serde_json::Value) -> Result<CommunicationUpsertResult, String> {
    let provider = str_field(&data, "provider", "outlook");
    let external_id = str_field(&data, "externalId", "");
    let kind = str_field(&data, "kind", "email");
    if external_id.is_empty() {
        return Err("externalId is required".to_string());
    }
    if kind != "email" && kind != "meeting" {
        return Err("kind must be 'email' or 'meeting'".to_string());
    }

    let now = now_ms();
    let timestamp = data.get("timestamp").and_then(|v| v.as_i64()).unwrap_or(now);
    let body_text = str_field(&data, "bodyText", "");
    let subject = str_field(&data, "subject", "");

    let id = format!("comm_{}_{}", now, uuid::Uuid::new_v4().simple());
    let participants = match data.get("participants") {
        Some(v) if v.is_string() => v.as_str().unwrap_or("[]").to_string(),
        Some(v) => v.to_string(),
        None => "[]".to_string(),
    };
    let raw_metadata = match data.get("rawMetadata") {
        Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
        Some(v) => v.to_string(),
        None => "{}".to_string(),
    };

    let inserted = database::execute(
        "INSERT OR IGNORE INTO communications (id, provider, account, external_id, thread_id, kind, subject, body_text, timestamp, end_timestamp, sender_name, sender_email, participants, project_id, association_state, association_evidence, association_source, association_candidates, analysis_state, analysis_version, analysis_json, analysis_error, analysis_attempts, analysis_at, dismissed, raw_metadata, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL, 'unresolved', '', '', '[]', 'pending', '', '', '', 0, NULL, 0, ?14, ?15, ?15)",
        &[
            &id,
            &provider,
            &str_field(&data, "account", ""),
            &external_id,
            &str_field(&data, "threadId", ""),
            &kind,
            &subject,
            &body_text,
            &timestamp,
            &data.get("endTimestamp").and_then(|v| v.as_i64()),
            &str_field(&data, "senderName", ""),
            &str_field(&data, "senderEmail", ""),
            &participants,
            &raw_metadata,
            &now,
        ],
    )
    .map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut record = conn
        .query_row(
            "SELECT * FROM communications WHERE provider = ?1 AND external_id = ?2",
            rusqlite::params![provider, external_id],
            map_communication,
        )
        .map_err(|e| e.to_string())?;

    if inserted == 0 {
        // Seen before. Refresh provider-owned fields only when they genuinely
        // differ, so an unchanged re-poll is a true no-op (no write, no churn).
        let sender_name = str_field(&data, "senderName", "");
        let sender_email = str_field(&data, "senderEmail", "");
        let provider_changed = record.subject != subject || record.body_text != body_text;
        let metadata_changed = record.sender_name != sender_name
            || record.sender_email != sender_email
            || record.raw_metadata != raw_metadata;
        if provider_changed || metadata_changed {
            // Written through the connection we already hold: `database::execute`
            // takes the same non-reentrant mutex this guard owns, so calling it
            // here would deadlock the whole app on the first re-seen message.
            conn.execute(
                "UPDATE communications SET subject = ?1, body_text = ?2, sender_name = ?3, sender_email = ?4, participants = ?5, raw_metadata = ?6, updated_at = ?7, \
                 analysis_state = CASE WHEN ?8 THEN 'pending' ELSE analysis_state END, \
                 analysis_attempts = CASE WHEN ?8 THEN 0 ELSE analysis_attempts END, \
                 analysis_error = CASE WHEN ?8 THEN '' ELSE analysis_error END \
                 WHERE id = ?9",
                rusqlite::params![
                    subject,
                    body_text,
                    sender_name,
                    sender_email,
                    participants,
                    raw_metadata,
                    now,
                    provider_changed,
                    record.id,
                ],
            )
            .map_err(|e| e.to_string())?;
            record = fetch_one(conn, "SELECT * FROM communications WHERE id = ?1", &record.id)?;
        }
    }

    Ok(CommunicationUpsertResult { record, created: inserted > 0 })
}

#[command]
pub fn communication_get(id: String) -> Result<Option<Communication>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    match fetch_one(conn, "SELECT * FROM communications WHERE id = ?1", &id) {
        Ok(c) => Ok(Some(c)),
        Err(_) => Ok(None),
    }
}

/// Newest first. Every filter is optional; the triage surface asks for
/// `associationState = ambiguous`, the evidence list for a project id.
#[command]
pub fn communication_list(
    project_id: Option<String>,
    association_state: Option<String>,
    analysis_state: Option<String>,
    kind: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<Communication>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM communications WHERE 1 = 1");
    if project_id.is_some() {
        sql.push_str(" AND project_id = ?1");
    }
    if association_state.is_some() {
        sql.push_str(" AND association_state = ?2");
    }
    if analysis_state.is_some() {
        sql.push_str(" AND analysis_state = ?3");
    }
    if kind.is_some() {
        sql.push_str(" AND kind = ?4");
    }
    sql.push_str(" ORDER BY timestamp DESC LIMIT ?5");
    let effective_limit = limit.unwrap_or(50).clamp(1, 500);

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params![
                project_id.unwrap_or_default(),
                association_state.unwrap_or_default(),
                analysis_state.unwrap_or_default(),
                kind.unwrap_or_default(),
                effective_limit
            ],
            map_communication,
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Bounded, read-only search over the communications ledger.
///
/// This is the ONE mailbox search. It reads the same `communications` table the
/// watchers write and the evidence dialog opens, so a message Atlas finds by
/// search is the same row it analyses, cites and can be inspected from — there
/// is no second index, no second representation, and no way for a search result
/// to be a message the app cannot otherwise show.
///
/// It is a SENSE, not a mutation: nothing here writes, and a message found by
/// search is not analysed, proposed or applied. Interpretation stays where it
/// always was (the pipeline's analyzer and the proposal authority).
///
/// Every criterion is optional and applied conjunctively. Text matches are
/// LIKE-based and case-insensitive — SQLite's LIKE is already case-insensitive
/// for ASCII, and `COLLATE NOCASE` covers the rest of the range SQLite handles.
/// Icelandic characters are matched by their UTF-8 bytes exactly (SQLite has no
/// accent folding), which is correct here: a search for "steypa" should not
/// silently return "steypustöð" matches it was not asked for, and a PM searching
/// for "þétt" means "þétt".
///
/// `since_ms`/`until_ms` bound `timestamp` — for a meeting that is its START
/// time, which is the ordering the ledger already uses and the one a question
/// like "what arrived since 11:00?" means.
///
/// LIKE wildcards in the QUERY are escaped, so a subject containing `%` cannot
/// turn a search into a table scan, and `_` cannot act as a single-character
/// wildcard. `ESCAPE '\'` is declared explicitly — the `atlas_proposal_list`
/// prefix lookup silently matched nothing for months because an escaped `_`
/// was sent without one.
/// Exact provider identities to read back, when the caller knows them
/// (v3.67.0).
///
/// A search that just stored a message needs THAT row, not "the newest 200 in
/// the window": with a wide window the found message can sit below the row
/// limit, so the assistant displayed it as "not yet on the record" and could
/// not cite it. Combined with the window this filter makes the read-back
/// primary-key-shaped.
#[command]
pub fn communication_search(
    text: Option<String>,
    sender: Option<String>,
    subject: Option<String>,
    project_id: Option<String>,
    thread_id: Option<String>,
    kind: Option<String>,
    since_ms: Option<i64>,
    until_ms: Option<i64>,
    limit: Option<i64>,
    external_ids: Option<Vec<String>>,
) -> Result<Vec<Communication>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    fn like_pattern(raw: &str) -> String {
        let escaped = raw
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        format!("%{}%", escaped)
    }

    let mut sql = String::from("SELECT * FROM communications WHERE 1 = 1");
    let mut params: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(v) = text.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(like_pattern(v.trim())));
        let i = params.len();
        sql.push_str(&format!(
            " AND (subject LIKE ?{i} ESCAPE '\\' OR body_text LIKE ?{i} ESCAPE '\\' OR sender_name LIKE ?{i} ESCAPE '\\' OR sender_email LIKE ?{i} ESCAPE '\\')"
        ));
    }
    if let Some(v) = subject.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(like_pattern(v.trim())));
        sql.push_str(&format!(" AND subject LIKE ?{} ESCAPE '\\'", params.len()));
    }
    if let Some(v) = sender.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(like_pattern(v.trim())));
        let i = params.len();
        sql.push_str(&format!(
            " AND (sender_name LIKE ?{i} ESCAPE '\\' OR sender_email LIKE ?{i} ESCAPE '\\' OR participants LIKE ?{i} ESCAPE '\\')"
        ));
    }
    if let Some(v) = project_id.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(v.trim().to_string()));
        sql.push_str(&format!(" AND project_id = ?{}", params.len()));
    }
    if let Some(v) = thread_id.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(v.trim().to_string()));
        sql.push_str(&format!(" AND thread_id = ?{}", params.len()));
    }
    if let Some(v) = kind.filter(|s| !s.trim().is_empty()) {
        params.push(Box::new(v.trim().to_string()));
        sql.push_str(&format!(" AND kind = ?{}", params.len()));
    }
    if let Some(v) = since_ms {
        params.push(Box::new(v));
        sql.push_str(&format!(" AND timestamp >= ?{}", params.len()));
    }
    if let Some(v) = until_ms {
        params.push(Box::new(v));
        sql.push_str(&format!(" AND timestamp <= ?{}", params.len()));
    }
    // Exact provider identities, when the caller knows them. Combined with the
    // window this is a primary-key-shaped read of the rows just found, so a
    // wide window with many newer rows cannot push the found message out of
    // the result. An empty list is "no filter" — never "match nothing".
    if let Some(ids) = external_ids.filter(|v| !v.is_empty()) {
        let cleaned: Vec<String> = ids
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .take(200)
            .collect();
        if !cleaned.is_empty() {
            let placeholders: Vec<String> = (0..cleaned.len())
                .map(|i| format!("?{}", params.len() + i + 1))
                .collect();
            for id in cleaned {
                params.push(Box::new(id));
            }
            sql.push_str(&format!(" AND external_id IN ({})", placeholders.join(", ")));
        }
    }

    // Newest first, with the id as a tie-break so two messages that share an
    // instant have a STABLE order — a page boundary on the timestamp alone is
    // how a digest hour silently drops a message.
    sql.push_str(" ORDER BY timestamp DESC, id DESC LIMIT ?");
    params.push(Box::new(limit.unwrap_or(25).clamp(1, 200)));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|p| p.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_communication)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// The analysis queue: project-scoped communications with no conclusion yet.
///
/// Oldest first on purpose — a backlog drains without starving, and the per-cycle
/// cap (not the query) is what bounds cloud cost. Only `trusted` associations
/// qualify: analysing a message whose project is ambiguous would invite exactly
/// the guessed mutation the association states exist to prevent.
#[command]
pub fn communication_pending_analysis(
    limit: Option<i64>,
    project_id: Option<String>,
) -> Result<Vec<Communication>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let effective_limit = limit.unwrap_or(10).clamp(1, 50);
    // A project-scoped review must see ONLY that project's queue. Filtering after
    // the LIMIT would let another project's backlog fill the page and report
    // "nothing to analyse" for this one.
    let project_filter = project_id
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    let sql = if project_filter.is_some() {
        "SELECT * FROM communications WHERE analysis_state = 'pending' AND association_state = 'trusted' AND project_id = ?2 AND dismissed = 0 ORDER BY timestamp ASC LIMIT ?1"
    } else {
        "SELECT * FROM communications WHERE analysis_state = 'pending' AND association_state = 'trusted' AND project_id IS NOT NULL AND dismissed = 0 ORDER BY timestamp ASC LIMIT ?1"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = if let Some(project) = project_filter {
        stmt.query_map(rusqlite::params![effective_limit, project], map_communication)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    } else {
        stmt.query_map(rusqlite::params![effective_limit], map_communication)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };
    Ok(rows)
}

/// Bounded thread context for analysis and for thread-memory inheritance.
/// Newest first, capped — never a 100-message thread.
#[command]
pub fn communication_thread(
    provider: String,
    thread_id: String,
    exclude_id: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<Communication>, String> {
    if thread_id.trim().is_empty() {
        return Ok(vec![]);
    }
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let effective_limit = limit.unwrap_or(3).clamp(1, 10);
    let mut stmt = conn
        .prepare(
            "SELECT * FROM communications WHERE provider = ?1 AND thread_id = ?2 AND thread_id != '' AND id != ?3 ORDER BY timestamp DESC LIMIT ?4",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params![provider, thread_id, exclude_id.unwrap_or_default(), effective_limit],
            map_communication,
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Update APP-owned state on one communication: project association, dismissal
/// and analysis bookkeeping.
///
/// Every field is whitelisted and read by name — never spread — so a caller
/// (or a model behind one) cannot write provider identity or inject columns.
/// `projectId: null` explicitly CLEARS the association; omitting the key leaves
/// it untouched. That distinction is what lets the triage UI say "not
/// project-related" without also erasing the message.
#[command]
pub fn communication_update(id: String, data: serde_json::Value) -> Result<Communication, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let current = fetch_one(conn, "SELECT * FROM communications WHERE id = ?1", &id)?;

    let mut next = current.clone();
    if let Some(v) = data.get("projectId") {
        next.project_id = match v {
            serde_json::Value::Null => None,
            serde_json::Value::String(s) if s.trim().is_empty() => None,
            serde_json::Value::String(s) => Some(s.clone()),
            _ => return Err("projectId must be a string or null".to_string()),
        };
    }
    if data.get("associationState").is_some() {
        let state = str_field(&data, "associationState", "unresolved");
        // The bounded vocabulary. An unrecognised state would make the triage
        // surface and the analysis gate disagree with each other.
        if !["trusted", "ambiguous", "unresolved", "none"].contains(&state.as_str()) {
            return Err("associationState must be trusted, ambiguous, unresolved or none".to_string());
        }
        next.association_state = state;
    }
    if data.get("associationEvidence").is_some() {
        next.association_evidence = str_field(&data, "associationEvidence", "");
    }
    if data.get("associationSource").is_some() {
        next.association_source = str_field(&data, "associationSource", "");
    }
    if data.get("associationCandidates").is_some() {
        next.association_candidates = match data.get("associationCandidates") {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(v) => v.to_string(),
            None => "[]".to_string(),
        };
    }
    if data.get("dismissed").is_some() {
        next.dismissed = data.get("dismissed").and_then(|v| v.as_bool()).unwrap_or(false);
    }
    if data.get("analysisState").is_some() {
        let state = str_field(&data, "analysisState", "pending");
        if !["pending", "analyzed", "failed", "skipped"].contains(&state.as_str()) {
            return Err("analysisState must be pending, analyzed, failed or skipped".to_string());
        }
        next.analysis_state = state;
    }
    if data.get("analysisVersion").is_some() {
        next.analysis_version = str_field(&data, "analysisVersion", "");
    }
    if data.get("analysisJson").is_some() {
        next.analysis_json = str_field(&data, "analysisJson", "");
    }
    if data.get("analysisError").is_some() {
        // Errors are provider text, so they are bounded before they reach a
        // column the UI renders.
        let err = str_field(&data, "analysisError", "");
        next.analysis_error = err.chars().take(500).collect();
    }
    if data.get("analysisAttempts").is_some() {
        next.analysis_attempts = data.get("analysisAttempts").and_then(|v| v.as_i64()).unwrap_or(0).max(0);
    }
    if data.get("analysisAt").is_some() {
        next.analysis_at = data.get("analysisAt").and_then(|v| v.as_i64());
    }
    // Changing the project invalidates a conclusion drawn about a different one.
    // Re-analysis is the truthful outcome; keeping stale findings attached to a
    // newly resolved project is how a fact ends up on the wrong record.
    let project_changed = current.project_id != next.project_id;
    if project_changed && next.analysis_state == "analyzed" {
        next.analysis_state = "pending".to_string();
        next.analysis_attempts = 0;
        next.analysis_error = String::new();
    }

    let now = now_ms();
    // Through the held connection, never `database::execute`: that takes the same
    // non-reentrant mutex this guard owns, so calling it here would hang the app.
    conn.execute(
        "UPDATE communications SET project_id = ?1, association_state = ?2, association_evidence = ?3, association_source = ?4, association_candidates = ?5, analysis_state = ?6, analysis_version = ?7, analysis_json = ?8, analysis_error = ?9, analysis_attempts = ?10, analysis_at = ?11, dismissed = ?12, updated_at = ?13 WHERE id = ?14",
        rusqlite::params![
            next.project_id,
            next.association_state,
            next.association_evidence,
            next.association_source,
            next.association_candidates,
            next.analysis_state,
            next.analysis_version,
            next.analysis_json,
            next.analysis_error,
            next.analysis_attempts,
            next.analysis_at,
            next.dismissed as i64,
            now,
            id,
        ],
    )
    .map_err(|e| e.to_string())?;

    fetch_one(conn, "SELECT * FROM communications WHERE id = ?1", &id)
}

#[cfg(test)]
mod tests {
    //! These exercise the commands against a real on-disk SQLite DB, because the
    //! exactly-once property lives in a UNIQUE INDEX — a pure helper test could
    //! not observe it. Run serially (`--test-threads=1`): shared global
    //! connection.
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) {
        let path_buf =
            std::env::temp_dir().join(format!("gn_communications_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
    }

    /// A communication's `project_id` is a real foreign key, so a test that
    /// associates one must have a project for it to point at. (The constraint is
    /// deliberate: a message attributed to a project that does not exist is
    /// exactly the mis-filing the association rules exist to prevent.)
    fn insert_project(id: &str) {
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES (?1, ?2, 'active', 1, 1)",
            &[&id, &format!("Project {}", id)],
        )
        .expect("insert project");
    }

    fn email(external_id: &str, subject: &str, body: &str) -> serde_json::Value {
        serde_json::json!({
            "provider": "outlook",
            "externalId": external_id,
            "threadId": "THREAD-1",
            "kind": "email",
            "subject": subject,
            "bodyText": body,
            "timestamp": 1_700_000_000_000i64,
            "senderName": "Jón Jónsson",
            "senderEmail": "jon@verkis.is",
            "participants": [{"name": "Jón Jónsson", "email": "jon@verkis.is"}],
        })
    }

    /// The core exactly-once proof: the same message seen ten times is ONE row.
    #[test]
    fn the_same_message_ingested_repeatedly_is_one_record() {
        init_test_db("dedupe");
        let mut first_id = String::new();
        for i in 0..10 {
            let result = communication_upsert(email("ENTRY-A", "RFI-031", "svar")).unwrap();
            assert_eq!(result.created, i == 0, "only the first ingest creates the row");
            if i == 0 {
                first_id = result.record.id.clone();
            }
            assert_eq!(result.record.id, first_id, "every later ingest returns the SAME row");
        }
        let rows = communication_list(None, None, None, None, Some(50)).unwrap();
        assert_eq!(rows.len(), 1);
    }

    /// An unchanged re-poll is a true no-op: no write, no updated_at churn.
    #[test]
    fn an_unchanged_repoll_does_not_touch_the_row() {
        init_test_db("noop");
        let first = communication_upsert(email("ENTRY-B", "Sama", "sama")).unwrap();
        let second = communication_upsert(email("ENTRY-B", "Sama", "sama")).unwrap();
        assert!(!second.created);
        assert_eq!(first.record.updated_at, second.record.updated_at);
    }

    /// Provider-edited content re-arms the analysis rather than leaving a
    /// conclusion attached to content that no longer says it.
    #[test]
    fn edited_content_rearms_the_analysis() {
        init_test_db("rearm");
        insert_project("p1");
        let first = communication_upsert(email("ENTRY-C", "Upphaflegt", "fyrri texti")).unwrap();
        communication_update(
            first.record.id.clone(),
            serde_json::json!({
                "projectId": "p1",
                "associationState": "trusted",
                "analysisState": "analyzed",
                "analysisJson": "{\"summary\":\"x\",\"findings\":[]}",
                "analysisAttempts": 2,
            }),
        )
        .unwrap();

        let edited = communication_upsert(email("ENTRY-C", "Uppfært", "nýr texti")).unwrap();
        assert!(!edited.created, "still the same communication");
        assert_eq!(edited.record.analysis_state, "pending", "re-analysis is required");
        assert_eq!(edited.record.analysis_attempts, 0);
        assert_eq!(
            edited.record.project_id.as_deref(),
            Some("p1"),
            "an ingest must never undo the PM's association"
        );
    }

    /// The triage classification survives a re-poll: the PM's decision is not
    /// overturned by the watcher running again.
    #[test]
    fn a_user_classification_survives_re_ingestion() {
        init_test_db("classify");
        let first = communication_upsert(email("ENTRY-D", "Fréttabréf", "auglýsing")).unwrap();
        communication_update(
            first.record.id.clone(),
            serde_json::json!({
                "projectId": null,
                "associationState": "none",
                "dismissed": true,
            }),
        )
        .unwrap();

        let again = communication_upsert(email("ENTRY-D", "Fréttabréf", "auglýsing")).unwrap();
        assert_eq!(again.record.association_state, "none");
        assert!(again.record.dismissed, "not project-related stays not project-related");
        assert!(again.record.project_id.is_none());
    }

    /// Only trusted, project-scoped messages enter the analysis queue — an
    /// ambiguous association must never reach the model.
    #[test]
    fn the_analysis_queue_excludes_ambiguous_associations() {
        init_test_db("queue");
        insert_project("p1");
        let trusted = communication_upsert(email("ENTRY-E", "Verkefni", "text")).unwrap();
        communication_update(
            trusted.record.id.clone(),
            serde_json::json!({ "projectId": "p1", "associationState": "trusted" }),
        )
        .unwrap();
        let ambiguous = communication_upsert(email("ENTRY-F", "Tvær", "text")).unwrap();
        communication_update(
            ambiguous.record.id.clone(),
            serde_json::json!({
                "associationState": "ambiguous",
                "associationCandidates": [{"projectId": "p1"}, {"projectId": "p2"}],
            }),
        )
        .unwrap();

        let queue = communication_pending_analysis(Some(10), None).unwrap();
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].id, trusted.record.id, "only the resolved one is analysable");
    }

    /// A project-scoped review must see ONLY that project's queue. Filtering
    /// after the LIMIT would let another project's backlog fill the page and
    /// report "nothing to analyse" for the requested project.
    #[test]
    fn the_analysis_queue_can_be_scoped_to_one_project() {
        init_test_db("queue_scope");
        insert_project("p1");
        insert_project("p2");
        let p1 = communication_upsert(email("ENTRY-P1", "G9 - verkefni", "text")).unwrap();
        communication_update(
            p1.record.id.clone(),
            serde_json::json!({ "projectId": "p1", "associationState": "trusted" }),
        )
        .unwrap();
        let p2 = communication_upsert(email("ENTRY-P2", "M-hús - verkefni", "text")).unwrap();
        communication_update(
            p2.record.id.clone(),
            serde_json::json!({ "projectId": "p2", "associationState": "trusted" }),
        )
        .unwrap();

        let all = communication_pending_analysis(Some(10), None).unwrap();
        assert_eq!(all.len(), 2);
        let scoped = communication_pending_analysis(Some(10), Some("p1".to_string())).unwrap();
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].id, p1.record.id);
        assert_eq!(scoped[0].project_id.as_deref(), Some("p1"));
    }

    /// Changing the project invalidates the previous conclusion.
    #[test]
    fn reassociating_a_message_rearms_its_analysis() {
        init_test_db("reassoc");
        insert_project("p1");
        insert_project("p2");
        let row = communication_upsert(email("ENTRY-G", "M-hús", "text")).unwrap();
        communication_update(
            row.record.id.clone(),
            serde_json::json!({
                "projectId": "p1",
                "associationState": "trusted",
                "analysisState": "analyzed",
                "analysisJson": "{\"summary\":\"a\",\"findings\":[]}",
            }),
        )
        .unwrap();

        let moved = communication_update(
            row.record.id.clone(),
            serde_json::json!({ "projectId": "p2", "associationState": "trusted" }),
        )
        .unwrap();
        assert_eq!(moved.analysis_state, "pending");
    }

    /// The bounded vocabulary is enforced at the persistence boundary.
    #[test]
    fn an_unknown_association_state_is_refused() {
        init_test_db("vocab");
        let row = communication_upsert(email("ENTRY-H", "X", "y")).unwrap();
        let err = communication_update(
            row.record.id.clone(),
            serde_json::json!({ "associationState": "probably" }),
        );
        assert!(err.is_err(), "an unrecognised state must not be stored");
    }

    /// Thread context is bounded and points at OTHER messages in the thread.
    #[test]
    fn thread_context_returns_earlier_messages_only() {
        init_test_db("thread");
        let mut ids = vec![];
        for i in 0..5 {
            let r = communication_upsert(email(&format!("ENTRY-T{}", i), "Þráður", "text")).unwrap();
            ids.push(r.record.id);
        }
        let thread = communication_thread(
            "outlook".to_string(),
            "THREAD-1".to_string(),
            Some(ids[4].clone()),
            Some(3),
        )
        .unwrap();
        assert_eq!(thread.len(), 3);
        assert!(thread.iter().all(|c| c.id != ids[4]));
    }
}
