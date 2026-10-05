//! Deferred intents and entity links — schema v25.
//!
//! These are the two capabilities that separated "an assistant that reports on a
//! project" from "an operator that runs one":
//!
//!   * **Deferred, conditional action.** Nothing in the app could act in the
//!     future. The only future-facing mechanism was the renderer's snooze
//!     service, which is the inverse — it hides a task from the agent. So
//!     "remind me Friday if this is still open" had nowhere to live.
//!
//!   * **Edges between registers.** The only cross-register links in the schema
//!     were `change_orders.linked_rfi_id` and `transmittals.linked_rfi_id`.
//!     There was no RFI-to-task link, so the impact of an answer on downstream
//!     work could only be inferred from prose, never derived.
//!
//! A fired intent is never deleted — it is marked `fired` with a
//! `result_summary`, so what the agent did in your absence stays auditable.

use crate::database;
use serde::{Deserialize, Serialize};
use tauri::command;

// ── Scheduled intents ────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct ScheduledIntent {
    pub id: String,
    pub project_id: Option<String>,
    /// `reminder` | `followup` | `check`
    pub kind: String,
    pub title: String,
    pub detail: String,
    /// When to evaluate the condition.
    pub fire_at: i64,
    /// `always` | `task_open` | `rfi_unanswered` | `deliverable_not_issued` | `event_upcoming`
    pub condition_type: String,
    /// The row the condition is about. Empty for `always`.
    pub condition_target_id: String,
    /// `notify` | `run_skill` (ATLAS_EVOLUTION_PLAN.md Delivery 3 — `escalate_task`/`create_task`
    /// were declared here but never creatable from `schedule_reminder` and never implemented by
    /// the runner; confirmed unused and removed rather than implemented). `run_skill`'s
    /// `action_payload` is opaque JSON: `{skillId, skillVersion, input}`.
    pub action: String,
    pub action_payload: String,
    /// `pending` | `claimed` | `paused` | `fired` | `cancelled` | `expired`
    pub status: String,
    pub fired_at: Option<i64>,
    pub result_summary: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// Schema v31 — `deferred` (one-shot, the original and default shape) |
    /// `routine` (recurring — see `recurrence_rule`).
    pub commitment_kind: String,
    /// Schema v31 — JSON-encoded `RoutineRecurrenceRule` (renderer-owned
    /// shape; this side treats it as an opaque string). `None` for every
    /// `deferred` row and for any `routine` row until the recurrence is set.
    pub recurrence_rule: Option<String>,
    /// Schema v32 — `schedule` (the default; activate by `fire_at`) or `event`
    /// (activate when a matching semantic domain event arrives). Delivery 5:
    /// the commitment primitive is EXTENDED, not duplicated — a Routine stays a
    /// Routine whichever way it activates.
    pub trigger_kind: String,
    /// Schema v32 — the canonical domain-event type this row watches, e.g.
    /// `task.completed`. Empty for `schedule` rows. Rust stores it opaquely; the
    /// renderer's event registry is the one owner of the vocabulary.
    pub event_type: String,
    /// Schema v32 — opaque JSON filter for the event (e.g. `{entityId}`).
    /// Same string-or-value acceptance as `action_payload`.
    pub event_filter: String,
    /// Schema v33 — Delivery 6: `''` for every non-Mission row, else the
    /// code-owned Mission type (e.g. `rfi_resolution`). Rust treats it as an
    /// opaque label; the renderer's Mission registry is the one vocabulary.
    pub mission_kind: String,
    /// Schema v33 — the OUTCOME state of a Mission: `active` |
    /// `needs_attention` | `completed` | `blocked`. Empty for non-Missions.
    /// Deliberately separate from `status`, which stays the existing lifecycle
    /// (pending/paused/cancelled/expired) so Pause/Resume/Cancel and every
    /// existing filter keep working unchanged.
    pub mission_status: String,
    /// Schema v33 — the outcome the user asked Atlas to own, in their words.
    pub mission_objective: String,
    /// Schema v33 — canonical target entity type (`rfi`) and id. Never a name.
    pub mission_target_type: String,
    pub mission_target_id: String,
    /// Schema v33 — optional deadline (epoch ms). Nullable: no deadline is the
    /// normal, safe case.
    pub mission_deadline_at: Option<i64>,
    /// Schema v33 — last OBSERVED target status, so a notification can be
    /// suppressed unless something meaningful actually changed. Structured
    /// state, never a fingerprint of generated message text (§39).
    pub mission_last_status: String,
    /// Schema v33 — last observed impact class (`none`|`watch`|`material`), or
    /// empty when impact monitoring is off / unavailable.
    pub mission_last_impact: String,
    /// Schema v33 — whether this Mission may run the analytical Skill at all.
    pub mission_monitor_impact: bool,
}

