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
    /// `pending` | `claimed` | `delivering` | `delivery_unconfirmed` |
    /// `paused` | `fired` | `cancelled` | `expired`.
    ///
    /// `delivering` is the durable pre-send marker; `delivery_unconfirmed` is a
    /// terminal outcome for an attempt that began but could not be confirmed
    /// (B3). The latter is never retried automatically — only an explicit user
    /// retry moves it back to `pending`.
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

/// Refuse to arm a project-bound Mission or event Watch on a project Atlas may
/// not manage.
///
/// N-01: the renderer's onboarding door (`startRfiResolutionMonitoring` /
/// `startDeliverableIssuanceMonitoring`) called this command directly, so the
/// tool-executor lifecycle gate never ran and a Mission was persisted on a
/// Frozen project. A renderer-only guard is not enough where a native command
/// can write, so the rule is enforced at the persistence boundary too. It
/// deliberately does NOT touch plain reminders/routines: a commitment the user
/// asked Atlas to keep is not project management, and the established policy
/// lets those keep firing on a parked project.
///
/// An absent project is left alone — a global/non-project intent has no
/// lifecycle to consult. A named project that does not exist is refused, because
/// a project-bound commitment that cannot resolve its project can never be
/// evaluated.
///
/// Takes the caller's `Connection` so the read can run inside the SAME
/// transaction as the INSERT. Two separate mutex acquisitions leave a
/// time-of-check/time-of-use gap: a concurrent `project_lifecycle_set` can
/// commit `frozen` between the read and the INSERT, persisting the Mission N-01
/// exists to prevent. `scheduled_intent_create` therefore calls this from
/// `database::with_transaction` (`BEGIN IMMEDIATE`), which holds the write lock
/// across both statements.
fn enforce_commitment_project_authority(
    conn: &rusqlite::Connection,
    project_id: Option<&str>,
    commitment_kind: &str,
    trigger_kind: &str,
) -> Result<(), String> {
    let is_mission = commitment_kind == "mission" || trigger_kind == "mission";
    let is_watch = trigger_kind == "event";
    if !is_mission && !is_watch {
        return Ok(());
    }
    let Some(id) = project_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(());
    };

    let row = match conn.query_row(
        "SELECT name, lifecycle, status FROM projects WHERE id = ?1",
        rusqlite::params![id],
        |r| {
            Ok((
                r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                r.get::<_, Option<String>>(2)?.unwrap_or_default(),
            ))
        },
    ) {
        Ok(v) => v,
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            return Err(format!(
                "No project with id {} exists, so nothing was created. Nothing was changed.",
                id
            ));
        }
        Err(e) => return Err(e.to_string()),
    };

    let (name, lifecycle_raw, status_raw) = row;
    let named = if name.trim().is_empty() {
        id.to_string()
    } else {
        format!("\"{}\"", name.trim())
    };

    // `null` / empty is the schema's own default (v38 normalises it), matching
    // `parseProjectLifecycle` on the renderer. An UNRECOGNISED value fails
    // closed: it cannot be shown to authorise management.
    let lifecycle = lifecycle_raw.trim().to_lowercase();
    if !lifecycle.is_empty() && lifecycle != "active" {
        let message = match lifecycle.as_str() {
            "frozen" => format!(
                "{} is frozen — Atlas does not manage it and cannot arm a Mission or Watch. Reactivate the project first.",
                named
            ),
            "closed" => format!(
                "{} is closed — Atlas does not manage it and cannot arm a Mission or Watch. Reopen the project first.",
                named
            ),
            _ => format!(
                "{} has an unrecognised project state, so Atlas will not arm a Mission or Watch. Set it to Active, Frozen or Closed first.",
                named
            ),
        };
        return Err(format!("{} Nothing was changed.", message));
    }

    let status = status_raw.trim().to_lowercase().replace('-', "_");
    if ["completed", "archived", "cancelled"].contains(&status.as_str()) {
        return Err(format!(
            "{} is finished (archived, completed or cancelled) — Atlas does not manage it and cannot arm a Mission or Watch. Nothing was changed.",
            named
        ));
    }

    Ok(())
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

    let project_id = data
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    // N-01 — the persistence-boundary lifecycle authority. A Mission or an
    // event Watch is project MANAGEMENT; the direct onboarding path called this
    // command without the tool executor's gate. The check and the INSERT run in
    // ONE `BEGIN IMMEDIATE` transaction (below), so a concurrent freeze cannot
    // interleave between them. Plain reminders/routines and non-project intents
    // are deliberately unaffected.
    let intent = ScheduledIntent {
        id: format!("si_{}_{}", now, uuid::Uuid::new_v4().simple()),
        project_id,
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

    // ONE transaction: the lifecycle decision and the row write must be atomic.
    // A separate read (its own mutex scope) followed by this INSERT is a
    // time-of-check/time-of-use gap — a concurrent `project_lifecycle_set`
    // commits `frozen` in between, and a Mission the policy refuses is persisted
    // anyway. `BEGIN IMMEDIATE` takes the write lock before the read, so the
    // project row cannot change until this transaction ends.
    database::with_transaction(|conn| {
        enforce_commitment_project_authority(
            conn,
            intent.project_id.as_deref(),
            &intent.commitment_kind,
            &intent.trigger_kind,
        )?;
        // The explicit trait-object slice is required here: `database::execute`
        // took `&[&dyn ToSql]`, but `Connection::execute` infers the element
        // type from the array and a `&Option<String>` cannot coerce to `&String`.
        let params: &[&dyn rusqlite::ToSql] = &[
            &intent.id, &intent.project_id, &intent.kind, &intent.title, &intent.detail,
            &intent.fire_at, &intent.condition_type, &intent.condition_target_id,
            &intent.action, &intent.action_payload, &intent.status,
            &intent.fired_at, &intent.result_summary, &intent.created_at, &intent.updated_at,
            &intent.commitment_kind, &intent.recurrence_rule,
            &intent.trigger_kind, &intent.event_type, &intent.event_filter,
            &intent.mission_kind, &intent.mission_status, &intent.mission_objective,
            &intent.mission_target_type, &intent.mission_target_id, &intent.mission_deadline_at,
            &intent.mission_last_status, &intent.mission_last_impact, &intent.mission_monitor_impact,
        ];
        conn.execute(
            "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, fired_at, result_summary, created_at, updated_at, commitment_kind, recurrence_rule, trigger_kind, event_type, event_filter, mission_kind, mission_status, mission_objective, mission_target_type, mission_target_id, mission_deadline_at, mission_last_status, mission_last_impact, mission_monitor_impact) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29)",
            params,
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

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

/// Read the columns a transition has to validate, inside a transaction.
///
/// Returns `(status, updated_at, mission_kind)`. `mission_kind` is `''` for
/// every non-Mission row.
fn transition_state(
    conn: &rusqlite::Connection,
    id: &str,
) -> Result<(String, i64, String), String> {
    conn.query_row(
        "SELECT status, updated_at, mission_kind FROM scheduled_intents WHERE id = ?1",
        rusqlite::params![id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )
    .map_err(|_| format!("Scheduled intent {} not found", id))
}

/// The claim-owned transition stamp.
///
/// `MAX(now, updated_at + 1)` makes every transition STRICTLY later than the
/// one before it, so a claim/attempt token can never be reissued — the
/// property that lets the token below act as caller fencing (see
/// `scheduled_intent_claim`).
const STAMP_NEXT: &str = "MAX(?1, updated_at + 1)";

/// Atomically claim one due intent before acting on it, and return the claim
/// TOKEN.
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
/// exactly one UPDATE affects a row and the other affects zero.
///
/// **The token is the fence.** `status = 'claimed'` alone proves only that
/// SOME runner holds the row — a claimant that was released by the stale-claim
/// sweep and then re-claimed by another runner would still see `claimed`. The
/// returned value is this claim's `updated_at`, which every transition
/// (`begin_delivery`, `resolve`, `reschedule`, `release`, `update_mission`)
/// must present; it is strictly monotonic, so a replaced claim can never
/// accept the old claimant's token. `None` means this caller did not win.
#[command]
pub fn scheduled_intent_claim(id: String) -> Result<Option<i64>, String> {
    let now = now_ms();
    database::with_transaction(|conn| {
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = 'claimed', updated_at = {} WHERE id = ?2 AND status = 'pending'",
                    STAMP_NEXT
                ),
                rusqlite::params![now, &id],
            )
            .map_err(|e| e.to_string())?;
        if rows == 0 {
            return Ok(None);
        }
        let token: i64 = conn
            .query_row(
                "SELECT updated_at FROM scheduled_intents WHERE id = ?1",
                rusqlite::params![&id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(Some(token))
    })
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
    let now = now_ms();
    let cutoff = now - older_than_ms;
    database::execute(
        &format!(
            "UPDATE scheduled_intents SET status = 'pending', updated_at = {} WHERE status = 'claimed' AND updated_at < ?2",
            STAMP_NEXT
        ),
        &[&now, &cutoff],
    )
    .map_err(|e| e.to_string())
}

/// Mark that this claimant is BEGINNING an external delivery attempt.
///
/// This is the durable pre-send marker the crash window needs. `claim()` alone
/// cannot distinguish "the process died before anything was sent" from "the
/// process died after the send began" — and those two states require opposite
/// recovery. A stale `claimed` row is safe to retry automatically; a stale
/// `delivering` row is not, because a notification may already have reached the
/// user.
///
/// Guarded by the CLAIM TOKEN (not merely `status = 'claimed'`): only the
/// caller that still owns the claim may move it to `delivering`. Returns the
/// DELIVERY token — the new `updated_at` this attempt owns — which the caller
/// must present to `resolve`/`reschedule` afterwards, because the transition
/// itself changes the row's stamp. `None` means the claim was lost or the row
/// is not claimable by this caller.
#[command]
pub fn scheduled_intent_begin_delivery(
    id: String,
    claim_token: i64,
) -> Result<Option<i64>, String> {
    let now = now_ms();
    database::with_transaction(|conn| {
        let (status, updated_at, _) = transition_state(conn, &id)?;
        if status != "claimed" || updated_at != claim_token {
            return Ok(None);
        }
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = 'delivering', updated_at = {} WHERE id = ?2 AND status = 'claimed' AND updated_at = ?3",
                    STAMP_NEXT
                ),
                rusqlite::params![now, &id, claim_token],
            )
            .map_err(|e| e.to_string())?;
        if rows == 0 {
            return Ok(None);
        }
        let token: i64 = conn
            .query_row(
                "SELECT updated_at FROM scheduled_intents WHERE id = ?1",
                rusqlite::params![&id],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(Some(token))
    })
}

/// Recover delivery attempts a crashed process never confirmed.
///
/// A row left in `delivering` past the stale interval means the app stopped
/// between "delivery began" and "delivery confirmed". We cannot know whether the
/// external send happened, so it is marked `delivery_unconfirmed` and is NEVER
/// automatically re-sent. `result_summary` carries the user-visible evidence;
/// the caller also records an Activity item. An explicit user retry moves it
/// back to `pending` through `scheduled_intent_set_status`.
///
/// Rows still in `claimed` are untouched here — `scheduled_intent_release_stale_claims`
/// owns those, and their recovery is a safe automatic retry (no delivery began).
#[command]
pub fn scheduled_intent_recover_stale_deliveries(
    older_than_ms: i64,
) -> Result<Vec<ScheduledIntent>, String> {
    let now = now_ms();
    let cutoff = now - older_than_ms;
    const SUMMARY: &str = "Delivery unconfirmed — the app stopped after a delivery attempt began, so it was not sent again automatically. Retry it if you want it delivered.";
    database::with_transaction(|conn| {
        let ids: Vec<String> = {
            let mut stmt = conn
                .prepare(
                    "SELECT id FROM scheduled_intents WHERE status = 'delivering' AND updated_at < ?1",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([cutoff], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        let mut recovered = Vec::with_capacity(ids.len());
        for id in ids {
            conn.execute(
                "UPDATE scheduled_intents SET status = 'delivery_unconfirmed', result_summary = ?1, updated_at = MAX(?2, updated_at + 1) \
                 WHERE id = ?3 AND status = 'delivering'",
                rusqlite::params![SUMMARY, now, id],
            )
            .map_err(|e| e.to_string())?;
            let row = conn
                .query_row(
                    "SELECT * FROM scheduled_intents WHERE id = ?1",
                    rusqlite::params![id],
                    map_intent,
                )
                .map_err(|e| e.to_string())?;
            recovered.push(row);
        }
        Ok(recovered)
    })
}

/// Release a claim back to `pending` after the claimed action failed —
/// e.g. the intent's condition check or delivery threw. Without this, a
/// crash between claim and resolve would strand the intent in `claimed`
/// forever (never retried, never reported) — the exact "stale lock bricks
/// recovery" failure Stage 2D's crash-recovery principle warns against.
///
/// Guarded by the CLAIM TOKEN: only a row this caller still owns may be
/// released. A row that has moved on (resolved by this caller, released by the
/// stale sweep, or re-claimed by another runner) is left alone and `false` is
/// returned. A `delivering` row is deliberately NOT releasable here: an attempt
/// began, so only `scheduled_intent_recover_stale_deliveries` may settle it
/// (`delivery_unconfirmed`), and an automatic retry must never follow a send
/// that may already have reached the user.
#[command]
pub fn scheduled_intent_release(id: String, claim_token: i64) -> Result<bool, String> {
    let now = now_ms();
    database::with_transaction(|conn| {
        let (status, updated_at, _) = transition_state(conn, &id)?;
        if status != "claimed" || updated_at != claim_token {
            return Ok(false);
        }
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = 'pending', updated_at = {} WHERE id = ?2 AND status = 'claimed' AND updated_at = ?3",
                    STAMP_NEXT
                ),
                rusqlite::params![now, &id, claim_token],
            )
            .map_err(|e| e.to_string())?;
        Ok(rows > 0)
    })
}

/// Mark a NON-MISSION intent resolved. `status` is `fired` or `expired` — the
/// two RUNNER outcomes. Everything else is refused:
///
///   * `pending`/`paused`/`claimed`/`delivering` are not outcomes at all;
///   * `fired`/`expired`/`cancelled`/`delivery_unconfirmed` as a SOURCE state
///     mean the claim is already settled, and resolving again would overwrite
///     it;
///   * `cancelled` as a target belongs to the user (`scheduled_intent_set_status`);
///   * `delivery_unconfirmed` belongs to `scheduled_intent_recover_stale_deliveries`.
///
/// Guarded by the CLAIM TOKEN, not merely `status IN ('claimed','delivering')`.
/// A claimant whose claim was released and replaced by another runner holds a
/// stale token and is refused — `status = 'claimed'` alone cannot tell the two
/// runners apart. A Mission row is refused outright: its lifecycle and its
/// outcome must move together, which `scheduled_intent_update_mission` owns.
#[command]
pub fn scheduled_intent_resolve(
    id: String,
    status: String,
    result_summary: Option<String>,
    claim_token: i64,
) -> Result<ScheduledIntent, String> {
    if status != "fired" && status != "expired" {
        return Err(format!(
            "a runner outcome must be \"fired\" or \"expired\", got \"{}\" — user lifecycle changes and delivery recovery have their own commands",
            status
        ));
    }
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    database::with_transaction(|conn| {
        let (current, updated_at, mission_kind) = transition_state(conn, &id)?;
        if updated_at != claim_token {
            return Err(format!(
                "cannot resolve commitment {}: its claim was lost or replaced (the caller holds an older claim) — nothing was changed",
                id
            ));
        }
        if current != "claimed" && current != "delivering" {
            return Err(format!(
                "cannot resolve commitment {}: its current status \"{}\" is not an active claim — nothing was changed",
                id, current
            ));
        }
        if !mission_kind.is_empty() {
            return Err(format!(
                "commitment {} is a Mission; its outcome and lifecycle must be written together by scheduled_intent_update_mission",
                id
            ));
        }
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = ?2, fired_at = ?3, result_summary = ?4, updated_at = {} \
                     WHERE id = ?5 AND status IN ('claimed','delivering') AND updated_at = ?6",
                    STAMP_NEXT
                ),
                rusqlite::params![now, &status, now, &summary, &id, claim_token],
            )
            .map_err(|e| e.to_string())?;
        if rows == 0 {
            return Err(format!(
                "cannot resolve commitment {}: the claim changed while it was being resolved — nothing was changed",
                id
            ));
        }
        conn.query_row(
            "SELECT * FROM scheduled_intents WHERE id = ?1",
            rusqlite::params![&id],
            map_intent,
        )
        .map_err(|e| e.to_string())
    })
}

/// Re-arm a Routine for its next occurrence — the non-terminal counterpart
/// to `scheduled_intent_resolve` above. A `deferred` intent's cycle ends at
/// `resolve()`; a `routine`'s does not, so this puts it back to `pending`
/// with `fire_at` advanced rather than moving it to a terminal status.
///
/// ALLOWED TRANSITIONS — exactly two, both requiring the caller's token:
///
///   * `claimed → pending` — the occurrence was evaluated and nothing was
///     dispatched (condition false, or a failed action that did not begin a
///     delivery).
///   * `delivering → pending` — the SAME claimant that began the delivery
///     attempt has completed the occurrence and re-arms the Routine. This is
///     not a blind stale-delivery retry: a stale `delivering` row has no live
///     token (the claimant is gone), so no caller can present it, and the
///     stale sweep settles the row as `delivery_unconfirmed` instead.
///
/// There is deliberately no boolean "confirmed" parameter. Authority is the
/// attempt TOKEN from `begin_delivery`: only the caller that owned the attempt
/// can reschedule it, and that caller is the one that observed the outcome.
/// Nothing else in the schema can distinguish "this attempt completed" from
/// "this attempt crashed" — the token IS that distinction.
///
/// ATLAS_EVOLUTION_PLAN.md Delivery 2, §9 (no duplicate execution): a stale or
/// duplicate call against a row that has since moved on affects zero rows; the
/// caller checks the returned bool.
#[command]
pub fn scheduled_intent_reschedule(
    id: String,
    next_fire_at: i64,
    result_summary: Option<String>,
    claim_token: i64,
) -> Result<bool, String> {
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    database::with_transaction(|conn| {
        let (status, updated_at, _) = transition_state(conn, &id)?;
        if updated_at != claim_token {
            return Ok(false);
        }
        if status != "claimed" && status != "delivering" {
            return Ok(false);
        }
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = 'pending', fire_at = ?2, fired_at = ?3, result_summary = ?4, updated_at = {} \
                     WHERE id = ?5 AND status IN ('claimed','delivering') AND updated_at = ?6",
                    STAMP_NEXT
                ),
                rusqlite::params![now, next_fire_at, now, &summary, &id, claim_token],
            )
            .map_err(|e| e.to_string())?;
        Ok(rows > 0)
    })
}

/// Write ONE Mission evaluation — the ONLY writer of a Mission's lifecycle and
/// outcome (ATLAS_EVOLUTION_PLAN.md Delivery 6).
///
/// A Mission has TWO durable axes and they must never diverge:
///
///   * `mission_status` — the OUTCOME (`active` | `needs_attention` |
///     `completed` | `blocked`);
///   * `status` — the ROW lifecycle. A live Mission is `pending` again (so both
///     activation paths can see it); a terminal one is `fired` (completed) or
///     `expired` (blocked).
///
/// The previous shape stamped the outcome with this command and then terminated
/// the row with `scheduled_intent_resolve`, a second unconditional write. If the
/// first write lost its claim, the second still overwrote the newer owner's
/// result — and if the second failed, the row was left `pending` with a
/// terminal `mission_status`. Both are now impossible: ONE guarded statement
/// writes both axes, and the lifecycle is DERIVED here from the outcome rather
/// than supplied by the caller, so an inconsistent pair cannot be stored.
///
/// Guarded by the CLAIM TOKEN, like every other transition: a Mission runner
/// whose claim was released and replaced is refused and can never overwrite a
/// newer result. A non-terminal outcome re-arms the row for its fallback sweep.
#[command]
pub fn scheduled_intent_update_mission(
    id: String,
    mission_status: String,
    last_status: String,
    last_impact: String,
    next_fire_at: i64,
    result_summary: Option<String>,
    claim_token: i64,
) -> Result<bool, String> {
    // The Mission vocabulary lives in the renderer (`missions.ts`), but a value
    // this command would derive a lifecycle from must still be enumerable here;
    // an unknown label would otherwise silently re-arm a Mission forever.
    let lifecycle = match mission_status.as_str() {
        "active" | "needs_attention" => "pending",
        "completed" => "fired",
        "blocked" => "expired",
        other => {
            return Err(format!(
                "missionStatus must be one of active, needs_attention, completed, blocked — got \"{}\"",
                other
            ))
        }
    };
    let now = now_ms();
    let summary = result_summary.unwrap_or_default();
    database::with_transaction(|conn| {
        let (status, updated_at, mission_kind) = transition_state(conn, &id)?;
        if mission_kind.is_empty() {
            return Err(format!("commitment {} is not a Mission", id));
        }
        if status != "claimed" || updated_at != claim_token {
            return Ok(false);
        }
        let rows = conn
            .execute(
                &format!(
                    "UPDATE scheduled_intents SET status = ?2, mission_status = ?3, mission_last_status = ?4, mission_last_impact = ?5, \
                     fire_at = CASE WHEN ?2 = 'pending' THEN ?6 ELSE fire_at END, fired_at = ?7, result_summary = ?8, updated_at = {} \
                     WHERE id = ?9 AND status = 'claimed' AND updated_at = ?10",
                    STAMP_NEXT
                ),
                rusqlite::params![
                    now,
                    lifecycle,
                    &mission_status,
                    &last_status,
                    &last_impact,
                    next_fire_at,
                    now,
                    &summary,
                    &id,
                    claim_token
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(rows > 0)
    })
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
/// user choices. It is also not a back door into the runner's transitions:
/// `pending` is refused from any settled or runner-owned state except `paused`
/// (Resume) and `delivery_unconfirmed` (the explicit retry B3 permits), and a
/// row cannot be PAUSED while a delivery attempt is in flight — that would make
/// Pause → Resume a blind retry for a send that may already have happened.
#[command]
pub fn scheduled_intent_set_status(id: String, status: String) -> Result<ScheduledIntent, String> {
    if status != "pending" && status != "paused" && status != "cancelled" {
        return Err(format!(
            "status must be \"pending\", \"paused\" or \"cancelled\" for a user-initiated change, got \"{}\"",
            status
        ));
    }
    let now = now_ms();
    database::with_transaction(|conn| {
        let current: String = conn
            .query_row(
                "SELECT status FROM scheduled_intents WHERE id = ?1",
                rusqlite::params![&id],
                |r| r.get(0),
            )
            .map_err(|_| format!("Scheduled intent {} not found", id))?;
        // Resuming is an explicit retry, and it is only safe from a state that
        // is genuinely stopped:
        //   • `paused` — the existing Resume action;
        //   • `delivery_unconfirmed` — the explicit user retry B3 permits;
        //   • `pending` — idempotent.
        // Refusing `fired` prevents re-sending a confirmed notification, and
        // refusing `claimed`/`delivering` prevents a second concurrent delivery
        // while the runner owns the row.
        if status == "pending"
            && current != "pending"
            && current != "paused"
            && current != "delivery_unconfirmed"
        {
            return Err(format!(
                "cannot re-arm a commitment whose status is \"{}\" — only a paused or delivery-unconfirmed commitment can be retried",
                current
            ));
        }
        // Pausing a row mid-delivery would leave a legal route back to
        // `pending` (Pause → Resume) for an attempt that may already have
        // reached the user — a blind retry through a different command. An
        // in-flight attempt must settle first; recovery marks it
        // `delivery_unconfirmed`, from which an explicit retry is permitted.
        if status == "paused" && current == "delivering" {
            return Err(
                "cannot pause a commitment while a delivery attempt is in flight — wait for it to settle"
                    .to_string(),
            );
        }
        conn.execute(
            &format!(
                "UPDATE scheduled_intents SET status = ?2, updated_at = {} WHERE id = ?3",
                STAMP_NEXT
            ),
            rusqlite::params![now, &status, &id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })?;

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

        assert!(first.is_some(), "the first claim must win");
        assert!(second.is_none(), "a second claim on an already-claimed row must lose, not also win");
        assert_eq!(status_of("i1"), "claimed");
    }

    /// Claiming an intent that does not exist, or is not pending
    /// (already fired/expired/claimed), must fail rather than silently
    /// succeed — a claim is a real compare-and-swap, not a no-op success.
    #[test]
    fn claiming_a_nonexistent_or_non_pending_intent_fails() {
        init_test_db("nonexistent");
        assert!(scheduled_intent_claim("ghost".to_string()).unwrap().is_none());

        insert_pending_intent("i2", 0);
        scheduled_intent_release_stale_claims(0).unwrap(); // no-op, nothing claimed yet
        assert!(scheduled_intent_claim("i2".to_string()).unwrap().is_some()); // now claimed
        assert!(scheduled_intent_claim("i2".to_string()).unwrap().is_none()); // already claimed — fails
    }

    /// release() reverts a claim so the SAME caller can retry after a
    /// caught failure — proving the crash-recovery half of the fix.
    #[test]
    fn release_reverts_a_claim_to_pending() {
        init_test_db("release");
        insert_pending_intent("i3", 0);
        let token = scheduled_intent_claim("i3".to_string()).unwrap().expect("claim");
        assert_eq!(status_of("i3"), "claimed");

        let released = scheduled_intent_release("i3".to_string(), token).unwrap();
        assert!(released);
        assert_eq!(status_of("i3"), "pending");

        // And now claimable again — the retry this exists to enable.
        assert!(scheduled_intent_claim("i3".to_string()).unwrap().is_some());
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
        assert!(scheduled_intent_claim("old".to_string()).unwrap().is_some());
        assert!(scheduled_intent_claim("fresh".to_string()).unwrap().is_some());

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
mod delivery_recovery_tests {
    //! B3 — durable handling of an unconfirmed delivery.
    //!
    //! These run against a real on-disk SQLite database, like the claim tests
    //! above, because the whole point is the persisted state machine:
    //! pending → claimed → delivering, and a stale `delivering` row becoming
    //! `delivery_unconfirmed` instead of silently returning to `pending`.
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!("gn_delivery_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_intent(id: &str, status: &str, updated_at: i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, result_summary, created_at, updated_at, commitment_kind, recurrence_rule) \
             VALUES (?1, NULL, 'reminder', 'Test', '', 0, 'always', '', 'notify', '{}', ?2, '', 0, ?3, 'deferred', NULL)",
            rusqlite::params![id, status, updated_at],
        )
        .unwrap();
    }

    fn row(id: &str) -> (String, String, Option<i64>, i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            "SELECT status, result_summary, fired_at, updated_at FROM scheduled_intents WHERE id = ?1",
            rusqlite::params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
    }

    fn status_of(id: &str) -> String {
        row(id).0
    }

    fn backdate(id: &str, ms_ago: i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "UPDATE scheduled_intents SET updated_at = ?1 WHERE id = ?2",
            rusqlite::params![chrono::Utc::now().timestamp_millis() - ms_ago, id],
        )
        .unwrap();
    }

    #[test]
    fn begin_delivery_only_moves_the_row_this_caller_claimed() {
        init_test_db("begin");
        insert_intent("d1", "pending", 0);
        assert!(scheduled_intent_begin_delivery("d1".to_string(), 0).unwrap().is_none(), "pending is not claimed");
        let token = scheduled_intent_claim("d1".to_string()).unwrap().expect("claim");
        let delivery = scheduled_intent_begin_delivery("d1".to_string(), token).unwrap().expect("delivery marker");
        assert!(delivery > token, "the attempt owns a NEW, strictly later token");
        assert_eq!(status_of("d1"), "delivering");
        assert!(
            scheduled_intent_begin_delivery("d1".to_string(), token).unwrap().is_none(),
            "a second begin with the old claim token must lose"
        );
    }

    #[test]
    fn a_stale_delivering_row_becomes_unconfirmed_and_never_pending() {
        init_test_db("stale_delivering");
        insert_intent("d2", "pending", 0);
        let token = scheduled_intent_claim("d2".to_string()).unwrap().expect("claim");
        assert!(scheduled_intent_begin_delivery("d2".to_string(), token).unwrap().is_some());
        backdate("d2", 10 * 60_000);

        let recovered = scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap();
        assert_eq!(recovered.len(), 1, "exactly the stale attempt is recovered");
        let (status, summary, fired_at, _) = row("d2");
        assert_eq!(status, "delivery_unconfirmed");
        assert!(summary.contains("Delivery unconfirmed"), "the row carries its own evidence: {}", summary);
        assert_eq!(fired_at, None, "an unconfirmed attempt is not stamped as fired");

        // The claim sweep must NOT turn it back into a deliverable row.
        scheduled_intent_release_stale_claims(5 * 60_000).unwrap();
        assert_eq!(status_of("d2"), "delivery_unconfirmed");
        assert!(
            scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap().is_empty(),
            "recovery is idempotent"
        );
    }

    #[test]
    fn a_fresh_delivering_row_survives_the_sweep() {
        init_test_db("fresh_delivering");
        insert_intent("d3", "pending", 0);
        let token = scheduled_intent_claim("d3".to_string()).unwrap().expect("claim");
        assert!(scheduled_intent_begin_delivery("d3".to_string(), token).unwrap().is_some());

        assert!(
            scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap().is_empty(),
            "a live attempt is not a crash"
        );
        assert_eq!(status_of("d3"), "delivering");
    }

    #[test]
    fn a_claimed_row_that_never_began_delivery_is_still_a_safe_retry() {
        init_test_db("claimed_only");
        insert_intent("d4", "pending", 0);
        assert!(scheduled_intent_claim("d4".to_string()).unwrap().is_some());
        backdate("d4", 10 * 60_000);

        assert!(scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap().is_empty());
        assert_eq!(status_of("d4"), "claimed", "crash recovery belongs to the claim sweep");
        scheduled_intent_release_stale_claims(5 * 60_000).unwrap();
        assert_eq!(status_of("d4"), "pending", "nothing was sent, so an automatic retry is safe");
    }

    #[test]
    fn reschedule_accepts_a_row_whose_delivery_marker_moved_it_to_delivering() {
        init_test_db("reschedule_delivering");
        insert_intent("d5", "pending", 0);
        let token = scheduled_intent_claim("d5".to_string()).unwrap().expect("claim");
        let delivery = scheduled_intent_begin_delivery("d5".to_string(), token).unwrap().expect("delivery marker");
        // The attempt's OWN token is what re-arms it — the claim token is stale
        // the moment the delivery marker moved the row.
        assert!(
            !scheduled_intent_reschedule("d5".to_string(), 1_000_000, Some("routed".into()), token).unwrap(),
            "the pre-delivery claim token must no longer re-arm the row"
        );
        assert!(scheduled_intent_reschedule("d5".to_string(), 1_000_000, Some("routed".into()), delivery).unwrap());
        assert_eq!(status_of("d5"), "pending");
    }

    #[test]
    fn explicit_retry_is_allowed_only_from_a_stopped_state() {
        init_test_db("retry");
        insert_intent("d6", "delivery_unconfirmed", 0);
        scheduled_intent_set_status("d6".to_string(), "pending".to_string()).unwrap();
        assert_eq!(status_of("d6"), "pending", "the operator's explicit retry re-arms it");

        insert_intent("d7", "delivering", 0);
        assert!(
            scheduled_intent_set_status("d7".to_string(), "pending".to_string()).is_err(),
            "a live delivery attempt must not be re-armed underneath the runner"
        );
        assert_eq!(status_of("d7"), "delivering");

        insert_intent("d8", "fired", 0);
        assert!(
            scheduled_intent_set_status("d8".to_string(), "pending".to_string()).is_err(),
            "a confirmed delivery must never be re-sent by a status click"
        );
        assert_eq!(status_of("d8"), "fired");
    }
}

#[cfg(test)]
mod resolution_authority_tests {
    //! M1 corrective — resolving a commitment is an AUTHORITY operation.
    //!
    //! The proven defect: `scheduled_intent_resolve` was an unconditional
    //! `UPDATE ... WHERE id = ?`, so it would write ANY status (including
    //! `pending`, silently re-arming a fired reminder) onto ANY row, with no
    //! check that the caller still owned the claim it was resolving. And the
    //! Mission path stamped its outcome and then resolved the lifecycle as a
    //! second, unguarded write — so a claimant that had lost its claim could
    //! overwrite a newer runner's result.
    //!
    //! These run against a real on-disk SQLite database, like the claim and
    //! delivery suites above, because the persisted state machine is the thing
    //! being proven. Run with `--test-threads=1` (the shared global connection
    //! makes these fixtures non-parallel).
    use super::*;
    use crate::database;

    fn init_test_db(name: &str) -> String {
        let path_buf =
            std::env::temp_dir().join(format!("gn_resolve_authority_{}_{}.db", name, std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_intent(id: &str, status: &str, updated_at: i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO scheduled_intents (id, project_id, kind, title, detail, fire_at, condition_type, condition_target_id, action, action_payload, status, result_summary, created_at, updated_at, commitment_kind, recurrence_rule) \
             VALUES (?1, NULL, 'reminder', 'Test', '', 0, 'always', '', 'notify', '{}', ?2, '', 0, ?3, 'deferred', NULL)",
            rusqlite::params![id, status, updated_at],
        )
        .unwrap();
    }

    fn status_of(id: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT status FROM scheduled_intents WHERE id = ?1", rusqlite::params![id], |r| r.get(0))
            .unwrap()
    }

    fn summary_of(id: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            "SELECT result_summary FROM scheduled_intents WHERE id = ?1",
            rusqlite::params![id],
            |r| r.get(0),
        )
        .unwrap()
    }

    fn updated_at_of(id: &str) -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT updated_at FROM scheduled_intents WHERE id = ?1", rusqlite::params![id], |r| r.get(0))
            .unwrap()
    }

    fn mission_status_of(id: &str) -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            "SELECT mission_status FROM scheduled_intents WHERE id = ?1",
            rusqlite::params![id],
            |r| r.get(0),
        )
        .unwrap()
    }

    fn backdate(id: &str, ms_ago: i64) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "UPDATE scheduled_intents SET updated_at = ?1 WHERE id = ?2",
            rusqlite::params![chrono::Utc::now().timestamp_millis() - ms_ago, id],
        )
        .unwrap();
    }

    fn claim(id: &str) -> i64 {
        scheduled_intent_claim(id.to_string())
            .unwrap()
            .unwrap_or_else(|| panic!("claim on {} must win", id))
    }

    /// Simulate a claim made `ms_ago`: the row is `claimed` and its stamp — the
    /// token that claimant holds in memory — is that older timestamp. Backdating
    /// WITHOUT taking the token afterwards would leave the test holding a fresh
    /// token for an old claim, which no state writer can produce.
    fn stale_claim(id: &str, ms_ago: i64) -> i64 {
        claim(id);
        backdate(id, ms_ago);
        updated_at_of(id)
    }

    fn create_mission(tag: &str) -> String {
        scheduled_intent_create(serde_json::json!({
            "title": format!("Mission {}", tag),
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
            "missionStatus": "active",
            "missionTargetType": "rfi",
            "missionTargetId": "rfi-1",
        }))
        .expect("create mission")
        .id
    }

    // 1. An arbitrary target status is refused — `pending` above all, because
    //    writing it would re-arm a commitment that may already have fired.
    #[test]
    fn resolve_refuses_pending_as_a_target() {
        init_test_db("target_pending");
        insert_intent("r1", "pending", 0);
        let token = claim("r1");

        let err = scheduled_intent_resolve("r1".into(), "pending".into(), Some("x".into()), token)
            .unwrap_err();
        assert!(err.contains("fired") && err.contains("expired"), "the refusal names the real outcomes: {}", err);
        assert_eq!(status_of("r1"), "claimed", "nothing was changed");
        assert_eq!(summary_of("r1"), "");
    }

    // 2. A fired row is settled; resolving it again must not rewrite it.
    #[test]
    fn resolve_cannot_change_a_fired_row() {
        init_test_db("fired");
        insert_intent("r2", "fired", 100);

        let err = scheduled_intent_resolve("r2".into(), "expired".into(), Some("again".into()), 100)
            .unwrap_err();
        assert!(err.contains("not an active claim"), "{}", err);
        assert_eq!(status_of("r2"), "fired");
        assert_eq!(summary_of("r2"), "");
    }

    // 3. `delivery_unconfirmed` is terminal until the user retries it.
    #[test]
    fn resolve_cannot_change_delivery_unconfirmed() {
        init_test_db("unconfirmed");
        insert_intent("r3", "delivery_unconfirmed", 100);

        let err = scheduled_intent_resolve("r3".into(), "fired".into(), Some("claimed sent".into()), 100)
            .unwrap_err();
        assert!(err.contains("not an active claim"), "{}", err);
        assert_eq!(status_of("r3"), "delivery_unconfirmed", "B3's no-blind-resend terminal state survives");
    }

    // 4. A claim that was released and replaced no longer accepts the old
    //    claimant's token — `status = 'claimed'` alone would have matched.
    #[test]
    fn a_stale_claimant_cannot_resolve_after_its_claim_was_replaced() {
        init_test_db("stale_replaced");
        insert_intent("r4", "pending", 0);
        let old_token = stale_claim("r4", 10 * 60_000);

        assert_eq!(scheduled_intent_release_stale_claims(5 * 60_000).unwrap(), 1);
        let new_token = claim("r4");

        assert_ne!(old_token, new_token, "a claim token is never reissued");
        let err = scheduled_intent_resolve("r4".into(), "fired".into(), Some("stale".into()), old_token)
            .unwrap_err();
        assert!(err.contains("lost or replaced"), "{}", err);
        assert_eq!(status_of("r4"), "claimed", "the stale claimant changed nothing");
        assert_eq!(updated_at_of("r4"), new_token);
    }

    // 5. The stale claimant cannot overwrite the CURRENT owner's outcome.
    #[test]
    fn a_stale_claimant_cannot_resolve_another_runners_outcome() {
        init_test_db("stale_overwrite");
        insert_intent("r5", "pending", 0);
        let old_token = stale_claim("r5", 10 * 60_000);
        scheduled_intent_release_stale_claims(5 * 60_000).unwrap();
        let new_token = claim("r5");

        assert!(scheduled_intent_resolve("r5".into(), "fired".into(), Some("newer owner".into()), new_token).is_ok());
        let err = scheduled_intent_resolve("r5".into(), "expired".into(), Some("stale owner".into()), old_token)
            .unwrap_err();
        assert!(err.contains("lost or replaced") || err.contains("not an active claim"), "{}", err);
        assert_eq!(status_of("r5"), "fired");
        assert_eq!(summary_of("r5"), "newer owner", "the newer runner's result stands");
    }

    // 6. The legitimate reminder path: claimed → delivering → fired, using the
    //    DELIVERY token (the claim token is stale once the marker is written).
    #[test]
    fn a_legitimate_reminder_resolves_delivering_to_fired() {
        init_test_db("legit_reminder");
        insert_intent("r6", "pending", 0);
        let claim_token = claim("r6");
        let delivery =
            scheduled_intent_begin_delivery("r6".to_string(), claim_token).unwrap().expect("delivery marker");

        assert!(
            scheduled_intent_resolve("r6".into(), "fired".into(), Some("pre-marker".into()), claim_token).is_err(),
            "the pre-delivery claim token must not resolve the attempt"
        );
        scheduled_intent_resolve("r6".into(), "fired".into(), Some("Reminder sent".into()), delivery)
            .expect("the attempt's own token resolves it");
        assert_eq!(status_of("r6"), "fired");
        assert_eq!(summary_of("r6"), "Reminder sent");
    }

    // 7. A Mission completes through ONE atomic transition: outcome AND
    //    lifecycle in the same statement.
    #[test]
    fn a_legitimate_mission_completes_with_the_correct_final_state() {
        init_test_db("mission_complete");
        let id = create_mission("complete");
        let token = claim(&id);

        assert!(scheduled_intent_update_mission(
            id.clone(),
            "completed".into(),
            "answered".into(),
            "none".into(),
            999,
            Some("RFI answered. Mission completed.".into()),
            token,
        )
        .unwrap());

        assert_eq!(status_of(&id), "fired", "a completed Mission's lifecycle is terminal");
        assert_eq!(mission_status_of(&id), "completed");
        assert_eq!(summary_of(&id), "RFI answered. Mission completed.");
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        let fired_at: Option<i64> = conn
            .query_row("SELECT fired_at FROM scheduled_intents WHERE id = ?1", rusqlite::params![&id], |r| r.get(0))
            .unwrap();
        assert!(fired_at.is_some(), "the terminal transition is stamped");
    }

    #[test]
    fn a_blocked_mission_is_expired_not_fired() {
        init_test_db("mission_blocked");
        let id = create_mission("blocked");
        let token = claim(&id);

        assert!(scheduled_intent_update_mission(
            id.clone(),
            "blocked".into(),
            "rejected".into(),
            "none".into(),
            999,
            Some("The objective can no longer be met.".into()),
            token,
        )
        .unwrap());

        assert_eq!(status_of(&id), "expired");
        assert_eq!(mission_status_of(&id), "blocked");
    }

    // 8. The Mission ordering defect: a runner that lost its claim must not
    //    overwrite the newer result — and must not leave a half-applied state.
    #[test]
    fn a_mission_that_lost_its_claim_cannot_overwrite_newer_state() {
        init_test_db("mission_lost_claim");
        let id = create_mission("lost");
        let old_token = stale_claim(&id, 10 * 60_000);
        assert_eq!(scheduled_intent_release_stale_claims(5 * 60_000).unwrap(), 1);
        let new_token = claim(&id);
        assert_ne!(old_token, new_token, "a claim token is never reissued");

        let applied = scheduled_intent_update_mission(
            id.clone(),
            "completed".into(),
            "answered".into(),
            "none".into(),
            999,
            Some("stale completion".into()),
            old_token,
        )
        .unwrap();
        assert!(!applied, "the stale Mission runner must be refused");
        assert_eq!(mission_status_of(&id), "active", "the newer owner's state is untouched");
        assert_eq!(status_of(&id), "claimed");

        assert!(scheduled_intent_update_mission(
            id.clone(),
            "needs_attention".into(),
            "under_review".into(),
            "watch".into(),
            999,
            Some("newer evaluation".into()),
            new_token,
        )
        .unwrap());
        assert_eq!(status_of(&id), "pending", "a non-terminal Mission is re-armed");
        assert_eq!(mission_status_of(&id), "needs_attention");
    }

    #[test]
    fn resolve_refuses_a_mission_row_because_its_outcome_and_lifecycle_move_together() {
        init_test_db("mission_resolve");
        let id = create_mission("resolve");
        let token = claim(&id);

        let err = scheduled_intent_resolve(id.clone(), "fired".into(), Some("done".into()), token)
            .unwrap_err();
        assert!(err.contains("Mission"), "{}", err);
        assert_eq!(status_of(&id), "claimed");
        assert_eq!(mission_status_of(&id), "active");
    }

    #[test]
    fn update_mission_refuses_an_unknown_outcome_and_never_touches_the_row() {
        init_test_db("mission_unknown");
        let id = create_mission("unknown");
        let token = claim(&id);

        assert!(
            scheduled_intent_update_mission(
                id.clone(),
                "nearly_done".into(),
                "x".into(),
                "none".into(),
                999,
                None,
                token
            )
            .is_err()
        );
        assert_eq!(status_of(&id), "claimed");
        assert_eq!(mission_status_of(&id), "active");
    }

    // 10. A stale `delivering` row cannot be re-armed by any RUNNER command.
    //     Only the explicit user retry may do that.
    #[test]
    fn a_stale_delivering_row_cannot_be_rearmed_by_a_runner_command() {
        init_test_db("stale_rearm");
        insert_intent("r10", "pending", 0);
        let claim_token = claim("r10");
        let delivery =
            scheduled_intent_begin_delivery("r10".to_string(), claim_token).unwrap().expect("delivery marker");
        backdate("r10", 10 * 60_000);
        assert_eq!(scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap().len(), 1);

        assert_eq!(status_of("r10"), "delivery_unconfirmed");
        assert!(scheduled_intent_claim("r10".to_string()).unwrap().is_none(), "not claimable");
        assert!(!scheduled_intent_reschedule("r10".to_string(), 1, None, delivery).unwrap(), "not reschedulable");
        assert!(!scheduled_intent_release("r10".to_string(), delivery).unwrap(), "not releasable");
        assert!(
            scheduled_intent_update_mission(
                "r10".to_string(),
                "active".into(),
                "x".into(),
                "none".into(),
                1,
                None,
                delivery
            )
            .is_err(),
            "not mission-writable"
        );
        assert_eq!(status_of("r10"), "delivery_unconfirmed", "nothing re-armed it");
    }

    // 11. Repeated / concurrent resolution is fail-closed: the second call is
    //     refused and the first result stands.
    #[test]
    fn repeated_resolution_is_fail_closed() {
        init_test_db("repeated");
        insert_intent("r11", "pending", 0);
        let token = claim("r11");

        scheduled_intent_resolve("r11".into(), "fired".into(), Some("once".into()), token).unwrap();
        let err = scheduled_intent_resolve("r11".into(), "expired".into(), Some("twice".into()), token)
            .unwrap_err();
        assert!(err.contains("lost or replaced") || err.contains("not an active claim"), "{}", err);
        assert_eq!(status_of("r11"), "fired");
        assert_eq!(summary_of("r11"), "once");
    }

    // 12. Restart recovery keeps B3's guarantee: nothing turns a delivering row
    //     back into a deliverable one, however many sweeps run.
    #[test]
    fn restart_recovery_never_rearms_an_attempted_delivery() {
        init_test_db("restart");
        insert_intent("r12", "pending", 0);
        let claim_token = claim("r12");
        scheduled_intent_begin_delivery("r12".to_string(), claim_token).unwrap().expect("marker");
        backdate("r12", 10 * 60_000);

        scheduled_intent_recover_stale_deliveries(5 * 60_000).unwrap();
        // A later boot: both sweeps run again, repeatedly.
        for _ in 0..3 {
            scheduled_intent_release_stale_claims(0).unwrap();
            scheduled_intent_recover_stale_deliveries(0).unwrap();
        }
        assert_eq!(status_of("r12"), "delivery_unconfirmed");
        assert!(scheduled_intent_claim("r12".to_string()).unwrap().is_none());
        assert!(scheduled_intent_due(Some(i64::MAX)).unwrap().iter().all(|r| r.id != "r12"));
    }

    // The explicit user retry is the ONE way out of `delivery_unconfirmed` —
    // and it is a deliberate command, not an automatic one.
    #[test]
    fn only_an_explicit_user_retry_rearms_an_unconfirmed_delivery() {
        init_test_db("user_retry");
        insert_intent("r13", "delivery_unconfirmed", 100);
        scheduled_intent_set_status("r13".to_string(), "pending".to_string()).unwrap();
        assert_eq!(status_of("r13"), "pending");
    }

    // Pausing mid-delivery would create a Pause → Resume route back to
    // `pending` for an attempt that may already have reached the user.
    #[test]
    fn pausing_a_delivering_row_is_refused() {
        init_test_db("pause_delivering");
        insert_intent("r14", "pending", 0);
        let claim_token = claim("r14");
        scheduled_intent_begin_delivery("r14".to_string(), claim_token).unwrap().expect("marker");

        let err = scheduled_intent_set_status("r14".to_string(), "paused".to_string()).unwrap_err();
        assert!(err.contains("in flight"), "{}", err);
        assert_eq!(status_of("r14"), "delivering");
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
        let token = scheduled_intent_claim(created.id.clone()).expect("claim").expect("token");
        let applied = scheduled_intent_update_mission(
            created.id.clone(),
            "needs_attention".into(),
            "under_review".into(),
            "watch".into(),
            999,
            Some("ok".into()),
            token,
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
        let token = scheduled_intent_claim(id.clone()).unwrap().expect("claim");

        let first = scheduled_intent_reschedule(id.clone(), 1_000_000, Some("first".into()), token).unwrap();
        let second = scheduled_intent_reschedule(id.clone(), 2_000_000, Some("second".into()), token).unwrap();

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
        // Deliberately no claim() call here, so there is no valid token either.
        let ok = scheduled_intent_reschedule(id.clone(), 1_000_000, None, 0).unwrap();
        assert!(!ok, "a row that was never claimed must not be reschedulable");
        assert_eq!(status_of(&id), "pending", "untouched — still exactly as it was");
    }

    #[test]
    fn reschedule_fails_on_a_row_that_was_already_cancelled() {
        init_test_db("reschedule_cancelled");
        let id = create_routine("cancelled", 0);
        let token = scheduled_intent_claim(id.clone()).unwrap().expect("claim");
        // Simulate a user cancelling the routine mid-cycle via the OTHER path.
        scheduled_intent_set_status(id.clone(), "cancelled".to_string()).unwrap();

        let ok = scheduled_intent_reschedule(id.clone(), 1_000_000, None, token).unwrap();
        assert!(!ok, "a cancelled routine must never be resurrected back to pending by a stale reschedule");
        assert_eq!(status_of(&id), "cancelled");
    }

    #[test]
    fn reschedule_on_a_genuinely_claimed_row_advances_fire_at_and_returns_to_pending() {
        init_test_db("reschedule_ok");
        let id = create_routine("ok", 0);
        let token = scheduled_intent_claim(id.clone()).unwrap().expect("claim");

        let ok = scheduled_intent_reschedule(id.clone(), 999_999, Some("evaluated".into()), token).unwrap();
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

// ── N-01 — the persistence boundary refuses a Mission/Watch on a parked project
//
// The renderer's onboarding door called `scheduled_intent_create` directly, so
// the ONE tool-executor lifecycle gate never ran. A Mission row was persisted on
// a Frozen project, the evaluator then deferred it, and the UI truthfully said
// "Saved" — but the write had already happened. These tests prove the rule at
// the command boundary itself, so any caller inherits it.
#[cfg(test)]
mod n01_commitment_project_authority_tests {
    use super::*;
    use crate::database;
    use serde_json::json;

    const PROJECT: &str = "aaaaaaaa-1111-4111-8111-111111111111";

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!(
            "gn_n01_commitment_{}_{}.db",
            name,
            std::process::id()
        ));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_project(lifecycle: &str, status: &str) {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO projects (id, name, status, lifecycle, created_at, updated_at) \
             VALUES (?1, 'Parked project', ?2, ?3, 0, 0)",
            rusqlite::params![PROJECT, status, lifecycle],
        )
        .unwrap();
    }

    fn intent_count() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM scheduled_intents", [], |r| r.get(0))
            .unwrap()
    }

    fn cleanup(path: &str) {
        let _ = std::fs::remove_file(path);
    }

    fn mission(project_id: Option<&str>) -> serde_json::Value {
        let mut v = json!({
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
            "missionStatus": "active",
            "missionTargetType": "rfi",
            "missionTargetId": "rfi-1",
            "title": "Watch this RFI",
            "detail": "test",
        });
        if let Some(id) = project_id {
            v["projectId"] = json!(id);
        }
        v
    }

    #[test]
    fn a_mission_on_a_frozen_project_is_refused_before_the_insert() {
        let path = init_test_db("mission_frozen");
        insert_project("frozen", "active");

        let err = scheduled_intent_create(mission(Some(PROJECT))).expect_err("frozen must refuse");

        assert!(err.to_lowercase().contains("frozen"), "the reason must name frozen: {err}");
        assert!(err.contains("Nothing was changed."));
        assert_eq!(intent_count(), 0, "no Mission row may survive the refusal");
        cleanup(&path);
    }

    #[test]
    fn a_mission_on_a_closed_project_is_refused_before_the_insert() {
        let path = init_test_db("mission_closed");
        insert_project("closed", "active");

        let err = scheduled_intent_create(mission(Some(PROJECT))).expect_err("closed must refuse");

        assert!(err.to_lowercase().contains("closed"));
        assert!(err.contains("Nothing was changed."));
        assert_eq!(intent_count(), 0);
        cleanup(&path);
    }

    #[test]
    fn an_unrecognised_lifecycle_fails_closed() {
        let path = init_test_db("mission_unknown");
        insert_project("froze", "active");

        let err = scheduled_intent_create(mission(Some(PROJECT))).expect_err("unknown must refuse");

        assert!(err.to_lowercase().contains("unrecognised"), "got: {err}");
        assert!(err.contains("Nothing was changed."));
        assert_eq!(intent_count(), 0);
        cleanup(&path);
    }

    #[test]
    fn a_finished_project_status_is_refused_too() {
        let path = init_test_db("mission_finished");
        insert_project("active", "archived");

        let err = scheduled_intent_create(mission(Some(PROJECT))).expect_err("archived must refuse");

        assert!(err.to_lowercase().contains("finished"), "got: {err}");
        assert_eq!(intent_count(), 0);
        cleanup(&path);
    }

    #[test]
    fn a_missing_project_is_refused_rather_than_orphaned() {
        let path = init_test_db("mission_missing");

        let err = scheduled_intent_create(mission(Some(PROJECT))).expect_err("missing project must refuse");

        assert!(err.to_lowercase().contains("no project"));
        assert_eq!(intent_count(), 0);
        cleanup(&path);
    }

    #[test]
    fn an_event_watch_on_a_frozen_project_is_refused() {
        let path = init_test_db("watch_frozen");
        insert_project("frozen", "active");

        let err = scheduled_intent_create(json!({
            "projectId": PROJECT,
            "commitmentKind": "deferred",
            "triggerKind": "event",
            "eventType": "task.completed",
            "title": "Tell me when it is done",
            "detail": "test",
            "action": "notify",
        }))
        .expect_err("an event watch is project management");

        assert!(err.to_lowercase().contains("frozen"));
        assert_eq!(intent_count(), 0);
        cleanup(&path);
    }

    #[test]
    fn an_active_project_still_arms_the_mission() {
        let path = init_test_db("mission_active");
        insert_project("active", "active");

        let created = scheduled_intent_create(mission(Some(PROJECT))).expect("active must succeed");

        assert_eq!(created.project_id.as_deref(), Some(PROJECT));
        assert_eq!(created.commitment_kind, "mission");
        assert_eq!(intent_count(), 1);
        cleanup(&path);
    }

    #[test]
    fn a_plain_reminder_on_a_frozen_project_is_still_allowed() {
        // Established policy: a commitment the user asked Atlas to keep is not
        // project management. The evaluator keeps firing it.
        let path = init_test_db("reminder_frozen");
        insert_project("frozen", "active");

        let created = scheduled_intent_create(json!({
            "projectId": PROJECT,
            "commitmentKind": "deferred",
            "triggerKind": "schedule",
            "fireAt": 1,
            "title": "Ping me",
            "detail": "test",
            "action": "notify",
        }))
        .expect("a reminder is not project management");

        assert_eq!(created.commitment_kind, "deferred");
        assert_eq!(intent_count(), 1);
        cleanup(&path);
    }

    #[test]
    fn a_global_mission_with_no_project_is_left_alone() {
        let path = init_test_db("mission_global");

        let created = scheduled_intent_create(mission(None)).expect("no project = no lifecycle to consult");

        assert!(created.project_id.is_none());
        assert_eq!(intent_count(), 1);
        cleanup(&path);
    }
}

// ── N-01 — the lifecycle check and the INSERT are ONE transaction ───────────
//
// The first N-01 pass read the project in its own mutex scope and then called
// `database::execute` for the INSERT — two acquisitions with a gap between
// them. A concurrent `project_lifecycle_set` that commits `frozen` inside that
// gap persisted a Mission the policy refuses. This test reproduces that
// interleaving deterministically with a SECOND real SQLite connection holding
// an uncommitted `BEGIN IMMEDIATE` write:
//
//   before the fix: the check reads the pre-commit snapshot (active), the
//   INSERT blocks on the write lock, the freeze commits, and the Mission is
//   written — one row on a frozen project;
//
//   after the fix: `BEGIN IMMEDIATE` takes the write lock BEFORE the read, the
//   freeze commits first, the read then sees `frozen`, and nothing is written.
#[cfg(test)]
mod n01_commitment_toctou_tests {
    use super::*;
    use crate::database;
    use serde_json::json;
    use std::time::Duration;

    const PROJECT: &str = "bbbbbbbb-2222-4222-8222-222222222222";

    fn init_test_db(name: &str) -> String {
        let path_buf = std::env::temp_dir().join(format!(
            "gn_n01_toctou_{}_{}.db",
            name,
            std::process::id()
        ));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        database::init_database(&path).expect("init db");
        path
    }

    fn insert_active_project() {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.execute(
            "INSERT INTO projects (id, name, status, lifecycle, created_at, updated_at) \
             VALUES (?1, 'Race project', 'active', 'active', 0, 0)",
            rusqlite::params![PROJECT],
        )
        .unwrap();
    }

    fn intent_count() -> i64 {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row("SELECT COUNT(*) FROM scheduled_intents", [], |r| r.get(0))
            .unwrap()
    }

    fn lifecycle_of() -> String {
        let guard = database::get_connection();
        let conn = guard.as_ref().unwrap();
        conn.query_row(
            "SELECT lifecycle FROM projects WHERE id = ?1",
            rusqlite::params![PROJECT],
            |r| r.get(0),
        )
        .unwrap()
    }

    fn mission() -> serde_json::Value {
        json!({
            "projectId": PROJECT,
            "commitmentKind": "mission",
            "triggerKind": "mission",
            "missionKind": "rfi_resolution",
            "missionStatus": "active",
            "missionTargetType": "rfi",
            "missionTargetId": "rfi-1",
            "title": "Watch this RFI",
            "detail": "test",
        })
    }

    #[test]
    fn a_freeze_committed_between_check_and_insert_cannot_persist_a_mission() {
        let path = init_test_db("freeze_race");
        insert_active_project();

        // A REAL competing connection: it takes the write lock and changes the
        // lifecycle, but holds the transaction open so the change is invisible
        // to the main connection (WAL snapshot) until it commits.
        let competitor = rusqlite::Connection::open(&path).expect("competitor connection");
        competitor
            .busy_timeout(Duration::from_millis(5000))
            .unwrap();
        competitor.execute_batch("BEGIN IMMEDIATE").unwrap();
        competitor
            .execute(
                "UPDATE projects SET lifecycle = 'frozen' WHERE id = ?1",
                rusqlite::params![PROJECT],
            )
            .unwrap();

        let handle = std::thread::spawn(|| scheduled_intent_create(mission()));

        // Let the command reach the transaction lock, then commit the freeze.
        std::thread::sleep(Duration::from_millis(200));
        competitor.execute_batch("COMMIT").unwrap();
        drop(competitor);

        let result = handle.join().expect("worker thread");

        assert!(
            result.is_err(),
            "a freeze must win the race: a Mission row was persisted on a frozen project"
        );
        assert_eq!(intent_count(), 0, "no Mission row may survive the race");
        assert_eq!(lifecycle_of(), "frozen");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn an_active_project_still_arms_the_mission_under_the_transaction() {
        // The transactional path must not turn a legitimate write into a
        // refusal — the same command still creates the row on an active project.
        let path = init_test_db("active_ok");
        insert_active_project();

        let created = scheduled_intent_create(mission()).expect("active must succeed");

        assert_eq!(created.project_id.as_deref(), Some(PROJECT));
        assert_eq!(intent_count(), 1);
        let _ = std::fs::remove_file(&path);
    }
}
