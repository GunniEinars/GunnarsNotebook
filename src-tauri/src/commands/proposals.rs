/**
 * Mission action proposals — ATLAS_EVOLUTION_PLAN.md Delivery 9.
 *
 * A Mission NEVER takes an action. It produces a **proposal**, and the
 * application decides whether that proposal may execute:
 *
 *   Mission evaluation → structured proposal → user approves THE EXACT ACTION
 *     → revalidate → toolExecutor → wasApplied() → applied
 *
 * Why this needs its own durable table, and why the existing approval system
 * could not carry it:
 *   `useAutonomousAgentStore.pendingApprovals` is an IN-MEMORY Zustand array of
 *   `AgentApprovalRequest`. It exists to pause an interactive cycle while the user
 *   is looking at the screen. A Mission can raise a proposal while the user is
 *   away, and they must be able to return later and find it — so persistence is a
 *   requirement, not a nicety, and faking it through chat history would lose the
 *   exact frozen arguments that make approval binding.
 *
 * The interactive approval path is deliberately UNTOUCHED: this is additive, and
 * ordinary Atlas approvals keep their existing transient, in-session semantics.
 *
 * `tool_args` is stored as the exact frozen payload. Nothing re-asks a model what
 * it "meant": the action that executes is the action that was approved.
 */

use serde::{Deserialize, Serialize};
use tauri::command;

use crate::database;

