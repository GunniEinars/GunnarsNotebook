/**
 * B3 v1 — P-8a meeting-proposal STORAGE. One writer, one reader, no execution.
 *
 * WHAT THIS FILE IS
 *
 *   atlas_meeting_proposal_upsert  — recompute identity/evidence/keys from the
 *                                    SAVED meeting and store one proposal row
 *   atlas_meeting_proposal_list    — meeting-scoped, paginated read
 *
 * WHAT IT IS NOT, DELIBERATELY
 *
 *   • It creates no task, writes no meeting, decision, risk, RFI or entity link.
 *   • It approves nothing: no claim, dispatch or receipt is written. The columns
 *     for those exist (v43) and stay completely inert until P-8b.
 *   • It is not a model tool and is not in any autonomous whitelist.
 *   • It never trusts a caller-supplied hash, token, value key, supersede key or
 *     dedupe key. Those are recomputed from the stored blob by
 *     `b3_contract`, because a caller key is not evidence and an invented key
 *     would silently create a second row for one sentence.
 *
 * WHY THE MEETING IS RE-READ INSIDE THE TRANSACTION
 *
 * A proposal is bound to a sentence in a document that a human can edit. The
 * extraction may have run minutes ago, and `meeting_minutes_update` replaces the
 * whole `data` blob with no CAS. Reading the item only once, before the write,
 * would store a proposal whose evidence no longer exists at the moment it became
 * durable. `BEGIN IMMEDIATE` plus a fresh read makes "the row and its evidence
 * agree" a property of the commit, not of an earlier moment.
 *
 * The transaction uses the HELD connection's own `execute`/`query_row`. Calling
 * `database::execute` inside it would take the same global mutex and deadlock
 * the whole app (the communications lesson).
 *
 * LIFECYCLE AUTHORITY IS ENFORCED HERE (M-1)
 *
 * `projectLifecycle.ts` is the application's one lifecycle vocabulary, and a
 * stored proposal is an Atlas proposal: a direct IPC caller must not be able to
 * create one for a project the user has told Atlas to leave alone. The upsert
 * therefore reads the project's `lifecycle` and `status` on the HELD connection
 * inside `BEGIN IMMEDIATE` and applies the same two-axis rule:
 *
 *   • `''` / `active` lifecycle is manageable (the column's own default);
 *   • `frozen`, `closed` and an UNRECOGNISED value are refused (fail closed);
 *   • `completed`, `archived`, `cancelled` statuses are refused.
 *
 * This is a narrow authoritative guard, not a second lifecycle engine: the
 * vocabulary and normalisation are copied from `projectLifecycle.ts` by
 * behaviour, and the READ path (`atlas_meeting_proposal_list`) is deliberately
 * NOT gated — history stays readable for a frozen or closed project.
 *
 * WHAT IS DEFERRED TO P-8b / P-10 / P-11 AND IS NOT CLAIMED HERE
 *
 *   • Claim ownership/lease, dispatch marking, the atomic task insert, the
 *     receipt and the outcome read.
 *   • Load-time reconciliation (P-12). This file implements the WRITE-TIME half
 *     only (Revision 4 §1.6): a stale pending row for the same meeting item is
 *     expired in the same transaction as the upsert that replaced it.
 */

use std::collections::HashSet;

use rusqlite::{named_params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::b3_contract::{self, ItemIdentity, RawItem, Rejection};
use crate::commands::AtlasActionProposal;
use crate::database;

/// The six durable statuses. `superseded` and `needs_review` are OUTCOMES, not
/// statuses (ADR-02 §7); keeping the list here means the list command refuses an
/// unknown filter instead of silently returning "nothing".
pub const MEETING_PROPOSAL_STATUSES: &[&str] = &[
    "pending",
    "approved",
    "applied",
    "denied",
    "failed",
    "expired",
];

const DEFAULT_PAGE: i64 = 50;
const MAX_PAGE: i64 = 200;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeetingProposalUpsertInput {
    pub project_id: String,
    pub meeting_id: String,
    /// The saved identity token: `id:<saved id>` or unique `no:<itemNo>`.
    pub item_key: String,
    /// Audit locator supplied by the caller is deliberately ignored; the stored
    /// one is recomputed. Accepted so a caller can echo what it showed the model.
    #[serde(default)]
    pub item_ref: Option<String>,
    /// The model's action quote. Rust stores the CANONICAL slice, not this string.
    pub quote: String,
    /// The Unicode scalar offset the app computed; Rust checks it, never trusts it.
    pub quote_offset: i64,
    #[serde(default)]
    pub occurrence_id: Option<String>,
    pub certainty: String,
    pub extraction_engine: String,
    pub extraction_version: String,
    /// The meeting day used to resolve a RELATIVE due date, or ''.
    #[serde(default)]
    pub meeting_date: Option<String>,
    pub tool_name: String,
    pub action_type: String,
    pub tool_args: serde_json::Value,
    #[serde(default)]
    pub field_evidence: Option<serde_json::Value>,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    #[serde(default)]
    pub commitment_id: Option<String>,
    #[serde(default)]
    pub source_communication_id: Option<String>,

    // ── Caller-supplied identity fields: accepted ONLY so they can be refused ──
    #[serde(default)]
    pub item_text_hash: Option<String>,
    #[serde(default)]
    pub item_token: Option<String>,
    #[serde(default)]
    pub value_key: Option<String>,
    #[serde(default)]
    pub supersede_key: Option<String>,
    #[serde(default)]
    pub dedupe_key: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalUpsertResult {
    /// The stored row, or `null` when the disposition is `conflict` (nothing was
    /// written, so there is no row to name).
    pub proposal: Option<AtlasActionProposal>,
    /// `created` | `existing` | `in_flight` | `terminal` | `superseded` |
    /// `refreshed` | `conflict`
    pub disposition: String,
    /// Truthful explanation for a non-`created` disposition.
    pub reason: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalPage {
    pub items: Vec<AtlasActionProposal>,
    /// Every row matching the filter, independent of the page window.
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    /// True when this page is not the whole result set. A subset is never
    /// presented as the whole meeting.
    pub truncated: bool,
}

// ── Stored meeting ───────────────────────────────────────────────────────────

struct StoredMeeting {
    id: String,
    project_id: String,
    meeting_date: String,
    updated_at: i64,
    data: serde_json::Value,
}

fn read_meeting(conn: &Connection, id: &str) -> Result<Option<StoredMeeting>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, project_id, meeting_date, updated_at, data
               FROM meeting_minutes WHERE id = ?1",
        )
        .map_err(|e| format!("could not read the meeting: {}", e))?;
    let mut rows = stmt
        .query_map([id], |row| {
            let data: String = row.get::<_, String>("data").unwrap_or_else(|_| "{}".to_string());
            Ok(StoredMeeting {
                id: row.get("id")?,
                project_id: row
                    .get::<_, Option<String>>("project_id")
                    .unwrap_or(None)
                    .unwrap_or_default(),
                meeting_date: row.get::<_, Option<String>>("meeting_date").unwrap_or(None).unwrap_or_default(),
                updated_at: row.get("updated_at")?,
                data: serde_json::from_str(&data).unwrap_or_else(|_| serde_json::json!({})),
            })
        })
        .map_err(|e| format!("could not read the meeting: {}", e))?;
    match rows.next() {
        None => Ok(None),
        Some(Ok(meeting)) => Ok(Some(meeting)),
        Some(Err(e)) => Err(format!("could not read the meeting: {}", e)),
    }
}

// ── Project lifecycle authority (M-1) ───────────────────────────────────────

/// `projectLifecycle.ts`'s three operational states plus the fail-closed
/// outcome for a present-but-unrecognised value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProjectLifecycleState {
    Active,
    Frozen,
    Closed,
    Unknown,
}

/// Exactly `parseProjectLifecycle` + `lifecycleOf`: absent/empty is the column's
/// NOT NULL default (`active`); the three states are matched trimmed and
/// case-insensitively; anything else is `unknown`, never Active.
fn parse_project_lifecycle(raw: &str) -> ProjectLifecycleState {
    let value = raw.trim().to_lowercase();
    if value.is_empty() {
        return ProjectLifecycleState::Active;
    }
    match value.as_str() {
        "active" => ProjectLifecycleState::Active,
        "frozen" => ProjectLifecycleState::Frozen,
        "closed" => ProjectLifecycleState::Closed,
        _ => ProjectLifecycleState::Unknown,
    }
}

/// Exactly `isTerminalProjectStatus`: trimmed, lowercased, hyphen folded to
/// underscore, then compared against the three finished statuses.
fn is_terminal_project_status(raw: &str) -> bool {
    let value = raw.trim().to_lowercase().replace('-', "_");
    matches!(value.as_str(), "completed" | "archived" | "cancelled")
}

struct ProjectLifecycleRow {
    lifecycle: ProjectLifecycleState,
    status: String,
}

fn read_project_lifecycle(
    conn: &Connection,
    project_id: &str,
) -> Result<Option<ProjectLifecycleRow>, String> {
    conn.query_row(
        "SELECT lifecycle, status FROM projects WHERE id = ?1",
        [project_id],
        |row| {
            let lifecycle: Option<String> = row.get(0)?;
            let status: Option<String> = row.get(1)?;
            Ok(ProjectLifecycleRow {
                lifecycle: parse_project_lifecycle(lifecycle.as_deref().unwrap_or("")),
                status: status.unwrap_or_default(),
            })
        },
    )
    .optional()
    .map_err(|e| format!("could not read the project lifecycle: {}", e))
}

/// The refusal for a project Atlas may not manage, or `None` when it may.
///
/// The wording carries the same facts as `lifecycleRefusal()` — the state is
/// named, never invented — and the code is the one stable identifier the
/// caller can branch on. Nothing is written when this returns `Some`.
fn lifecycle_refusal(row: &ProjectLifecycleRow) -> Option<String> {
    match row.lifecycle {
        ProjectLifecycleState::Frozen => Some(reject(
            "lifecycle_refused",
            "the project is frozen; Atlas does not manage it, so no proposal was stored. Reactivate the project first",
        )),
        ProjectLifecycleState::Closed => Some(reject(
            "lifecycle_refused",
            "the project is closed; Atlas does not manage it, so no proposal was stored. Reopen the project first",
        )),
        ProjectLifecycleState::Unknown => Some(reject(
            "lifecycle_refused",
            "the project has an unrecognised lifecycle state, so Atlas does not manage it and no proposal was stored. Set it to active, frozen or closed on the project page",
        )),
        ProjectLifecycleState::Active => {
            if is_terminal_project_status(&row.status) {
                Some(reject(
                    "lifecycle_refused",
                    "the project is finished (archived, completed or cancelled), so Atlas does not manage it and no proposal was stored",
                ))
            } else {
                None
            }
        }
    }
}

