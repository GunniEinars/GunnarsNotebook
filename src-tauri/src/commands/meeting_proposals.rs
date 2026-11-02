/**
 * B3 v1 — P-8a meeting-proposal STORAGE. One writer, one reader, no execution.
 *
 * WHAT THIS FILE IS
 *
 *   atlas_meeting_proposal_upsert  — recompute identity/evidence/keys from the
 *                                    SAVED meeting and store one proposal row
 *   atlas_meeting_proposal_list    — meeting-scoped, paginated read
 *   atlas_meeting_proposal_reconcile — P-12: re-derive every pending row's
 *                                    source verdict against the fresh meeting
 *                                    (bounded, pending-only, idempotent)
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
 *   • Load-time reconciliation (P-12) is implemented here as a bounded,
 *     pending-only re-derivation. It writes no task and authorises no apply.
 *     The extraction (P-10) and review (P-11) surfaces that CALL it, and the
 *     transaction-bound apply (P-9) that reuses its verdict helper, are separate
 *     integrations and are NOT implemented in this file.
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

/// P-12 — one row's outcome from a reconciliation run. `outcome` is
/// `pending` (re-checked and unchanged), `promoted` (the one `no:` -> `id:`
/// completion), `expired` (a stale source) or `skipped` (not pending, therefore
/// never mutated).
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalReconcileRow {
    pub proposal_id: String,
    pub outcome: String,
    pub reason: String,
}

/// P-12 — the truth about one bounded reconciliation run.
///
/// `truncated` means the batch limit was reached and later pending rows were NOT
/// examined. A truncated result never claims the meeting is fully reconciled.
/// The caller continues with `next_cursor`; reusing the same cursor examines the
/// next page, so a large meeting cannot starve behind its own first page.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalReconcileResult {
    pub meeting_id: String,
    pub examined: i64,
    pub pending: i64,
    pub promoted: i64,
    pub expired: i64,
    pub skipped: i64,
    pub truncated: bool,
    pub next_cursor: Option<String>,
    pub rows: Vec<MeetingProposalReconcileRow>,
}

/// P-9 — the AUTHORITATIVE outcome of one meeting proposal.
///
/// The apply calls this after execution (and after a thrown execution or a lost
/// IPC response) BEFORE classifying anything. `linkedTaskId` is the only proof
/// of a write: `status='applied'` without it is a data fault, never success.
/// A row with `status='approved'` and a link is reconciled here to `applied`
/// from the linked row; recovery never executes `create_task`.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalOutcome {
    pub proposal_id: String,
    pub status: String,
    pub proposal_project_id: String,
    pub source_meeting_id: String,
    pub claim_owner: String,
    pub claim_token: String,
    pub claim_lease_until: Option<i64>,
    pub dispatch_started_at: Option<i64>,
    pub linked_task_id: String,
    pub linked_task_title: String,
    pub linked_task_project_id: String,
    pub result_type: String,
    pub result_id: String,
    pub result_summary: String,
    pub failure_reason: String,
    pub applied_at: Option<i64>,
    /// The clock used for this read. A caller comparing a lease must use the
    /// same clock, so the decision is not taken from the renderer's wall clock.
    pub read_at: i64,
}

/// One row of bounded recovery. `action` is
/// `reconciled_applied` | `failed_expired_claim` | `skipped_live_claim` |
/// `skipped_unknown` | `observed`.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalRecoveryRow {
    pub proposal_id: String,
    pub action: String,
    pub status: String,
    pub reason: String,
    pub linked_task_id: String,
}

/// P-9 — the truthful result of one bounded recovery run.
#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct MeetingProposalRecoveryResult {
    pub meeting_id: String,
    pub examined: i64,
    pub reconciled_applied: i64,
    pub failed: i64,
    pub skipped: i64,
    pub truncated: bool,
    pub next_cursor: Option<String>,
    pub rows: Vec<MeetingProposalRecoveryRow>,
    pub read_at: i64,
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
    lifecycle_changed_at: Option<i64>,
}

fn read_project_lifecycle(
    conn: &Connection,
    project_id: &str,
) -> Result<Option<ProjectLifecycleRow>, String> {
    conn.query_row(
        "SELECT lifecycle, status, lifecycle_changed_at FROM projects WHERE id = ?1",
        [project_id],
        |row| {
            let lifecycle: Option<String> = row.get(0)?;
            let status: Option<String> = row.get(1)?;
            Ok(ProjectLifecycleRow {
                lifecycle: parse_project_lifecycle(lifecycle.as_deref().unwrap_or("")),
                status: status.unwrap_or_default(),
                lifecycle_changed_at: row.get(2).unwrap_or(None),
            })
        },
    )
    .optional()
    .map_err(|e| format!("could not read the project lifecycle: {}", e))
}

/// Revision 4 §2.1 step 4 — compare the fresh project row to the EXACT
/// lifecycle/status/`lifecycle_changed_at` snapshot the renderer authorised.
///
/// This is equality, not a second lifecycle engine: the vocabulary and the
/// two-axis rule stay in `projectLifecycle.ts`/`lifecycle_expiry_reason`. A
/// mismatch (including a freeze→unfreeze, which moves the stamp) refuses
/// conservatively. `None` means the snapshot still holds.
pub(crate) fn project_snapshot_refusal(
    conn: &Connection,
    project_id: &str,
    expected_lifecycle: &str,
    expected_status: &str,
    expected_lifecycle_changed_at: Option<i64>,
) -> Result<Option<String>, String> {
    let Some(row) = read_project_lifecycle(conn, project_id)? else {
        return Ok(Some(EXPIRY_PROJECT_MISSING.to_string()));
    };
    let expected = parse_project_lifecycle(expected_lifecycle);
    if expected == ProjectLifecycleState::Unknown
        || row.lifecycle != expected
        || row.status.trim() != expected_status.trim()
        || row.lifecycle_changed_at != expected_lifecycle_changed_at
    {
        return Ok(Some(
            "the project's lifecycle or status changed after this action was approved; nothing was created"
                .to_string(),
        ));
    }
    Ok(lifecycle_expiry_reason(&row).map(|reason| reason.to_string()))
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

// ── P-12 load-time reconciliation ────────────────────────────────────────────
//
// Every pending meeting proposal is a claim about the SAVED meeting: this item,
// this text, this quote at this offset, and these supplied field values. The
// meeting is user-editable and `meeting_minutes_update` replaces the whole blob
// with no CAS, so the claim can become false while the row is still pending.
//
// ONE verdict helper (`verify_meeting_proposal_source`) answers that question for
// one row against a freshly loaded meeting. P-9 must be able to call the same
// helper inside its own `BEGIN IMMEDIATE` transaction, so it reads nothing
// caller-supplied and performs no write. The reconciliation command is the
// bounded, pending-only caller of it.

const EXPIRY_MEETING_MISSING: &str = "the source meeting no longer exists";
const EXPIRY_MEETING_PROJECT_MISSING: &str = "the source meeting has no project binding";
const EXPIRY_PROJECT_MISSING: &str = "the proposal's project no longer exists";
const EXPIRY_PROJECT_MOVED: &str = "the meeting now belongs to a different project";
const EXPIRY_PROJECT_FROZEN: &str = "the project was frozen after this was proposed";
const EXPIRY_PROJECT_CLOSED: &str = "the project was closed after this was proposed";
const EXPIRY_PROJECT_UNKNOWN: &str =
    "the project's lifecycle state is unrecognised, so Atlas may not change it";
const EXPIRY_PROJECT_FINISHED: &str =
    "the project was archived, completed or cancelled after this was proposed";
const EXPIRY_LEGACY: &str = "the meeting must be saved once before this proposal can apply";
const EXPIRY_TOKEN_INVALID: &str = "the proposal's saved item identity is invalid";
const EXPIRY_ITEM_MISSING: &str = "the meeting item no longer exists";
const EXPIRY_ITEM_AMBIGUOUS: &str = "the meeting item is no longer uniquely identifiable";
const EXPIRY_ITEM_IDENTITY_CHANGED: &str =
    "the meeting item identifier changed after extraction; re-extraction is required";
const EXPIRY_QUOTE_CHANGED: &str =
    "the quoted text is no longer in the meeting item at the stored position";
const EXPIRY_ARGS_UNREADABLE: &str = "the stored action arguments are unreadable";
const EXPIRY_PROJECT_BINDING: &str = "the stored action is bound to a different project";
const EXPIRY_EVIDENCE_UNREADABLE: &str = "the stored field evidence is unreadable";
const EXPIRY_ASSIGNEE_CHANGED: &str =
    "the assignee evidence no longer matches the meeting item";
const EXPIRY_DUE_DATE_CHANGED: &str =
    "the due date evidence no longer matches the meeting item";
const EXPIRY_DATE_BASIS_CHANGED: &str =
    "the meeting date changed after extraction; re-extract the proposal";
const EXPIRY_MEETING_DATE_MISSING: &str =
    "a relative due date cannot be verified because the meeting has no date";
const EXPIRY_VALUE_CHANGED: &str = "the stored value does not match the frozen action";
const EXPIRY_PROMOTION_COLLISION: &str =
    "the item number completed to a saved id that another proposal already holds";

/// The fresh meeting facts a verdict is evaluated against. Loading once and
/// evaluating many pending rows is what keeps a reconciliation batch to one read
/// of the meeting; P-9 loads the same facts inside its transaction.
pub(crate) struct MeetingSourceContext {
    meeting: Option<StoredMeeting>,
    legacy: bool,
    items: Vec<RawItem>,
    persisted_ids: HashSet<String>,
    identities: Vec<ItemIdentity>,
    fresh_day: String,
}

impl MeetingSourceContext {
    pub(crate) fn load(conn: &Connection, meeting_id: &str) -> Result<Self, String> {
        let meeting = read_meeting(conn, meeting_id)?;
        let Some(meeting) = meeting else {
            return Ok(Self {
                meeting: None,
                legacy: false,
                items: Vec::new(),
                persisted_ids: HashSet::new(),
                identities: Vec::new(),
                fresh_day: String::new(),
            });
        };
        let (items, legacy) = b3_contract::raw_meeting_items(&meeting.data);
        let persisted_ids = b3_contract::persisted_item_ids(&items);
        let identities = b3_contract::resolve_item_identities(&items, &persisted_ids, legacy);
        let fresh_day = b3_contract::minutes_day(&meeting.meeting_date, &meeting.data);
        Ok(Self {
            meeting: Some(meeting),
            legacy,
            items,
            persisted_ids,
            identities,
            fresh_day,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MeetingSourceOutcome {
    Keep,
    Promote,
    Expire,
}

#[derive(Debug, Clone)]
pub(crate) struct PromotedIdentity {
    pub(crate) token: String,
    pub(crate) item_key: String,
    pub(crate) item_ref: String,
    pub(crate) supersede_key: String,
    pub(crate) dedupe_key: String,
    pub(crate) meeting_updated_at: i64,
}

#[derive(Debug, Clone)]
pub(crate) struct MeetingSourceVerdict {
    pub outcome: MeetingSourceOutcome,
    pub reason: String,
    /// Present only for `Promote`; P-9 persists it through
    /// `promotion_collides` + `apply_promotion` inside its own transaction.
    pub promotion: Option<PromotedIdentity>,
}

fn keep() -> MeetingSourceVerdict {
    MeetingSourceVerdict {
        outcome: MeetingSourceOutcome::Keep,
        reason: String::new(),
        promotion: None,
    }
}

fn expire(reason: &str) -> MeetingSourceVerdict {
    MeetingSourceVerdict {
        outcome: MeetingSourceOutcome::Expire,
        reason: reason.to_string(),
        promotion: None,
    }
}

fn promote(promotion: PromotedIdentity) -> MeetingSourceVerdict {
    MeetingSourceVerdict {
        outcome: MeetingSourceOutcome::Promote,
        reason: "the item number completed to its saved id".to_string(),
        promotion: Some(promotion),
    }
}

fn token_rejection_reason(rejection: &Rejection) -> &'static str {
    match rejection.code {
        "token_unresolved" => EXPIRY_ITEM_MISSING,
        "token_ambiguous" => EXPIRY_ITEM_AMBIGUOUS,
        "legacy_item_refused" => EXPIRY_LEGACY,
        _ => EXPIRY_TOKEN_INVALID,
    }
}

fn lifecycle_expiry_reason(row: &ProjectLifecycleRow) -> Option<&'static str> {
    match row.lifecycle {
        ProjectLifecycleState::Frozen => Some(EXPIRY_PROJECT_FROZEN),
        ProjectLifecycleState::Closed => Some(EXPIRY_PROJECT_CLOSED),
        ProjectLifecycleState::Unknown => Some(EXPIRY_PROJECT_UNKNOWN),
        ProjectLifecycleState::Active => {
            if is_terminal_project_status(&row.status) {
                Some(EXPIRY_PROJECT_FINISHED)
            } else {
                None
            }
        }
    }
}

/// Re-derive one pending meeting proposal's source verdict against fresh facts.
///
/// Pure with respect to the proposal: it only READS `projects` (lifecycle) on the
/// held connection and writes nothing, so P-9 can call it inside its own
/// transaction before deciding whether to apply. The order is load-bearing —
/// the meeting, its project binding and the project's authority are checked
/// before the item, because those failures make every item-level comparison
/// meaningless.
///
/// ONLY supplied fields are re-checked. A proposal with no `assignee` does not
/// care that `actionBy` changed, and one with an absolute due date does not care
/// that the meeting day moved.
pub(crate) fn verify_meeting_proposal_source(
    conn: &Connection,
    ctx: &MeetingSourceContext,
    proposal: &AtlasActionProposal,
) -> Result<MeetingSourceVerdict, String> {
    if proposal.source_kind != b3_contract::SOURCE_KIND_MEETING {
        return Err("the source verdict applies only to a meeting proposal".to_string());
    }
    let Some(meeting) = ctx.meeting.as_ref() else {
        return Ok(expire(EXPIRY_MEETING_MISSING));
    };
    let proposal_project = proposal.project_id.as_deref().unwrap_or("").trim();
    if proposal_project.is_empty() {
        return Ok(expire(EXPIRY_PROJECT_MISSING));
    }
    if meeting.project_id.trim().is_empty() {
        return Ok(expire(EXPIRY_MEETING_PROJECT_MISSING));
    }
    if meeting.project_id != proposal_project {
        return Ok(expire(EXPIRY_PROJECT_MOVED));
    }
    let Some(project) = read_project_lifecycle(conn, proposal_project)? else {
        return Ok(expire(EXPIRY_PROJECT_MISSING));
    };
    if let Some(reason) = lifecycle_expiry_reason(&project) {
        return Ok(expire(reason));
    }
    if ctx.legacy {
        return Ok(expire(EXPIRY_LEGACY));
    }

    // ── Saved item identity ────────────────────────────────────────────────
    let token = proposal.source_item_token.trim();
    let locator = proposal.source_item_key.trim();
    let locator = if locator.is_empty() { token } else { locator };
    if token.is_empty() || locator.is_empty() {
        return Ok(expire(EXPIRY_TOKEN_INVALID));
    }
    if token != locator {
        // In v1 the two are computed by one rule and are equal. A row where they
        // disagree has no trustworthy identity to resolve.
        return Ok(expire(EXPIRY_TOKEN_INVALID));
    }
    let index = match b3_contract::resolve_token_index(&ctx.items, locator) {
        Ok(index) => index,
        Err(rejection) => return Ok(expire(token_rejection_reason(&rejection))),
    };
    let identity = &ctx.identities[index];

    // ── Content and evidence anchor ────────────────────────────────────────
    if identity.item_text_hash != proposal.source_item_text_hash {
        return Ok(expire(EXPIRY_ITEM_CHANGED));
    }
    let quote = match b3_contract::resolve_quote_anchor(&identity.item_text, &proposal.source_quote)
    {
        Ok(anchor)
            if anchor.offset == proposal.source_quote_offset
                && anchor.quote == proposal.source_quote =>
        {
            anchor
        }
        _ => return Ok(expire(EXPIRY_QUOTE_CHANGED)),
    };

    // ── Frozen arguments and the supplied field evidence ───────────────────
    let Ok(args_value) = serde_json::from_str::<serde_json::Value>(&proposal.tool_args) else {
        return Ok(expire(EXPIRY_ARGS_UNREADABLE));
    };
    let Some(args) = args_value.as_object() else {
        return Ok(expire(EXPIRY_ARGS_UNREADABLE));
    };
    let frozen_project = args.get("projectId").and_then(|v| v.as_str()).unwrap_or("");
    if frozen_project != proposal_project {
        return Ok(expire(EXPIRY_PROJECT_BINDING));
    }
    let title = args.get("title").and_then(|v| v.as_str()).unwrap_or("");
    if title.trim().is_empty() {
        return Ok(expire(EXPIRY_ARGS_UNREADABLE));
    }

    let needs_evidence = args.contains_key("assignee") || args.contains_key("dueDate");
    let evidence_value = if needs_evidence {
        match serde_json::from_str::<serde_json::Value>(&proposal.field_evidence) {
            Ok(value) => value,
            Err(_) => return Ok(expire(EXPIRY_EVIDENCE_UNREADABLE)),
        }
    } else {
        serde_json::Value::Object(serde_json::Map::new())
    };
    let Some(evidence_obj) = evidence_value.as_object() else {
        return Ok(expire(EXPIRY_EVIDENCE_UNREADABLE));
    };

    if let Some(assignee_value) = args.get("assignee") {
        let Some(value) = assignee_value.as_str() else {
            return Ok(expire(EXPIRY_ASSIGNEE_CHANGED));
        };
        let Some(entry) = evidence_obj.get("assignee") else {
            return Ok(expire(EXPIRY_ASSIGNEE_CHANGED));
        };
        let evidence = match read_evidence_entry("assignee", Some(entry), false) {
            Ok(Some(evidence)) => evidence,
            _ => return Ok(expire(EXPIRY_ASSIGNEE_CHANGED)),
        };
        if b3_contract::validate_field_evidence(
            "assignee",
            &evidence.source,
            &evidence.quote,
            evidence.offset,
            value,
            &ctx.items[index],
            &identity.item_text,
        )
        .is_err()
        {
            return Ok(expire(EXPIRY_ASSIGNEE_CHANGED));
        }
    }

    if let Some(due_value) = args.get("dueDate") {
        let Some(value) = due_value.as_str() else {
            return Ok(expire(EXPIRY_DUE_DATE_CHANGED));
        };
        if !b3_contract::is_iso_day(value) {
            return Ok(expire(EXPIRY_DUE_DATE_CHANGED));
        }
        let Some(entry) = evidence_obj.get("dueDate") else {
            return Ok(expire(EXPIRY_DUE_DATE_CHANGED));
        };
        let evidence = match read_evidence_entry("dueDate", Some(entry), true) {
            Ok(Some(evidence)) => evidence,
            _ => return Ok(expire(EXPIRY_DUE_DATE_CHANGED)),
        };
        if b3_contract::validate_field_evidence(
            "dueDate",
            &evidence.source,
            &evidence.quote,
            evidence.offset,
            value,
            &ctx.items[index],
            &identity.item_text,
        )
        .is_err()
        {
            return Ok(expire(EXPIRY_DUE_DATE_CHANGED));
        }
        let basis = evidence.basis.clone().unwrap_or_default();
        if basis != "meeting_date" && basis != "absolute" {
            return Ok(expire(EXPIRY_DATE_BASIS_CHANGED));
        }
        if evidence.source == "dateRequired" {
            let required = b3_contract::normalise_item_text(&ctx.items[index].date_required);
            if b3_contract::is_iso_day(&required)
                && (basis != "absolute" || value != required)
            {
                return Ok(expire(EXPIRY_DUE_DATE_CHANGED));
            }
        }
        if basis == "meeting_date" {
            let stored_day = proposal.source_meeting_date.trim();
            if stored_day.is_empty() || !b3_contract::is_iso_day(stored_day) {
                return Ok(expire(EXPIRY_DATE_BASIS_CHANGED));
            }
            if ctx.fresh_day.is_empty() {
                return Ok(expire(EXPIRY_MEETING_DATE_MISSING));
            }
            if stored_day != ctx.fresh_day {
                return Ok(expire(EXPIRY_DATE_BASIS_CHANGED));
            }
        } else if !proposal.source_meeting_date.trim().is_empty() {
            // An absolute date is independent of the meeting day and must not
            // carry a resolution basis.
            return Ok(expire(EXPIRY_DATE_BASIS_CHANGED));
        }
    } else if !proposal.source_meeting_date.trim().is_empty() {
        // A basis without a due date is a structural fault: it cannot be truthful.
        return Ok(expire(EXPIRY_DATE_BASIS_CHANGED));
    }

    // ── The ONE permitted completion ───────────────────────────────────────
    if identity.token == token {
        return Ok(keep());
    }
    if token.starts_with("no:")
        && identity.token.starts_with("id:")
        && ctx
            .persisted_ids
            .contains(identity.token.strip_prefix("id:").unwrap_or(""))
    {
        let value = b3_contract::value_key(title);
        if value != proposal.value_key {
            return Ok(expire(EXPIRY_VALUE_CHANGED));
        }
        let anchor = b3_contract::content_anchor(
            &meeting.id,
            &identity.item_text_hash,
            quote.offset,
            &proposal.tool_name,
            b3_contract::identity_field_for(&proposal.tool_name),
        );
        if anchor.is_empty() {
            return Ok(expire(EXPIRY_TOKEN_INVALID));
        }
        let supersede = b3_contract::supersede_key(&anchor, &identity.token);
        let dedupe = b3_contract::dedupe_key(&supersede, &value, &proposal.occurrence_id);
        return Ok(promote(PromotedIdentity {
            token: identity.token.clone(),
            item_key: identity.item_key.clone(),
            item_ref: identity.item_ref.clone(),
            supersede_key: supersede,
            dedupe_key: dedupe,
            meeting_updated_at: meeting.updated_at,
        }));
    }
    Ok(expire(EXPIRY_ITEM_IDENTITY_CHANGED))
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

pub(crate) fn read_proposal(conn: &Connection, id: &str) -> Result<Option<AtlasActionProposal>, String> {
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

// ── P-12 reconciliation command ─────────────────────────────────────────────

/// One transaction examines at most this many pending proposals. A meeting can
/// legitimately hold more (a long minutes document), so the cap is a progress
/// boundary, never a claim of completeness.
const MAX_RECONCILE_BATCH: usize = 500;

fn read_pending_page(
    conn: &Connection,
    meeting_id: &str,
    cursor: &str,
) -> Result<(Vec<AtlasActionProposal>, bool, Option<String>), String> {
    let mut stmt = conn
        .prepare(
            "SELECT * FROM atlas_action_proposals
              WHERE source_kind = 'meeting'
                AND source_meeting_id = ?1
                AND status = 'pending'
                AND id > ?2
              ORDER BY id ASC
              LIMIT ?3",
        )
        .map_err(|e| format!("could not read pending meeting proposals: {}", e))?;
    let rows = stmt
        .query_map(
            rusqlite::params![meeting_id, cursor, (MAX_RECONCILE_BATCH + 1) as i64],
            crate::commands::proposals::map_proposal,
        )
        .map_err(|e| format!("could not read pending meeting proposals: {}", e))?;
    let mut rows = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not read pending meeting proposals: {}", e))?;
    let truncated = rows.len() > MAX_RECONCILE_BATCH;
    if truncated {
        rows.truncate(MAX_RECONCILE_BATCH);
    }
    let next_cursor = if truncated {
        rows.last().map(|row| row.id.clone())
    } else {
        None
    };
    Ok((rows, truncated, next_cursor))
}

fn expire_pending_proposal(
    conn: &Connection,
    id: &str,
    reason: &str,
    now: i64,
) -> Result<(), String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET status = 'expired', failed_at = ?1, failure_reason = ?2
              WHERE id = ?3 AND status = 'pending' AND source_kind = 'meeting'",
            rusqlite::params![now, reason, id],
        )
        .map_err(|e| format!("could not expire the stale meeting proposal: {}", e))?;
    if updated != 1 {
        return Err(format!(
            "the meeting proposal {} changed while it was being reconciled; nothing was written",
            id
        ));
    }
    Ok(())
}

pub(crate) fn promotion_collides(
    conn: &Connection,
    row_id: &str,
    meeting_id: &str,
    promotion: &PromotedIdentity,
) -> Result<bool, String> {
    let dedupe_taken: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM atlas_action_proposals
              WHERE id <> ?1 AND dedupe_key = ?2",
            rusqlite::params![row_id, promotion.dedupe_key],
            |row| row.get(0),
        )
        .map_err(|e| format!("could not check the completed identity: {}", e))?;
    if dedupe_taken > 0 {
        return Ok(true);
    }
    let actionable_taken: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM atlas_action_proposals
              WHERE id <> ?1
                AND source_meeting_id = ?2
                AND supersede_key = ?3
                AND source_item_token <> ''
                AND status IN ('pending', 'approved')",
            rusqlite::params![row_id, meeting_id, promotion.supersede_key],
            |row| row.get(0),
        )
        .map_err(|e| format!("could not check the completed identity: {}", e))?;
    Ok(actionable_taken > 0)
}

pub(crate) fn apply_promotion(
    conn: &Connection,
    row_id: &str,
    promotion: &PromotedIdentity,
) -> Result<(), String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET source_item_key = ?1,
                    source_item_token = ?2,
                    source_item_ref = ?3,
                    source_meeting_updated_at = ?4,
                    supersede_key = ?5,
                    dedupe_key = ?6
              WHERE id = ?7 AND status = 'pending' AND source_kind = 'meeting'",
            rusqlite::params![
                promotion.item_key,
                promotion.token,
                promotion.item_ref,
                promotion.meeting_updated_at,
                promotion.supersede_key,
                promotion.dedupe_key,
                row_id
            ],
        )
        .map_err(|e| format!("could not complete the meeting item identity: {}", e))?;
    if updated != 1 {
        return Err(format!(
            "the meeting proposal {} changed while it was being reconciled; nothing was written",
            row_id
        ));
    }
    Ok(())
}

/// P-9 — the immutable link is the proof of application, never a title or a
/// metadata hint. The unique partial index makes this at most one row.
pub(crate) struct LinkedTask {
    pub(crate) id: String,
    pub(crate) title: String,
    pub(crate) project_id: String,
}

pub(crate) fn linked_task_for(
    conn: &Connection,
    proposal_id: &str,
) -> Result<Option<LinkedTask>, String> {
    conn.query_row(
        "SELECT id, title, project_id FROM tasks
          WHERE created_by_proposal_id = ?1 LIMIT 1",
        [proposal_id],
        |row| {
            Ok(LinkedTask {
                id: row.get(0)?,
                title: row.get(1)?,
                project_id: row.get(2)?,
            })
        },
    )
    .optional()
    .map_err(|e| format!("could not read the task link: {}", e))
}

/// `approved -> applied` with the receipt derived from the linked task.
///
/// Used only where a link already exists. The status CAS is the guard: a row
/// that is no longer `approved` (because the transaction committed, or another
/// window reconciled first) is left untouched and the caller re-reads.
pub(crate) fn receipt_applied_from_link_in(
    conn: &Connection,
    proposal_id: &str,
    task_id: &str,
    title: &str,
    now: i64,
) -> Result<bool, String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET status = 'applied', applied_at = ?1, target_type = 'task', target_id = ?2,
                    result_type = 'task', result_id = ?2, result_summary = ?3
              WHERE id = ?4 AND status = 'approved' AND source_kind = 'meeting'",
            rusqlite::params![now, task_id, title, proposal_id],
        )
        .map_err(|e| format!("could not reconcile the applied receipt: {}", e))?;
    Ok(updated == 1)
}

/// The receipt CAS inside the apply transaction. It includes the claim token, so
/// a row re-claimed by another attempt can never be receipted by this one.
pub(crate) fn receipt_applied_for_claim_in(
    conn: &Connection,
    proposal_id: &str,
    claim_token: &str,
    task_id: &str,
    title: &str,
    now: i64,
) -> Result<bool, String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET status = 'applied', applied_at = ?1, target_type = 'task', target_id = ?2,
                    result_type = 'task', result_id = ?2, result_summary = ?3
              WHERE id = ?4 AND status = 'approved' AND claim_token = ?5
                AND source_kind = 'meeting'",
            rusqlite::params![now, task_id, title, proposal_id, claim_token],
        )
        .map_err(|e| format!("could not record the applied receipt: {}", e))?;
    Ok(updated == 1)
}

/// A transaction-side expiry, bound to the claim that is executing.
pub(crate) fn expire_for_claim_in(
    conn: &Connection,
    proposal_id: &str,
    claim_token: &str,
    reason: &str,
    now: i64,
) -> Result<bool, String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET status = 'expired', failed_at = ?1, failure_reason = ?2
              WHERE id = ?3 AND status = 'approved' AND claim_token = ?4
                AND source_kind = 'meeting'",
            rusqlite::params![now, reason, proposal_id, claim_token],
        )
        .map_err(|e| format!("could not expire the meeting proposal: {}", e))?;
    Ok(updated == 1)
}

/// The one permitted `no:` -> `id:` completion, applied to the row being
/// claimed. `apply_promotion` is pending-only (the reconciliation path); an
/// apply holds `approved`, so it needs the same identity rewrite under the claim.
pub(crate) fn apply_promotion_for_claim(
    conn: &Connection,
    row_id: &str,
    claim_token: &str,
    promotion: &PromotedIdentity,
) -> Result<(), String> {
    let updated = conn
        .execute(
            "UPDATE atlas_action_proposals
                SET source_item_key = ?1,
                    source_item_token = ?2,
                    source_item_ref = ?3,
                    source_meeting_updated_at = ?4,
                    supersede_key = ?5,
                    dedupe_key = ?6
              WHERE id = ?7 AND status = 'approved' AND claim_token = ?8
                AND source_kind = 'meeting'",
            rusqlite::params![
                promotion.item_key,
                promotion.token,
                promotion.item_ref,
                promotion.meeting_updated_at,
                promotion.supersede_key,
                promotion.dedupe_key,
                row_id,
                claim_token
            ],
        )
        .map_err(|e| format!("could not complete the meeting item identity: {}", e))?;
    if updated != 1 {
        return Err(format!(
            "the meeting proposal {} changed while it was being applied; nothing was written",
            row_id
        ));
    }
    Ok(())
}

fn reconcile_in(
    conn: &Connection,
    meeting_id: &str,
    proposal_id: Option<&str>,
    cursor: Option<&str>,
) -> Result<MeetingProposalReconcileResult, String> {
    database::b3_storage_readiness(conn)?;
    let context = MeetingSourceContext::load(conn, meeting_id)?;

    let (rows, truncated, next_cursor) = match proposal_id {
        Some(id) => {
            let row = read_proposal(conn, id)?
                .ok_or_else(|| "the meeting proposal does not exist".to_string())?;
            if row.source_kind != b3_contract::SOURCE_KIND_MEETING
                || row.source_meeting_id != meeting_id
            {
                return Err("the proposal does not belong to this meeting".to_string());
            }
            (vec![row], false, None)
        }
        None => read_pending_page(conn, meeting_id, cursor.unwrap_or(""))?,
    };

    let now = chrono::Utc::now().timestamp_millis();
    let mut examined = 0i64;
    let mut pending = 0i64;
    let mut promoted = 0i64;
    let mut expired = 0i64;
    let mut skipped = 0i64;
    let mut outcomes = Vec::with_capacity(rows.len());

    for proposal in rows {
        examined += 1;
        if proposal.status != "pending" {
            skipped += 1;
            outcomes.push(MeetingProposalReconcileRow {
                proposal_id: proposal.id,
                outcome: "skipped".to_string(),
                reason: format!(
                    "its status is {}; reconciliation only mutates pending meeting proposals",
                    proposal.status
                ),
            });
            continue;
        }
        let verdict = verify_meeting_proposal_source(conn, &context, &proposal)?;
        match verdict.outcome {
            MeetingSourceOutcome::Keep => {
                pending += 1;
                outcomes.push(MeetingProposalReconcileRow {
                    proposal_id: proposal.id,
                    outcome: "pending".to_string(),
                    reason: String::new(),
                });
            }
            MeetingSourceOutcome::Expire => {
                expire_pending_proposal(conn, &proposal.id, &verdict.reason, now)?;
                expired += 1;
                outcomes.push(MeetingProposalReconcileRow {
                    proposal_id: proposal.id,
                    outcome: "expired".to_string(),
                    reason: verdict.reason,
                });
            }
            MeetingSourceOutcome::Promote => {
                let promotion = verdict
                    .promotion
                    .ok_or_else(|| "a promotion verdict carried no completed identity".to_string())?;
                if promotion_collides(conn, &proposal.id, meeting_id, &promotion)? {
                    expire_pending_proposal(
                        conn,
                        &proposal.id,
                        EXPIRY_PROMOTION_COLLISION,
                        now,
                    )?;
                    expired += 1;
                    outcomes.push(MeetingProposalReconcileRow {
                        proposal_id: proposal.id,
                        outcome: "expired".to_string(),
                        reason: EXPIRY_PROMOTION_COLLISION.to_string(),
                    });
                } else {
                    apply_promotion(conn, &proposal.id, &promotion)?;
                    promoted += 1;
                    outcomes.push(MeetingProposalReconcileRow {
                        proposal_id: proposal.id,
                        outcome: "promoted".to_string(),
                        reason: verdict.reason,
                    });
                }
            }
        }
    }

    Ok(MeetingProposalReconcileResult {
        meeting_id: meeting_id.to_string(),
        examined,
        pending,
        promoted,
        expired,
        skipped,
        truncated,
        next_cursor,
        rows: outcomes,
    })
}

/// P-12 — re-derive every PENDING meeting proposal against the fresh meeting.
///
/// * `proposal_id` reconciles exactly one row (the apply/review path) and
///   reports `skipped` for a row that is not pending, never mutating it.
/// * otherwise one bounded page of pending rows is examined (<= 500). When more
///   remain, `truncated` is true and `next_cursor` continues the walk. Passing a
///   cursor never re-examines the rows before it, so a large meeting makes
///   deterministic progress instead of starving behind its first page.
///
/// Every verdict and expiry is decided inside the one `BEGIN IMMEDIATE`
/// transaction. A failure rolls the whole batch back; a refused/expired row is
/// history and is never deleted.
#[tauri::command]
pub fn atlas_meeting_proposal_reconcile(
    meeting_id: String,
    proposal_id: Option<String>,
    cursor: Option<String>,
) -> Result<MeetingProposalReconcileResult, String> {
    if meeting_id.trim().is_empty() {
        return Err("meetingId is required".to_string());
    }
    let proposal_id = proposal_id.filter(|id| !id.trim().is_empty());
    let cursor = cursor.filter(|value| !value.trim().is_empty());
    database::with_transaction(|conn| {
        reconcile_in(
            conn,
            meeting_id.trim(),
            proposal_id.as_deref(),
            cursor.as_deref(),
        )
    })
}

// ── P-9 claim / dispatch / outcome / recovery ────────────────────────────────

fn meeting_proposal_outcome_in(
    conn: &Connection,
    proposal_id: &str,
    now: i64,
) -> Result<MeetingProposalOutcome, String> {
    database::b3_storage_readiness(conn)?;
    let mut proposal = read_proposal(conn, proposal_id)?
        .ok_or_else(|| "the meeting proposal does not exist".to_string())?;
    if proposal.source_kind != b3_contract::SOURCE_KIND_MEETING {
        return Err("the outcome read applies only to a meeting proposal".to_string());
    }

    // An existing link is proof. If the row is still `approved` (possible only
    // from a non-atomic/legacy path), reconcile it to `applied` from the linked
    // row. This never executes `create_task`.
    let link = linked_task_for(conn, proposal_id)?;
    if proposal.status == "approved" {
        if let Some(task) = link.as_ref() {
            receipt_applied_from_link_in(conn, proposal_id, &task.id, &task.title, now)?;
            proposal = read_proposal(conn, proposal_id)?
                .ok_or_else(|| "the meeting proposal disappeared".to_string())?;
        }
    }
    let link = linked_task_for(conn, proposal_id)?;

    Ok(MeetingProposalOutcome {
        proposal_id: proposal.id,
        status: proposal.status,
        proposal_project_id: proposal.project_id.unwrap_or_default(),
        source_meeting_id: proposal.source_meeting_id,
        claim_owner: proposal.claim_owner,
        claim_token: proposal.claim_token,
        claim_lease_until: proposal.claim_lease_until,
        dispatch_started_at: proposal.dispatch_started_at,
        linked_task_id: link.as_ref().map(|task| task.id.clone()).unwrap_or_default(),
        linked_task_title: link.as_ref().map(|task| task.title.clone()).unwrap_or_default(),
        linked_task_project_id: link
            .as_ref()
            .map(|task| task.project_id.clone())
            .unwrap_or_default(),
        result_type: proposal.result_type,
        result_id: proposal.result_id,
        result_summary: proposal.result_summary,
        failure_reason: proposal.failure_reason,
        applied_at: proposal.applied_at,
        read_at: now,
    })
}

/// Claim a MEETING proposal for one apply attempt: `pending -> approved`.
///
/// The owner/token/lease are trusted execution context, never model arguments.
/// A lost race returns `false`; the caller re-reads and reports the actual row.
#[tauri::command]
pub fn atlas_meeting_proposal_claim(
    id: String,
    owner: String,
    token: String,
    lease_until: i64,
) -> Result<bool, String> {
    let id = id.trim().to_string();
    let owner = owner.trim().to_string();
    let token = token.trim().to_string();
    if id.is_empty() || owner.is_empty() || token.is_empty() {
        return Err("a meeting claim requires a proposal, an owner and a token".to_string());
    }
    let now = chrono::Utc::now().timestamp_millis();
    if lease_until <= now {
        return Err("the meeting claim lease is already expired".to_string());
    }
    database::with_transaction(|conn| {
        database::b3_storage_readiness(conn)?;
        let rows = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET status = 'approved', approved_at = ?1,
                        claim_owner = ?2, claim_token = ?3, claim_lease_until = ?4
                  WHERE id = ?5 AND status = 'pending' AND source_kind = 'meeting'
                    AND source_item_token <> ''",
                rusqlite::params![now, owner, token, lease_until, id],
            )
            .map_err(|e| format!("could not claim the meeting proposal: {}", e))?;
        Ok(rows == 1)
    })
}

/// Mark dispatch immediately before the executor is called. The CAS requires
/// the owning token, an un-dispatched row and a live lease. Zero rows means the
/// caller must re-read and MUST NOT execute.
#[tauri::command]
pub fn atlas_meeting_proposal_dispatch(
    id: String,
    token: String,
    lease_until: i64,
) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp_millis();
    if id.trim().is_empty() || token.trim().is_empty() || lease_until <= now {
        return Ok(false);
    }
    database::with_transaction(|conn| {
        database::b3_storage_readiness(conn)?;
        let rows = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET dispatch_started_at = ?1, claim_lease_until = ?2
                  WHERE id = ?3 AND status = 'approved' AND claim_token = ?4
                    AND dispatch_started_at IS NULL AND source_kind = 'meeting'
                    AND claim_lease_until IS NOT NULL AND claim_lease_until >= ?1",
                rusqlite::params![now, lease_until, id.trim(), token.trim()],
            )
            .map_err(|e| format!("could not mark dispatch: {}", e))?;
        Ok(rows == 1)
    })
}

/// Expire a meeting proposal with an expected status and the claim token.
///
/// Terminal-state integrity (M3): expiry is permitted ONLY from `pending` or
/// `approved`. `pending` is the pre-claim expiry and takes no token; `approved`
/// is the post-claim expiry and requires the matching owning token. A terminal
/// row (`applied`, `denied`, `failed`, `expired`) can NEVER be expired, even by
/// a caller holding a token that was previously valid for it.
#[tauri::command]
pub fn atlas_meeting_proposal_expire(
    id: String,
    expected_status: String,
    claim_token: String,
    reason: String,
) -> Result<bool, String> {
    let expected = expected_status.trim().to_string();
    let token = claim_token.trim().to_string();
    match expected.as_str() {
        "pending" => {
            if !token.is_empty() {
                return Err(
                    "a pending meeting-proposal expiry does not take a claim token".to_string(),
                );
            }
        }
        "approved" => {
            if token.is_empty() {
                return Err(
                    "an approved meeting-proposal expiry requires its owning claim token"
                        .to_string(),
                );
            }
        }
        "applied" | "denied" | "failed" | "expired" => {
            return Err(format!(
                "a meeting proposal that is {} cannot be expired",
                expected
            ));
        }
        _ => {
            return Err(
                "an expected meeting-proposal status of pending or approved is required"
                    .to_string(),
            );
        }
    }
    let now = chrono::Utc::now().timestamp_millis();
    database::with_transaction(|conn| {
        database::b3_storage_readiness(conn)?;
        // Status-checked CAS. `pending` has no token predicate (there is no
        // claim yet); `approved` is bound to the owning token.
        let rows = (if expected == "pending" {
            conn.execute(
                "UPDATE atlas_action_proposals
                    SET status = 'expired', failed_at = ?1, failure_reason = ?2
                  WHERE id = ?3 AND status = 'pending'
                    AND source_kind = 'meeting'",
                rusqlite::params![now, reason, id.trim()],
            )
        } else {
            conn.execute(
                "UPDATE atlas_action_proposals
                    SET status = 'expired', failed_at = ?1, failure_reason = ?2
                  WHERE id = ?3 AND status = 'approved' AND claim_token = ?4
                    AND source_kind = 'meeting'",
                rusqlite::params![now, reason, id.trim(), token],
            )
        })
        .map_err(|e| format!("could not expire the meeting proposal: {}", e))?;
        Ok(rows == 1)
    })
}

/// Mark a meeting proposal `failed` after a PROVEN no-write. `result_type` is
/// `existing` for a duplicate refusal, otherwise empty. The claim token is part
/// of the CAS, so another attempt's row is never overwritten.
#[tauri::command]
pub fn atlas_meeting_proposal_fail(
    id: String,
    claim_token: String,
    reason: String,
    result_type: String,
    result_id: String,
    result_summary: String,
) -> Result<bool, String> {
    let now = chrono::Utc::now().timestamp_millis();
    database::with_transaction(|conn| {
        database::b3_storage_readiness(conn)?;
        let rows = conn
            .execute(
                "UPDATE atlas_action_proposals
                    SET status = 'failed', failed_at = ?1, failure_reason = ?2,
                        result_type = ?3, result_id = ?4, result_summary = ?5
                  WHERE id = ?6 AND status = 'approved' AND claim_token = ?7
                    AND source_kind = 'meeting'",
                rusqlite::params![
                    now,
                    reason,
                    result_type,
                    result_id,
                    result_summary,
                    id.trim(),
                    claim_token.trim()
                ],
            )
            .map_err(|e| format!("could not mark the meeting proposal failed: {}", e))?;
        Ok(rows == 1)
    })
}

/// The authoritative outcome read. Call this after ANY execution (success,
/// error, throw or lost IPC) before classifying. A read failure is UNKNOWN to
/// the caller; it never proves the task was not written.
#[tauri::command]
pub fn atlas_meeting_proposal_outcome(id: String) -> Result<MeetingProposalOutcome, String> {
    if id.trim().is_empty() {
        return Err("a proposal id is required".to_string());
    }
    let now = chrono::Utc::now().timestamp_millis();
    database::with_transaction(|conn| meeting_proposal_outcome_in(conn, id.trim(), now))
}

/// Bounded recovery over the `approved` rows for one meeting.
///
/// It NEVER executes `create_task`. A link is reconciled to `applied`; a live
/// claim (or this window's in-memory attempt) is skipped; an expired claim with
/// no link is failed with a CAS bound to the OBSERVED owner/token and an expired
/// lease (M-2), so a renewal cannot be raced. `unknown` is the state the caller
/// must re-read, never a failure.
#[tauri::command]
pub fn atlas_meeting_proposal_recover(
    meeting_id: String,
    owner: String,
    active_claim_tokens: Vec<String>,
    cursor: Option<String>,
) -> Result<MeetingProposalRecoveryResult, String> {
    if meeting_id.trim().is_empty() {
        return Err("meetingId is required".to_string());
    }
    let meeting_id = meeting_id.trim().to_string();
    let owner = owner.trim().to_string();
    let active: HashSet<String> = active_claim_tokens
        .into_iter()
        .map(|token| token.trim().to_string())
        .filter(|token| !token.is_empty())
        .collect();
    let (cursor_at, cursor_id) = match cursor.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        None => (None, String::new()),
        Some(raw) => {
            let (at, id) = raw
                .split_once(':')
                .ok_or_else(|| "the recovery cursor is invalid".to_string())?;
            let at = at
                .parse::<i64>()
                .map_err(|_| "the recovery cursor is invalid".to_string())?;
            (Some(at), id.to_string())
        }
    };
    let now = chrono::Utc::now().timestamp_millis();

    database::with_transaction(|conn| {
        database::b3_storage_readiness(conn)?;
        let mut stmt = conn
            .prepare(
                "SELECT id, created_at, claim_owner, claim_token, claim_lease_until,
                        dispatch_started_at
                   FROM atlas_action_proposals
                  WHERE source_kind = 'meeting' AND source_meeting_id = ?1
                    AND status = 'approved'
                    AND (?2 IS NULL OR created_at > ?2 OR (created_at = ?2 AND id > ?3))
                  ORDER BY created_at ASC, id ASC
                  LIMIT 201",
            )
            .map_err(|e| format!("could not read approved meeting proposals: {}", e))?;
        let rows = stmt
            .query_map(
                rusqlite::params![meeting_id, cursor_at, cursor_id],
                |row| {
                    Ok((
                        row.get::<_, String>("id")?,
                        row.get::<_, i64>("created_at")?,
                        row.get::<_, Option<String>>("claim_owner")
                            .unwrap_or(None)
                            .unwrap_or_default(),
                        row.get::<_, Option<String>>("claim_token")
                            .unwrap_or(None)
                            .unwrap_or_default(),
                        row.get::<_, Option<i64>>("claim_lease_until").unwrap_or(None),
                        row.get::<_, Option<i64>>("dispatch_started_at").unwrap_or(None),
                    ))
                },
            )
            .map_err(|e| format!("could not read approved meeting proposals: {}", e))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("could not read approved meeting proposals: {}", e))?;

        let truncated = rows.len() > 200;
        let rows = rows.into_iter().take(200).collect::<Vec<_>>();
        let mut out = Vec::with_capacity(rows.len());
        let mut reconciled = 0i64;
        let mut failed = 0i64;
        let mut skipped = 0i64;
        let mut last_cursor: Option<String> = None;

        for (id, created_at, row_owner, row_token, lease, dispatch_started_at) in rows {
            last_cursor = Some(format!("{}:{}", created_at, id));
            let link = linked_task_for(conn, &id)?;
            if let Some(task) = link.as_ref() {
                receipt_applied_from_link_in(conn, &id, &task.id, &task.title, now)?;
                reconciled += 1;
                out.push(MeetingProposalRecoveryRow {
                    proposal_id: id,
                    action: "reconciled_applied".to_string(),
                    status: "applied".to_string(),
                    reason: "the immutable task link proves this was applied".to_string(),
                    linked_task_id: task.id.clone(),
                });
                continue;
            }

            let live = lease.map(|until| until >= now).unwrap_or(false);
            if live || (row_owner == owner && active.contains(&row_token)) {
                skipped += 1;
                out.push(MeetingProposalRecoveryRow {
                    proposal_id: id,
                    action: "skipped_live_claim".to_string(),
                    status: "approved".to_string(),
                    reason: if live {
                        "a live claim owns this proposal".to_string()
                    } else {
                        "this window is still applying this proposal".to_string()
                    },
                    linked_task_id: String::new(),
                });
                continue;
            }

            // M-2: bind the recovery CAS to the OBSERVED owner/token AND an
            // already-expired lease, so a renewal between the read and the CAS
            // cannot be overwritten.
            //
            // M4 — the reason is derived from the PERSISTED dispatch marker. A
            // row that never dispatched cannot have created a task; a row that
            // did dispatch has no link, which is a different fact and must not
            // be reported as a pre-dispatch expiry.
            let reason = if dispatch_started_at.is_some() {
                "the claim expired after dispatch, with no committed task link"
            } else {
                "the claim expired before dispatch; no task exists"
            };
            let updated = conn
                .execute(
                    "UPDATE atlas_action_proposals
                        SET status = 'failed', failed_at = ?1, result_type = '',
                            failure_reason = ?5
                      WHERE id = ?2 AND status = 'approved' AND source_kind = 'meeting'
                        AND claim_owner = ?3 AND claim_token = ?4
                        AND (claim_lease_until IS NULL OR claim_lease_until < ?1)",
                    rusqlite::params![now, id, row_owner, row_token, reason],
                )
                .map_err(|e| format!("could not recover the expired claim: {}", e))?;
            if updated == 1 {
                failed += 1;
                out.push(MeetingProposalRecoveryRow {
                    proposal_id: id,
                    action: "failed_expired_claim".to_string(),
                    status: "failed".to_string(),
                    reason: reason.to_string(),
                    linked_task_id: String::new(),
                });
            } else {
                skipped += 1;
                out.push(MeetingProposalRecoveryRow {
                    proposal_id: id,
                    action: "skipped_unknown".to_string(),
                    status: "approved".to_string(),
                    reason: "the row changed during recovery; re-read it".to_string(),
                    linked_task_id: String::new(),
                });
            }
        }

        let examined = out.len() as i64;
        Ok(MeetingProposalRecoveryResult {
            meeting_id,
            examined,
            reconciled_applied: reconciled,
            failed,
            skipped,
            truncated,
            next_cursor: if truncated { last_cursor } else { None },
            rows: out,
            read_at: now,
        })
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

    fn reconcile(meeting_id: &str) -> Result<MeetingProposalReconcileResult, String> {
        atlas_meeting_proposal_reconcile(meeting_id.to_string(), None, None)
    }

    fn reconcile_one(
        meeting_id: &str,
        proposal_id: &str,
    ) -> Result<MeetingProposalReconcileResult, String> {
        atlas_meeting_proposal_reconcile(
            meeting_id.to_string(),
            Some(proposal_id.to_string()),
            None,
        )
    }

    fn reconcile_page(
        meeting_id: &str,
        cursor: &str,
    ) -> Result<MeetingProposalReconcileResult, String> {
        atlas_meeting_proposal_reconcile(
            meeting_id.to_string(),
            None,
            Some(cursor.to_string()),
        )
    }

    fn stored_row(id: &str) -> AtlasActionProposal {
        let guard = database::get_connection();
        read_proposal(guard.as_ref().unwrap(), id)
            .unwrap()
            .expect("the proposal row exists")
    }

    fn delete_meeting(meeting_id: &str) {
        database::execute("DELETE FROM meeting_minutes WHERE id = ?1", &[&meeting_id]).unwrap();
    }

    fn set_meeting_project(meeting_id: &str, project_id: &str) {
        database::execute(
            "UPDATE meeting_minutes SET project_id = ?1 WHERE id = ?2",
            &[&project_id, &meeting_id],
        )
        .unwrap();
    }

    fn set_meeting_items(meeting_id: &str, date: &str, items: serde_json::Value) {
        database::execute(
            "UPDATE meeting_minutes SET meeting_date = ?1, data = ?2 WHERE id = ?3",
            &[
                &date,
                &serde_json::to_string(&json!({ "date": date, "items": items })).unwrap(),
                &meeting_id,
            ],
        )
        .unwrap();
    }

    fn set_field(meeting_id: &str, field: &str, value: &str) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let data: String = conn
            .query_row(
                "SELECT data FROM meeting_minutes WHERE id = ?1",
                [meeting_id],
                |row| row.get(0),
            )
            .unwrap();
        let mut blob: serde_json::Value = serde_json::from_str(&data).unwrap();
        if let Some(item) = blob
            .get_mut("items")
            .and_then(|v| v.as_array_mut())
            .and_then(|items| items.get_mut(0))
        {
            item[field] = json!(value);
        }
        conn.execute(
            "UPDATE meeting_minutes SET data = ?1 WHERE id = ?2",
            rusqlite::params![serde_json::to_string(&blob).unwrap(), meeting_id],
        )
        .unwrap();
    }

    fn insert_pending_meeting_row(
        id: &str,
        meeting_id: &str,
        project_id: &str,
        token: &str,
        item_text_hash: &str,
        quote: &str,
        offset: i64,
        title: &str,
        created_at: i64,
    ) {
        let anchor = b3_contract::content_anchor(
            meeting_id,
            item_text_hash,
            offset,
            "create_task",
            "create",
        );
        let supersede = b3_contract::supersede_key(&anchor, token);
        let value = b3_contract::value_key(title);
        let dedupe = b3_contract::dedupe_key(&supersede, &value, "");
        let tool_args = serde_json::to_string(&json!({
            "title": title,
            "projectId": project_id
        }))
        .unwrap();
        let guard = database::get_connection();
        guard
            .as_ref()
            .unwrap()
            .execute(
                "INSERT INTO atlas_action_proposals (
                    id, project_id, source_kind, commitment_id, action_type, tool_name,
                    tool_args, status, dedupe_key, created_at, source_meeting_id,
                    source_item_key, source_item_ref, source_item_token,
                    source_item_text_hash, source_quote, source_quote_offset,
                    source_meeting_date, source_extraction_engine, source_extraction_version,
                    value_key, supersede_key, occurrence_id, certainty, field_evidence
                 ) VALUES (
                    ?1, ?2, 'meeting', '', 'create_task', 'create_task',
                    ?3, 'pending', ?4, ?5, ?6,
                    ?7, ?7, ?7,
                    ?8, ?9, ?10,
                    '', 'cloud', 'b3.v1',
                    ?11, ?12, '', 'confirmed', '{}'
                 )",
                rusqlite::params![
                    id,
                    project_id,
                    tool_args,
                    dedupe,
                    created_at,
                    meeting_id,
                    token,
                    item_text_hash,
                    quote,
                    offset,
                    value,
                    supersede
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
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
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

        // The generic apply-gate transitions are refused for a meeting row. The
        // generic expire is a no-op even on a pending row: meeting expiry is
        // claim-token-bound.
        assert!(crate::commands::atlas_proposal_claim(id.clone()).is_err());
        assert!(crate::commands::atlas_proposal_mark_applied(id.clone()).is_err());
        assert!(crate::commands::atlas_proposal_mark_failed(id.clone(), "x".into()).is_err());
        assert!(!crate::commands::atlas_proposal_expire(id.clone(), "generic".into()).unwrap());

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

    // ── P-12: load-time source reconciliation ──────────────────────────────

    #[test]
    fn p12_a_missing_meeting_expires_its_pending_proposal() {
        init_test_db("p12_missing_meeting");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        delete_meeting("m1");

        let result = reconcile("m1").unwrap();
        assert_eq!(result.expired, 1);
        assert_eq!(result.rows[0].proposal_id, id);
        assert_eq!(result.rows[0].outcome, "expired");
        assert_eq!(result.rows[0].reason, EXPIRY_MEETING_MISSING);
        let (status, reason) = stored_status_and_reason(&id);
        assert_eq!(status, "expired");
        assert_eq!(reason, EXPIRY_MEETING_MISSING);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1, "history is kept");
        assert_eq!(
            row_count("SELECT COUNT(*) FROM tasks"),
            0,
            "reconciliation writes no canonical row"
        );
    }

    #[test]
    fn p12_a_meeting_moved_to_another_project_expires_its_pending_proposal() {
        init_test_db("p12_moved");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        set_meeting_project("m1", "p2");

        let result = reconcile("m1").unwrap();
        assert_eq!(result.expired, 1);
        assert_eq!(result.rows[0].reason, EXPIRY_PROJECT_MOVED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");
        assert_eq!(stored_status_and_reason(&id).1, EXPIRY_PROJECT_MOVED);
    }

    #[test]
    fn p12_frozen_closed_unknown_or_finished_projects_expire_pending_proposals() {
        for (name, lifecycle, status, expected) in [
            ("frozen", Some("frozen"), "active", EXPIRY_PROJECT_FROZEN),
            ("closed", Some("closed"), "active", EXPIRY_PROJECT_CLOSED),
            ("unknown", Some("froze"), "active", EXPIRY_PROJECT_UNKNOWN),
            ("finished", Some("active"), "completed", EXPIRY_PROJECT_FINISHED),
            ("archived", Some("active"), "archived", EXPIRY_PROJECT_FINISHED),
            ("cancelled", Some("active"), "cancelled", EXPIRY_PROJECT_FINISHED),
        ] {
            init_test_db(&format!("p12_lifecycle_{}", name));
            meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
            let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
            let id = created.proposal.unwrap().id;
            set_project_state("p1", lifecycle, status);

            let result = reconcile("m1").unwrap();
            assert_eq!(result.expired, 1, "{} must expire", name);
            assert_eq!(result.rows[0].reason, expected, "{} reason", name);
            assert_eq!(stored_status_and_reason(&id).0, "expired");
            assert_eq!(stored_status_and_reason(&id).1, expected);
        }
    }

    #[test]
    fn p12_a_deleted_replaced_or_ambiguous_saved_item_expires() {
        // Deleted: the saved item is gone from the blob.
        init_test_db("p12_item_deleted");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-2", "2.1", "Málning", "mála veggi")
            ]),
        );
        let deleted = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let deleted_id = deleted.proposal.unwrap().id;
        set_meeting_items(
            "m1",
            "2026-03-12",
            json!([item("i-2", "2.1", "Málning", "mála veggi")]),
        );
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ITEM_MISSING);
        assert_eq!(stored_status_and_reason(&deleted_id).0, "expired");

        // Replaced: the item at that identity no longer exists.
        init_test_db("p12_item_replaced");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let replaced = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let replaced_id = replaced.proposal.unwrap().id;
        set_meeting_items(
            "m1",
            "2026-03-12",
            json!([item("i-9", "1.1", "Steypa", "í kjallara")]),
        );
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ITEM_MISSING);
        assert_eq!(stored_status_and_reason(&replaced_id).0, "expired");

        // Ambiguous: two live items carry the saved id.
        init_test_db("p12_item_ambiguous");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let ambiguous = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let ambiguous_id = ambiguous.proposal.unwrap().id;
        set_meeting_items(
            "m1",
            "2026-03-12",
            json!([
                item("i-1", "1.1", "Steypa", "í kjallara"),
                item("i-1", "2.1", "Málning", "mála veggi")
            ]),
        );
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ITEM_AMBIGUOUS);
        assert_eq!(stored_status_and_reason(&ambiguous_id).0, "expired");
    }

    #[test]
    fn p12_changed_text_quote_or_scalar_offset_expires() {
        // Text changed: the canonical hash no longer matches.
        init_test_db("p12_text_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        edit_item_text("m1", item("i-1", "1.1", "Steypa í kjallara", "og múrbinding"));
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ITEM_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // Quote no longer present (hash still matches the stored text).
        init_test_db("p12_quote_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        database::execute(
            "UPDATE atlas_action_proposals SET source_quote = 'ekki til staðar' WHERE id = ?1",
            &[&id],
        )
        .unwrap();
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_QUOTE_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // Scalar offset changed while the quote still resolves elsewhere.
        init_test_db("p12_offset_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        database::execute(
            "UPDATE atlas_action_proposals SET source_quote_offset = 3 WHERE id = ?1",
            &[&id],
        )
        .unwrap();
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_QUOTE_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // A forged hash is refused even though the quote is present.
        init_test_db("p12_hash_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        database::execute(
            "UPDATE atlas_action_proposals SET source_item_text_hash = ?1 WHERE id = ?2",
            &[&"0".repeat(64), &id],
        )
        .unwrap();
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ITEM_CHANGED);
    }

    fn proposal_with_fields(meeting_id: &str, tool_args: serde_json::Value, evidence: serde_json::Value) -> String {
        let mut input = base(meeting_id, "id:i-1", "steypa", 0, "Steypa");
        input["toolArgs"] = tool_args;
        input["fieldEvidence"] = evidence;
        upsert(input).unwrap().proposal.unwrap().id
    }

    #[test]
    fn p12_only_supplied_assignee_and_due_date_are_revalidated() {
        // Both supplied: a changed actionBy expires the assignee evidence.
        init_test_db("p12_assignee_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let id = proposal_with_fields(
            "m1",
            json!({ "title": "Steypa", "assignee": "Jón Jónsson", "dueDate": "2026-03-20" }),
            json!({
                "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 },
                "dueDate": { "source": "dateRequired", "quote": "2026-03-20", "offset": 0, "basis": "absolute" }
            }),
        );
        set_field("m1", "actionBy", "Anna Jónsdóttir");
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_ASSIGNEE_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // Both supplied: a changed dateRequired expires the due-date evidence.
        init_test_db("p12_duedate_changed");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let id = proposal_with_fields(
            "m1",
            json!({ "title": "Steypa", "assignee": "Jón Jónsson", "dueDate": "2026-03-20" }),
            json!({
                "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 },
                "dueDate": { "source": "dateRequired", "quote": "2026-03-20", "offset": 0, "basis": "absolute" }
            }),
        );
        set_field("m1", "dateRequired", "2026-04-01");
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_DUE_DATE_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // Neither supplied: changing BOTH unused source fields changes nothing.
        init_test_db("p12_unused_fields");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        set_field("m1", "actionBy", "Anna Jónsdóttir");
        set_field("m1", "dateRequired", "2026-04-01");
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].outcome, "pending");
        assert_eq!(stored_status_and_reason(&id).0, "pending");

        // Assignee supplied, dateRequired unused: a changed dateRequired is irrelevant.
        init_test_db("p12_unused_due");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let id = proposal_with_fields(
            "m1",
            json!({ "title": "Steypa", "assignee": "Jón Jónsson" }),
            json!({ "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 } }),
        );
        set_field("m1", "dateRequired", "2026-04-01");
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].outcome, "pending");
        assert_eq!(stored_status_and_reason(&id).0, "pending");

        // Due date supplied, actionBy unused: a changed actionBy is irrelevant.
        init_test_db("p12_unused_assignee");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let id = proposal_with_fields(
            "m1",
            json!({ "title": "Steypa", "dueDate": "2026-03-20" }),
            json!({ "dueDate": { "source": "dateRequired", "quote": "2026-03-20", "offset": 0, "basis": "absolute" } }),
        );
        set_field("m1", "actionBy", "Anna Jónsdóttir");
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].outcome, "pending");
        assert_eq!(stored_status_and_reason(&id).0, "pending");
    }

    fn relative_due_input(meeting_id: &str) -> serde_json::Value {
        let mut input = base(meeting_id, "id:i-1", "steypa fyrir", 7, "Steypa");
        input["toolArgs"] = json!({ "title": "Steypa", "dueDate": "2026-03-20" });
        input["fieldEvidence"] = json!({
            "dueDate": { "source": "dateRequired", "quote": "næsta föstudag", "offset": 0, "basis": "meeting_date" }
        });
        input["meetingDate"] = json!("2026-03-12");
        input
    }

    fn relative_due_meeting(meeting_id: &str, day: &str) {
        meeting(
            meeting_id,
            "p1",
            day,
            json!([{
                "id": "i-1",
                "itemNo": "1.1",
                "topic": "Steypa",
                "content": "steypa fyrir næsta föstudag",
                "actionBy": "",
                "dateRequired": "næsta föstudag"
            }]),
        );
    }

    #[test]
    fn p12_a_consumed_meeting_date_basis_must_still_match() {
        // The meeting date moves: the relative due date is no longer justified.
        init_test_db("p12_date_moved");
        relative_due_meeting("m1", "2026-03-12");
        let id = upsert(relative_due_input("m1")).unwrap().proposal.unwrap().id;
        set_meeting_items(
            "m1",
            "2026-03-19",
            json!([{
                "id": "i-1", "itemNo": "1.1", "topic": "Steypa",
                "content": "steypa fyrir næsta föstudag",
                "actionBy": "", "dateRequired": "næsta föstudag"
            }]),
        );
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_DATE_BASIS_CHANGED);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // The meeting date disappears: a consumed basis cannot be verified.
        init_test_db("p12_date_missing");
        relative_due_meeting("m1", "2026-03-12");
        let id = upsert(relative_due_input("m1")).unwrap().proposal.unwrap().id;
        database::execute(
            "UPDATE meeting_minutes SET meeting_date = '', data = ?1 WHERE id = 'm1'",
            &[&serde_json::to_string(&json!({
                "items": [{
                    "id": "i-1", "itemNo": "1.1", "topic": "Steypa",
                    "content": "steypa fyrir næsta föstudag",
                    "actionBy": "", "dateRequired": "næsta föstudag"
                }]
            }))
            .unwrap()],
        )
        .unwrap();
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].reason, EXPIRY_MEETING_DATE_MISSING);
        assert_eq!(stored_status_and_reason(&id).0, "expired");

        // An absolute date is independent of the meeting day.
        init_test_db("p12_date_absolute");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let id = proposal_with_fields(
            "m1",
            json!({ "title": "Steypa", "dueDate": "2026-03-20" }),
            json!({ "dueDate": { "source": "dateRequired", "quote": "2026-03-20", "offset": 0, "basis": "absolute" } }),
        );
        set_meeting_items("m1", "2026-03-19", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let result = reconcile("m1").unwrap();
        assert_eq!(result.rows[0].outcome, "pending");
        assert_eq!(stored_status_and_reason(&id).0, "pending");
    }

    #[test]
    fn p12_the_one_permitted_no_to_id_completion_recomputes_its_keys() {
        init_test_db("p12_promotion");
        meeting("m1", "p1", "2026-03-12", json!([item("", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "no:1.1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;
        assert_eq!(stored_row(&id).source_item_token, "no:1.1");

        set_meeting_items("m1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        database::execute(
            "UPDATE meeting_minutes SET updated_at = 99 WHERE id = 'm1'",
            &[],
        )
        .unwrap();

        let result = reconcile_one("m1", &id).unwrap();
        assert_eq!(result.rows[0].outcome, "promoted");
        let row = stored_row(&id);
        assert_eq!(row.status, "pending");
        assert_eq!(row.source_item_token, "id:i-1");
        assert_eq!(row.source_item_key, "id:i-1");
        assert_eq!(row.source_meeting_updated_at, Some(99));

        let raw = RawItem {
            id: "i-1".to_string(),
            item_no: "1.1".to_string(),
            topic: "Steypa".to_string(),
            content: "í kjallara".to_string(),
            ..Default::default()
        };
        let hash = b3_contract::meeting_item_text_hash(&raw);
        let anchor = b3_contract::content_anchor("m1", &hash, 0, "create_task", "create");
        let supersede = b3_contract::supersede_key(&anchor, "id:i-1");
        let value = b3_contract::value_key("Steypa");
        let dedupe = b3_contract::dedupe_key(&supersede, &value, "");
        assert_eq!(row.supersede_key, supersede, "keys are recomputed, not copied");
        assert_eq!(row.dedupe_key, dedupe);

        // Idempotent: the completed identity now matches, so the row is kept.
        let again = reconcile_one("m1", &id).unwrap();
        assert_eq!(again.rows[0].outcome, "pending");
        assert_eq!(stored_row(&id).supersede_key, supersede);
    }

    #[test]
    fn p12_a_promotion_collision_expires_the_older_row_and_keeps_the_held_identity() {
        init_test_db("p12_promotion_collision");
        meeting("m1", "p1", "2026-03-12", json!([item("", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "no:1.1", "steypa", 0, "Steypa")).unwrap();
        let no_id = created.proposal.unwrap().id;

        set_meeting_items("m1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let raw = RawItem {
            id: "i-1".to_string(),
            item_no: "1.1".to_string(),
            topic: "Steypa".to_string(),
            content: "í kjallara".to_string(),
            ..Default::default()
        };
        let hash = b3_contract::meeting_item_text_hash(&raw);
        insert_pending_meeting_row(
            "prop_conflict",
            "m1",
            "p1",
            "id:i-1",
            &hash,
            "steypa",
            0,
            "Steypa",
            2,
        );

        let result = reconcile_one("m1", &no_id).unwrap();
        assert_eq!(result.rows[0].outcome, "expired");
        assert_eq!(result.rows[0].reason, EXPIRY_PROMOTION_COLLISION);
        assert_eq!(stored_status_and_reason(&no_id).0, "expired");
        assert_eq!(
            stored_status_and_reason("prop_conflict").0,
            "pending",
            "the row that already holds the completed identity is untouched"
        );
    }

    #[test]
    fn p12_reconciliation_never_mutates_a_non_pending_row() {
        for status in ["approved", "applied", "denied", "failed", "expired"] {
            init_test_db(&format!("p12_pending_only_{}", status));
            meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
            let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
            let id = created.proposal.unwrap().id;
            database::execute(
                "UPDATE atlas_action_proposals SET status = ?1, failure_reason = 'decided' WHERE id = ?2",
                &[&status, &id],
            )
            .unwrap();

            let targeted = reconcile_one("m1", &id).unwrap();
            assert_eq!(targeted.rows[0].outcome, "skipped", "{}", status);
            let row = stored_row(&id);
            assert_eq!(row.status, status);
            assert_eq!(row.failure_reason, "decided");

            // A bulk run over a deleted meeting sees no pending row at all.
            delete_meeting("m1");
            let bulk = reconcile("m1").unwrap();
            assert_eq!(bulk.examined, 0, "{} is not pending", status);
            assert_eq!(stored_status_and_reason(&id).0, status);
            assert_eq!(stored_status_and_reason(&id).1, "decided");
        }
    }

    #[test]
    fn p12_a_failure_rolls_the_whole_batch_back() {
        init_test_db("p12_rollback");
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
        let second = upsert(base("m1", "id:i-2", "málning", 0, "Málning")).unwrap();
        let first_id = first.proposal.unwrap().id;
        let second_id = second.proposal.unwrap().id;
        // Deterministic order: `prop_a` is examined before `prop_b`.
        database::execute(
            "UPDATE atlas_action_proposals SET id = 'prop_a' WHERE id = ?1",
            &[&first_id],
        )
        .unwrap();
        database::execute(
            "UPDATE atlas_action_proposals SET id = 'prop_b' WHERE id = ?1",
            &[&second_id],
        )
        .unwrap();
        // Both source items are gone, so both rows would expire.
        set_meeting_items("m1", "2026-03-12", json!([]));
        database::execute(
            "CREATE TRIGGER b3_test_refuse_reconcile
               BEFORE UPDATE ON atlas_action_proposals
               WHEN OLD.id = 'prop_b' AND NEW.status = 'expired'
             BEGIN SELECT RAISE(ABORT, 'injected reconcile failure'); END",
            &[],
        )
        .unwrap();

        let err = reconcile("m1").unwrap_err();
        assert!(err.contains("injected reconcile failure"), "{}", err);
        assert_eq!(stored_status_and_reason("prop_a").0, "pending", "the first expiry rolled back");
        assert_eq!(stored_status_and_reason("prop_b").0, "pending");
    }

    #[test]
    fn p12_reconciliation_is_idempotent() {
        init_test_db("p12_idempotent");
        meeting("m1", "p1", "2026-03-12", json!([item("i-1", "1.1", "Steypa", "í kjallara")]));
        let created = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa")).unwrap();
        let id = created.proposal.unwrap().id;

        let first = reconcile("m1").unwrap();
        assert_eq!(first.pending, 1);
        let second = reconcile("m1").unwrap();
        assert_eq!(second.pending, 1);
        assert_eq!(second.expired, 0);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);

        edit_item_text("m1", item("i-1", "1.1", "Steypa í kjallara", "og múrbinding"));
        let expired = reconcile("m1").unwrap();
        assert_eq!(expired.expired, 1);
        let after = reconcile("m1").unwrap();
        assert_eq!(after.examined, 0, "an expired row is no longer pending");
        assert_eq!(after.expired, 0);
        let targeted = reconcile_one("m1", &id).unwrap();
        assert_eq!(targeted.rows[0].outcome, "skipped");
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 1);
    }

    #[test]
    fn p12_a_large_meeting_progresses_across_bounded_pages() {
        init_test_db("p12_large");
        let count = MAX_RECONCILE_BATCH + 5;
        let items: Vec<serde_json::Value> = (0..count)
            .map(|index| {
                json!({
                    "id": format!("i-{:04}", index),
                    "itemNo": format!("{}", index + 1),
                    "topic": format!("Efni {}", index),
                    "content": format!("texti {}", index),
                    "actionBy": "",
                    "dateRequired": ""
                })
            })
            .collect();
        meeting("m1", "p1", "2026-03-12", json!(items));

        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        for index in 0..count {
            let id = format!("prop_{:04}", index);
            let token = format!("id:i-{:04}", index);
            let topic = format!("Efni {}", index);
            let content = format!("texti {}", index);
            let raw = RawItem {
                id: format!("i-{:04}", index),
                item_no: format!("{}", index + 1),
                topic: topic.clone(),
                content: content.clone(),
                ..Default::default()
            };
            let hash = b3_contract::meeting_item_text_hash(&raw);
            let quote = format!("efni {}", index);
            let anchor = b3_contract::content_anchor("m1", &hash, 0, "create_task", "create");
            let supersede = b3_contract::supersede_key(&anchor, &token);
            let value = b3_contract::value_key(&format!("Task {}", index));
            let dedupe = b3_contract::dedupe_key(&supersede, &value, "");
            let tool_args = serde_json::to_string(&json!({
                "title": format!("Task {}", index),
                "projectId": "p1"
            }))
            .unwrap();
            conn.execute(
                "INSERT INTO atlas_action_proposals (
                    id, project_id, source_kind, commitment_id, action_type, tool_name,
                    tool_args, status, dedupe_key, created_at, source_meeting_id,
                    source_item_key, source_item_ref, source_item_token,
                    source_item_text_hash, source_quote, source_quote_offset,
                    source_meeting_date, source_extraction_engine, source_extraction_version,
                    value_key, supersede_key, occurrence_id, certainty, field_evidence
                 ) VALUES (
                    ?1, 'p1', 'meeting', '', 'create_task', 'create_task',
                    ?2, 'pending', ?3, ?4, 'm1',
                    ?5, ?5, ?5,
                    ?6, ?7, 0,
                    '', 'cloud', 'b3.v1',
                    ?8, ?9, '', 'confirmed', '{}'
                 )",
                rusqlite::params![id, tool_args, dedupe, index as i64, token, hash, quote, value, supersede],
            )
            .unwrap();
        }
        drop(guard);

        let first = reconcile("m1").unwrap();
        assert_eq!(first.examined, MAX_RECONCILE_BATCH as i64);
        assert_eq!(first.pending, MAX_RECONCILE_BATCH as i64);
        assert!(first.truncated, "a bounded page never claims the whole meeting");
        let cursor = first.next_cursor.clone().expect("a continuation cursor");

        let second = reconcile_page("m1", &cursor).unwrap();
        assert_eq!(second.examined, 5);
        assert!(!second.truncated);
        assert!(second.next_cursor.is_none());

        let first_ids: std::collections::HashSet<&str> =
            first.rows.iter().map(|row| row.proposal_id.as_str()).collect();
        let second_ids: std::collections::HashSet<&str> =
            second.rows.iter().map(|row| row.proposal_id.as_str()).collect();
        assert!(
            first_ids.is_disjoint(&second_ids),
            "the continuation examines NEW rows, never the first page again"
        );
        assert_eq!(first_ids.len() + second_ids.len(), count, "every row was examined once");

        // The same cursor is deterministic: it does not re-examine the first page.
        let repeated = reconcile_page("m1", &cursor).unwrap();
        let repeated_ids: Vec<&str> = repeated
            .rows
            .iter()
            .map(|row| row.proposal_id.as_str())
            .collect();
        let second_order: Vec<&str> = second
            .rows
            .iter()
            .map(|row| row.proposal_id.as_str())
            .collect();
        assert_eq!(repeated_ids, second_order);
    }

    // ── P-9 apply / outcome / recovery ───────────────────────────────────────

    fn now() -> i64 {
        chrono::Utc::now().timestamp_millis()
    }

    fn task_rows(proposal_id: &str) -> i64 {
        row_count(&format!(
            "SELECT COUNT(*) FROM tasks WHERE created_by_proposal_id = '{}'",
            proposal_id.replace('\'', "''")
        ))
    }

    fn claim_for(proposal: &AtlasActionProposal, token: &str, lease_until: i64) -> bool {
        atlas_meeting_proposal_claim(
            proposal.id.clone(),
            "w1:main".to_string(),
            token.to_string(),
            lease_until,
        )
        .expect("claim")
    }

    /// The exact frozen args plus the trusted execution context the app passes.
    fn apply_payload(proposal: &AtlasActionProposal, token: &str) -> serde_json::Value {
        let frozen: serde_json::Value =
            serde_json::from_str(&proposal.tool_args).expect("frozen args");
        let mut payload = frozen.as_object().expect("object").clone();
        payload.insert("proposalId".into(), json!(proposal.id));
        payload.insert("proposalClaimToken".into(), json!(token));
        payload.insert("proposalExpectedLifecycle".into(), json!("active"));
        payload.insert("proposalExpectedProjectStatus".into(), json!("active"));
        payload.insert(
            "proposalExpectedLifecycleChangedAt".into(),
            serde_json::Value::Null,
        );
        payload.insert("proposalAuthorityCanApplyMutation".into(), json!(true));
        serde_json::Value::Object(payload)
    }

    fn prepared_claimed(meeting_id: &str, token: &str) -> AtlasActionProposal {
        let result = upsert(base(meeting_id, "id:i-1", "steypa", 0, "Steypa í kjallara"))
            .expect("upsert");
        let proposal = result.proposal.expect("row");
        assert!(claim_for(&proposal, token, now() + 180_000));
        assert!(
            atlas_meeting_proposal_dispatch(
                proposal.id.clone(),
                token.to_string(),
                now() + 180_000,
            )
            .expect("dispatch"),
            "the test helper dispatches exactly as the apply does"
        );
        stored_row(&proposal.id)
    }

    #[test]
    fn p9_apply_commits_the_task_and_the_receipt_together() {
        init_test_db("p9_apply");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-1");
        let payload = apply_payload(&proposal, "tok-1");

        let task = crate::commands::task_create(payload).expect("the transaction commits");
        assert_eq!(task.title, "Steypa í kjallara");
        assert_eq!(task.project_id, "p1");
        assert_eq!(task_rows(&proposal.id), 1);

        let stored = stored_row(&proposal.id);
        assert_eq!(stored.status, "applied");
        assert_eq!(stored.result_type, "task");
        assert_eq!(stored.result_id, task.id);
        assert_eq!(stored.result_summary, "Steypa í kjallara");
        assert!(stored.applied_at.is_some());

        // Replaying the same command is idempotent: the link is proof.
        let again = apply_payload(&stored, "tok-1");
        let second = crate::commands::task_create(again).expect("already applied");
        assert_eq!(second.id, task.id);
        assert_eq!(task_rows(&proposal.id), 1);
        assert_eq!(stored_row(&proposal.id).status, "applied");
    }

    #[test]
    fn p9_a_freeze_after_the_snapshot_expires_and_writes_nothing() {
        init_test_db("p9_freeze");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-freeze");
        database::execute(
            "UPDATE projects SET lifecycle = 'frozen', lifecycle_changed_at = 222 WHERE id = 'p1'",
            &[],
        )
        .unwrap();

        let error = crate::commands::task_create(apply_payload(&proposal, "tok-freeze"))
            .expect_err("a frozen project must refuse");
        assert!(error.contains("b3_meeting_apply_refused"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0, "zero canonical writes");
        let stored = stored_row(&proposal.id);
        assert_eq!(stored.status, "expired");
        assert!(stored.failure_reason.to_lowercase().contains("frozen"));
    }

    #[test]
    fn p9_a_tampered_project_is_refused_and_rolled_back_leaving_approved() {
        init_test_db("p9_tamper_project");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-tamper");
        let mut payload = apply_payload(&proposal, "tok-tamper");
        payload["projectId"] = json!("p2");

        let error = crate::commands::task_create(payload).expect_err("project mismatch");
        assert!(error.contains("project_mismatch"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(
            stored_row(&proposal.id).status,
            "approved",
            "a rolled-back mismatch never writes a terminal state"
        );
    }

    #[test]
    fn p9_executed_task_fields_must_equal_the_frozen_fields() {
        init_test_db("p9_field_mismatch");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-fields");
        let mut payload = apply_payload(&proposal, "tok-fields");
        payload["title"] = json!("Steypa á þaki");

        let error = crate::commands::task_create(payload).expect_err("field mismatch");
        assert!(error.contains("field_mismatch"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0, "the insert rolled back");
        assert_eq!(stored_row(&proposal.id).status, "approved");
    }

    #[test]
    fn p9_a_changed_meeting_item_expires_inside_the_apply_transaction() {
        init_test_db("p9_source_changed");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-source");
        edit_item_text(
            "m1",
            item("i-1", "1", "Steypa", "í kjallara og á þaki"),
        );

        let error = crate::commands::task_create(apply_payload(&proposal, "tok-source"))
            .expect_err("stale source");
        assert!(error.contains("b3_meeting_apply_refused"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(stored_row(&proposal.id).status, "expired");
    }

    #[test]
    fn p9_a_missing_authority_snapshot_is_refused_with_no_write() {
        init_test_db("p9_missing_snapshot");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-snapshot");
        let mut payload = apply_payload(&proposal, "tok-snapshot");
        payload.as_object_mut().unwrap().remove("proposalExpectedLifecycle");

        let error = crate::commands::task_create(payload).expect_err("no snapshot");
        assert!(error.contains("lifecycle snapshot"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(stored_row(&proposal.id).status, "approved");
    }

    #[test]
    fn p9_no_task_is_written_before_the_dispatch_cas() {
        init_test_db("p9_not_dispatched");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
        let proposal = result.proposal.unwrap();
        assert!(claim_for(&proposal, "tok-undispatched", now() + 180_000));

        let claimed = stored_row(&proposal.id);
        let error = crate::commands::task_create(apply_payload(&claimed, "tok-undispatched"))
            .expect_err("dispatch is required");
        assert!(error.contains("not dispatched"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(stored_row(&proposal.id).status, "approved");

        assert!(
            atlas_meeting_proposal_dispatch(
                proposal.id.clone(),
                "tok-undispatched".to_string(),
                now() + 180_000,
            )
            .unwrap()
        );
        let dispatched = stored_row(&proposal.id);
        crate::commands::task_create(apply_payload(&dispatched, "tok-undispatched")).unwrap();
        assert_eq!(task_rows(&proposal.id), 1);
    }

    #[test]
    fn p9_an_expired_claim_refuses_and_writes_nothing() {
        init_test_db("p9_expired_claim");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-expired");
        database::execute(
            "UPDATE atlas_action_proposals SET claim_lease_until = ?1 WHERE id = ?2",
            &[&(now() - 1_000), &proposal.id],
        )
        .unwrap();

        let error = crate::commands::task_create(apply_payload(&proposal, "tok-expired"))
            .expect_err("expired lease");
        assert!(error.contains("lease expired"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(stored_row(&proposal.id).status, "approved");
    }

    #[test]
    fn p9_a_model_supplied_proposal_id_cannot_select_the_branch() {
        init_test_db("p9_model_proposal");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-model");
        // No claim token: the proposal branch requires trusted context.
        let no_token = json!({
            "projectId": "p1",
            "title": "Steypa",
            "proposalId": proposal.id,
        });
        let error = crate::commands::task_create(no_token).expect_err("no token");
        assert!(error.contains("claim token"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);

        // A guessed token does not own the claim.
        let guessed = json!({
            "projectId": "p1",
            "title": "Steypa",
            "proposalId": proposal.id,
            "proposalClaimToken": "guessed",
            "proposalExpectedLifecycle": "active",
            "proposalExpectedProjectStatus": "active",
            "proposalExpectedLifecycleChangedAt": null,
            "proposalAuthorityCanApplyMutation": true,
        });
        let error = crate::commands::task_create(guessed).expect_err("wrong token");
        assert!(error.contains("claim token"), "{error}");
        assert_eq!(task_rows(&proposal.id), 0);
        assert_eq!(stored_row(&proposal.id).status, "approved");
    }

    #[test]
    fn p9_the_outcome_reconciles_an_existing_link_without_executing() {
        init_test_db("p9_outcome_link");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-outcome");
        let task = crate::commands::task_create(apply_payload(&proposal, "tok-outcome")).unwrap();
        // Simulate a non-atomic/legacy state: the link exists while the row is
        // still approved. The outcome read must reconcile it, never re-execute.
        database::execute(
            "UPDATE atlas_action_proposals SET status = 'approved', applied_at = NULL WHERE id = ?1",
            &[&proposal.id],
        )
        .unwrap();

        let outcome = atlas_meeting_proposal_outcome(proposal.id.clone()).unwrap();
        assert_eq!(outcome.status, "applied");
        assert_eq!(outcome.linked_task_id, task.id);
        assert_eq!(outcome.linked_task_title, "Steypa í kjallara");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 1);
    }

    #[test]
    fn p9_an_applied_status_without_a_link_is_never_success() {
        init_test_db("p9_no_link");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
        let proposal = result.proposal.unwrap();
        database::execute(
            "UPDATE atlas_action_proposals SET status = 'applied' WHERE id = ?1",
            &[&proposal.id],
        )
        .unwrap();

        let outcome = atlas_meeting_proposal_outcome(proposal.id).unwrap();
        assert_eq!(outcome.status, "applied");
        assert_eq!(outcome.linked_task_id, "", "the caller must refuse this as unproven");
    }

    #[test]
    fn p9_recovery_never_fails_a_live_claim_and_fails_an_expired_one() {
        init_test_db("p9_recovery");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-recovery");

        let live = atlas_meeting_proposal_recover(
            "m1".to_string(),
            "w2:main".to_string(),
            Vec::new(),
            None,
        )
        .unwrap();
        assert_eq!(live.skipped, 1);
        assert_eq!(live.failed, 0);
        assert_eq!(live.rows[0].action, "skipped_live_claim");
        assert_eq!(stored_row(&proposal.id).status, "approved");

        database::execute(
            "UPDATE atlas_action_proposals SET claim_lease_until = ?1 WHERE id = ?2",
            &[&(now() - 1_000), &proposal.id],
        )
        .unwrap();
        let expired = atlas_meeting_proposal_recover(
            "m1".to_string(),
            "w2:main".to_string(),
            Vec::new(),
            None,
        )
        .unwrap();
        assert_eq!(expired.failed, 1);
        assert_eq!(expired.rows[0].action, "failed_expired_claim");
        let stored = stored_row(&proposal.id);
        assert_eq!(stored.status, "failed");
        assert_eq!(stored.result_type, "");
        assert_eq!(task_rows(&proposal.id), 0);
    }

    #[test]
    fn p9_recovery_reconciles_a_link_and_never_executes_create_task() {
        init_test_db("p9_recovery_link");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-recovery-link");
        let task = crate::commands::task_create(apply_payload(&proposal, "tok-recovery-link"))
            .unwrap();
        database::execute(
            "UPDATE atlas_action_proposals SET status = 'approved' WHERE id = ?1",
            &[&proposal.id],
        )
        .unwrap();

        let recovered = atlas_meeting_proposal_recover(
            "m1".to_string(),
            "w2:main".to_string(),
            Vec::new(),
            None,
        )
        .unwrap();
        assert_eq!(recovered.reconciled_applied, 1);
        assert_eq!(recovered.rows[0].action, "reconciled_applied");
        assert_eq!(recovered.rows[0].linked_task_id, task.id);
        assert_eq!(stored_row(&proposal.id).status, "applied");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 1);
    }

    #[test]
    fn p9_two_windows_claim_one_proposal_and_only_one_task_results() {
        init_test_db("p9_two_windows");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa í kjallara")).unwrap();
        let proposal = result.proposal.unwrap();

        assert!(claim_for(&proposal, "token-a", now() + 180_000));
        assert!(
            !claim_for(&proposal, "token-b", now() + 180_000),
            "the loser of the claim race must not take the row"
        );
        assert_eq!(stored_row(&proposal.id).claim_token, "token-a");
        assert!(
            !atlas_meeting_proposal_dispatch(
                proposal.id.clone(),
                "token-b".to_string(),
                now() + 180_000
            )
            .unwrap(),
            "a different token cannot dispatch the claim"
        );

        assert!(
            atlas_meeting_proposal_dispatch(
                proposal.id.clone(),
                "token-a".to_string(),
                now() + 180_000,
            )
            .unwrap()
        );
        let owned = stored_row(&proposal.id);
        let first = crate::commands::task_create(apply_payload(&owned, "token-a")).unwrap();
        // The loser's command finds the committed link. It reports the SAME task
        // (already_applied) and cannot create a second one.
        let second = crate::commands::task_create(apply_payload(&owned, "token-b")).unwrap();
        assert_eq!(second.id, first.id);
        assert_eq!(task_rows(&proposal.id), 1, "exactly one task");
        assert_eq!(stored_row(&proposal.id).status, "applied");
    }

    #[test]
    fn p9_a_task_edit_keeps_the_link_and_the_original_receipt() {
        init_test_db("p9_task_edited");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "í kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-edited");
        let task = crate::commands::task_create(apply_payload(&proposal, "tok-edited")).unwrap();
        database::execute(
            "UPDATE tasks SET title = 'Steypa (breytt)' WHERE id = ?1",
            &[&task.id],
        )
        .unwrap();

        let outcome = atlas_meeting_proposal_outcome(proposal.id.clone()).unwrap();
        assert_eq!(outcome.status, "applied");
        assert_eq!(outcome.linked_task_id, task.id);
        assert_eq!(outcome.linked_task_title, "Steypa (breytt)");
        assert_eq!(outcome.result_summary, "Steypa í kjallara", "the receipt keeps the applied title");
        assert_eq!(task_rows(&proposal.id), 1);
    }

    #[test]
    fn p9_the_unique_link_refuses_a_second_task_for_one_proposal() {
        init_test_db("p9_unique_link");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "Ã­ kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-unique");
        let task = crate::commands::task_create(apply_payload(&proposal, "tok-unique")).unwrap();

        let duplicate = database::execute(
            "INSERT INTO tasks (id, project_id, title, created_at, updated_at, created_by_proposal_id)
             VALUES ('second', 'p1', 'Steypa 2', 1, 1, ?1)",
            &[&proposal.id],
        );
        assert!(duplicate.is_err(), "the unique task link is the final guard");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 1);
        assert_eq!(task.title, "Steypa í kjallara");
    }

    // ── M3 — terminal-state integrity ────────────────────────────────────────

    #[test]
    fn p9_terminal_status_expiry_cannot_change_an_applied_proposal_or_its_link() {
        init_test_db("p9_terminal_expiry");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "Ã­ kjallara")]),
        );
        let proposal = prepared_claimed("m1", "tok-terminal");
        let task = crate::commands::task_create(apply_payload(&proposal, "tok-terminal")).unwrap();
        let applied = stored_row(&proposal.id);
        assert_eq!(applied.status, "applied");
        assert!(applied.applied_at.is_some());

        // Even the token that genuinely owned the claim cannot expire a row
        // that has reached a terminal state.
        for terminal in ["applied", "failed", "expired", "denied"] {
            let result = atlas_meeting_proposal_expire(
                proposal.id.clone(),
                terminal.to_string(),
                "tok-terminal".to_string(),
                "a terminal row must never be expired".to_string(),
            );
            assert!(
                result.is_err(),
                "expiry from {} must be refused, not applied",
                terminal
            );
        }

        let after = stored_row(&proposal.id);
        assert_eq!(after.status, "applied");
        assert_eq!(after.applied_at, applied.applied_at);
        assert_eq!(after.result_id, task.id);
        assert_eq!(task_rows(&proposal.id), 1);
        let guard = database::get_connection();
        let linked: String = guard
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT created_by_proposal_id FROM tasks WHERE id = ?1",
                [&task.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(linked, proposal.id, "the immutable link is untouched");
    }

    #[test]
    fn p9_expiry_needs_the_matching_token_for_the_permitted_state() {
        init_test_db("p9_expiry_token");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "Ã­ kjallara")]),
        );
        let result = upsert(base("m1", "id:i-1", "steypa", 0, "Steypa Ã­ kjallara")).unwrap();
        let proposal = result.proposal.unwrap();

        // Pending takes no token.
        assert!(
            atlas_meeting_proposal_expire(
                proposal.id.clone(),
                "pending".to_string(),
                "invented".to_string(),
                "x".to_string(),
            )
            .is_err(),
            "a pending expiry must not accept a claim token"
        );

        assert!(claim_for(&proposal, "tok-owner", now() + 180_000));
        assert_eq!(stored_row(&proposal.id).status, "approved");

        // Approved requires a token, and the CAS must match the owner.
        assert!(
            atlas_meeting_proposal_expire(
                proposal.id.clone(),
                "approved".to_string(),
                String::new(),
                "x".to_string(),
            )
            .is_err(),
            "an approved expiry requires its claim token"
        );
        assert!(
            !atlas_meeting_proposal_expire(
                proposal.id.clone(),
                "approved".to_string(),
                "tok-other".to_string(),
                "x".to_string(),
            )
            .unwrap(),
            "another attempt's token cannot expire the claim"
        );
        assert_eq!(stored_row(&proposal.id).status, "approved");
        assert!(atlas_meeting_proposal_expire(
            proposal.id.clone(),
            "approved".to_string(),
            "tok-owner".to_string(),
            "the approved action is no longer valid".to_string(),
        )
        .unwrap());
        assert_eq!(stored_row(&proposal.id).status, "expired");
    }

    // ── M4 — truthful recovery reason ────────────────────────────────────────

    #[test]
    fn p9_recovery_reports_a_post_dispatch_expiry_truthfully() {
        init_test_db("p9_recovery_dispatched");
        meeting(
            "m1",
            "p1",
            "2026-03-12",
            json!([item("i-1", "1", "Steypa", "Ã­ kjallara")]),
        );
        // `prepared_claimed` dispatches, so the persisted marker says the
        // executor could have been reached.
        let proposal = prepared_claimed("m1", "tok-post-dispatch");
        assert!(proposal.dispatch_started_at.is_some());

        database::execute(
            "UPDATE atlas_action_proposals SET claim_lease_until = ?1 WHERE id = ?2",
            &[&(now() - 1_000), &proposal.id],
        )
        .unwrap();
        let recovered = atlas_meeting_proposal_recover(
            "m1".to_string(),
            "w2:main".to_string(),
            Vec::new(),
            None,
        )
        .unwrap();

        assert_eq!(recovered.failed, 1);
        assert_eq!(recovered.rows[0].action, "failed_expired_claim");
        assert!(
            recovered.rows[0].reason.contains("after dispatch"),
            "{}",
            recovered.rows[0].reason
        );
        let stored = stored_row(&proposal.id);
        assert_eq!(stored.status, "failed");
        assert!(
            stored.failure_reason.contains("after dispatch"),
            "{}",
            stored.failure_reason
        );
        assert_eq!(stored.result_type, "");
        assert_eq!(task_rows(&proposal.id), 0, "no link, so no task exists");
    }

    // ── P-10 → real P-8a bridge (test-only; driven by the renderer test) ─────
    //
    // It is deliberately #[ignore]: `src/renderer/tests/p10RustUpsertBridge.test.ts`
    // writes the EXACT JSON `buildMeetingProposalUpsertData` produced, then runs
    // this test with P10_BRIDGE_INPUT/P10_BRIDGE_OUTPUT. Without those env vars
    // it is a no-op, so the ordinary suite never compiles a database it did not
    // ask for.
    #[test]
    #[ignore]
    fn p10_ts_payload_bridge() {
        let Ok(input_path) = std::env::var("P10_BRIDGE_INPUT") else {
            return;
        };
        let output_path = std::env::var("P10_BRIDGE_OUTPUT")
            .expect("P10_BRIDGE_OUTPUT must accompany P10_BRIDGE_INPUT");
        let input: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(&input_path).expect("read bridge input"),
        )
        .expect("parse bridge input");

        let db_path = input["dbPath"].as_str().expect("dbPath").to_string();
        let project_id = input["projectId"].as_str().expect("projectId").to_string();
        let meeting_id = input["meetingId"].as_str().expect("meetingId").to_string();
        let meeting_date = input["meetingDate"].as_str().expect("meetingDate").to_string();
        let items = input["items"].clone();

        let _ = std::fs::remove_file(&db_path);
        database::init_database(&db_path).expect("init isolated db");

        database::execute(
            "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at)
             VALUES (?1, 'Bridge project', 'active', 1, 1)",
            &[&project_id],
        )
        .expect("insert project");

        database::execute(
            "INSERT INTO meeting_minutes
               (id, project_id, title, summary, data, meeting_title, meeting_no, meeting_date,
                language, created_at, updated_at)
             VALUES (?1, ?2, 'Bridge meeting', '', ?3, 'Bridge meeting', '001', ?4, 'is', 1, 1000)",
            &[
                &meeting_id,
                &project_id,
                &serde_json::to_string(&json!({ "date": meeting_date, "items": items })).unwrap(),
                &meeting_date,
            ],
        )
        .expect("insert meeting");

        // Canonical rows the P-10 contract must never touch. `doc_notes` is the
        // decisions store in this schema (there is no `decisions` table).
        database::execute("INSERT OR IGNORE INTO tasks (id, project_id, title, status, priority, kanban_column, sort_order, created_at, updated_at) VALUES ('task-seed', ?1, 'Seed task', 'todo', 'medium', 'todo', 0, 1, 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO project_risks (id, project_id, title, created_at, updated_at) VALUES ('risk-seed', ?1, 'Seed risk', 1, 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO rfis (id, project_id, subject, status, priority, created_at, updated_at) VALUES ('rfi-seed', ?1, 'Seed RFI', 'draft', 'medium', 1, 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO entity_links (id, project_id, from_type, from_id, to_type, to_id, relation, note, created_at) VALUES ('link-seed', ?1, 'rfi', 'rfi-seed', 'task', 'task-seed', 'affects', '', 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO atlas_activity (id, project_id, event_type, dedupe_key, created_at) VALUES ('activity-seed', ?1, 'seed', 'seed-dedupe', 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at) VALUES ('asset-seed', ?1, 'pdf', 'Seed', 'seed.pdf', 'application/pdf', 'seed', 0, 'upload', 'searchable', 1, 1)", &[&project_id]).unwrap();
        database::execute("INSERT OR IGNORE INTO doc_notes (id, asset_id, notes_markdown, notes_version_hash, created_at, updated_at) VALUES ('decision-seed', 'asset-seed', 'Seed notes', 'seed-hash', 1, 1)", &[]).unwrap();

        let canonical_tables = [
            "tasks",
            "project_risks",
            "rfis",
            "entity_links",
            "atlas_activity",
            "meeting_minutes",
            "doc_notes",
        ];
        let canonical = |tables: &[&str]| -> serde_json::Value {
            let mut map = serde_json::Map::new();
            for table in tables {
                map.insert(
                    (*table).to_string(),
                    json!(row_count(&format!("SELECT COUNT(*) FROM {}", table))),
                );
            }
            serde_json::Value::Object(map)
        };
        let before = canonical(&canonical_tables);
        let meeting_before: String = database::get_connection()
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT data FROM meeting_minutes WHERE id = ?1",
                [&meeting_id],
                |r| r.get(0),
            )
            .unwrap();

        let payloads = input["payloads"].as_array().cloned().unwrap_or_default();
        let mut results: Vec<serde_json::Value> = Vec::new();
        for entry in payloads {
            let label = entry["label"].as_str().unwrap_or("").to_string();
            let data = entry["data"].clone();
            if entry["seedExpired"].as_bool().unwrap_or(false) {
                seed_expired_parent(&data, &meeting_id);
            }
            let first = atlas_meeting_proposal_upsert(data.clone()).expect("first upsert");
            let second = if entry["repeat"].as_bool().unwrap_or(false) {
                Some(atlas_meeting_proposal_upsert(data.clone()).expect("repeat upsert"))
            } else {
                None
            };
            let proposal = first.proposal.as_ref();
            let second_disposition = second
                .as_ref()
                .map(|s| s.disposition.clone())
                .unwrap_or_default();
            let second_proposal_id = second
                .as_ref()
                .and_then(|s| s.proposal.as_ref().map(|p| p.id.clone()))
                .unwrap_or_default();
            let item_key = data["itemKey"].as_str().unwrap_or("");
            let row_count_for_item: i64 = database::get_connection()
                .as_ref()
                .unwrap()
                .query_row(
                    "SELECT COUNT(*) FROM atlas_action_proposals
                      WHERE source_meeting_id = ?1 AND source_item_token = ?2",
                    rusqlite::params![meeting_id, item_key],
                    |r| r.get(0),
                )
                .unwrap();
            results.push(json!({
                "label": label,
                "disposition": first.disposition,
                "reason": first.reason,
                "proposalId": proposal.map(|p| p.id.clone()).unwrap_or_default(),
                "sourceItemToken": proposal.map(|p| p.source_item_token.clone()).unwrap_or_default(),
                "sourceItemTextHash": proposal.map(|p| p.source_item_text_hash.clone()).unwrap_or_default(),
                "sourceQuote": proposal.map(|p| p.source_quote.clone()).unwrap_or_default(),
                "sourceQuoteOffset": proposal.map(|p| p.source_quote_offset).unwrap_or(-1),
                "sourceMeetingDate": proposal.map(|p| p.source_meeting_date.clone()).unwrap_or_default(),
                "sourceExtractionEngine": proposal.map(|p| p.source_extraction_engine.clone()).unwrap_or_default(),
                "occurrenceId": proposal.map(|p| p.occurrence_id.clone()).unwrap_or_default(),
                "certainty": proposal.map(|p| p.certainty.clone()).unwrap_or_default(),
                "fieldEvidence": proposal.map(|p| p.field_evidence.clone()).unwrap_or_default(),
                "toolArgs": proposal.map(|p| p.tool_args.clone()).unwrap_or_default(),
                "secondDisposition": second_disposition,
                "secondProposalId": second_proposal_id,
                "rowCountForItem": row_count_for_item,
            }));
        }

        let after = canonical(&canonical_tables);
        let meeting_after: String = database::get_connection()
            .as_ref()
            .unwrap()
            .query_row(
                "SELECT data FROM meeting_minutes WHERE id = ?1",
                [&meeting_id],
                |r| r.get(0),
            )
            .unwrap();
        let total_rows: i64 = row_count("SELECT COUNT(*) FROM atlas_action_proposals");

        let evidence = json!({
            "ok": true,
            "results": results,
            "canonicalBefore": before,
            "canonicalAfter": after,
            "meetingDataBefore": meeting_before,
            "meetingDataAfter": meeting_after,
            "totalProposalRows": total_rows,
        });
        std::fs::write(
            &output_path,
            serde_json::to_string_pretty(&evidence).unwrap(),
        )
        .expect("write bridge output");

        // The evidence is already on disk, so a failure still leaves the exact
        // mismatch for the caller to read.
        let rows = evidence["results"].as_array().unwrap();
        for row in rows {
            assert_eq!(row["disposition"], "created", "{:?}", row);
            let hash = row["sourceItemTextHash"].as_str().unwrap_or("");
            assert_eq!(hash.len(), 64, "{:?}", row);
            assert_eq!(row["sourceExtractionEngine"], "cloud", "{:?}", row);
            if row["label"] == "occurrence" {
                assert_eq!(row["occurrenceId"], "expired-bridge-1", "{:?}", row);
                // The seeded expired parent plus the new occurrence row.
                assert_eq!(row["rowCountForItem"], 2, "{:?}", row);
            } else {
                assert_eq!(row["rowCountForItem"], 1, "{:?}", row);
                assert_eq!(row["secondDisposition"], "existing", "{:?}", row);
                assert_eq!(row["secondProposalId"], row["proposalId"], "{:?}", row);
            }
            if row["label"] == "relative" {
                assert_eq!(row["sourceMeetingDate"], "2026-03-12", "{:?}", row);
            }
        }
        assert_eq!(evidence["canonicalBefore"], evidence["canonicalAfter"]);
        assert_eq!(evidence["meetingDataBefore"], evidence["meetingDataAfter"]);
        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE source_item_token = 'id:i-abs'"),
            1
        );
        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE source_item_token = 'id:i-rel'"),
            1
        );
        assert_eq!(
            row_count("SELECT COUNT(*) FROM atlas_action_proposals WHERE source_item_token = 'id:i-occ'"),
            2
        );
    }

    fn seed_expired_parent(data: &serde_json::Value, meeting_id: &str) {
        let occurrence_id = data["occurrenceId"].as_str().expect("occurrenceId");
        let item_key = data["itemKey"].as_str().expect("itemKey");
        let quote = data["quote"].as_str().expect("quote");
        let quote_offset = data["quoteOffset"].as_i64().expect("quoteOffset");
        let title = data["toolArgs"]["title"].as_str().expect("toolArgs.title");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let meeting = read_meeting(conn, meeting_id).unwrap().expect("meeting");
        let (items, _legacy) = b3_contract::raw_meeting_items(&meeting.data);
        let persisted = b3_contract::persisted_item_ids(&items);
        let index = b3_contract::resolve_token_index(&items, item_key).expect("item token");
        let identities = b3_contract::resolve_item_identities(&items, &persisted, false);
        let identity = &identities[index];
        let anchor = b3_contract::content_anchor(
            meeting_id,
            &identity.item_text_hash,
            quote_offset,
            "create_task",
            "create",
        );
        let value = b3_contract::value_key(title);
        let supersede = b3_contract::supersede_key(&anchor, &identity.token);
        conn.execute(
            "INSERT INTO atlas_action_proposals (
                id, project_id, commitment_id, action_type, tool_name, tool_args, status,
                dedupe_key, created_at, source_kind, source_meeting_id, source_item_key,
                source_item_ref, source_item_token, source_item_text_hash, source_quote,
                source_quote_offset, source_meeting_date, source_extraction_engine,
                source_extraction_version, value_key, supersede_key, occurrence_id, certainty
             ) VALUES (?1, ?2, '', 'create_task', 'create_task', ?3, 'expired', ?4, 1,
                       'meeting', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'cloud', 'b3.v1',
                       ?13, ?14, '', 'confirmed')",
            rusqlite::params![
                occurrence_id,
                data["projectId"].as_str().unwrap_or(""),
                serde_json::to_string(&data["toolArgs"]).unwrap(),
                format!("expired|{}", anchor),
                meeting_id,
                item_key,
                identity.item_key,
                identity.token,
                identity.item_text_hash,
                quote,
                quote_offset,
                data["meetingDate"].as_str().unwrap_or(""),
                value,
                supersede,
            ],
        )
        .expect("seed expired parent");
    }

    // ── P-10 multi-action: one saved item, several supported actions ─────────
    //
    // The item is the SOURCE, not the identity. The identity is the canonical
    // quote offset inside it, so two supported actions with their own evidence
    // are two rows — and the unique pending index on `(meeting, supersede_key)`
    // still refuses two rows for the SAME evidence.

    fn two_action_item() -> serde_json::Value {
        json!({
            "id": "i-9",
            "itemNo": "5.1",
            "topic": "Verkáætlun og tilboð",
            "content": "Tvær aðgerðir fyrir 18. nóvember 2026: Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni.",
            "actionBy": "",
            "dateRequired": ""
        })
    }

    fn offset_for(item: &serde_json::Value, quote: &str) -> i64 {
        let text = b3_contract::meeting_item_text(
            item["topic"].as_str().unwrap_or(""),
            item["content"].as_str().unwrap_or(""),
        );
        b3_contract::resolve_quote_anchor(&text, quote)
            .expect("the test quote resolves once")
            .offset
    }

    fn upsert_action(
        meeting_id: &str,
        item: &serde_json::Value,
        quote: &str,
        title: &str,
    ) -> MeetingProposalUpsertResult {
        upsert(base(
            meeting_id,
            "id:i-9",
            quote,
            offset_for(item, quote),
            title,
        ))
        .expect("the action upsert answers")
    }

    const ACT_A: &str = "Jón Jónsson uppfærir verkáætlun";
    const ACT_B: &str = "Anna Jónsdóttir sendir tilboðsefni";

    #[test]
    fn p10_one_saved_item_stores_two_pending_proposals_with_distinct_evidence() {
        init_test_db("p10_multi_created");
        meeting("m1", "p1", "2026-11-10", json!([two_action_item()]));
        let item = two_action_item();

        let a = upsert_action("m1", &item, ACT_A, "Uppfæra verkáætlun");
        let b = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni");
        assert_eq!(a.disposition, "created");
        assert_eq!(b.disposition, "created");
        let a = a.proposal.expect("first row");
        let b = b.proposal.expect("second row");
        assert_eq!(a.source_item_token, "id:i-9");
        assert_eq!(b.source_item_token, "id:i-9");
        assert_ne!(a.source_quote_offset, b.source_quote_offset);
        assert_ne!(a.supersede_key, b.supersede_key, "the identity is the evidence");
        assert_ne!(a.dedupe_key, b.dedupe_key);
        assert_eq!(a.status, "pending");
        assert_eq!(b.status, "pending");
        assert_eq!(
            row_count(
                "SELECT COUNT(*) FROM atlas_action_proposals WHERE status = 'pending'"
            ),
            2
        );
        // P-10 writes proposals only.
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 0);

        // Re-extraction of unchanged minutes is idempotent for BOTH actions.
        let again_a = upsert_action("m1", &item, ACT_A, "Uppfæra verkáætlun");
        let again_b = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni");
        assert_eq!(again_a.disposition, "existing");
        assert_eq!(again_b.disposition, "existing");
        assert_eq!(again_a.proposal.unwrap().id, a.id);
        assert_eq!(again_b.proposal.unwrap().id, b.id);
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 2);
    }

    #[test]
    fn p10_three_supported_actions_from_one_item_are_three_rows() {
        init_test_db("p10_multi_three");
        let item = json!({
            "id": "i-9",
            "itemNo": "5.1",
            "topic": "Verkáætlun og tilboð",
            "content": "Þrjú verk: Jón Jónsson uppfærir verkáætlun, Anna Jónsdóttir sendir tilboðsefni og Gunnar Einarsson skilar lokaskýrslu.",
            "actionBy": "",
            "dateRequired": ""
        });
        meeting("m1", "p1", "2026-11-10", json!([item.clone()]));
        for (quote, title) in [
            ("Jón Jónsson uppfærir verkáætlun", "Uppfæra verkáætlun"),
            ("Anna Jónsdóttir sendir tilboðsefni", "Senda tilboðsefni"),
            ("Gunnar Einarsson skilar lokaskýrslu", "Skila lokaskýrslu"),
        ] {
            let result = upsert_action("m1", &item, quote, title);
            assert_eq!(result.disposition, "created", "{title}");
        }
        assert_eq!(row_count("SELECT COUNT(*) FROM atlas_action_proposals"), 3);
    }

    #[test]
    fn p10_the_same_evidence_cannot_carve_two_actions() {
        init_test_db("p10_shared_evidence");
        meeting("m1", "p1", "2026-11-10", json!([two_action_item()]));
        let item = two_action_item();
        let shared = "Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni";

        let first = upsert_action("m1", &item, shared, "Uppfæra verkáætlun");
        assert_eq!(first.disposition, "created");
        let second = upsert_action("m1", &item, shared, "Senda tilboðsefni");
        assert_eq!(
            second.disposition, "superseded",
            "one evidence offset is one identity; a different value supersedes it"
        );
        assert_eq!(
            row_count(
                "SELECT COUNT(*) FROM atlas_action_proposals WHERE status = 'pending'"
            ),
            1
        );
        assert_eq!(
            row_count(
                "SELECT COUNT(*) FROM atlas_action_proposals WHERE status = 'expired'"
            ),
            1
        );
    }

    #[test]
    fn p10_both_actions_apply_exactly_once_with_their_own_receipts() {
        init_test_db("p10_multi_applied");
        meeting("m1", "p1", "2026-11-10", json!([two_action_item()]));
        let item = two_action_item();
        let a = upsert_action("m1", &item, ACT_A, "Uppfæra verkáætlun")
            .proposal
            .expect("first row");
        let b = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni")
            .proposal
            .expect("second row");

        let mut tasks = Vec::new();
        for (proposal, token) in [(&a, "tok-a"), (&b, "tok-b")] {
            assert!(claim_for(proposal, token, now() + 180_000));
            assert!(
                atlas_meeting_proposal_dispatch(
                    proposal.id.clone(),
                    token.to_string(),
                    now() + 180_000,
                )
                .expect("dispatch")
            );
            let owned = stored_row(&proposal.id);
            let task = crate::commands::task_create(apply_payload(&owned, token))
                .expect("the task is created");
            tasks.push(task);
        }
        assert_ne!(tasks[0].id, tasks[1].id);
        assert_eq!(tasks[0].title, "Uppfæra verkáætlun");
        assert_eq!(tasks[1].title, "Senda tilboðsefni");
        assert_eq!(task_rows(&a.id), 1);
        assert_eq!(task_rows(&b.id), 1);
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 2);
        assert_eq!(stored_row(&a.id).status, "applied");
        assert_eq!(stored_row(&b.id).status, "applied");

        // An interrupted / repeated apply of the FIRST action returns the SAME
        // task and cannot create a second one.
        let retried = crate::commands::task_create(apply_payload(&stored_row(&a.id), "tok-a"))
            .expect("a retry reports the committed task");
        assert_eq!(retried.id, tasks[0].id);
        assert_eq!(task_rows(&a.id), 1);
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 2);
    }

    #[test]
    fn p10_partial_approval_applies_one_action_and_declines_the_other() {
        init_test_db("p10_multi_partial");
        meeting("m1", "p1", "2026-11-10", json!([two_action_item()]));
        let item = two_action_item();
        let a = upsert_action("m1", &item, ACT_A, "Uppfæra verkáætlun")
            .proposal
            .expect("first row");
        let b = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni")
            .proposal
            .expect("second row");

        assert!(claim_for(&a, "tok-only-a", now() + 180_000));
        assert!(
            atlas_meeting_proposal_dispatch(
                a.id.clone(),
                "tok-only-a".to_string(),
                now() + 180_000,
            )
            .expect("dispatch")
        );
        let task = crate::commands::task_create(apply_payload(&stored_row(&a.id), "tok-only-a"))
            .expect("the approved action is created");
        assert!(crate::commands::atlas_proposal_deny(b.id.clone()).expect("decline"));

        assert_eq!(stored_row(&a.id).status, "applied");
        assert_eq!(stored_row(&b.id).status, "denied");
        assert_eq!(task_rows(&a.id), 1);
        assert_eq!(task_rows(&b.id), 0);
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 1);
        assert_eq!(task.title, "Uppfæra verkáætlun");

        // A declined action is never silently re-raised by the next extraction.
        let again = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni");
        assert_eq!(again.disposition, "terminal");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 1);
    }

    #[test]
    fn p10_a_source_revision_expires_every_pending_action_and_creates_nothing() {
        init_test_db("p10_multi_revision");
        meeting("m1", "p1", "2026-11-10", json!([two_action_item()]));
        let item = two_action_item();
        let a = upsert_action("m1", &item, ACT_A, "Uppfæra verkáætlun")
            .proposal
            .expect("first row");
        let b = upsert_action("m1", &item, ACT_B, "Senda tilboðsefni")
            .proposal
            .expect("second row");

        let revised = json!({
            "id": "i-9",
            "itemNo": "5.1",
            "topic": "Verkáætlun og tilboð",
            "content": "Verkáætlun var lögð fram; engum var úthlutað verkþætti.",
            "actionBy": "",
            "dateRequired": ""
        });
        set_meeting_items("m1", "2026-11-10", json!([revised]));

        let reconciled = reconcile("m1").expect("reconcile");
        assert!(reconciled.expired >= 2, "both pending actions are stale");
        assert_eq!(stored_row(&a.id).status, "expired");
        assert_eq!(stored_row(&b.id).status, "expired");
        assert_eq!(row_count("SELECT COUNT(*) FROM tasks"), 0);
        // The expired rows still name their own evidence; approval was never
        // redirected to the revised content.
        assert_eq!(
            stored_row(&a.id).source_quote,
            b3_contract::normalise_item_text(ACT_A)
        );
        assert_eq!(
            stored_row(&b.id).source_quote,
            b3_contract::normalise_item_text(ACT_B)
        );
    }
}