fn map_intent(row: &rusqlite::Row) -> rusqlite::Result<ScheduledIntent> {
    Ok(ScheduledIntent {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        kind: row.get("kind")?,
        title: row.get("title")?,
        detail: row.get("detail")?,
        fire_at: row.get("fire_at")?,
        condition_type: row.get("condition_type")?,
        condition_target_id: row.get("condition_target_id")?,
        action: row.get("action")?,
        action_payload: row.get("action_payload")?,
        status: row.get("status")?,
        fired_at: row.get("fired_at")?,
        result_summary: row.get("result_summary")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        commitment_kind: row.get("commitment_kind")?,
        recurrence_rule: row.get("recurrence_rule")?,
        trigger_kind: row.get("trigger_kind")?,
        event_type: row.get("event_type")?,
        event_filter: row.get("event_filter")?,
        mission_kind: row.get("mission_kind")?,
        mission_status: row.get("mission_status")?,
        mission_objective: row.get("mission_objective")?,
        mission_target_type: row.get("mission_target_type")?,
        mission_target_id: row.get("mission_target_id")?,
        mission_deadline_at: row.get("mission_deadline_at")?,
        mission_last_status: row.get("mission_last_status")?,
        mission_last_impact: row.get("mission_last_impact")?,
        mission_monitor_impact: row.get("mission_monitor_impact")?,
    })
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

#[command]
pub fn scheduled_intent_create(data: serde_json::Value) -> Result<ScheduledIntent, String> {
    let now = now_ms();

    // Schema v32: same discipline as commitment_kind below — a real
    // vocabulary, not a free-form label. Refusing an unknown value beats
    // silently storing one the trigger matcher will never match.
    let trigger_kind = str_field(&data, "triggerKind", "schedule");
    if trigger_kind != "schedule" && trigger_kind != "event" && trigger_kind != "mission" {
        return Err(format!(
            "triggerKind must be \"schedule\", \"event\" or \"mission\", got \"{}\"",
            trigger_kind
        ));
    }

    // An event-triggered commitment is ARMED, not scheduled — it has no
    // meaningful fire time, so it defaults to "now" instead of demanding one.
    // A Mission is armed the same way (its first fallback sweep evaluates it),
    // so both accepted trigger kinds share this default.
    let fire_at = match data.get("fireAt").and_then(|v| v.as_i64()) {
        Some(v) => v,
        None if trigger_kind == "event" || trigger_kind == "mission" => now,
        None => return Err("fireAt (epoch ms) is required".to_string()),
    };

    // Schema v31: a real vocabulary, not a free-form label — the same
    // discipline every register status uses. Refusing an unknown value
    // beats silently storing it: `intentRunner.ts` branches on this string,
    // and a typo here would silently behave as neither deferred nor routine.
    let commitment_kind = str_field(&data, "commitmentKind", "deferred");
    if commitment_kind != "deferred" && commitment_kind != "routine" && commitment_kind != "mission" {
        return Err(format!(
            "commitmentKind must be \"deferred\", \"routine\" or \"mission\", got \"{}\"",
            commitment_kind
        ));
    }

    // Schema v33: a Mission carries an OUTCOME state separate from the lifecycle
    // `status`, so Pause/Resume/Cancel and every existing filter keep working
    // unchanged. Same refusal discipline as the other vocabularies — an unknown
    // value would silently never match the evaluator's transitions.
    let mission_kind = str_field(&data, "missionKind", "");
    let mission_status = str_field(&data, "missionStatus", "");
    if !mission_status.is_empty()
        && mission_status != "active"
        && mission_status != "needs_attention"
        && mission_status != "completed"
        && mission_status != "blocked"
    {
        return Err(format!(
            "missionStatus must be active | needs_attention | completed | blocked, got \"{}\"",
            mission_status
        ));
    }
    // A Mission without a canonical target cannot be evaluated, and a row that
    // claims to be a Mission but carries no status would never be monitored.
    let mission_target_id = str_field(&data, "missionTargetId", "");
    if !mission_kind.is_empty() && (mission_status.is_empty() || mission_target_id.is_empty()) {
        return Err("a Mission requires missionStatus and missionTargetId".to_string());
    }

    // An event trigger with no event type matches nothing — refuse it here
    // rather than storing a row that can never fire.
    let event_type = str_field(&data, "eventType", "");
    if trigger_kind == "event" && event_type.is_empty() {
        return Err("eventType is required when triggerKind is \"event\"".to_string());
    }

    let intent = ScheduledIntent {
        id: format!("si_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        kind: str_field(&data, "kind", "reminder"),
        title: str_field(&data, "title", ""),
        detail: str_field(&data, "detail", ""),
        fire_at,
        condition_type: str_field(&data, "conditionType", "always"),
        condition_target_id: str_field(&data, "conditionTargetId", ""),
        action: str_field(&data, "action", "notify"),
        action_payload: match data.get("actionPayload") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        status: "pending".to_string(),
        fired_at: None,
        result_summary: String::new(),
        created_at: now,
        updated_at: now,
        commitment_kind,
        // Opaque to Rust — `routineRecurrence.ts` owns the shape and has
        // already validated it before this call. Same string-or-value
        // acceptance as action_payload above, for the same reason: a caller
        // may reasonably pass either a pre-stringified rule or a raw object.
        recurrence_rule: match data.get("recurrenceRule") {
            Some(v) if v.is_string() => v.as_str().map(|s| s.to_string()),
            Some(v) if !v.is_null() => Some(v.to_string()),
            _ => None,
        },
        trigger_kind,
        event_type,
        event_filter: match data.get("eventFilter") {
            Some(v) if v.is_string() => v.as_str().unwrap_or("{}").to_string(),
            Some(v) => v.to_string(),
            None => "{}".to_string(),
        },
        mission_kind,
        mission_status,
        mission_objective: str_field(&data, "missionObjective", ""),
        mission_target_type: str_field(&data, "missionTargetType", ""),
        mission_target_id,
        mission_deadline_at: data.get("missionDeadlineAt").and_then(|v| v.as_i64()),
        mission_last_status: str_field(&data, "missionLastStatus", ""),
        mission_last_impact: str_field(&data, "missionLastImpact", ""),
        mission_monitor_impact: data
            .get("missionMonitorImpact")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    };

    database::execute(
        "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, fired_at, result_summary, created_at, updated_at, commitment_kind, recurrence_rule, trigger_kind, event_type, event_filter, mission_kind, mission_status, mission_objective, mission_target_type, mission_target_id, mission_deadline_at, mission_last_status, mission_last_impact, mission_monitor_impact) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29)",
        &[
            &intent.id, &intent.project_id, &intent.kind, &intent.title, &intent.detail,
            &intent.fire_at, &intent.condition_type, &intent.condition_target_id,
            &intent.action, &intent.action_payload, &intent.status,
            &intent.fired_at, &intent.result_summary, &intent.created_at, &intent.updated_at,
            &intent.commitment_kind, &intent.recurrence_rule,
            &intent.trigger_kind, &intent.event_type, &intent.event_filter,
            &intent.mission_kind, &intent.mission_status, &intent.mission_objective,
            &intent.mission_target_type, &intent.mission_target_id, &intent.mission_deadline_at,
            &intent.mission_last_status, &intent.mission_last_impact, &intent.mission_monitor_impact,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(intent)
}

/// All intents, or only those for one project.
#[command]
pub fn scheduled_intent_list(
    project_id: Option<String>,
    status: Option<String>,
) -> Result<Vec<ScheduledIntent>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut sql = String::from("SELECT * FROM scheduled_intents WHERE 1=1");
    let mut args: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();
    if let Some(pid) = project_id {
        sql.push_str(" AND project_id = ?");
        args.push(Box::new(pid));
    }
    if let Some(st) = status {
        sql.push_str(" AND status = ?");
        args.push(Box::new(st));
    }
    sql.push_str(" ORDER BY fire_at ASC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = args.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_intent)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Intents whose time has come and which are still pending.
///
/// The caller evaluates the condition — it needs renderer-side knowledge of what
/// "still open" means for a task, and `taskStatus.ts` is the single source of
/// truth for that. SQL must not grow a second opinion about it.
#[command]
pub fn scheduled_intent_due(now: Option<i64>) -> Result<Vec<ScheduledIntent>, String> {
    let cutoff = now.unwrap_or_else(now_ms);
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        // Schema v32: event-triggered commitments are ARMED, not scheduled.
        // Their `fire_at` is only a creation/housekeeping timestamp, so the
        // due-scan must never pick one up — otherwise the scheduled Routine
        // path would try to reschedule a row with no recurrence rule. This is
        // the one place that separation is enforced.
        .prepare("SELECT * FROM scheduled_intents WHERE status = 'pending' AND trigger_kind = 'schedule' AND fire_at <= ?1 ORDER BY fire_at ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([cutoff], map_intent)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

/// Atomically claim one due intent before acting on it.
///
/// Stage 2D (N8): `scheduled_intent_due` and `scheduled_intent_resolve`
/// together used to form a check-then-act race — anything that could see
/// the same `pending` row twice (two application processes before the
/// Stage 2D single-instance guard, or two overlapping evaluation cycles)
/// could both execute the intent's action and then both call `resolve`,
/// which had no guard of its own (`UPDATE ... WHERE id = ?`, unconditional).
/// The double EXECUTION — sending the reminder twice — would already have
/// happened before either `resolve` call, so fixing `resolve` alone cannot
/// close this; the claim has to happen BEFORE the action runs.
///
/// `WHERE id = ?1 AND status = 'pending'` is the atomic compare-and-swap:
/// SQLite serializes writers, so of two callers racing on the same row,
/// exactly one UPDATE affects a row and the other affects zero — the
/// caller checks the returned count, not just that the call succeeded.
/// Returns `true` only for the caller that actually won the claim.
#[command]
pub fn scheduled_intent_claim(id: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE scheduled_intents SET status = 'claimed', updated_at = ?1 WHERE id = ?2 AND status = 'pending'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Recover claims a crashed process never got to release.
///
/// `scheduled_intent_release` (below) handles the caught-exception path —
/// but a hard crash (not a JS `throw`) leaves nothing to run that catch
/// block at all, and a row stuck in `claimed` is invisible to
/// `scheduled_intent_due`'s `WHERE status = 'pending'` forever — the exact
/// "stale lock bricks recovery" failure Stage 2D's crash-recovery
/// principle exists to prevent, generalized from app-instance ownership to
/// per-intent ownership. Called once per evaluation cycle, before fetching
/// due intents: any `claimed` row untouched for longer than `older_than_ms`
/// (a real claim-to-resolve span is milliseconds to a few seconds; minutes
/// means the claimant is gone) goes back to `pending` and gets a genuine
/// retry. Returns how many were recovered, for logging.
#[command]
pub fn scheduled_intent_release_stale_claims(older_than_ms: i64) -> Result<usize, String> {
    let cutoff = now_ms() - older_than_ms;
    database::execute(
        "UPDATE scheduled_intents SET status = 'pending', updated_at = ?1 WHERE status = 'claimed' AND updated_at < ?2",
        &[&now_ms(), &cutoff],
    )
    .map_err(|e| e.to_string())
}

/// Release a claim back to `pending` after the claimed action failed —
/// e.g. the intent's condition check or delivery threw. Without this, a
/// crash between claim and resolve would strand the intent in `claimed`
/// forever (never retried, never reported) — the exact "stale lock bricks
/// recovery" failure Stage 2D's crash-recovery principle warns against.
/// Only releases a row this call itself still finds `claimed` — if it was
/// already resolved by the time this runs, leave that resolution alone.
#[command]
pub fn scheduled_intent_release(id: String) -> Result<bool, String> {
    let now = now_ms();
    let rows = database::execute(
        "UPDATE scheduled_intents SET status = 'pending', updated_at = ?1 WHERE id = ?2 AND status = 'claimed'",
        &[&now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Mark an intent resolved. `status` is `fired`, `cancelled` or `expired`.
#[command]
pub fn scheduled_intent_resolve(
    id: String,
    status: String,
    result_summary: Option<String>,
) -> Result<ScheduledIntent, String> {
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    database::execute(
        "UPDATE scheduled_intents SET status = ?1, fired_at = ?2, result_summary = ?3, updated_at = ?4 WHERE id = ?5",
        &[&status, &now, &summary, &now, &id],
    )
    .map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        "SELECT * FROM scheduled_intents WHERE id = ?1",
        [&id],
        map_intent,
    )
    .map_err(|_| format!("Scheduled intent {} not found", id))
}

/// Re-arm a Routine for its next occurrence — the non-terminal counterpart
/// to `scheduled_intent_resolve` above. A `deferred` intent's cycle ends at
/// `resolve()`; a `routine`'s does not, so this puts it back to `pending`
/// with `fire_at` advanced rather than moving it to a terminal status.
///
/// ATLAS_EVOLUTION_PLAN.md Delivery 2, §9 (no duplicate execution): guarded
/// exactly like `scheduled_intent_release` — `WHERE id = ?1 AND status =
/// 'claimed'` — so this can only succeed on a row the caller itself just
/// claimed. A stale or duplicate reschedule call against a row that has
/// since moved on (claimed by another cycle, or already cancelled) affects
/// zero rows; the caller checks the returned bool, the same contract
/// `scheduled_intent_claim` already established.
#[command]
pub fn scheduled_intent_reschedule(
    id: String,
    next_fire_at: i64,
    result_summary: Option<String>,
) -> Result<bool, String> {
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    let rows = database::execute(
        "UPDATE scheduled_intents SET status = 'pending', fire_at = ?1, fired_at = ?2, result_summary = ?3, updated_at = ?4 \
         WHERE id = ?5 AND status = 'claimed'",
        &[&next_fire_at, &now, &summary, &now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// Stamp the outcome of ONE Mission evaluation (ATLAS_EVOLUTION_PLAN.md
/// Delivery 6). Same claim guard as `scheduled_intent_reschedule`: only the
/// caller whose `claim()` won may write, so two activations (an event and the
/// fallback sweep landing together) cannot both apply an evaluation.
///
/// Deliberately does NOT touch `status`: a Mission's lifecycle stays
/// pending/paused/cancelled, and its outcome lives in `mission_status`. Rows
/// whose Mission has reached a terminal outcome are excluded by the evaluator
/// itself, not by a second status vocabulary here.
#[command]
pub fn scheduled_intent_update_mission(
    id: String,
    mission_status: String,
    last_status: String,
    last_impact: String,
    next_fire_at: i64,
    result_summary: Option<String>,
) -> Result<bool, String> {
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    let rows = database::execute(
        // `status = 'pending'` is load-bearing and was MISSING in the first cut:
        // `claim()` moves the row to `claimed`, and without re-arming it here the
        // Mission stayed `claimed` forever — invisible to BOTH activation paths
        // (`list(...,'pending')` and the event matcher's pending check) after its
        // very first evaluation. Caught by the native Mission E2E, which the unit
        // tests could not see because they stub this command.
        "UPDATE scheduled_intents SET status = 'pending', mission_status = ?1, mission_last_status = ?2, mission_last_impact = ?3, fire_at = ?4, fired_at = ?5, result_summary = ?6, updated_at = ?7 \
         WHERE id = ?8 AND status = 'claimed'",
        &[&mission_status, &last_status, &last_impact, &next_fire_at, &now, &summary, &now, &id],
    )
    .map_err(|e| e.to_string())?;
    Ok(rows > 0)
}

/// User-initiated lifecycle change — Pause / Resume / Cancel from the Atlas
/// Commitments UI. Deliberately separate from `scheduled_intent_resolve`:
/// that command records what the RUNNER did (always stamps `fired_at` +
/// `result_summary`), whereas pausing or resuming a Routine is not an
/// evaluation outcome at all and must not be recorded as one. A plain,
/// unconditional status write — no claim guard, because a human clicking a
/// button is not racing the runner's own claim/release cycle the way two
/// evaluation passes could.
///
/// Restricted to the three states a management action can actually set —
/// never `fired`/`claimed`/`expired`, which are runner-owned outcomes, not
/// user choices.
#[command]
pub fn scheduled_intent_set_status(id: String, status: String) -> Result<ScheduledIntent, String> {
    if status != "pending" && status != "paused" && status != "cancelled" {
        return Err(format!(
            "status must be \"pending\", \"paused\" or \"cancelled\" for a user-initiated change, got \"{}\"",
            status
        ));
    }
    let now = now_ms();
    database::execute(
        "UPDATE scheduled_intents SET status = ?1, updated_at = ?2 WHERE id = ?3",
        &[&status, &now, &id],
    )
    .map_err(|e| e.to_string())?;

    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.query_row(
        "SELECT * FROM scheduled_intents WHERE id = ?1",
        [&id],
        map_intent,
    )
    .map_err(|_| format!("Scheduled intent {} not found", id))
}

#[command]
pub fn scheduled_intent_delete(id: String) -> Result<usize, String> {
    // Rows affected: 0 rows != success.
    database::execute("DELETE FROM scheduled_intents WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())
}

// ── Entity links ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone, ts_rs::TS)]
#[ts(export, export_to = "../../src/renderer/lib/bindings/")]
#[serde(rename_all = "camelCase")]
pub struct EntityLink {
    pub id: String,
    pub project_id: Option<String>,
    pub from_type: String,
    pub from_id: String,
    pub to_type: String,
    pub to_id: String,
    /// `affects` | `blocks` | `arises_from` | `discusses` | `supersedes`
    pub relation: String,
    pub note: String,
    pub created_at: i64,
}

fn map_link(row: &rusqlite::Row) -> rusqlite::Result<EntityLink> {
    Ok(EntityLink {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        from_type: row.get("from_type")?,
        from_id: row.get("from_id")?,
        to_type: row.get("to_type")?,
        to_id: row.get("to_id")?,
        relation: row.get("relation")?,
        note: row.get("note")?,
        created_at: row.get("created_at")?,
    })
}

#[command]
pub fn entity_link_create(data: serde_json::Value) -> Result<EntityLink, String> {
    let now = now_ms();
    let link = EntityLink {
        id: format!("el_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id: data
            .get("projectId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        from_type: str_field(&data, "fromType", ""),
        from_id: str_field(&data, "fromId", ""),
        to_type: str_field(&data, "toType", ""),
        to_id: str_field(&data, "toId", ""),
        relation: str_field(&data, "relation", "affects"),
        note: str_field(&data, "note", ""),
        created_at: now,
    };

    if link.from_type.is_empty() || link.from_id.is_empty() || link.to_type.is_empty() || link.to_id.is_empty() {
        return Err("fromType, fromId, toType and toId are all required".to_string());
    }

    // A link that already exists is not an error — asserting the same edge twice
    // is idempotent, and refusing would make the caller handle a non-problem.
    database::execute(
        "INSERT OR IGNORE INTO entity_links (id, project_id, from_type, from_id, to_type, to_id, relation, note, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        &[
            &link.id, &link.project_id, &link.from_type, &link.from_id,
            &link.to_type, &link.to_id, &link.relation, &link.note, &link.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(link)
}

/// Edges touching one row, in either direction.
///
/// Both directions matter: an RFI wants to know what it affects, and a task
/// wants to know what is holding it up. A caller should never have to ask twice.
#[command]
pub fn entity_link_list(
    entity_type: Option<String>,
    entity_id: Option<String>,
    project_id: Option<String>,
) -> Result<Vec<EntityLink>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let (sql, args): (String, Vec<Box<dyn rusqlite::ToSql>>) = match (entity_type, entity_id, project_id) {
        (Some(t), Some(i), _) => (
            "SELECT * FROM entity_links WHERE (from_type = ?1 AND from_id = ?2) OR (to_type = ?1 AND to_id = ?2) ORDER BY created_at DESC".to_string(),
            vec![Box::new(t), Box::new(i)],
        ),
        (_, _, Some(p)) => (
            "SELECT * FROM entity_links WHERE project_id = ?1 ORDER BY created_at DESC".to_string(),
            vec![Box::new(p)],
        ),
        _ => (
            "SELECT * FROM entity_links ORDER BY created_at DESC LIMIT 500".to_string(),
            vec![],
        ),
    };

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn rusqlite::ToSql> = args.iter().map(|b| b.as_ref()).collect();
    let rows = stmt
        .query_map(refs.as_slice(), map_link)
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[command]
pub fn entity_link_delete(id: String) -> Result<usize, String> {
    // Rows affected: 0 rows != success.
    database::execute("DELETE FROM entity_links WHERE id = ?1", &[&id])
        .map_err(|e| e.to_string())
}

// ── Site photos (schema v27) ─────────────────────────────────────────────────
//
// Photo RECORDS used to live in localStorage while the images sat on disk, so
// they were in no backup and invisible to everything outside the renderer. The
// service reads and writes the whole set at once (it always did, against
// localStorage), so `site_photo_sync` mirrors exactly that: upsert everything
// given, delete anything no longer present. Same semantics as the localStorage
// write it replaces, which is what makes the swap safe.

/// Replace the stored photo set with `photos`.
///
/// Deliberately whole-set rather than per-row: the caller has always had the
/// full array in hand, and a partial upsert would leave deletions to a second
/// call that could fail independently.
#[command]
pub fn site_photo_sync(photos: Vec<serde_json::Value>) -> Result<usize, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    let mut keep: Vec<String> = Vec::with_capacity(photos.len());
    for photo in &photos {
        let id = photo.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if id.is_empty() {
            continue;
        }
        let str_of = |k: &str, d: &str| {
            photo.get(k).and_then(|v| v.as_str()).unwrap_or(d).to_string()
        };
        // capturedAt arrives as an ISO string from the renderer Date; keep it
        // sortable as epoch ms and fall back to now rather than dropping a photo
        // because its timestamp is unparseable.
        let captured = photo
            .get("capturedAt")
            .and_then(|v| v.as_str())
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|d| d.timestamp_millis())
            .or_else(|| photo.get("capturedAt").and_then(|v| v.as_i64()))
            .unwrap_or(now);

        conn.execute(
            "INSERT INTO site_photos
               (id, project_id, task_id, file_name, file_path, category, status,
                captured_at, data, created_at, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
             ON CONFLICT(id) DO UPDATE SET
               project_id=excluded.project_id, task_id=excluded.task_id,
               file_name=excluded.file_name, file_path=excluded.file_path,
               category=excluded.category, status=excluded.status,
               captured_at=excluded.captured_at, data=excluded.data,
               updated_at=excluded.updated_at",
            rusqlite::params![
                id,
                str_of("projectId", ""),
                photo.get("taskId").and_then(|v| v.as_str()),
                str_of("fileName", ""),
                str_of("filePath", ""),
                str_of("category", "other"),
                str_of("status", "pending"),
                captured,
                serde_json::to_string(photo).unwrap_or_else(|_| "{}".to_string()),
                now,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;
        keep.push(id);
    }

    // Delete anything the caller no longer has. Done last so a failure above
    // cannot remove a row whose replacement never landed.
    if keep.is_empty() {
        conn.execute("DELETE FROM site_photos", []).map_err(|e| e.to_string())?;
    } else {
        let placeholders = keep.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        let sql = format!("DELETE FROM site_photos WHERE id NOT IN ({})", placeholders);
        let params: Vec<&dyn rusqlite::ToSql> =
            keep.iter().map(|k| k as &dyn rusqlite::ToSql).collect();
        conn.execute(&sql, params.as_slice()).map_err(|e| e.to_string())?;
    }

    Ok(keep.len())
}

/// Every stored photo record, newest first.
#[command]
pub fn site_photo_list() -> Result<Vec<serde_json::Value>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT data FROM site_photos ORDER BY captured_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        let raw = r.map_err(|e| e.to_string())?;
        // A single unparseable row must not hide every other photo.
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
            out.push(v);
        }
    }
    Ok(out)
}

// ── App state (schema v28) ───────────────────────────────────────────────────
//
// A generic key/value home for renderer records that had no table and were
// therefore in no backup. Deliberately dumb: the renderer owns the shape, this
// owns durability.

/// Store one key. An empty value deletes it rather than leaving a tombstone.
#[command]
pub fn app_state_set(key: String, value: String) -> Result<(), String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let now = chrono::Utc::now().timestamp_millis();

    if value.is_empty() {
        conn.execute("DELETE FROM app_state WHERE key = ?1", rusqlite::params![key])
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    conn.execute(
        "INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![key, value, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Read one key. `None` when absent — the caller decides what a missing value
/// means, rather than being handed an empty string that could be a real value.
#[command]
pub fn app_state_get(key: String) -> Result<Option<String>, String> {
    let guard = database::get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    let mut stmt = conn
        .prepare("SELECT value FROM app_state WHERE key = ?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(rusqlite::params![key]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(r) => Ok(Some(r.get(0).map_err(|e| e.to_string())?)),
        None => Ok(None),
    }
}

// ── Automatic backup status (schema v28 keys) ────────────────────────────────

/// What the scheduler has done, for the Settings panel.
///
/// A backup system that fails quietly is worse than none — it converts "I have
/// no backups" into "I believe I have backups" — so the last error is surfaced
/// rather than only logged.
#[command]
pub fn backup_status() -> Result<serde_json::Value, String> {
    let get = |k: &str| app_state_get(k.to_string()).ok().flatten();
    // The two manual outcomes are stored as JSON blobs; parse failure yields
    // null rather than an error, because a corrupt record must not stop the
    // panel showing the other two.
    let parse = |k: &str| {
        get(k).and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
    };

    Ok(serde_json::json!({
        "lastRunAt": get(crate::scheduled_backup::KEY_LAST_RUN)
            .and_then(|s| s.parse::<i64>().ok()),
        "lastPath": get(crate::scheduled_backup::KEY_LAST_PATH),
        "lastError": get(crate::scheduled_backup::KEY_LAST_ERROR)
            .filter(|s| !s.is_empty()),
        "lastExport": parse("backup.lastExport"),
        "lastRestore": parse("backup.lastRestore"),
    }))
}

/// Write an automatic-style backup immediately, to the configured folder.
///
/// Separate from `export_backup`, which asks for a destination: this is the
/// "prove the schedule works" button, and it must exercise the same path the
/// scheduler does rather than a parallel one.
#[command]
pub fn backup_run_now(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let settings = crate::commands::settings_get()?;
    let dir = tauri::Manager::path(&app)
        .app_data_dir()
        .map_err(|e| format!("could not locate the app data directory: {}", e))?;
    // Honor GUNNARS_DB_PATH isolation the same way the scheduler does — see
    // scheduled_backup::resolve_data_dir. Without this, "Back up now" under an
    // isolated test database still writes into the real %APPDATA% backups
    // folder and copies real library/photos content into it.
    let dir = crate::scheduled_backup::resolve_data_dir(&dir);
    let path = crate::scheduled_backup::run_now(&dir, settings.backup_location.as_deref())?;
    Ok(serde_json::json!({ "success": true, "path": path }))
}

#[cfg(test)]
mod scheduled_intent_claim_tests {
    //! Stage 2D (N8) — proves the atomic claim closes the check-then-act
    //! race `scheduled_intent_due` + `scheduled_intent_resolve` used to
    //! leave open: two callers racing on the SAME row could both see it
    //! `pending`, both act, and both `resolve` (whose UPDATE had no guard).
    //! This is exactly-once at the database layer — the layer any number
    //! of racing callers (two overlapping cycles within one process, or,
    //! before Stage 2D's single-instance guard, two app processes) must
    //! funnel through.
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!("gn_intent_claim_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_pending_intent(id: &str, updated_at: i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, result_summary, created_at, updated_at) \
             VALUES (?1, NULL, 'reminder', 'Test', '', 0, 'always', '', 'notify', '{}', 'pending', '', 0, ?2)",
            rusqlite::params![id, updated_at],
        ).unwrap();
    }

    fn status_of(id: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT status FROM scheduled_intents WHERE id = ?1", rusqlite::params![id], |r| r.get(0)).unwrap()
    }

    /// The core exactly-once proof: of two callers racing to claim the
    /// SAME pending intent, exactly one wins.
    #[test]
    fn only_one_of_two_racing_claims_succeeds() {
        init_test_db("race");
        insert_pending_intent("i1", 0);

        let first = scheduled_intent_claim("i1".to_string()).unwrap();
        let second = scheduled_intent_claim("i1".to_string()).unwrap();

        assert!(first, "the first claim must win");
        assert!(!second, "a second claim on an already-claimed row must lose, not also win");
        assert_eq!(status_of("i1"), "claimed");
    }

    /// Claiming an intent that does not exist, or is not pending
    /// (already fired/expired/claimed), must fail rather than silently
    /// succeed — a claim is a real compare-and-swap, not a no-op success.
    #[test]
    fn claiming_a_nonexistent_or_non_pending_intent_fails() {
        init_test_db("nonexistent");
        assert!(!scheduled_intent_claim("ghost".to_string()).unwrap());

        insert_pending_intent("i2", 0);
        scheduled_intent_release_stale_claims(0).unwrap(); // no-op, nothing claimed yet
        assert!(scheduled_intent_claim("i2".to_string()).unwrap()); // now claimed
        assert!(!scheduled_intent_claim("i2".to_string()).unwrap()); // already claimed — fails
    }

    /// release() reverts a claim so the SAME caller can retry after a
    /// caught failure — proving the crash-recovery half of the fix.
    #[test]
    fn release_reverts_a_claim_to_pending() {
        init_test_db("release");
        insert_pending_intent("i3", 0);
        assert!(scheduled_intent_claim("i3".to_string()).unwrap());
        assert_eq!(status_of("i3"), "claimed");

        let released = scheduled_intent_release("i3".to_string()).unwrap();
        assert!(released);
        assert_eq!(status_of("i3"), "pending");

        // And now claimable again — the retry this exists to enable.
        assert!(scheduled_intent_claim("i3".to_string()).unwrap());
    }

    /// The stale-claim sweep recovers a claim old enough to be an orphan
    /// from a crashed process, but leaves a fresh, genuinely in-progress
    /// claim alone — the crash-recovery guarantee without cannibalizing a
    /// real in-flight claim.
    #[test]
    fn stale_claim_sweep_recovers_old_claims_but_not_fresh_ones() {
        let path = init_test_db("stale");
        insert_pending_intent("old", 0);
        insert_pending_intent("fresh", 0);
        assert!(scheduled_intent_claim("old".to_string()).unwrap());
        assert!(scheduled_intent_claim("fresh".to_string()).unwrap());

        // Backdate "old"'s updated_at to look like a claim from 10 minutes
        // ago; leave "fresh" claimed just now.
        {
            let guard = database::get_connection();
            let conn = guard.as_ref().unwrap();
            let ten_min_ago = chrono::Utc::now().timestamp_millis() - 10 * 60_000;
            conn.execute("UPDATE scheduled_intents SET updated_at = ?1 WHERE id = 'old'", rusqlite::params![ten_min_ago]).unwrap();
        }
        let _ = path; // keep the temp db alive for the duration of this test

        let recovered = scheduled_intent_release_stale_claims(5 * 60_000).unwrap();
        assert_eq!(recovered, 1, "exactly the old claim is recovered");
        assert_eq!(status_of("old"), "pending", "old claim recovered to pending");
        assert_eq!(status_of("fresh"), "claimed", "fresh claim must survive the sweep");
    }
}

#[cfg(test)]
mod routine_tests {
    //! ATLAS_EVOLUTION_PLAN.md Delivery 2 — Atlas Routines. `reschedule()` is
    //! the non-terminal counterpart to `resolve()`: a Routine's evaluation
    //! cycle must be exactly-once at the database layer for the SAME reason
    //! `scheduled_intent_claim_tests` above proves it for the one-shot path —
    //! these tests prove the NEW mechanism against a real on-disk SQLite
    //! database, not a mock, so a disabled or loosened guard would actually
    //! be caught.
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!("gn_intent_routine_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn status_of(id: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT status FROM scheduled_intents WHERE id = ?1", rusqlite::params![id], |r| r.get(0)).unwrap()
    }

    fn fire_at_of(id: &str) -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT fire_at FROM scheduled_intents WHERE id = ?1", rusqlite::params![id], |r| r.get(0)).unwrap()
    }

    fn create_routine(id_hint: &str, fire_at: i64) -> String {
        let intent = scheduled_intent_create(serde_json::json!({
            "title": format!("Routine {}", id_hint),
            "fireAt": fire_at,
            "commitmentKind": "routine",
            "recurrenceRule": {"type": "daily", "hour": 8, "minute": 0},
        }))
        .unwrap();
        intent.id
    }

    #[test]
    fn create_defaults_commitment_kind_to_deferred_and_recurrence_rule_to_none() {
        init_test_db("create_default");
        let intent = scheduled_intent_create(serde_json::json!({ "title": "Plain", "fireAt": 0 })).unwrap();
        assert_eq!(intent.commitment_kind, "deferred");
        assert_eq!(intent.recurrence_rule, None);
    }

    #[test]
    fn create_accepts_routine_kind_and_round_trips_the_recurrence_rule_as_json_text() {
        init_test_db("create_routine");
        let intent = scheduled_intent_create(serde_json::json!({
            "title": "Weekly review",
            "fireAt": 0,
            "commitmentKind": "routine",
            "recurrenceRule": {"type": "weekly", "weekday": 1, "hour": 8, "minute": 0},
        }))
        .unwrap();
        assert_eq!(intent.commitment_kind, "routine");
        let stored: serde_json::Value = serde_json::from_str(&intent.recurrence_rule.unwrap()).unwrap();
        assert_eq!(stored["weekday"], 1);
    }

    #[test]
    fn create_rejects_an_unknown_commitment_kind_rather_than_storing_it() {
        init_test_db("create_reject");
        // "mission" used to be the unknown value here. It is a REAL kind since
        // schema v33 (Delivery 6), so the test now uses a value that will never
        // be one — otherwise it would silently stop proving anything.
        let result = scheduled_intent_create(serde_json::json!({
            "title": "Bad kind",
            "fireAt": 0,
            "commitmentKind": "missionary",
        }));
        assert!(result.is_err(), "an unrecognised commitmentKind must be refused, not silently stored");
        let err = result.unwrap_err();
        assert!(
            err.contains("mission"),
            "the refusal must name the vocabulary it accepts, got: {}",
            err
        );
    }

    /// The re-arm rule: `claim()` moves a row to `claimed`, and a Mission
    /// evaluation must put it BACK to `pending`. Without this the Mission is
    /// invisible to BOTH activation paths after its first evaluation — the
    /// defect the native Mission E2E caught. Unit tests could not see it: they
    /// stub this command.
    #[test]
    fn update_mission_rearms_the_row_so_it_can_be_evaluated_again() {
        init_test_db("mission_rearm");
        let created = scheduled_intent_create(serde_json::json!({
            "title": "Mission",
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
            "missionStatus": "active",
            "missionTargetType": "rfi",
            "missionTargetId": "rfi-1",
        }))
        .expect("create");
        assert!(scheduled_intent_claim(created.id.clone()).expect("claim"));

        let applied = scheduled_intent_update_mission(
            created.id.clone(),
            "needs_attention".into(),
            "under_review".into(),
            "watch".into(),
            999,
            Some("ok".into()),
        )
        .expect("update");
        assert!(applied, "the claimed row must accept the outcome");

        let rows = scheduled_intent_list(None, Some("pending".into())).expect("list");
        let row = rows
            .iter()
            .find(|r| r.id == created.id)
            .expect("the Mission must be PENDING again, or no activation path can ever see it");
        assert_eq!(row.status, "pending");
        assert_eq!(row.mission_status, "needs_attention");
        assert_eq!(row.mission_last_status, "under_review");
        assert_eq!(row.fire_at, 999);
    }

    /// Delivery 6: a Mission with no canonical target can never be evaluated, so
    /// it must be refused at the boundary rather than stored as an inert row.
    #[test]
    fn create_rejects_a_mission_without_a_target_or_status() {
        init_test_db("create_mission_reject");
        let result = scheduled_intent_create(serde_json::json!({
            "title": "Half a Mission",
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
        }));
        assert!(result.is_err(), "a Mission with no target/status must be refused");

        // …and the SAME shape with both present IS accepted, so the guard is
        // doing the work rather than the whole path being broken.
        let ok = scheduled_intent_create(serde_json::json!({
            "title": "A real Mission",
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
            "missionStatus": "active",
            "missionTargetType": "rfi",
            "missionTargetId": "rfi-1",
        }));
        assert!(ok.is_ok(), "a complete Mission must be accepted: {:?}", ok.err());
        let m = ok.unwrap();
        assert_eq!(m.commitment_kind, "mission");
        assert_eq!(m.mission_status, "active");
        assert_eq!(m.mission_target_id, "rfi-1");
    }

    /// The core exactly-once proof for Routines, mirroring
    /// `only_one_of_two_racing_claims_succeeds` above: of two callers racing
    /// to reschedule the SAME claimed row, exactly one may succeed. Proven
    /// non-vacuous by the next test, which shows WHY the `status = 'claimed'`
    /// clause is load-bearing rather than decorative.
    #[test]
    fn only_one_of_two_racing_reschedules_succeeds() {
        init_test_db("reschedule_race");
        let id = create_routine("race", 0);
        assert!(scheduled_intent_claim(id.clone()).unwrap());

        let first = scheduled_intent_reschedule(id.clone(), 1_000_000, Some("first".into())).unwrap();
        let second = scheduled_intent_reschedule(id.clone(), 2_000_000, Some("second".into())).unwrap();

        assert!(first, "the first reschedule (against a genuinely claimed row) must win");
        assert!(!second, "a second reschedule against the now-pending row must lose, not also apply");
        // The FIRST caller's fire_at is what stuck — a second, later-arriving
        // caller cannot silently overwrite it.
        assert_eq!(fire_at_of(&id), 1_000_000);
        assert_eq!(status_of(&id), "pending");
    }

    /// Non-vacuous evidence for the test above: reschedule on a row that was
    /// NEVER claimed (still plain `pending`) must also fail — the guard is
    /// `status = 'claimed'`, not merely "the id exists". Without this clause,
    /// any caller could reschedule an intent it never claimed at all.
    #[test]
    fn reschedule_fails_on_a_row_that_is_pending_but_never_claimed() {
        init_test_db("reschedule_unclaimed");
        let id = create_routine("unclaimed", 0);
        // Deliberately no claim() call here.
        let ok = scheduled_intent_reschedule(id.clone(), 1_000_000, None).unwrap();
        assert!(!ok, "a row that was never claimed must not be reschedulable");
        assert_eq!(status_of(&id), "pending", "untouched — still exactly as it was");
    }

    #[test]
    fn reschedule_fails_on_a_row_that_was_already_cancelled() {
        init_test_db("reschedule_cancelled");
        let id = create_routine("cancelled", 0);
        assert!(scheduled_intent_claim(id.clone()).unwrap());
        // Simulate a user cancelling the routine mid-cycle via the OTHER path.
        scheduled_intent_set_status(id.clone(), "cancelled".to_string()).unwrap();

        let ok = scheduled_intent_reschedule(id.clone(), 1_000_000, None).unwrap();
        assert!(!ok, "a cancelled routine must never be resurrected back to pending by a stale reschedule");
        assert_eq!(status_of(&id), "cancelled");
    }

    #[test]
    fn reschedule_on_a_genuinely_claimed_row_advances_fire_at_and_returns_to_pending() {
        init_test_db("reschedule_ok");
        let id = create_routine("ok", 0);
        assert!(scheduled_intent_claim(id.clone()).unwrap());

        let ok = scheduled_intent_reschedule(id.clone(), 999_999, Some("evaluated".into())).unwrap();
        assert!(ok);
        assert_eq!(status_of(&id), "pending", "back to pending — never a terminal status");
        assert_eq!(fire_at_of(&id), 999_999);
    }

    #[test]
    fn set_status_allows_only_the_three_user_initiated_states() {
        init_test_db("set_status_validate");
        let id = create_routine("validate", 0);
        assert!(scheduled_intent_set_status(id.clone(), "paused".to_string()).is_ok());
        assert!(scheduled_intent_set_status(id.clone(), "pending".to_string()).is_ok());
        assert!(scheduled_intent_set_status(id.clone(), "cancelled".to_string()).is_ok());
        // Runner-owned outcomes must never be reachable through the
        // user-management command — that would let a UI action bypass
        // resolve()/reschedule()'s own bookkeeping (fired_at/result_summary).
        assert!(scheduled_intent_set_status(id.clone(), "fired".to_string()).is_err());
        assert!(scheduled_intent_set_status(id.clone(), "claimed".to_string()).is_err());
    }

    #[test]
    fn pause_then_resume_round_trips_without_disturbing_fire_at() {
        init_test_db("pause_resume");
        let id = create_routine("pr", 555_555);
        scheduled_intent_set_status(id.clone(), "paused".to_string()).unwrap();
        assert_eq!(status_of(&id), "paused");
        assert_eq!(fire_at_of(&id), 555_555, "pausing must not touch fire_at");

        scheduled_intent_set_status(id.clone(), "pending".to_string()).unwrap();
        assert_eq!(status_of(&id), "pending");
        assert_eq!(fire_at_of(&id), 555_555, "resuming must not touch fire_at either");
    }
}