// ── Write-time reconciliation (M-2) ─────────────────────────────────────────

/// Revision 4 §1.6: the reason recorded on a pending row whose source item no
/// longer says what the row was extracted from.
const EXPIRY_ITEM_CHANGED: &str =
    "the meeting item changed after extraction; re-extraction is required";
const EXPIRY_EVIDENCE_CHANGED: &str =
    "the meeting item's evidence anchor changed after extraction; re-extraction is required";

struct PendingMeetingRow {
    id: String,
    source_item_token: String,
    source_item_text_hash: String,
    source_quote: String,
    source_quote_offset: i64,
}

/// Does this stored row target the SAME live meeting item as the incoming one?
///
/// Equal tokens are the ordinary case. The one permitted completion
/// (`no:<itemNo>` -> `id:<id>`, Revision 4 §1.4 step 5) is also the same item:
/// a row raised before the first save must not survive a later edit as a
/// second pending row merely because its token was completed.
fn pending_row_targets_item(
    row_token: &str,
    incoming_token: &str,
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
    incoming_index: usize,
) -> bool {
    if row_token.is_empty() {
        return false;
    }
    if row_token == incoming_token {
        return true;
    }
    if !row_token.starts_with("no:") || !incoming_token.starts_with("id:") {
        return false;
    }
    if !persisted_ids.contains(&incoming_token[3..]) {
        return false;
    }
    matches!(
        b3_contract::resolve_token_index(items, row_token),
        Ok(prior_index) if prior_index == incoming_index
    )
}

/// Expire every PENDING proposal for this meeting item whose stored content or
/// evidence anchor no longer matches the fresh saved item.
///
/// This is reconciliation at WRITE time, inside the caller's transaction: the
/// row is never deleted, an approved/applied/denied row is never touched, and a
/// rollback of the enclosing transaction restores anything expired here. A
/// changed title or argument is NOT a source change — that stays the existing
/// same-anchor supersession path in `decide_disposition`.
fn expire_stale_pending_for_item(
    conn: &Connection,
    meeting_id: &str,
    items: &[RawItem],
    persisted_ids: &HashSet<String>,
    incoming_index: usize,
    identity: &ItemIdentity,
) -> Result<usize, String> {
    let pending = {
        let mut stmt = conn
            .prepare(
                "SELECT id, source_item_token, source_item_text_hash, source_quote,
                        source_quote_offset
                   FROM atlas_action_proposals
                  WHERE source_kind = 'meeting'
                    AND source_meeting_id = ?1
                    AND status = 'pending'",
            )
            .map_err(|e| format!("could not read pending meeting proposals: {}", e))?;
        let rows = stmt
            .query_map([meeting_id], |row| {
                Ok(PendingMeetingRow {
                    id: row.get("id")?,
                    source_item_token: row
                        .get::<_, Option<String>>("source_item_token")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    source_item_text_hash: row
                        .get::<_, Option<String>>("source_item_text_hash")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    source_quote: row
                        .get::<_, Option<String>>("source_quote")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    source_quote_offset: row
                        .get::<_, Option<i64>>("source_quote_offset")
                        .unwrap_or(None)
                        .unwrap_or(-1),
                })
            })
            .map_err(|e| format!("could not read pending meeting proposals: {}", e))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("could not read pending meeting proposals: {}", e))?
    };

    let now = chrono::Utc::now().timestamp_millis();
    let mut expired = 0usize;
    for row in pending {
        if !pending_row_targets_item(
            &row.source_item_token,
            &identity.token,
            items,
            persisted_ids,
            incoming_index,
        ) {
            continue;
        }
        let reason = if row.source_item_text_hash != identity.item_text_hash {
            EXPIRY_ITEM_CHANGED
        } else {
            // The hash agrees, so this is belt-and-braces: the stored quote must
            // still resolve exactly once at the stored offset in the fresh item.
            match b3_contract::resolve_quote_anchor(&identity.item_text, &row.source_quote) {
                Ok(anchor)
                    if anchor.offset == row.source_quote_offset
                        && anchor.quote == row.source_quote =>
                {
                    continue;
                }
                _ => EXPIRY_EVIDENCE_CHANGED,
            }
        };
        // Status-checked: a row that is no longer pending is history and is
        // never overwritten by reconciliation.
        let updated = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET status = 'expired', failed_at = ?1, failure_reason = ?2
                  WHERE id = ?3 AND status = 'pending' AND source_kind = 'meeting'",
                rusqlite::params![now, reason, row.id],
            )
            .map_err(|e| format!("could not expire the stale meeting proposal: {}", e))?;
        if updated == 1 {
            expired += 1;
        }
    }
    Ok(expired)
}

// ── History ──────────────────────────────────────────────────────────────────

/// Every stored meeting proposal that can matter to THIS incoming identity:
/// rows sharing the item text hash (same content anchor family), the exact
/// dedupe key, or the cited occurrence id (so a wrong occurrence can be reported
/// as "different anchor" rather than "not found").
fn read_history(
    conn: &Connection,
    meeting_id: &str,
    item_text_hash: &str,
    dedupe_key: &str,
    occurrence_id: &str,
) -> Result<Vec<b3_contract::HistoryRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, status, dedupe_key, source_item_text_hash, source_quote_offset,
                    source_item_token, occurrence_id, value_key, result_type,
                    source_quote, tool_name
               FROM atlas_action_proposals
              WHERE source_kind = 'meeting'
                AND source_meeting_id = :meeting
                AND (source_item_text_hash = :hash OR dedupe_key = :dedupe OR id = :occurrence)
              ORDER BY created_at DESC, id DESC",
        )
        .map_err(|e| format!("could not read proposal history: {}", e))?;

    let rows = stmt
        .query_map(
            named_params! {
                ":meeting": meeting_id,
                ":hash": item_text_hash,
                ":dedupe": dedupe_key,
                ":occurrence": occurrence_id,
            },
            |row| {
                let source_hash: String =
                    row.get::<_, Option<String>>("source_item_text_hash").unwrap_or(None).unwrap_or_default();
                let offset: i64 = row
                    .get::<_, Option<i64>>("source_quote_offset")
                    .unwrap_or(None)
                    .unwrap_or(-1);
                let tool_name: String = row.get("tool_name")?;
                let id: String = row.get("id")?;
                Ok(b3_contract::HistoryRow {
                    id,
                    status: row.get("status")?,
                    dedupe_key: row.get::<_, Option<String>>("dedupe_key").unwrap_or(None).unwrap_or_default(),
                    content_anchor: b3_contract::content_anchor(
                        meeting_id,
                        &source_hash,
                        offset,
                        &tool_name,
                        b3_contract::identity_field_for(&tool_name),
                    ),
                    value_key: row.get::<_, Option<String>>("value_key").unwrap_or(None).unwrap_or_default(),
                    occurrence_id: row
                        .get::<_, Option<String>>("occurrence_id")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    source_item_token: row
                        .get::<_, Option<String>>("source_item_token")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    result_type: row
                        .get::<_, Option<String>>("result_type")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                    has_task_link: false,
                    item_text_hash: source_hash,
                    quote_offset: offset,
                    source_quote: row
                        .get::<_, Option<String>>("source_quote")
                        .unwrap_or(None)
                        .unwrap_or_default(),
                })
            },
        )
        .map_err(|e| format!("could not read proposal history: {}", e))?;

    let mut out = Vec::new();
    for row in rows {
        let mut row = row.map_err(|e| format!("could not read proposal history: {}", e))?;
        // The immutable link is the proof of application. It is read by identity,
        // never by title.
        let linked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE created_by_proposal_id = ?1",
                [&row.id],
                |r| r.get(0),
            )
            .map_err(|e| format!("could not read the task link: {}", e))?;
        row.has_task_link = linked > 0;
        out.push(row);
    }
    Ok(out)
}

// ── Field evidence input ────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct EvidenceInput {
    source: String,
    quote: String,
    offset: i64,
    basis: Option<String>,
}

fn reject(code: &'static str, reason: impl Into<String>) -> String {
    Rejection::new(code, reason).to_string()
}

fn evidence_object(value: &serde_json::Value) -> Result<&serde_json::Map<String, serde_json::Value>, String> {
    value
        .as_object()
        .ok_or_else(|| reject("field_evidence_unexpected", "fieldEvidence must be a JSON object"))
}

fn read_evidence_entry(
    field: &str,
    value: Option<&serde_json::Value>,
    wants_basis: bool,
) -> Result<Option<EvidenceInput>, String> {
    let Some(value) = value else {
        return Ok(None);
    };
    let obj = value.as_object().ok_or_else(|| {
        reject(
            "field_evidence_unexpected",
            format!("\"{}\" evidence must be a JSON object", field),
        )
    })?;
    let allowed: &[&str] = if wants_basis {
        &["source", "quote", "offset", "basis"]
    } else {
        &["source", "quote", "offset"]
    };
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(reject(
                "field_evidence_unexpected",
                format!("\"{}\" evidence has an unexpected key: {}", field, key),
            ));
        }
    }
    let source = obj
        .get("source")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            reject(
                "field_evidence_source_invalid",
                format!("\"{}\" evidence needs a source", field),
            )
        })?
        .to_string();
    let quote = obj
        .get("quote")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            reject(
                "field_evidence_quote_missing",
                format!("\"{}\" evidence needs a quote", field),
            )
        })?
        .to_string();
    let offset = obj
        .get("offset")
        .and_then(|v| v.as_i64())
        .ok_or_else(|| {
            reject(
                "field_evidence_offset_mismatch",
                format!("\"{}\" evidence needs an integer offset", field),
            )
        })?;
    let basis = if wants_basis {
        Some(
            obj.get("basis")
                .and_then(|v| v.as_str())
                .ok_or_else(|| {
                    reject(
                        "date_basis_invalid",
                        "the due date needs a meeting_date or absolute basis",
                    )
                })?
                .to_string(),
        )
    } else {
        None
    };
    Ok(Some(EvidenceInput {
        source,
        quote,
        offset,
        basis,
    }))
}

