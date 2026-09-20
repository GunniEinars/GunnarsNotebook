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
/// `expired`. Every transition is a compare-and-swap in SQL (see the commands
/// below), so a double-click, a reload or a retried callback cannot apply one
/// proposal twice. The vocabulary lives in the SQL clauses rather than a const
/// nothing reads.

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct AtlasActionProposal {
    pub id: String,
    pub project_id: Option<String>,
    /// The Mission that raised it.
    pub commitment_id: String,
    pub mission_kind: String,
    /// The Activity attention item it belongs to, when there is one.
    pub source_activity_id: String,
    /// SEMANTIC capability (`create_follow_up_task`) — what the Mission asked for.
    pub action_type: String,
    /// CANONICAL tool (`create_task`) — what application policy translated it to.
    pub tool_name: String,
    /// The exact frozen arguments. Approval binds these, and nothing regenerates them.
    pub tool_args: String,
    pub reason: String,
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

fn map_proposal(row: &rusqlite::Row) -> rusqlite::Result<AtlasActionProposal> {
    Ok(AtlasActionProposal {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        commitment_id: row.get("commitment_id")?,
        mission_kind: row.get("mission_kind")?,
        source_activity_id: row.get("source_activity_id")?,
        action_type: row.get("action_type")?,
        tool_name: row.get("tool_name")?,
        tool_args: row.get("tool_args")?,
        reason: row.get("reason")?,
        target_type: row.get("target_type")?,
        target_id: row.get("target_id")?,
        status: row.get("status")?,
        dedupe_key: row.get("dedupe_key")?,
        created_at: row.get("created_at")?,
        approved_at: row.get("approved_at")?,
        applied_at: row.get("applied_at")?,
        failed_at: row.get("failed_at")?,
        failure_reason: row.get("failure_reason")?,
    })
}

fn fetch_one(conn: &rusqlite::Connection, sql: &str, param: &str) -> Result<AtlasActionProposal, String> {
    conn.query_row(sql, [param], map_proposal).map_err(|e| e.to_string())
}

/// Record one proposal. Idempotent by `dedupeKey`, so a Mission that reevaluates
/// while it stays `needs_attention` cannot raise the same proposal again.
#[command]
pub fn atlas_proposal_create(data: serde_json::Value) -> Result<AtlasActionProposal, String> {
    let action_type = str_field(&data, "actionType", "");
    let tool_name = str_field(&data, "toolName", "");
    let commitment_id = str_field(&data, "commitmentId", "");
    if action_type.is_empty() || tool_name.is_empty() || commitment_id.is_empty() {
        return Err("actionType, toolName and commitmentId are required".to_string());
    }
    let dedupe_key = {
        let supplied = str_field(&data, "dedupeKey", "");
        if !supplied.is_empty() {
            supplied
        } else {
            format!("{}|{}|{}", action_type, commitment_id, str_field(&data, "occurrenceId", ""))
        }
    };

    let now = now_ms();
    let proposal = AtlasActionProposal {
        id: format!("prop_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data.get("projectId").and_then(|v| v.as_str()).map(|s| s.to_string()),
        commitment_id,
        mission_kind: str_field(&data, "missionKind", ""),
        source_activity_id: str_field(&data, "sourceActivityId", ""),
        action_type,
        tool_name,
        tool_args: match data.get("toolArgs") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        reason: str_field(&data, "reason", ""),
        target_type: str_field(&data, "targetType", ""),
        target_id: str_field(&data, "targetId", ""),
        status: "pending".to_string(),
        dedupe_key,
        created_at: now,
        approved_at: None,
        applied_at: None,
        failed_at: None,
        failure_reason: String::new(),
    };

    database::execute(
        "INSERT OR IGNORE INTO atlas_action_proposals (id, project_id, commitment_id, mission_kind, source_activity_id, action_type, tool_name, tool_args, reason, target_type, target_id, status, dedupe_key, created_at, approved_at, applied_at, failed_at, failure_reason) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        &[
            &proposal.id, &proposal.project_id, &proposal.commitment_id, &proposal.mission_kind,
            &proposal.source_activity_id, &proposal.action_type, &proposal.tool_name,
            &proposal.tool_args, &proposal.reason, &proposal.target_type, &proposal.target_id,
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
#[command]
pub fn atlas_proposal_list(
    project_id: Option<String>,
    status: Option<String>,
    limit: Option<i64>,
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
    sql.push_str(" ORDER BY created_at DESC LIMIT ?3");
    let limit = limit.unwrap_or(50).clamp(1, 200);

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(
            rusqlite::params![project_id.unwrap_or_default(), status.unwrap_or_default(), limit],
            map_proposal,
        )
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

/// Claim the right to execute: `pending → approved`. THIS is the exactly-once
/// gate — a double-click, a reload or a retried callback gets `false` and must
/// not execute.
#[command]
pub fn atlas_proposal_claim(id: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'approved', approved_at = ?1 WHERE id = ?2 AND status = 'pending'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[command]
pub fn atlas_proposal_mark_applied(id: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'applied', applied_at = ?1 WHERE id = ?2 AND status = 'approved'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

#[command]
pub fn atlas_proposal_mark_failed(id: String, reason: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'failed', failed_at = ?1, failure_reason = ?2 WHERE id = ?3 AND status = 'approved'",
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
    let rows = database::execute(
        "UPDATE atlas_action_proposals SET status = 'expired', failed_at = ?1, failure_reason = ?2 WHERE id = ?3 AND status IN ('pending', 'approved')",
        &[&now, &reason, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}