/// `pending` → `approved` → `applied` | `failed`; or `pending` → `denied` |
/// `expired`; or `pending` ⇄ `deferred` (a review snooze, never a decision).
/// Every transition is a compare-and-swap in SQL (see the commands
/// below), so a double-click, a reload or a retried callback cannot apply one
/// proposal twice. The vocabulary lives in the SQL clauses rather than a const
/// nothing reads.

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AtlasActionProposal {
    pub id: String,
    pub project_id: Option<String>,
    /// `mission` | `communication` | `meeting` — WHICH producer raised this
    /// proposal.
    ///
    /// Mission proposals keep their exact existing meaning; every row that
    /// existed before this column defaults to `mission`, and Mission listing
    /// filters on it. A communication proposal has no Mission (its
    /// `commitment_id` is the source communication instead), which is why the
    /// create command validates the two shapes separately rather than pretending
    /// a Mission exists. A `meeting` row (schema v43) is written ONLY by
    /// `atlas_meeting_proposal_upsert` and is refused by the generic lifecycle
    /// transitions until P-8b.
    pub source_kind: String,
    /// The Mission that raised it; the source communication id otherwise.
    pub commitment_id: String,
    pub mission_kind: String,
    /// The Activity attention item it belongs to, when there is one.
    pub source_activity_id: String,
    /// The communication this proposal was drawn from ('' for Mission proposals).
    /// This is what `Open email` / `Open meeting` resolves against.
    pub source_communication_id: String,
    /// SEMANTIC capability (`create_follow_up_task`) — what the Mission asked for.
    pub action_type: String,
    /// CANONICAL tool (`create_task`) — what application policy translated it to.
    pub tool_name: String,
    /// The exact frozen arguments. Approval binds these, and nothing regenerates them.
    pub tool_args: String,
    pub reason: String,
    /// The supporting excerpt from the source, so the card can show what Atlas saw.
    pub evidence_text: String,
    pub target_type: String,
    pub target_id: String,
    /// `pending` | `approved` | `applied` | `denied` | `failed` | `expired`
    pub status: String,
    /// Structural identity: `actionType|commitmentId|occurrence`, UNIQUE.
    pub dedupe_key: String,
    pub created_at: i64,
    pub approved_at: Option<i64>,
    pub applied_at: Option<i64>,
    pub failed_at: Option<i64>,
    pub failure_reason: String,

    // ── Schema v43 — B3 v1 P-8a meeting-proposal storage ─────────────────────
    //
    // Every field below defaults in SQL, so a Mission/communication row (and an
    // old database that has not reached v43) maps to empty values rather than
    // failing. In THIS release they are written only by
    // `atlas_meeting_proposal_upsert` and are completely inert: no command reads
    // them for an apply decision, and claim/dispatch/receipt behaviour does not
    // exist until P-8b.
    /// Canonical `meeting_minutes.id`. '' for Mission/communication rows.
    pub source_meeting_id: String,
    /// Audit locator; in v1 the same string as `source_item_token`.
    pub source_item_key: String,
    /// Human audit string (tier, itemNo, label). Never parsed for authority.
    pub source_item_ref: String,
    /// `id:<saved id>` or unique `no:<itemNo>`. '' is never an admitted identity.
    pub source_item_token: String,
    /// SHA-256 (lowercase hex) of the canonical `itemText`.
    pub source_item_text_hash: String,
    /// The canonical evidence quote — the slice of `itemText`, not the model's string.
    pub source_quote: String,
    /// Unicode scalar offset of `source_quote` in `itemText`; -1 when not applicable.
    pub source_quote_offset: i64,
    /// Meeting `updated_at` observed at extraction. Audit/notice only.
    pub source_meeting_updated_at: Option<i64>,
    /// The resolution basis for a relative due date, or ''.
    pub source_meeting_date: String,
    /// `cloud` | `local`.
    pub source_extraction_engine: String,
    /// e.g. `b3.v1`. Never authority.
    pub source_extraction_version: String,
    /// Normalised title; the promotion/supersede value identity.
    pub value_key: String,
    /// Content anchor + stable token. The actionable unique index keys on this.
    pub supersede_key: String,
    /// `''`, a failed proposal id, or an expired proposal id.
    pub occurrence_id: String,
    /// `confirmed` | `likely` | `hedged`.
    pub certainty: String,
    /// JSON: field -> {source, quote, offset, basis?}.
    pub field_evidence: String,
    /// P-8b claim/dispatch/receipt fields. PRESENT, INERT in P-8a.
    pub dispatch_started_at: Option<i64>,
    pub result_type: String,
    pub result_id: String,
    pub result_summary: String,
    pub claim_owner: String,
    pub claim_token: String,
    pub claim_lease_until: Option<i64>,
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

pub(crate) fn map_proposal(row: &rusqlite::Row) -> rusqlite::Result<AtlasActionProposal> {
    // The v43 columns are read TOLERANTLY (`Option` + default). A Mission or
    // communication proposal must keep working on a database where v43 could not
    // be applied yet: the migration is fail-closed, so the app can run at v42 for
    // one launch while it retries, and that launch must not lose the existing
    // proposal subsystem. The B3 commands themselves refuse a not-ready schema
    // through `b3_storage_readiness`; they never rely on this tolerance.
    let text = |name: &str| -> String {
        row.get::<_, Option<String>>(name)
            .ok()
            .flatten()
            .unwrap_or_default()
    };

    Ok(AtlasActionProposal {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        source_kind: row.get("source_kind")?,
        commitment_id: row.get("commitment_id")?,
        mission_kind: row.get("mission_kind")?,
        source_activity_id: row.get("source_activity_id")?,
        source_communication_id: row.get("source_communication_id")?,
        action_type: row.get("action_type")?,
        tool_name: row.get("tool_name")?,
        tool_args: row.get("tool_args")?,
        reason: row.get("reason")?,
        evidence_text: row.get("evidence_text")?,
        target_type: row.get("target_type")?,
        target_id: row.get("target_id")?,
        status: row.get("status")?,
        dedupe_key: row.get("dedupe_key")?,
        created_at: row.get("created_at")?,
        approved_at: row.get("approved_at")?,
        applied_at: row.get("applied_at")?,
        failed_at: row.get("failed_at")?,
        failure_reason: row.get("failure_reason")?,
        source_meeting_id: text("source_meeting_id"),
        source_item_key: text("source_item_key"),
        source_item_ref: text("source_item_ref"),
        source_item_token: text("source_item_token"),
        source_item_text_hash: text("source_item_text_hash"),
        source_quote: text("source_quote"),
        source_quote_offset: row
            .get::<_, Option<i64>>("source_quote_offset")
            .ok()
            .flatten()
            .unwrap_or(-1),
        source_meeting_updated_at: row
            .get::<_, Option<i64>>("source_meeting_updated_at")
            .ok()
            .flatten(),
        source_meeting_date: text("source_meeting_date"),
        source_extraction_engine: text("source_extraction_engine"),
        source_extraction_version: text("source_extraction_version"),
        value_key: text("value_key"),
        supersede_key: text("supersede_key"),
        occurrence_id: text("occurrence_id"),
        certainty: text("certainty"),
        field_evidence: row
            .get::<_, Option<String>>("field_evidence")
            .ok()
            .flatten()
            .unwrap_or_else(|| "{}".to_string()),
        dispatch_started_at: row
            .get::<_, Option<i64>>("dispatch_started_at")
            .ok()
            .flatten(),
        result_type: text("result_type"),
        result_id: text("result_id"),
        result_summary: text("result_summary"),
        claim_owner: text("claim_owner"),
        claim_token: text("claim_token"),
        claim_lease_until: row
            .get::<_, Option<i64>>("claim_lease_until")
            .ok()
            .flatten(),
    })
}

fn fetch_one(conn: &rusqlite::Connection, sql: &str, param: &str) -> Result<AtlasActionProposal, String> {
    conn.query_row(sql, [param], map_proposal).map_err(|e| e.to_string())
}

/// Record one proposal. Idempotent by `dedupeKey`, so a Mission that reevaluates
/// while it stays `needs_attention` cannot raise the same proposal again.
///
/// Two producers are supported and validated SEPARATELY, because they carry
/// different identity: a Mission proposal is bound to a Mission
/// (`commitmentId`), a communication proposal to the evidence it was drawn
/// from (`sourceCommunicationId`). Requiring a Mission id for the second would
/// force a fabricated commitment, which is exactly the kind of invented
/// identity this whole subsystem exists to prevent.
#[command]
pub fn atlas_proposal_create(data: serde_json::Value) -> Result<AtlasActionProposal, String> {
    let action_type = str_field(&data, "actionType", "");
    let tool_name = str_field(&data, "toolName", "");
    let source_kind = str_field(&data, "sourceKind", "mission");
    if source_kind != "mission" && source_kind != "communication" {
        // B3 v1 P-8a: a meeting proposal has its OWN writer
        // (`atlas_meeting_proposal_upsert`), which recomputes the identity,
        // evidence and keys from the saved meeting. Accepting one here would let
        // a caller supply its own dedupe key and bypass that recomputation.
        if source_kind == "meeting" {
            return Err(
                "a meeting proposal must be created through atlas_meeting_proposal_upsert; \
                 atlas_proposal_create accepts only mission and communication proposals"
                    .to_string(),
            );
        }
        return Err("sourceKind must be 'mission', 'communication' or 'meeting'".to_string());
    }
    let commitment_id = str_field(&data, "commitmentId", "");
    let source_communication_id = str_field(&data, "sourceCommunicationId", "");
    if action_type.is_empty() || tool_name.is_empty() {
        return Err("actionType and toolName are required".to_string());
    }
    if source_kind == "mission" && commitment_id.is_empty() {
        return Err("commitmentId is required for a Mission proposal".to_string());
    }
    if source_kind == "communication" && source_communication_id.is_empty() {
        return Err("sourceCommunicationId is required for a communication proposal".to_string());
    }
    let dedupe_key = {
        let supplied = str_field(&data, "dedupeKey", "");
        if !supplied.is_empty() {
            supplied
        } else {
            // Structural identity per producer. A communication proposal is
            // identified by the SOURCE MESSAGE, not by the Mission string it does
            // not have — so re-analysis of one message cannot duplicate it.
            let scope = if source_kind == "communication" { source_communication_id.clone() } else { commitment_id.clone() };
            format!("{}|{}|{}", action_type, scope, str_field(&data, "occurrenceId", ""))
        }
    };

    let now = now_ms();
    let proposal = AtlasActionProposal {
        id: format!("prop_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string()),
        source_kind,
        commitment_id,
        mission_kind: str_field(&data, "missionKind", ""),
        source_activity_id: str_field(&data, "sourceActivityId", ""),
        source_communication_id,
        action_type,
        tool_name,
        tool_args: match data.get("toolArgs") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        reason: str_field(&data, "reason", ""),
        evidence_text: match data.get("evidenceText") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("").chars().take(500).collect(),
            Some(v) => v.to_string().chars().take(500).collect(),
            None => String::new(),
        },
        target_type: str_field(&data, "targetType", ""),
        target_id: str_field(&data, "targetId", ""),
        status: "pending".to_string(),
        dedupe_key,
        created_at: now,
        approved_at: None,
        applied_at: None,
        failed_at: None,
        failure_reason: String::new(),
        // v43 columns: a Mission/communication proposal has no meeting source
        // and no receipt/claim state. These are the SQL defaults, spelled out so
        // the in-memory row matches the row the database stores.
        source_meeting_id: String::new(),
        source_item_key: String::new(),
        source_item_ref: String::new(),
        source_item_token: String::new(),
        source_item_text_hash: String::new(),
        source_quote: String::new(),
        source_quote_offset: -1,
        source_meeting_updated_at: None,
        source_meeting_date: String::new(),
        source_extraction_engine: String::new(),
        source_extraction_version: String::new(),
        value_key: String::new(),
        supersede_key: String::new(),
        occurrence_id: String::new(),
        certainty: String::new(),
        field_evidence: "{}".to_string(),
        dispatch_started_at: None,
        result_type: String::new(),
        result_id: String::new(),
        result_summary: String::new(),
        claim_owner: String::new(),
        claim_token: String::new(),
        claim_lease_until: None,
    };

    database::execute(
        "INSERT OR IGNORE INTO atlas_action_proposals (id, project_id, source_kind, commitment_id, mission_kind, source_activity_id, source_communication_id, action_type, tool_name, tool_args, reason, evidence_text, target_type, target_id, status, dedupe_key, created_at, approved_at, applied_at, failed_at, failure_reason) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
        &[
            &proposal.id, &proposal.project_id, &proposal.source_kind, &proposal.commitment_id, &proposal.mission_kind,
            &proposal.source_activity_id, &proposal.source_communication_id, &proposal.action_type, &proposal.tool_name,
            &proposal.tool_args, &proposal.reason, &proposal.evidence_text, &proposal.target_type, &proposal.target_id,
            &proposal.status, &proposal.dedupe_key, &proposal.created_at,
            &proposal.approved_at, &proposal.applied_at, &proposal.failed_at, &proposal.failure_reason,
        ],
    )
    .map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    fetch_one(conn, "SELECT * FROM atlas_action_proposals WHERE dedupe_key = ?1", &proposal.dedupe_key)
}

#[command]
pub fn atlas_proposal_get(id: String) -> Result<Option<AtlasActionProposal>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    match fetch_one(conn, "SELECT * FROM atlas_action_proposals WHERE id = ?1", &id) {
        Ok(p) => Ok(Some(p)),
        Err(_) => Ok(None),
    }
}