// ── The upsert ──────────────────────────────────────────────────────────────

fn upsert_in(
    conn: &Connection,
    input: &MeetingProposalUpsertInput,
) -> Result<MeetingProposalUpsertResult, String> {
    // Readiness FIRST: a half-migrated schema would let this command write a row
    // whose identity/index guarantees do not exist.
    database::b3_storage_readiness(conn)?;

    // ── Shape and source identity ──────────────────────────────────────────
    if let Some(kind) = input.source_kind.as_deref() {
        if !kind.is_empty() && kind != b3_contract::SOURCE_KIND_MEETING {
            return Err(reject(
                "token_invalid",
                "atlas_meeting_proposal_upsert accepts only sourceKind='meeting'",
            ));
        }
    }
    for (name, value) in [
        ("commitmentId", input.commitment_id.as_deref()),
        ("sourceCommunicationId", input.source_communication_id.as_deref()),
    ] {
        if value.map(|v| !v.trim().is_empty()).unwrap_or(false) {
            return Err(reject(
                "token_invalid",
                format!("a meeting proposal has no {}; it is not a Mission or communication proposal", name),
            ));
        }
    }
    for (name, value) in [
        ("itemTextHash", input.item_text_hash.as_deref()),
        ("itemToken", input.item_token.as_deref()),
        ("valueKey", input.value_key.as_deref()),
        ("supersedeKey", input.supersede_key.as_deref()),
        ("dedupeKey", input.dedupe_key.as_deref()),
    ] {
        if value.map(|v| !v.trim().is_empty()).unwrap_or(false) {
            return Err(reject(
                "item_text_hash_mismatch",
                format!(
                    "{} is recomputed from the saved meeting and must not be supplied",
                    name
                ),
            ));
        }
    }
    if input.project_id.trim().is_empty() {
        return Err(reject("project_required", "projectId is required"));
    }
    if input.meeting_id.trim().is_empty() {
        return Err(reject("meeting_required", "the source meeting id is required"));
    }
    if !b3_contract::V1_TOOL_ALLOWLIST.contains(&input.tool_name.as_str()) {
        return Err(reject(
            "deferred_kind",
            format!("{} is outside the B3 v1 apply allowlist", input.tool_name),
        ));
    }
    if input.action_type != input.tool_name || input.tool_name != "create_task" {
        return Err(reject(
            "deferred_kind",
            "a B3 v1 meeting proposal is exactly actionType=create_task, toolName=create_task",
        ));
    }
    if input.certainty != "confirmed" && input.certainty != "likely" && input.certainty != "hedged" {
        return Err(reject(
            "certainty_invalid",
            "the certainty must be confirmed, likely or hedged",
        ));
    }
    if input.certainty == "hedged" {
        return Err(reject(
            "hedged_applicable",
            "a hedged statement may be reported as information but may not become an actionable proposal",
        ));
    }
    if input.extraction_engine != "cloud" && input.extraction_engine != "local" {
        return Err(reject(
            "extraction_engine_invalid",
            "the extraction engine must be cloud or local",
        ));
    }
    if input.extraction_version.trim().is_empty() {
        return Err(reject(
            "extraction_version_required",
            "the extraction version is required",
        ));
    }

    // A caller-supplied audit locator is never authority: the stored one is
    // recomputed from the saved item. Read it only so the field is deliberately
    // acknowledged rather than silently trusted.
    let _supplied_item_ref = input.item_ref.as_deref();

    // ── The saved meeting is the evidence ──────────────────────────────────
    let Some(meeting) = read_meeting(conn, &input.meeting_id)? else {
        return Err(reject(
            "meeting_required",
            "the source meeting no longer exists; re-extract from a saved meeting",
        ));
    };
    if meeting.project_id.trim().is_empty() {
        return Err(reject(
            "project_required",
            "the source meeting has no project binding",
        ));
    }
    if meeting.project_id != input.project_id {
        return Err(reject(
            "project_mismatch",
            "the meeting belongs to a different project",
        ));
    }
    // M-1: project existence is not authority. The lifecycle/status read is on
    // the transaction's own connection, so a freeze committed before BEGIN is
    // seen here, and a freeze that arrives during this transaction waits.
    let Some(project) = read_project_lifecycle(conn, &input.project_id)? else {
        return Err(reject(
            "project_required",
            "the proposal project does not exist",
        ));
    };
    if let Some(refusal) = lifecycle_refusal(&project) {
        return Err(refusal);
    }

    let (items, legacy) = b3_contract::raw_meeting_items(&meeting.data);
    if legacy {
        return Err(reject(
            "legacy_item_refused",
            "legacy meeting items are report-only until the minutes are saved once and extracted again",
        ));
    }
    let persisted = b3_contract::persisted_item_ids(&items);
    let index = b3_contract::resolve_token_index(&items, &input.item_key)?;
    let identities = b3_contract::resolve_item_identities(&items, &persisted, false);
    let identity = &identities[index];
    if identity.token != input.item_key {
        return Err(reject(
            "token_mismatch",
            "the supplied token is not the item's current saved identity; re-extract",
        ));
    }
    if identity.item_text.is_empty() {
        return Err(reject(
            "item_text_missing",
            "the meeting item has no topic or content",
        ));
    }

    let quote = b3_contract::resolve_quote_anchor(&identity.item_text, &input.quote)?;
    if input.quote_offset < 0 || input.quote_offset != quote.offset {
        return Err(reject(
            "quote_offset_mismatch",
            "the supplied quote offset does not match the canonical scalar offset",
        ));
    }
    // The quote is the evidence, so a hedge in it is the statement's real
    // certainty. The model's `certainty` is NOT trusted on its own: a quote that
    // hedges can never become an actionable proposal even when the model claims
    // `confirmed`. Rust is allowed to detect MORE hedges than TypeScript (the
    // owner's one-way safety rule) — never fewer.
    if b3_contract::contains_hedging(&quote.quote) {
        return Err(reject(
            "hedged_applicable",
            "the canonical evidence quote contains a hedge; a hedged statement may be reported as information but may not become an actionable proposal",
        ));
    }

    // ── Frozen tool arguments ──────────────────────────────────────────────
    let args = input
        .tool_args
        .as_object()
        .ok_or_else(|| reject("payload_field_not_allowed", "toolArgs must be a JSON object"))?;
    let allowed_args = ["title", "description", "assignee", "dueDate"];
    for key in args.keys() {
        if !allowed_args.contains(&key.as_str()) {
            return Err(reject(
                "payload_field_not_allowed",
                format!(
                    "unexpected toolArgs field: {} (projectId is injected by the app)",
                    key
                ),
            ));
        }
    }
    let title = args
        .get("title")
        .and_then(|v| v.as_str())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| reject("title_required", "a task proposal needs a title"))?;
    if b3_contract::scalar_len(&title) > b3_contract::MAX_TITLE_CHARS {
        return Err(reject(
            "title_too_long",
            format!(
                "the title is longer than {} characters",
                b3_contract::MAX_TITLE_CHARS
            ),
        ));
    }
    if let Some(description) = args.get("description") {
        if !description.is_string() {
            return Err(reject(
                "payload_field_not_allowed",
                "the description must be a string",
            ));
        }
    }
    let assignee = match args.get("assignee") {
        None => None,
        Some(value) => Some(
            value
                .as_str()
                .ok_or_else(|| reject("payload_field_not_allowed", "the assignee must be a string"))?
                .to_string(),
        ),
    };
    let due_date = match args.get("dueDate") {
        None => None,
        Some(value) => {
            let raw = value
                .as_str()
                .ok_or_else(|| reject("payload_field_not_allowed", "the due date must be an ISO day string"))?
                .trim()
                .to_string();
            if !b3_contract::is_iso_day(&raw) {
                return Err(reject(
                    "due_date_invalid",
                    "the due date must be a valid YYYY-MM-DD day",
                ));
            }
            Some(raw)
        }
    };

    // ── Field evidence ─────────────────────────────────────────────────────
    let empty = serde_json::Map::new();
    let evidence_obj = match input.field_evidence.as_ref() {
        None => &empty,
        Some(value) => evidence_object(value)?,
    };
    for key in evidence_obj.keys() {
        if key != "assignee" && key != "dueDate" {
            return Err(reject(
                "field_evidence_unexpected",
                format!("unexpected field evidence: {}", key),
            ));
        }
    }
    let assignee_evidence = read_evidence_entry(
        "assignee",
        evidence_obj.get("assignee"),
        false,
    )?;
    let due_date_evidence = read_evidence_entry(
        "dueDate",
        evidence_obj.get("dueDate"),
        true,
    )?;

    if assignee.is_some() && assignee_evidence.is_none() {
        return Err(reject("field_evidence_missing", "\"assignee\" needs its own field evidence"));
    }
    if due_date.is_some() && due_date_evidence.is_none() {
        return Err(reject("field_evidence_missing", "\"dueDate\" needs its own field evidence"));
    }
    if assignee.is_none() && assignee_evidence.is_some() {
        return Err(reject(
            "field_evidence_unexpected",
            "assignee evidence was supplied without an assignee value",
        ));
    }
    if due_date.is_none() && due_date_evidence.is_some() {
        return Err(reject(
            "field_evidence_unexpected",
            "due-date evidence was supplied without a due date value",
        ));
    }

    let canonical_assignee = if let (Some(value), Some(evidence)) = (&assignee, &assignee_evidence) {
        Some(b3_contract::validate_field_evidence(
            "assignee",
            &evidence.source,
            &evidence.quote,
            evidence.offset,
            value,
            &items[index],
            &identity.item_text,
        )?)
    } else {
        None
    };

    let basis = input.meeting_date.clone().unwrap_or_default();
    if !basis.is_empty() && !b3_contract::is_iso_day(&basis) {
        return Err(reject(
            "date_basis_invalid",
            "the date resolution basis is not a valid ISO day",
        ));
    }
    let fresh_day = b3_contract::minutes_day(&meeting.meeting_date, &meeting.data);

    let canonical_due = if let (Some(value), Some(evidence)) = (&due_date, &due_date_evidence) {
        let checked = b3_contract::validate_field_evidence(
            "dueDate",
            &evidence.source,
            &evidence.quote,
            evidence.offset,
            value,
            &items[index],
            &identity.item_text,
        )?;
        let evidence_basis = evidence.basis.clone().unwrap_or_default();
        if evidence_basis != "meeting_date" && evidence_basis != "absolute" {
            return Err(reject(
                "date_basis_invalid",
                "the due date needs a meeting_date or absolute basis",
            ));
        }
        if evidence.source == "dateRequired" {
            let required = b3_contract::normalise_item_text(&items[index].date_required);
            if b3_contract::is_iso_day(&required) {
                if evidence_basis != "absolute" {
                    return Err(reject(
                        "date_basis_invalid",
                        "an ISO dateRequired value is an absolute basis, not a meeting-date resolution",
                    ));
                }
                if *value != required {
                    return Err(reject(
                        "field_value_mismatch",
                        "the due date does not match the ISO dateRequired value",
                    ));
                }
            }
        }
        if evidence_basis == "meeting_date" {
            if basis.is_empty() {
                return Err(reject(
                    "date_basis_invalid",
                    "a meeting_date basis requires the meeting day actually used for resolution",
                ));
            }
            if fresh_day.is_empty() {
                return Err(reject(
                    "date_basis_invalid",
                    "a relative due date cannot be verified because the meeting has no date",
                ));
            }
            if basis != fresh_day {
                return Err(reject(
                    "date_basis_mismatch",
                    "the meeting date changed after extraction; re-extract the proposal",
                ));
            }
        } else if !basis.is_empty() {
            return Err(reject(
                "date_basis_invalid",
                "an absolute due date must not carry a meeting-date resolution basis",
            ));
        }
        Some(b3_contract::DueDateEvidence {
            source: checked.source,
            quote: checked.quote,
            offset: checked.offset,
            basis: evidence_basis,
        })
    } else {
        if !basis.is_empty() {
            return Err(reject(
                "date_basis_invalid",
                "a proposal without a due date must not carry a date resolution basis",
            ));
        }
        None
    };

    let field_evidence_json = {
        let mut obj = serde_json::Map::new();
        if let Some(e) = &canonical_assignee {
            obj.insert(
                "assignee".to_string(),
                serde_json::json!({
                    "source": e.source,
                    "quote": e.quote,
                    "offset": e.offset,
                }),
            );
        }
        if let Some(e) = &canonical_due {
            obj.insert(
                "dueDate".to_string(),
                serde_json::json!({
                    "source": e.source,
                    "quote": e.quote,
                    "offset": e.offset,
                    "basis": e.basis,
                }),
            );
        }
        serde_json::to_string(&serde_json::Value::Object(obj))
            .unwrap_or_else(|_| "{}".to_string())
    };

    // ── Keys (computed here, never supplied) ───────────────────────────────
    let occurrence = input.occurrence_id.clone().unwrap_or_default();
    let anchor = b3_contract::content_anchor(
        &meeting.id,
        &identity.item_text_hash,
        quote.offset,
        &input.tool_name,
        b3_contract::identity_field_for(&input.tool_name),
    );
    if anchor.is_empty() {
        return Err(reject(
            "token_invalid",
            "the content anchor could not be computed",
        ));
    }
    let supersede = b3_contract::supersede_key(&anchor, &identity.token);
    let value = b3_contract::value_key(&title);
    let dedupe = b3_contract::dedupe_key(&supersede, &value, &occurrence);
    let promotion = b3_contract::promotion_key(&anchor, &value, &occurrence);

    // ── Write-time reconciliation (M-2, Revision 4 §1.6) ─────────────────────
    // A pending row for this item whose content/evidence anchor no longer
    // matches the fresh saved item is history: expire it before the disposition
    // is computed, so the row that is about to land is the only pending one.
    // Same transaction — a later failure rolls the expiry back too.
    expire_stale_pending_for_item(
        conn,
        &meeting.id,
        &items,
        &persisted,
        index,
        identity,
    )?;

    // ── History-driven disposition ─────────────────────────────────────────
    let history = read_history(conn, &meeting.id, &identity.item_text_hash, &dedupe, &occurrence)?;
    let incoming = b3_contract::IncomingIdentity {
        content_anchor: anchor.clone(),
        value_key: value.clone(),
        item_token: identity.token.clone(),
    };
    b3_contract::validate_occurrence(&occurrence, &history, &items, &persisted, &incoming)?;

    let keys = b3_contract::IncomingKeys {
        dedupe_key: dedupe.clone(),
        supersede_key: supersede.clone(),
        promotion_key: promotion,
        content_anchor: anchor.clone(),
        value_key: value.clone(),
        item_token: identity.token.clone(),
        occurrence_id: occurrence.clone(),
    };
    let decision = b3_contract::decide_disposition(&keys, &history, &items, &persisted);

    if decision.disposition == b3_contract::Disposition::Conflict {
        return Ok(MeetingProposalUpsertResult {
            proposal: None,
            disposition: "conflict".to_string(),
            reason: decision.reason,
        });
    }

    if decision.disposition == b3_contract::Disposition::Refreshed {
        let row_id = decision.row_id.clone().unwrap_or_default();
        let updated = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET source_item_key = ?1,
                        source_item_token = ?1,
                        source_item_ref = ?2,
                        source_meeting_updated_at = ?3,
                        supersede_key = ?4,
                        dedupe_key = ?5
                  WHERE id = ?6 AND status = 'pending' AND source_kind = 'meeting'",
                rusqlite::params![
                    identity.token,
                    identity.item_ref,
                    meeting.updated_at,
                    supersede,
                    dedupe,
                    row_id
                ],
            )
            .map_err(|e| format!("could not refresh the proposal identity: {}", e))?;
        if updated != 1 {
            // The row changed under us (another writer, a claim, a deny). Report
            // the ACTUAL state rather than pretending the refresh happened.
            let stored = read_proposal(conn, &row_id)?;
            if let Some(stored) = stored {
                return Ok(MeetingProposalUpsertResult {
                    disposition: match stored.status.as_str() {
                        "approved" => "in_flight".to_string(),
                        "pending" => "existing".to_string(),
                        _ => "terminal".to_string(),
                    },
                    reason: "the proposal changed while its identity was being refreshed"
                        .to_string(),
                    proposal: Some(stored),
                });
            }
            return Err("the proposal vanished while its identity was being refreshed".to_string());
        }
        let stored = read_proposal(conn, &row_id)?
            .ok_or_else(|| "the refreshed proposal could not be read back".to_string())?;
        return Ok(MeetingProposalUpsertResult {
            proposal: Some(stored),
            disposition: "refreshed".to_string(),
            reason: decision.reason,
        });
    }

    if decision.disposition == b3_contract::Disposition::Superseded {
        let row_id = decision.row_id.clone().unwrap_or_default();
        let now = chrono::Utc::now().timestamp_millis();
        let rows = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET status = 'expired', failed_at = ?1, failure_reason = ?2
                  WHERE id = ?3 AND status = 'pending' AND source_kind = 'meeting'",
                rusqlite::params![
                    now,
                    "superseded by newer information from the meeting",
                    row_id
                ],
            )
            .map_err(|e| format!("could not expire the superseded proposal: {}", e))?;
        if rows != 1 {
            return Ok(MeetingProposalUpsertResult {
                proposal: read_proposal(conn, &row_id)?,
                disposition: "conflict".to_string(),
                reason: "the earlier value is no longer pending; nothing was superseded".to_string(),
            });
        }
        // Fall through to the insert: the new value is the surviving row.
    }

    if decision.disposition == b3_contract::Disposition::Existing
        || decision.disposition == b3_contract::Disposition::InFlight
        || decision.disposition == b3_contract::Disposition::Terminal
    {
        let row_id = decision.row_id.clone().unwrap_or_default();
        let stored = read_proposal(conn, &row_id)?
            .ok_or_else(|| "the existing proposal could not be read back".to_string())?;
        return Ok(MeetingProposalUpsertResult {
            proposal: Some(stored),
            disposition: decision.disposition.as_str().to_string(),
            reason: decision.reason,
        });
    }

    // ── Insert (checked, never INSERT OR IGNORE) ───────────────────────────
    let now = chrono::Utc::now().timestamp_millis();
    let id = format!("prop_{}_{}", now, uuid::Uuid::new_v4().simple());
    let canonical_args = {
        let mut obj = serde_json::Map::new();
        obj.insert("title".to_string(), serde_json::Value::String(title.clone()));
        if let Some(description) = args.get("description").and_then(|v| v.as_str()) {
            obj.insert(
                "description".to_string(),
                serde_json::Value::String(description.to_string()),
            );
        }
        if let Some(assignee) = &assignee {
            obj.insert(
                "assignee".to_string(),
                serde_json::Value::String(assignee.clone()),
            );
        }
        if let Some(due_date) = &due_date {
            obj.insert(
                "dueDate".to_string(),
                serde_json::Value::String(due_date.clone()),
            );
        }
        // P3: the project identity is injected, never accepted from the caller.
        obj.insert(
            "projectId".to_string(),
            serde_json::Value::String(input.project_id.clone()),
        );
        serde_json::to_string(&serde_json::Value::Object(obj))
            .unwrap_or_else(|_| "{}".to_string())
    };
    let reason = input.reason.clone().unwrap_or_default();

    let insert = conn.execute(
        "INSERT INTO atlas_action_proposals (
            id, project_id, source_kind, commitment_id, mission_kind, source_activity_id,
            source_communication_id, action_type, tool_name, tool_args, reason, evidence_text,
            target_type, target_id, status, dedupe_key, created_at, approved_at, applied_at,
            failed_at, failure_reason, source_meeting_id, source_item_key, source_item_ref,
            source_item_token, source_item_text_hash, source_quote, source_quote_offset,
            source_meeting_updated_at, source_meeting_date, source_extraction_engine,
            source_extraction_version, value_key, supersede_key, occurrence_id, certainty,
            field_evidence, dispatch_started_at, result_type, result_id, result_summary,
            claim_owner, claim_token, claim_lease_until
         ) VALUES (
            :id, :project, 'meeting', '', '', '',
            '', :action_type, :tool_name, :tool_args, :reason, :evidence_text,
            '', '', 'pending', :dedupe, :created_at, NULL, NULL,
            NULL, '', :meeting, :item_key, :item_ref,
            :item_token, :item_hash, :quote, :quote_offset,
            :meeting_updated_at, :meeting_date, :engine,
            :version, :value_key, :supersede_key, :occurrence, :certainty,
            :field_evidence, NULL, '', '', '',
            '', '', NULL
         )",
        named_params! {
            ":id": id,
            ":project": input.project_id,
            ":action_type": input.action_type,
            ":tool_name": input.tool_name,
            ":tool_args": canonical_args,
            ":reason": reason,
            ":evidence_text": quote.quote,
            ":dedupe": dedupe,
            ":created_at": now,
            ":meeting": meeting.id,
            ":item_key": identity.item_key,
            ":item_ref": identity.item_ref,
            ":item_token": identity.token,
            ":item_hash": identity.item_text_hash,
            ":quote": quote.quote,
            ":quote_offset": quote.offset,
            ":meeting_updated_at": meeting.updated_at,
            ":meeting_date": basis,
            ":engine": input.extraction_engine,
            ":version": input.extraction_version,
            ":value_key": value,
            ":supersede_key": supersede,
            ":occurrence": occurrence,
            ":certainty": input.certainty,
            ":field_evidence": field_evidence_json,
        },
    );

    if let Err(e) = insert {
        let message = e.to_string();
        eprintln!("[B3] meeting proposal insert refused: {}", message);
        if message.contains("atlas_action_proposals.dedupe_key")
            || message.contains("idx_proposal_dedupe")
        {
            // Another writer inserted the same identity concurrently. Re-read the
            // STORED row and report its actual state; never a second row.
            if let Some(stored) = read_proposal_by_dedupe(conn, &dedupe)? {
                let disposition = match stored.status.as_str() {
                    "pending" => "existing",
                    "approved" => "in_flight",
                    _ => "terminal",
                };
                return Ok(MeetingProposalUpsertResult {
                    proposal: Some(stored),
                    disposition: disposition.to_string(),
                    reason: "this proposal already exists".to_string(),
                });
            }
        }
        if message.contains("idx_proposal_meeting_actionable")
            || message.contains("source_item_token")
        {
            return Ok(MeetingProposalUpsertResult {
                proposal: None,
                disposition: "conflict".to_string(),
                reason: "another actionable proposal already exists for this meeting item"
                    .to_string(),
            });
        }
        return Err(
            "the meeting proposal could not be stored; nothing was written".to_string(),
        );
    }

    let stored = read_proposal(conn, &id)?
        .ok_or_else(|| "the created proposal could not be read back".to_string())?;
    let disposition = if decision.disposition == b3_contract::Disposition::Superseded {
        // The old pending row was expired and THIS row is the survivor; the
        // caller must be told what happened to the earlier value.
        "superseded"
    } else {
        "created"
    };
    Ok(MeetingProposalUpsertResult {
        proposal: Some(stored),
        disposition: disposition.to_string(),
        reason: if disposition == "superseded" {
            "the earlier pending value was superseded".to_string()
        } else {
            String::new()
        },
    })
}

fn read_proposal(conn: &Connection, id: &str) -> Result<Option<AtlasActionProposal>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM atlas_action_proposals WHERE id = ?1")
        .map_err(|e| format!("could not read the proposal: {}", e))?;
    let mut rows = stmt
        .query_map([id], crate::commands::proposals::map_proposal)
        .map_err(|e| format!("could not read the proposal: {}", e))?;
    match rows.next() {
        None => Ok(None),
        Some(Ok(row)) => Ok(Some(row)),
        Some(Err(e)) => Err(format!("could not read the proposal: {}", e)),
    }
}

fn read_proposal_by_dedupe(
    conn: &Connection,
    dedupe: &str,
) -> Result<Option<AtlasActionProposal>, String> {
    let mut stmt = conn
        .prepare("SELECT * FROM atlas_action_proposals WHERE dedupe_key = ?1")
        .map_err(|e| format!("could not read the proposal: {}", e))?;
    let mut rows = stmt
        .query_map([dedupe], crate::commands::proposals::map_proposal)
        .map_err(|e| format!("could not read the proposal: {}", e))?;
    match rows.next() {
        None => Ok(None),
        Some(Ok(row)) => Ok(Some(row)),
        Some(Err(e)) => Err(format!("could not read the proposal: {}", e)),
    }
}