/// Proposals for one project (or the workspace), newest first.
///
/// `source_kind` keeps the two producers from bleeding into each other's lists,
/// and `dedupe_prefix` is how the communication side finds "is there already a
/// pending proposal about this entity and field?" without loading every row.
#[command]
pub fn atlas_proposal_list(
    project_id: Option<String>,
    status: Option<String>,
    limit: Option<i64>,
    source_kind: Option<String>,
    dedupe_prefix: Option<String>,
) -> Result<Vec<AtlasActionProposal>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM atlas_action_proposals WHERE 1 = 1");
    if project_id.is_some() {
        sql.push_str(" AND project_id = ?1");
    }
    if status.is_some() {
        sql.push_str(" AND status = ?2");
    }
    if source_kind.is_some() {
        sql.push_str(" AND source_kind = ?3");
    }
    if let Some(prefix) = dedupe_prefix.as_deref() {
        if !prefix.trim().is_empty() {
            // `ESCAPE '\'` is load-bearing: the prefix below escapes `_` (every
            // tool name has one) into `\_`, and WITHOUT the clause SQLite reads
            // that as "a literal backslash, then any character" — so the pattern
            // matched nothing, ever. The caller's supersede/same-value branch
            // therefore never ran in production and two contradictory pending
            // proposals (a Thursday and a Friday) were both approvable, while
            // its unit test passed because it mocks the lookup with
            // `startsWith`.
            sql.push_str(" AND dedupe_key LIKE ?4 ESCAPE '\\'");
        }
    }
    sql.push_str(" ORDER BY created_at DESC LIMIT ?5");
    let limit = limit.unwrap_or(50).clamp(1, 200);

    // `LIKE` is case-insensitive for ASCII in SQLite; the key is machine-built
    // lower-case, so the prefix is escaped for its ONE metacharacter rather than
    // left to match more than the caller asked for.
    let prefix = match dedupe_prefix {
        Some(p) => format!("{}%", p.replace('%', "\\%").replace('_', "\\_")),
        None => String::new(),
    };

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params![
                project_id.unwrap_or_default(),
                status.unwrap_or_default(),
                source_kind.unwrap_or_default(),
                prefix,
                limit
            ],
            map_proposal,
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Is this proposal a meeting-source row?
///
/// `Ok(false)` also covers "no such row": the caller's UPDATE then affects zero
/// rows and keeps its existing boolean contract. Only a genuine read failure is
/// an `Err`.
fn is_meeting_source(id: &str) -> Result<bool, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    match conn.query_row(
        "SELECT source_kind FROM atlas_action_proposals WHERE id = ?1",
        [id],
        |row| row.get::<_, String>(0),
    ) {
        Ok(kind) => Ok(kind == "meeting"),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(false),
        // A pre-v43 database has no source_kind on a very old schema; the
        // tolerant migration history means this is a real read failure and the
        // caller must not proceed to a lifecycle transition on a guess.
        Err(e) => Err(format!("could not read the proposal: {}", e)),
    }
}