// ── Commands ────────────────────────────────────────────────────────────────

/// Store one meeting proposal from saved source data.
///
/// The caller supplies WHAT was extracted (quote, certainty, frozen args,
/// field evidence); the application supplies identity (token, hash, offset,
/// keys) and refuses anything it cannot recompute from the saved meeting.
#[tauri::command]
pub fn atlas_meeting_proposal_upsert(
    data: serde_json::Value,
) -> Result<MeetingProposalUpsertResult, String> {
    let input: MeetingProposalUpsertInput = serde_json::from_value(data)
        .map_err(|e| format!("invalid meeting proposal payload: {}", e))?;
    database::with_transaction(|conn| upsert_in(conn, &input))
}

/// Meeting-scoped, newest-first, paginated.
///
/// A caller that asks for a page is told `total` and `truncated`, so a subset is
/// never presented as the whole meeting (ADR-02 §12). Refusing an unknown status
/// rather than returning an empty list is the `registerStatus.ts` rule: an
/// empty result must mean "none", not "I did not understand the filter".
#[tauri::command]
pub fn atlas_meeting_proposal_list(
    meeting_id: String,
    status: Option<String>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> Result<MeetingProposalPage, String> {
    if meeting_id.trim().is_empty() {
        return Err("meetingId is required".to_string());
    }
    let status = status.filter(|s| !s.trim().is_empty());
    if let Some(value) = status.as_deref() {
        if !MEETING_PROPOSAL_STATUSES.contains(&value) {
            return Err(format!(
                "unknown proposal status '{}'; expected one of {}",
                value,
                MEETING_PROPOSAL_STATUSES.join(", ")
            ));
        }
    }
    let limit = limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let offset = offset.unwrap_or(0).max(0);

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    database::b3_storage_readiness(conn)?;

    let total: i64 = match status.as_deref() {
        Some(status) => conn
            .query_row(
                "SELECT COUNT(*) FROM atlas_action_proposals
                  WHERE source_kind = 'meeting' AND source_meeting_id = ?1 AND status = ?2",
                rusqlite::params![meeting_id, status],
                |r| r.get(0),
            )
            .map_err(|e| format!("could not count meeting proposals: {}", e))?,
        None => conn
            .query_row(
                "SELECT COUNT(*) FROM atlas_action_proposals
                  WHERE source_kind = 'meeting' AND source_meeting_id = ?1",
                rusqlite::params![meeting_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("could not count meeting proposals: {}", e))?,
    };

    let mut stmt = conn
        .prepare(
            "SELECT * FROM atlas_action_proposals
              WHERE source_kind = 'meeting' AND source_meeting_id = :meeting
                AND (:status = '' OR status = :status)
              ORDER BY created_at DESC, id DESC
              LIMIT :limit OFFSET :offset",
        )
        .map_err(|e| format!("could not read meeting proposals: {}", e))?;
    let rows = stmt
        .query_map(
            named_params! {
                ":meeting": meeting_id,
                ":status": status.clone().unwrap_or_default(),
                ":limit": limit,
                ":offset": offset,
            },
            crate::commands::proposals::map_proposal,
        )
        .map_err(|e| format!("could not read meeting proposals: {}", e))?;
    let items = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not read meeting proposals: {}", e))?;
    let returned = items.len() as i64;
    Ok(MeetingProposalPage {
        items,
        total,
        limit,
        offset,
        truncated: offset + returned < total,
    })
}

#[cfg(test)]
mod tests {
    //! Real on-disk SQLite. The invariants this file claims live in PARTIAL
    //! UNIQUE INDEXES, a fresh-read transaction and a UNIQUE dedupe key — none of
    //! which a pure helper test can observe. Run serially (`--test-threads=1`).
    use super::*;
    use serde_json::json;

    fn init_test_db(name: &str) -> String {
        let path = std::env::temp_dir()
            .join(format!("gn_meeting_proposals_{}_{}.db", name, std::process::id()));
        let path = path.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        let conn = database::get_connection();
        let conn = conn.as_ref().unwrap();
        for id in ["p1", "p2"] {
            conn.execute(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at)
                 VALUES (?1, ?2, 'active', 1, 1)",
                rusqlite::params![id, format!("Project {}", id)],
            )
            .expect("insert project");
        }
        path
    }

    fn meeting(id: &str, project: &str, day: &str, items: serde_json::Value) -> String {
        database::execute(
            "INSERT INTO meeting_minutes
               (id, project_id, title, summary, data, meeting_title, meeting_no, meeting_date,
                language, created_at, updated_at)
             VALUES (?1, ?2, 'Fundur', '', ?3, 'Fundur', '001', ?4, 'is', 1, 1)",
            &[
                &id,
                &project,
                &serde_json::to_string(&json!({ "date": day, "items": items })).unwrap(),
                &day,
            ],
        )
        .expect("insert meeting");
        id.to_string()
    }

    fn item(id: &str, item_no: &str, topic: &str, content: &str) -> serde_json::Value {
        json!({
            "id": id,
            "itemNo": item_no,
            "topic": topic,
            "content": content,
            "actionBy": "Jón Jónsson",
            "dateRequired": "2026-03-20"
        })
    }

    fn upsert(input: serde_json::Value) -> Result<MeetingProposalUpsertResult, String> {
        atlas_meeting_proposal_upsert(input)
    }

    fn base(meeting_id: &str, item_key: &str, quote: &str, offset: i64, title: &str) -> serde_json::Value {
        json!({
            "projectId": "p1",
            "meetingId": meeting_id,
            "itemKey": item_key,
            "quote": quote,
            "quoteOffset": offset,
            "certainty": "confirmed",
            "extractionEngine": "cloud",
            "extractionVersion": "b3.v1",
            "toolName": "create_task",
            "actionType": "create_task",
            "toolArgs": { "title": title }
        })
    }

    fn row_count(sql: &str) -> i64 {
        let guard = database::get_connection();
        guard
            .as_ref()
            .unwrap()
            .query_row(sql, [], |r| r.get(0))
            .unwrap()
    }

    fn set_project_state(project_id: &str, lifecycle: Option<&str>, status: &str) {
        match lifecycle {
            Some(value) => database::execute(
                "UPDATE projects SET lifecycle = ?1, status = ?2 WHERE id = ?3",
                &[&value, &status, &project_id],
            )
            .unwrap(),
            None => database::execute(
                "UPDATE projects SET status = ?1 WHERE id = ?2",
                &[&status, &project_id],
            )
            .unwrap(),
        };
    }

    fn stored_status_and_reason(id: &str) -> (String, String) {
        let guard = database::get_connection();
        guard
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT status, failure_reason FROM atlas_action_proposals WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
    }

    fn edit_item_text(meeting_id: &str, item: serde_json::Value) {
        database::execute(
            "UPDATE meeting_minutes SET data = ?1 WHERE id = ?2",
            &[
                &serde_json::to_string(&json!({ "date": "2026-03-12", "items": [item] })).unwrap(),
                &meeting_id,
            ],
        )
        .unwrap();
    }

    #[test]
    fn a_saved_item_becomes_exactly_one_pending_proposal() {
        init_test_db("created");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
        assert_eq!(first.disposition, "created");
        let stored = first.proposal.expect("created row");
        assert_eq!(stored.source_kind, "meeting");
        assert_eq!(stored.status, "pending");
        assert_eq!(stored.source_meeting_id, "m1");
        assert_eq!(stored.source_item_key, "id:i-1");
        assert_eq!(stored.source_item_token, "id:i-1");
        assert_eq!(stored.source_quote, "steypa");
        assert_eq!(stored.source_quote_offset, 0);
        assert_eq!(stored.certainty, "confirmed");
        assert_eq!(stored.source_extraction_engine, "cloud");
        assert_eq!(stored.value_key, "steypa í kjallara");
        assert!(stored.supersede_key.starts_with("meeting|m1|"));
        assert!(stored.dedupe_key.starts_with(&stored.supersede_key));
        assert_eq!(stored.result_type, "", "receipt columns are INERT in P-8a");
        assert_eq!(stored.claim_token, "", "claim columns are INERT in P-8a");
        assert_eq!(stored.dispatch_started_at, None);

        // The identity is the stored blob's, not the caller's.
        let args: serde_json::Value = serde_json::from_str(&stored.tool_args).unwrap();
        assert_eq!(args["projectId"], "p1");
        assert_eq!(args["title"], "Steypa í kjallara");

        // A second extraction of the same item creates NO second row.
        let again = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
        assert_eq!(again.disposition, "existing");
        assert_eq!(again.proposal.unwrap().id, stored.id);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);
    }

    #[test]
    fn zero_canonical_task_rows_are_written() {
        init_test_db("notasks");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(result.disposition, "created");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 0);
        assert_eq!(row_count("SELECT COUNT(*) FROM notes"), 0);
        assert_eq!(row_count("SELECT COUNT(*) FROM project_risks"), 0);
        assert_eq!(row_count("SELECT COUNT(*) FROM rfis"), 0);
    }

    #[test]
    fn the_meeting_and_project_binding_is_strict() {
        init_test_db("binding");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let mut wrong_project = base("m1", "id:i-1", "steypa", 0, "Steypa");
        wrong_project["projectId"] = json!("p2");
        let err = upsert(wrong_project).unwrap_err();
        assert!(err.contains("different project"), "{}", err);

        let mut missing_meeting = base("m-missing", "id:i-1", "steypa", 0, "Steypa");
        missing_meeting["meetingId"] = json!("m-missing");
        let err = upsert(missing_meeting).unwrap_err();
        assert!(err.contains("no longer exists"), "{}", err);

        // A meeting with no project binding is an unverifiable binding.
        database::execute(
            "INSERT INTO meeting_minutes (id, project_id, title, summary, data, meeting_title,
                meeting_no, meeting_date, language, created_at, updated_at)
             VALUES ('m2', NULL, 'F', '', ?1, 'F', '002', '2026-03-12', 'is', 1, 1)",
            &[&serde_json::to_string(&json!({ "items": [item("i-1", "1.1", "Steypa", "í kjallara")] })).unwrap()],
        )
        .unwrap();
        let err = upsert(base("m2", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("no project binding"), "{}", err);
    }

    #[test]
    fn identity_is_stable_across_a_reorder_and_a_rename() {
        init_test_db("stable");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Málning", "mála veggi")
            ]),
        );
        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(first.disposition, "created");

        // Reorder the stored items and rename the meeting. Neither is identity.
        database::execute(
            "UPDATE meeting_minutes SET title = 'Nýr titill', data = ?1 WHERE id = 'm1'",
            &[&serde_json::to_string(&json!({
                "date": "2026-03-12",
                "items": [
                    item("i-2", "2.1", "Málning", "mála veggi"),
                    item("i-1", "1.1", "Steypa", "í kjallara")
                ]
            }))
            .unwrap()],
        )
        .unwrap();

        let again = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(again.disposition, "existing");
        assert_eq!(again.proposal.unwrap().id, first.proposal.unwrap().id);
    }

    #[test]
    fn a_unique_item_number_is_admitted_and_completes_to_the_saved_id() {
        init_test_db("promotion");
        // Before the save the item has no id, but its itemNo is unique.
        meeting("m1", "p1", "2026-03-12", json!([item("", "1.1", "Steypa", "í kjallara")]));
        let no_row = upsert(base("m1", "no:1.1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(no_row.disposition, "created");
        assert_eq!(no_row.proposal.as_ref().unwrap().source_item_token, "no:1.1");
        let original_id = no_row.proposal.unwrap().id;

        // The user saves the minutes once: the item now has a persisted id.
        database::execute(
            "UPDATE meeting_minutes SET data = ?1 WHERE id = 'm1'",
            &[&serde_json::to_string(&json!({
                "date": "2026-03-12",
                "items": [item("i-1", "1.1", "Steypa", "í kjallara")]
            }))
            .unwrap()],
        )
        .unwrap();

        let promoted = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(promoted.disposition, "refreshed");
        let row = promoted.proposal.unwrap();
        assert_eq!(row.id, original_id, "the SAME proposal is completed, not duplicated");
        assert_eq!(row.source_item_token, "id:i-1");
        assert_eq!(row.source_item_key, "id:i-1");
        assert_eq!(row.status, "pending");
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);
    }

    #[test]
    fn a_tokenless_item_is_refused_and_writes_nothing() {
        init_test_db("tokenless");
        meeting("m1", "p1", "2026-03-12", json!([item("", "", "Steypa", "í kjallara")]));
        let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("not in this meeting"), "{}", err);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 0);

        // An ordinal is never a token.
        let err = upsert(base("m1", "ord:1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("never identity"), "{}", err);
    }

    #[test]
    fn caller_supplied_identity_keys_are_refused() {
        init_test_db("keys");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        for field in ["itemTextHash", "itemToken", "valueKey", "supersedeKey", "dedupeKey"] {
            let mut input = base("m1", "id:i-1", "steypa", 0, "Steypa");
            input[field] = json!("caller-supplied");
            let err = upsert(input).unwrap_err();
            assert!(
                err.contains("recomputed from the saved meeting"),
                "{} must be refused, got: {}",
                field,
                err
            );
        }
    }

    #[test]
    fn the_canonical_quote_and_offset_are_rusts_own() {
        init_test_db("quote");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let err = upsert(base("m1", "id:i-1", "steypa", 3, "Steypa")).unwrap_err();
        assert!(err.contains("quote offset"), "{}", err);

        let err = upsert(base("m1", "id:i-1", "ekki til staðar", 0, "Steypa")).unwrap_err();
        assert!(err.contains("not present"), "{}", err);

        // A quote that occurs twice is ambiguous, not "the first one".
        let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(err.disposition, "created");
        let twice = meeting(
            "m3",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1.1", "Steypa", "steypa og steypa")]),
        );
        let err = upsert(base(&twice, "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("ambiguous"), "{}", err);
    }

    #[test]
    fn a_hedged_quote_can_never_become_actionable_even_when_confirmed() {
        init_test_db("hedge");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1.1", "Steypa", "við stefnum á að steypa í kjallara")]),
        );
        let mut input = base(
            "m1",
            "id:i-1",
            "við stefnum á að steypa",
            7,
            "Steypa í kjallara",
        );
        input["certainty"] = json!("confirmed");
        let err = upsert(input).unwrap_err();
        assert!(err.contains("hedged_applicable"), "{}", err);
        assert!(
            !err.contains("downgraded"),
            "the warranty is a refusal, never a silent downgrade"
        );
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 0);

        // A hedged certainty is refused too.
        let mut hedged = base("m1", "id:i-1", "steypa", 0, "Steypa");
        hedged["certainty"] = json!("hedged");
        let err = upsert(hedged).unwrap_err();
        assert!(err.contains("hedged_applicable"), "{}", err);
    }

    #[test]
    fn field_evidence_is_required_and_must_resolve_in_its_source() {
        init_test_db("fields");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let mut missing = base("m1", "id:i-1", "steypa", 0, "Steypa");
        missing["toolArgs"] = json!({ "title": "Steypa", "assignee": "Jón Jónsson" });
        let err = upsert(missing).unwrap_err();
        assert!(err.contains("needs its own field evidence"), "{}", err);

        let mut good = base("m1", "id:i-1", "steypa", 0, "Steypa");
        good["toolArgs"] = json!({ "title": "Steypa", "assignee": "Jón Jónsson", "dueDate": "2026-03-20" });
        good["fieldEvidence"] = json!({
            "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 },
            "dueDate": { "source": "dateRequired", "quote": "2026-03-20", "offset": 0, "basis": "absolute" }
        });
        let created = upsert(good).unwrap();
        assert_eq!(created.disposition, "created");
        let stored = created.proposal.unwrap();
        let evidence: serde_json::Value = serde_json::from_str(&stored.field_evidence).unwrap();
        assert_eq!(evidence["assignee"]["source"], "actionBy");
        assert_eq!(evidence["dueDate"]["basis"], "absolute");
        assert_eq!(stored.source_meeting_date, "", "an absolute date has no basis");

        // A wrong assignee value is refused, never coerced.
        let mut wrong = base("m1", "id:i-1", "steypa", 0, "Steypa");
        wrong["toolArgs"] = json!({ "title": "Steypa", "assignee": "Anna" });
        wrong["fieldEvidence"] = json!({
            "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 }
        });
        let err = upsert(wrong).unwrap_err();
        assert!(err.contains("field_value_mismatch"), "{}", err);
    }

    #[test]
    fn a_relative_due_date_is_bound_to_the_meeting_day_it_was_resolved_against() {
        init_test_db("basis");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([{
                "id": "i-1",
                "itemNo": "1.1",
                "topic": "Steypa",
                "content": "steypa fyrir næsta föstudag",
                "actionBy": "",
                "dateRequired": "næsta föstudag"
            }]),
        );
        let mut input = base("m1", "id:i-1", "steypa fyrir", 7, "Steypa");
        input["toolArgs"] = json!({ "title": "Steypa", "dueDate": "2026-03-20" });
        input["fieldEvidence"] = json!({
            "dueDate": { "source": "dateRequired", "quote": "næsta föstudag", "offset": 0, "basis": "meeting_date" }
        });
        input["meetingDate"] = json!("2026-03-12");
        let created = upsert(input.clone()).unwrap();
        assert_eq!(created.disposition, "created");
        assert_eq!(
            created.proposal.unwrap().source_meeting_date,
            "2026-03-12",
            "the resolution basis is stored as a fact"
        );

        // Correcting the meeting date after extraction refuses rather than
        // storing a date resolved against a day that no longer applies.
        database::execute(
            "UPDATE meeting_minutes SET meeting_date = '2026-03-19', data = ?1 WHERE id = 'm1'",
            &[&serde_json::to_string(&json!({
                "date": "2026-03-19",
                "items": [{
                    "id": "i-1", "itemNo": "1.1", "topic": "Steypa",
                    "content": "steypa fyrir næsta föstudag",
                    "actionBy": "", "dateRequired": "næsta föstudag"
                }]
            }))
            .unwrap()],
        )
        .unwrap();
        let mut second = input;
        second["toolArgs"] = json!({ "title": "Annað", "dueDate": "2026-03-20" });
        let err = upsert(second).unwrap_err();
        assert!(err.contains("meeting date changed"), "{}", err);
    }

    #[test]
    fn a_different_value_supersedes_a_pending_proposal() {
        init_test_db("supersede");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(first.disposition, "created");
        let first_id = first.proposal.unwrap().id;

        let second = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa kjallara")).unwrap();
        assert_eq!(second.disposition, "superseded");
        let second_row = second.proposal.expect("new row");
        assert_ne!(second_row.id, first_id);
        assert_eq!(second_row.status, "pending");

        {
            let guard = database::get_connection();
            let (status, reason): (String, String) = guard
                .as_ref()
                .unwrap()
                .query_row(
                    "SELECT status, failure_reason FROM atlas_action_proposals WHERE id = ?1",
                    [&first_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap();
            assert_eq!(status, "expired");
            assert!(reason.contains("superseded"));
        }
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE status = 'pending'"), 1);
    }

    #[test]
    fn an_applied_or_denied_row_blocks_and_a_distinct_live_item_does_not() {
        init_test_db("blocking");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Steypa", "í kjallara")
            ]),
        );
        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let first_id = first.proposal.unwrap().id;
        database::execute(
            "UPDATE atlas_action_proposals SET status = 'applied' WHERE id = ?1",
            &[&first_id],
        )
        .unwrap();

        let blocked = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(blocked.disposition, "terminal");

        // A different live item with identical text is still a different item.
        let other = upsert(base("m1", "id:i-2", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(other.disposition, "created");
    }

    #[test]
    fn an_occurrence_cites_a_terminal_tip_only() {
        init_test_db("occurrence");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let original = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let original_id = original.proposal.unwrap().id;
        database::execute(
            "UPDATE atlas_action_proposals
                SET status = 'expired', failure_reason = 'the project was frozen'
              WHERE id = ?1",
            &[&original_id],
        )
        .unwrap();

        let mut retry = base("m1", "id:i-1", "steypa", 0, "Steypa");
        retry["occurrenceId"] = json!(original_id);
        let raised = upsert(retry).unwrap();
        assert_eq!(raised.disposition, "created");
        assert_eq!(raised.proposal.unwrap().occurrence_id, original_id);

        // The chain tip rule: the original already has a child.
        let mut stale_citation = base("m1", "id:i-1", "steypa", 0, "Steypa");
        stale_citation["occurrenceId"] = json!(original_id);
        let err = upsert(stale_citation).unwrap_err();
        assert!(err.contains("already re-raised"), "{}", err);

        // A fabricated occurrence is refused.
        let mut fabricated = base("m1", "id:i-1", "steypa", 0, "Steypa");
        fabricated["occurrenceId"] = json!("prop_does_not_exist");
        let err = upsert(fabricated).unwrap_err();
        assert!(err.contains("does not name a proposal"), "{}", err);
    }

    #[test]
    fn a_legacy_blob_is_report_only() {
        init_test_db("legacy");
        database::execute(
            "INSERT INTO meeting_minutes (id, project_id, title, summary, data, meeting_title,
                meeting_no, meeting_date, language, created_at, updated_at)
             VALUES ('m1', 'p1', 'F', '', ?1, 'F', '001', '2026-03-12', 'is', 1, 1)",
            &[&serde_json::to_string(&json!({
                "date": "2026-03-12",
                "items": [],
                "decisions": ["samþykkt að steypa"]
            }))
            .unwrap()],
        )
        .unwrap();
        let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("legacy"), "{}", err);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 0);
    }

    #[test]
    fn generic_mission_and_communication_proposals_still_work() {
        init_test_db("generic");
        let mission = crate::commands::atlas_proposal_create(json!({
            "actionType": "create_follow_up_task",
            "toolName": "create_task",
            "commitmentId": "mission_1",
            "missionKind": "rfi_resolution"
        }))
        .unwrap();
        assert_eq!(mission.source_kind, "mission");
        assert_eq!(mission.source_meeting_id, "");
        assert_eq!(mission.source_quote_offset, -1);
        assert_eq!(mission.field_evidence, "{}");

        let comm = crate::commands::atlas_proposal_create(json!({
            "sourceKind": "communication",
            "sourceCommunicationId": "comm_1",
            "actionType": "rfi_answer",
            "toolName": "update_rfi"
        }))
        .unwrap();
        assert_eq!(comm.source_kind, "communication");
        assert!(crate::commands::atlas_proposal_list(
            None,
            None,
            Some(50),
            Some("communication".into()),
            None,
        )
        .unwrap()
        .iter()
        .any(|p| p.id == comm.id));
    }

    #[test]
    fn meeting_source_cannot_enter_the_generic_proposal_paths() {
        init_test_db("genericguards");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;

        // The generic create cannot mint a meeting row (no caller-supplied key).
        let err = crate::commands::atlas_proposal_create(json!({
            "sourceKind": "meeting",
            "commitmentId": "",
            "actionType": "create_task",
            "toolName": "create_task",
            "dedupeKey": "caller|invented|key"
        }))
        .unwrap_err();
        assert!(err.contains("atlas_meeting_proposal_upsert"), "{}", err);

        // The three apply-gate transitions are refused for a meeting row.
        assert!(crate::commands::atlas_proposal_claim(id.clone()).is_err());
        assert!(crate::commands::atlas_proposal_mark_applied(id.clone()).is_err());
        assert!(crate::commands::atlas_proposal_mark_failed(id.clone(), "x".into()).is_err());

        let guard = database::get_connection();
        let status: String = guard
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT status FROM atlas_action_proposals WHERE id = ?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(status, "pending", "a refused transition changes nothing");
    }

    #[test]
    fn meeting_scoped_pagination_is_honest() {
        init_test_db("paging");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Málning", "mála veggi"),
                item("i-3", "3.1", "Gluggar", "setja glugga")
            ]),
        );
        upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        upsert(base("m1", "id:i-2", "málning", 0, "Málning")).unwrap();
        upsert(base("m1", "id:i-3", "setja", 8, "Gluggar")).unwrap();

        let page = atlas_meeting_proposal_list("m1".into(), None, Some(2), Some(0)).unwrap();
        assert_eq!(page.items.len(), 2);
        assert_eq!(page.total, 3);
        assert!(page.truncated);

        let last = atlas_meeting_proposal_list("m1".into(), None, Some(2), Some(2)).unwrap();
        assert_eq!(last.items.len(), 1);
        assert!(!last.truncated, "the last page is the whole remainder");

        // Meeting scoping is strict: another meeting sees nothing.
        assert_eq!(
            atlas_meeting_proposal_list("m2".into(), None, None, None)
                .unwrap()
                .total,
            0
        );
        // An unknown status is refused, not silently empty.
        assert!(atlas_meeting_proposal_list("m1".into(), Some("open".into()), None, None).is_err());
    }

    #[test]
    fn readiness_is_checked_before_any_meeting_storage_work() {
        init_test_db("readiness");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        // Break the schema the way a half-applied migration would: a missing
        // index and a version that still claims v42. Both the writer AND the
        // reader must refuse rather than write/read through a schema whose
        // structural guarantees do not exist.
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            conn.execute_batch(
                "DROP INDEX idx_proposal_meeting;
                 PRAGMA user_version = 42;",
            )
            .unwrap();
        }

        let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
        assert!(err.contains("not ready"), "{}", err);
        let err = atlas_meeting_proposal_list("m1".into(), None, None, None).unwrap_err();
        assert!(err.contains("not ready"), "{}", err);
        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals"),
            0,
            "a refused write changes nothing"
        );
    }

    #[test]
    fn concurrent_upserts_create_exactly_one_row() {
        init_test_db("concurrent");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let mut handles = Vec::new();
        for _ in 0..2 {
            let barrier = barrier.clone();
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                upsert(base("m1", "id:i-1", "steypa", 0, "Steypa"))
            }));
        }
        let mut dispositions = Vec::new();
        for handle in handles {
            dispositions.push(handle.join().unwrap().unwrap().disposition);
        }
        dispositions.sort();
        assert_eq!(
            dispositions,
            vec!["created".to_string(), "existing".to_string()],
            "one writer creates, the other observes the SAME row"
        );
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);

        let guard = database::get_connection();
        let unique_supersede: i64 = guard
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT COUNT(DISTINCT supersede_key) FROM atlas_action_proposals",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(unique_supersede, 1);
    }

    #[test]
    fn the_one_actionable_index_refuses_a_second_pending_row_for_one_source_item() {
        init_test_db("actionableindex");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let row = created.proposal.unwrap();

        // Forge a second pending row with the same meeting + supersede key. The
        // partial unique index — not application logic — is the guarantee.
        let guard = database::get_connection();
        let err = guard
            .as_ref()
            .unwrap()
            .execute(
                "INSERT INTO atlas_action_proposals
                   (id, project_id, source_kind, commitment_id, action_type, tool_name, tool_args,
                    status, dedupe_key, created_at, source_meeting_id, source_item_token,
                    supersede_key)
                 VALUES ('prop_forged', 'p1', 'meeting', '', 'create_task', 'create_task', '{}',
                    'pending', 'forged|dedupe|key', 2, 'm1', 'id:i-1', ?1)",
                [&row.supersede_key],
            )
            .unwrap_err();
        assert!(
            err.to_string().contains("UNIQUE constraint failed"),
            "the partial unique index must refuse a second actionable row: {}",
            err
        );
    }

    // ── M-1: lifecycle authority inside the upsert ─────────────────────────

    #[test]
    fn m1_a_frozen_or_closed_project_refuses_and_writes_nothing() {
        init_test_db("m1frozenclosed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        for lifecycle in ["frozen", "closed"] {
            set_project_state("p1", Some(lifecycle), "active");
            let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
            assert!(
                err.contains("lifecycle_refused"),
                "{} must be refused with the lifecycle code: {}",
                lifecycle,
                err
            );
            assert!(
                err.contains(lifecycle),
                "the refusal must name the state it found: {}",
                err
            );
            assert_eq!(
                row_count("SELECT COUNT(*) FROM atlas_action_proposals"),
                0,
                "a lifecycle refusal writes no proposal row"
            );
        }
    }

    #[test]
    fn m1_an_unknown_lifecycle_refuses_and_writes_nothing() {
        init_test_db("m1unknown");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        // Fail closed: a present but unrecognised value never grants authority.
        for lifecycle in ["froze", "unknown", "archived?", "ACTIVE!!"] {
            set_project_state("p1", Some(lifecycle), "active");
            let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
            assert!(
                err.contains("lifecycle_refused"),
                "{:?} must be refused: {}",
                lifecycle,
                err
            );
            assert!(
                err.contains("unrecognised"),
                "the refusal must say the value is unrecognised: {}",
                err
            );
            assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 0);
        }
    }

    #[test]
    fn m1_a_finished_project_status_refuses_and_writes_nothing() {
        init_test_db("m1finished");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        for status in ["completed", "archived", "cancelled", " Archived "] {
            set_project_state("p1", Some("active"), status);
            let err = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap_err();
            assert!(
                err.contains("lifecycle_refused"),
                "{:?} must be refused: {}",
                status,
                err
            );
            assert!(err.contains("finished"), "{}", err);
            assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 0);
        }
    }

    #[test]
    fn m1_a_manageable_project_still_accepts_proposals() {
        init_test_db("m1manageable");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Málning", "mála veggi")
            ]),
        );

        // Empty lifecycle is the schema's own default: manageable.
        set_project_state("p1", Some(""), "active");
        assert_eq!(
            upsert(base("m1", "id:i-1", "steypa", 0, "Steypa"))
                .unwrap()
                .disposition,
            "created"
        );

        // Trimmed/case-folded `active`, and `on_hold` is NOT a finished status.
        set_project_state("p1", Some(" Active "), "on_hold");
        assert_eq!(
            upsert(base("m1", "id:i-2", "málning", 0, "Málning"))
                .unwrap()
                .disposition,
            "created"
        );
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 2);
    }

    #[test]
    fn m1_the_read_path_stays_open_for_a_frozen_project() {
        init_test_db("m1readpath");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;

        set_project_state("p1", Some("frozen"), "active");
        assert!(
            upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).is_err(),
            "a frozen project cannot gain a proposal"
        );
        let page = atlas_meeting_proposal_list("m1".into(), None, None, None)
            .expect("history stays readable for a frozen project");
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, id);
        assert_eq!(page.items[0].status, "pending");
    }

    // ── M-2: write-time reconciliation ─────────────────────────────────────

    #[test]
    fn m2_an_edited_meeting_item_expires_the_stale_pending_proposal() {
        init_test_db("m2edit");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));

        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(first.disposition, "created");
        let stale = first.proposal.expect("the first proposal");
        let stale_id = stale.id.clone();
        let stale_hash = stale.source_item_text_hash.clone();

        // The saved item is edited: the old row's content anchor is now history.
        edit_item_text("m1", item("i-1", "1.1", "Steypa í kjallara", "og múrbinding"));

        let fresh = upsert(base(
            "m1",
            "id:i-1",
            "múrbinding",
            21,
            "Steypa í kjallara og múrbinding",
        ))
        .unwrap();
        assert_eq!(fresh.disposition, "created");
        let fresh_row = fresh.proposal.expect("the fresh proposal");
        assert_ne!(fresh_row.id, stale_id);

        let (status, reason) = stored_status_and_reason(&stale_id);
        assert_eq!(status, "expired", "the stale pending row is expired, never deleted");
        assert_eq!(reason, EXPIRY_ITEM_CHANGED, "the expiry reason is deterministic");

        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE source_kind = 'meeting' AND source_meeting_id = 'm1' AND source_item_token = 'id:i-1' AND status = 'pending'"),
            1,
            "exactly one pending proposal remains for the item"
        );

        // The new row carries the fresh evidence, not the stale anchor.
        assert_ne!(fresh_row.source_item_text_hash, stale_hash);
        assert_eq!(fresh_row.source_quote, "múrbinding");
        assert_eq!(fresh_row.source_quote_offset, 21);
        assert_eq!(
            fresh_row.source_item_text_hash,
            b3_contract::sha256_hex("steypa í kjallara\nog múrbinding")
        );
        assert!(fresh_row.supersede_key.contains(&fresh_row.source_item_text_hash));

        let expired = atlas_meeting_proposal_list("m1".into(), Some("expired".into()), None, None)
            .unwrap();
        assert_eq!(expired.total, 1, "the expired row remains in the history");
        assert_eq!(expired.items[0].id, stale_id);
    }

    #[test]
    fn m2_a_decided_proposal_is_never_expired_by_reconciliation() {
        for status in ["approved", "applied", "denied"] {
            init_test_db(&format!("m2terminal_{}", status));
            meeting(
                "m1",
                "p1",
                "2026-03-12",
                json!([item("i-1", "1.1", "Steypa", "í kjallara")]),
            );
            let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
            let id = created.proposal.unwrap().id;
            database::execute(
                "UPDATE atlas_action_proposals SET status = ?1 WHERE id = ?2",
                &[&status, &id],
            )
            .unwrap();

            edit_item_text("m1", item("i-1", "1.1", "Steypa í kjallara", "og múrbinding"));
            let fresh = upsert(base("m1", "id:i-1", "múrbinding", 21, "Nýtt")).unwrap();
            assert_eq!(fresh.disposition, "created");

            let (stored, reason) = stored_status_and_reason(&id);
            assert_eq!(stored, status, "a {} row is never rewritten", status);
            assert_eq!(reason, "", "reconciliation never touches a decided row");
        }
    }

    #[test]
    fn m2_unchanged_source_text_keeps_the_existing_disposition() {
        init_test_db("m2unchanged");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Málning", "mála veggi")
            ]),
        );
        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = first.proposal.unwrap().id;

        // A rename and an unrelated item are not a change to THIS item's text.
        database::execute(
            "UPDATE meeting_minutes SET title = 'Nýr titill', data = ?1 WHERE id = 'm1'",
            &[&serde_json::to_string(&json!({
                "date": "2026-03-12",
                "items": [
                    item("i-1", "1.1", "Steypa", "í kjallara"),
                    item("i-2", "2.1", "Málning", "mála veggi"),
                    item("i-3", "3.1", "Gluggar", "setja glugga")
                ]
            }))
            .unwrap()],
        )
        .unwrap();

        let again = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        assert_eq!(again.disposition, "existing");
        assert_eq!(again.proposal.unwrap().id, id);
        assert_eq!(stored_status_and_reason(&id).0, "pending");
        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE status = 'pending'"),
            1
        );
    }

    #[test]
    fn m2_a_failure_after_expiry_rolls_the_expiry_back() {
        init_test_db("m2rollback");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let first = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let old_id = first.proposal.unwrap().id;
        edit_item_text("m1", item("i-1", "1.1", "Steypa í kjallara", "og múrbinding"));

        // Inject a failure at the INSERT, i.e. after reconciliation has already
        // expired the stale row inside the same transaction.
        database::execute(
            "CREATE TRIGGER b3_test_refuse_insert
               BEFORE INSERT ON atlas_action_proposals
               WHEN NEW.source_item_token = 'id:i-1'
             BEGIN SELECT RAISE(ABORT, 'injected insert failure'); END",
            &[],
        )
        .unwrap();

        let err = upsert(base("m1", "id:i-1", "múrbinding", 21, "Nýtt")).unwrap_err();
        assert!(err.contains("nothing was written"), "{}", err);

        let (status, reason) = stored_status_and_reason(&old_id);
        assert_eq!(status, "pending", "the rollback restores the expired row");
        assert_eq!(reason, "", "the rollback restores the original reason");
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);
    }
}