/// Refuse a generic lifecycle transition on a meeting proposal.
///
/// The three apply-gate transitions (`claim`, `mark_applied`, `mark_failed`)
/// belong to the Mission/communication flow. A meeting row's lifecycle is owned
/// by the meeting-specific commands in `meeting_proposals.rs`
/// (`atlas_meeting_proposal_claim` / `_dispatch` / `_fail` / `_expire`), and its
/// task receipt is written atomically by `apply_proposal_task_in` inside the
/// `task_create` transaction. The generic path therefore refuses a meeting row:
/// a generic `claim` would authorise a caller to execute frozen arguments with
/// no meeting revalidation, no owning claim token and no atomic task link.
fn refuse_generic_meeting_lifecycle(id: &str, command: &str) -> Result<(), String> {
    if is_meeting_source(id)? {
        return Err(format!(
            "{} refuses a meeting proposal; the B3 v1 meeting lifecycle is not implemented in this release",
            command
        ));
    }
    Ok(())
}

/// Claim the right to execute: `pending → approved`. THIS is the exactly-once
/// gate — a double-click, a reload or a retried callback gets `false` and must
/// not execute.
#[command]
pub fn atlas_proposal_claim(id: String) -> Result<bool, String> {
    refuse_generic_meeting_lifecycle(&id, "atlas_proposal_claim")?;
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'approved', approved_at = ?1 WHERE id = ?2 AND status = 'pending' AND source_kind <> 'meeting'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[command]
pub fn atlas_proposal_mark_applied(id: String) -> Result<bool, String> {
    refuse_generic_meeting_lifecycle(&id, "atlas_proposal_mark_applied")?;
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'applied', applied_at = ?1 WHERE id = ?2 AND status = 'approved' AND source_kind <> 'meeting'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[command]
pub fn atlas_proposal_mark_failed(id: String, reason: String) -> Result<bool, String> {
    refuse_generic_meeting_lifecycle(&id, "atlas_proposal_mark_failed")?;
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'failed', failed_at = ?1, failure_reason = ?2 WHERE id = ?3 AND status = 'approved' AND source_kind <> 'meeting'",
        &[&now, &reason, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[command]
pub fn atlas_proposal_deny(id: String) -> Result<bool, String> {
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'denied' WHERE id = ?1 AND status = 'pending'",
        &[&id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// DEFER a pending proposal without deciding it.
///
/// A review of tens of proposed updates needs a third outcome beside approve and
/// reject: "not now". It is deliberately NOT a decision — `deferred` is not
/// terminal, it applies nothing, and [`atlas_proposal_restore`] returns it to the
/// same pending queue. The status vocabulary is free text in the existing column,
/// so this needs no migration and no second store.
#[command]
pub fn atlas_proposal_defer(id: String) -> Result<bool, String> {
    // Meeting proposals have their own claim/lease lifecycle; the generic
    // surface must not move one out from under its owner.
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'deferred' WHERE id = ?1 AND status = 'pending' AND source_kind <> 'meeting'",
        &[&id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Return a DEFERRED proposal to the pending queue. Never resurrects a denied,
/// applied, failed or expired proposal: those are decisions, not a snooze.
#[command]
pub fn atlas_proposal_restore(id: String) -> Result<bool, String> {
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'pending' WHERE id = ?1 AND status = 'deferred' AND source_kind <> 'meeting'",
        &[&id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Expire every still-actionable proposal belonging to one commitment.
///
/// State-based expiry, never a timer: a proposal stops being actionable when the
/// MISSION stops needing it (completed / blocked / cancelled / target gone), and
/// the user must not later approve a follow-up task for a Mission that already
/// achieved its objective.
#[command]
pub fn atlas_proposal_expire_for_commitment(commitment_id: String) -> Result<usize, String> {
    if commitment_id.trim().is_empty() {
        return Err("commitmentId is required".to_string());
    }
    database::execute(
        "UPDATE atlas_action_proposals SET status = 'expired' WHERE commitment_id = ?1 AND status IN ('pending', 'approved')",
        &[&commitment_id],
    )
    .map_err(|e| e.to_string())
}

/// Expire ONE proposal whose stated reason no longer holds (§13/§35): new facts
/// require a NEW proposal, never a mutated approved argument set.
#[command]
pub fn atlas_proposal_expire(id: String, reason: String) -> Result<bool, String> {
    let now = now_ms();
    // A meeting row has its own claim/lease-bound expiry
    // (`atlas_meeting_proposal_expire`). This generic command must not be able
    // to expire an approved meeting proposal without its owning claim token.
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'expired', failed_at = ?1, failure_reason = ?2 WHERE id = ?3 AND status IN ('pending', 'approved') AND source_kind <> 'meeting'",
        &[&now, &reason, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[cfg(test)]
mod tests {
    //! Real on-disk SQLite: the exactly-once property being extended here lives
    //! in a UNIQUE INDEX and in the ADD COLUMN migration, neither of which a pure
    //! helper test can observe. Run serially (`--test-threads=1`).
    use super::*;
    use crate::commands::communications::communication_upsert;
    use crate::database;

    fn init_test_db(name: &str) {
        let path_buf =
            std::env::temp_dir().join(format!("gn_proposals_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap();
        let _ = std::fs::remove_file(path);
        database::init_database(path).expect("init db");
    }

    fn create(data: serde_json::Value) -> Result<AtlasActionProposal, String> {
        atlas_proposal_create(data)
    }

    /// A Mission proposal still requires a Mission — the existing contract is
    /// untouched by adding a second producer.
    #[test]
    fn a_mission_proposal_still_requires_a_commitment() {
        init_test_db("mission");
        let err = create(serde_json::json!({
            "actionType": "create_follow_up_task",
            "toolName": "create_task",
            "toolArgs": { "title": "x" },
        }));
        assert!(err.is_err());
    }

    /// A communication proposal needs its evidence, not a Mission.
    #[test]
    fn a_communication_proposal_requires_its_source() {
        init_test_db("comm");
        let err = create(serde_json::json!({
            "sourceKind": "communication",
            "actionType": "rfi_answer",
            "toolName": "update_rfi",
        }));
        assert!(err.is_err(), "a communication proposal with no source is refused");
    }

    /// The whole point: a communication-originated proposal is durable, carries
    /// its evidence and is idempotent per source message.
    #[test]
    fn a_communication_proposal_is_created_idempotently_and_carries_its_evidence() {
        init_test_db("created");
        // `project_id` is a real foreign key on this table too.
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1', 'Project p1', 'active', 1, 1)",
            &[],
        )
        .expect("insert project");
        let mut ids = vec![];
        for _ in 0..3 {
            let p = create(serde_json::json!({
                "sourceKind": "communication",
                "sourceCommunicationId": "comm_1",
                "projectId": "p1",
                "actionType": "rfi_answer",
                "toolName": "update_rfi",
                "toolArgs": { "id": "rfi_1", "status": "answered" },
                "reason": "The answer to RFI-031 is in this email.",
                "evidenceText": "\"this answers the question regarding RFI-031\"",
                "targetType": "rfi",
                "targetId": "rfi_1",
            }))
            .unwrap();
            ids.push(p.id);
        }
        assert_eq!(ids[0], ids[1]);
        assert_eq!(ids[1], ids[2], "re-analysis of one message cannot duplicate its proposal");

        let stored = atlas_proposal_get(ids[0].clone()).unwrap().unwrap();
        assert_eq!(stored.source_kind, "communication");
        assert_eq!(stored.source_communication_id, "comm_1");
        assert_eq!(stored.commitment_id, "");
        assert!(stored.evidence_text.contains("RFI-031"));
    }

    /// Mission listing and communication listing never see each other's rows.
    #[test]
    fn listings_can_be_separated_by_source_kind() {
        init_test_db("kinds");
        create(serde_json::json!({
            "actionType": "create_follow_up_task",
            "toolName": "create_task",
            "commitmentId": "mission_1",
            "missionKind": "rfi_resolution",
        }))
        .unwrap();
        create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_9",
            "actionType": "rfi_answer",
            "toolName": "update_rfi",
        }))
        .unwrap();

        let missions = atlas_proposal_list(None, None, Some(50), Some("mission".into()), None).unwrap();
        let comms = atlas_proposal_list(None, None, Some(50), Some("communication".into()), None).unwrap();
        assert_eq!(missions.len(), 1);
        assert_eq!(comms.len(), 1);
        assert_eq!(missions[0].commitment_id, "mission_1");
        assert_eq!(comms[0].source_communication_id, "comm_9");
    }

    /// Superseding: a newer value for the same entity+field must be able to
    /// replace a pending proposal without colliding with it, and must not be
    /// silently swallowed by a TERMINAL row's dedupe key (which is why the
    /// communication side occurrence-scopes its keys).
    #[test]
    fn a_superseded_pending_proposal_expires_and_the_new_value_lands() {
        init_test_db("supersede");
        let thursday = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_a",
            "actionType": "deliverable_date_change",
            "toolName": "update_deliverable",
            "dedupeKey": "communication|update_deliverable|deliverable:d1|2026-09-24",
            "toolArgs": { "id": "d1", "plannedDue": 1_800_000_000_000i64 },
        }))
        .unwrap();
        assert_eq!(thursday.status, "pending");

        // The correction arrives: expire the superseded one, raise the new value.
        assert!(atlas_proposal_expire(thursday.id.clone(), "superseded by newer information".into()).unwrap());
        let friday = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_b",
            "actionType": "deliverable_date_change",
            "toolName": "update_deliverable",
            "dedupeKey": "communication|update_deliverable|deliverable:d1|2026-09-25",
            "toolArgs": { "id": "d1", "plannedDue": 1_800_086_400_000i64 },
        }))
        .unwrap();
        assert_eq!(friday.status, "pending");

        let stored_thursday = atlas_proposal_get(thursday.id.clone()).unwrap().unwrap();
        assert_eq!(stored_thursday.status, "expired");
        assert!(stored_thursday.failure_reason.contains("superseded"));

        let pending = atlas_proposal_list(None, Some("pending".into()), Some(50), Some("communication".into()), None).unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].id, friday.id, "only Friday can be approved");
    }

    /// Once a proposal is applied, the SAME value arriving again must be able to
    /// raise a new decision point rather than being swallowed by the old key.
    /// The communication side does that by occurrence-scoping; this pins the
    /// underlying behaviour it relies on.
    #[test]
    fn a_new_occurrence_after_an_applied_proposal_is_not_swallowed() {
        init_test_db("afterapply");
        let first = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_1",
            "actionType": "rfi_answer",
            "toolName": "update_rfi",
            "dedupeKey": "communication|update_rfi|rfi:r1|answered|comm_1",
        }))
        .unwrap();
        assert!(atlas_proposal_claim(first.id.clone()).unwrap());
        assert!(atlas_proposal_mark_applied(first.id.clone()).unwrap());

        let second = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_2",
            "actionType": "rfi_answer",
            "toolName": "update_rfi",
            "dedupeKey": "communication|update_rfi|rfi:r1|answered|comm_2",
        }))
        .unwrap();
        assert_ne!(second.id, first.id);
        assert_eq!(second.status, "pending");
    }

    /// The database is the dedup boundary, so a duplicated ingest of the
    /// communication the proposal points at cannot multiply the proposal.
    #[test]
    fn proposal_identity_survives_a_repeated_communication_ingest() {
        init_test_db("ingest");
        for _ in 0..3 {
            communication_upsert(serde_json::json!({
                "provider": "outlook",
                "externalId": "ENTRY-X",
                "kind": "email",
                "subject": "RFI-031",
                "bodyText": "svar",
                "timestamp": 1_700_000_000_000i64,
            }))
            .unwrap();
        }
        let list = crate::commands::communications::communication_list(None, None, None, None, Some(10)).unwrap();
        assert_eq!(list.len(), 1);
    }

    /// The prefix lookup is what the caller's "does a proposal for this
    /// entity+field already exist" branch rides on — the branch that supersedes
    /// a pending proposal when a different value arrives. It escaped `_` into
    /// `\_` but never declared the escape character, so SQLite read the pattern
    /// as "a literal backslash, then any character": every lookup returned zero
    /// rows, every value raised its own proposal, and two contradictory pending
    /// proposals (a Thursday and a Friday) were both approvable. The TS test
    /// could not see it because it mocks the lookup with `startsWith`.
    #[test]
    fn the_dedupe_prefix_lookup_really_matches() {
        init_test_db("prefix");
        create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_a",
            "actionType": "deliverable_date_change",
            "toolName": "update_deliverable",
            "dedupeKey": "communication|update_deliverable|deliverable:d1|2026-09-24",
            "toolArgs": { "id": "d1", "plannedDue": 1_800_000_000_000i64 },
        }))
        .unwrap();

        // The real prefix the caller passes — it contains `_` in every tool name.
        let found = atlas_proposal_list(
            None,
            None,
            Some(50),
            None,
            Some("communication|update_deliverable|deliverable:d1".into()),
        )
        .unwrap();
        assert_eq!(found.len(), 1, "the prefix must find the row it names");
        // Case-insensitive for ASCII, as the comment on the escaping claims.
        let upper = atlas_proposal_list(
            None,
            None,
            Some(50),
            None,
            Some("COMMUNICATION|UPDATE_DELIVERABLE|DELIVERABLE:D1".into()),
        )
        .unwrap();
        assert_eq!(upper.len(), 1);

        // An escaped `_` must be a LITERAL underscore, not a single-character
        // wildcard: `updateXdeliverable` must match nothing.
        let wildcard = atlas_proposal_list(
            None,
            None,
            Some(50),
            None,
            Some("communication|updateXdeliverable".into()),
        )
        .unwrap();
        assert!(wildcard.is_empty(), "an escaped '_' must not act as a wildcard");

        // And a different entity under the same tool is not dragged in.
        let other = atlas_proposal_list(
            None,
            None,
            Some(50),
            None,
            Some("communication|update_deliverable|deliverable:d2".into()),
        )
        .unwrap();
        assert!(other.is_empty());
    }

    /// A review snooze is reversible, applies nothing, and is not a decision.
    #[test]
    fn defer_and_restore_are_a_reversible_snooze() {
        init_test_db("defer");
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1', 'Project p1', 'active', 1, 1)",
            &[],
        )
        .expect("insert project");
        let p = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_defer",
            "projectId": "p1",
            "actionType": "create_task",
            "toolName": "create_task",
            "toolArgs": { "title": "Fresta þessu" },
            "evidenceText": "\"fresta þessu\"",
        }))
        .unwrap();

        assert!(atlas_proposal_defer(p.id.clone()).unwrap());
        assert_eq!(atlas_proposal_get(p.id.clone()).unwrap().unwrap().status, "deferred");
        // Repeating the snooze is a no-op, not a second state.
        assert!(!atlas_proposal_defer(p.id.clone()).unwrap());
        // It is not terminal: restore returns the SAME proposal to pending.
        assert!(atlas_proposal_restore(p.id.clone()).unwrap());
        assert_eq!(atlas_proposal_get(p.id.clone()).unwrap().unwrap().status, "pending");
        assert!(!atlas_proposal_restore(p.id.clone()).unwrap());
    }

    /// Rejection is a decision; a deferred-only restore must never resurrect it.
    #[test]
    fn a_denied_proposal_cannot_be_deferred_or_restored() {
        init_test_db("defer_denied");
        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at) VALUES ('p1', 'Project p1', 'active', 1, 1)",
            &[],
        )
        .expect("insert project");
        let p = create(serde_json::json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_denied",
            "projectId": "p1",
            "actionType": "create_task",
            "toolName": "create_task",
            "toolArgs": { "title": "Hafna þessu" },
            "evidenceText": "\"hafna þessu\"",
        }))
        .unwrap();

        assert!(atlas_proposal_deny(p.id.clone()).unwrap());
        assert!(!atlas_proposal_defer(p.id.clone()).unwrap());
        assert!(!atlas_proposal_restore(p.id.clone()).unwrap());
        assert_eq!(atlas_proposal_get(p.id.clone()).unwrap().unwrap().status, "denied");
    }
}
