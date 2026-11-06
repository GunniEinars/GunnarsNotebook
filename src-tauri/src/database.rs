// Database module - Rust port of src/main/database/index.ts
// Uses rusqlite for SQLite operations

use base64::{engine::general_purpose, Engine as _};
use once_cell::sync::Lazy;
use rusqlite::{params, Connection, Result};
use std::sync::Mutex;

static DB: Lazy<Mutex<Option<Connection>>> = Lazy::new(|| Mutex::new(None));

// Separate read connection for WAL-mode concurrent reads.
// In WAL mode, readers don't block writers and vice versa.
// This connection is used for read-heavy operations like chunk_search.
static DB_READ: Lazy<Mutex<Option<Connection>>> = Lazy::new(|| Mutex::new(None));

// Track the DB path so we can open the read connection lazily
static DB_PATH: Lazy<Mutex<String>> = Lazy::new(|| Mutex::new(String::new()));

// Schema v19: email_intel proper table + idempotent backfill from notes
// (metadata.type='email_intel'). Extracted as a const so the migration test below
// exercises the EXACT same SQL — no drift between the migration and its verification.
pub(crate) const EMAIL_INTEL_V19_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS email_intel (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    sender_name TEXT NOT NULL DEFAULT '',
    sender_email TEXT NOT NULL DEFAULT '',
    sender_company TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    email_date INTEGER,
    raw_text TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    urgency TEXT NOT NULL DEFAULT 'routine',
    status TEXT NOT NULL DEFAULT 'new',
    suggested_actions TEXT NOT NULL DEFAULT '[]',
    linked_items TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_intel_project ON email_intel(project_id);
CREATE INDEX IF NOT EXISTS idx_email_intel_status ON email_intel(status);
-- Migrate existing email intelligence from notes (metadata.type='email_intel').
-- Additive: source notes are NOT deleted. json_extract returns the inner JSON
-- text for the (stringified) suggestedActions/linkedItems arrays.
INSERT OR IGNORE INTO email_intel
    (id, project_id, sender_name, sender_email, sender_company, subject, email_date, raw_text, summary, urgency, status, suggested_actions, linked_items, created_at, updated_at)
SELECT
    n.id,
    n.project_id,
    COALESCE(json_extract(n.metadata, '$.senderName'), ''),
    COALESCE(json_extract(n.metadata, '$.senderEmail'), ''),
    COALESCE(json_extract(n.metadata, '$.senderCompany'), ''),
    COALESCE(json_extract(n.metadata, '$.subject'), n.title, ''),
    json_extract(n.metadata, '$.emailDate'),
    COALESCE(n.content, ''),
    COALESCE(json_extract(n.metadata, '$.summary'), ''),
    COALESCE(json_extract(n.metadata, '$.urgency'), 'routine'),
    COALESCE(json_extract(n.metadata, '$.status'), 'new'),
    COALESCE(json_extract(n.metadata, '$.suggestedActions'), '[]'),
    COALESCE(json_extract(n.metadata, '$.linkedItems'), '[]'),
    n.created_at,
    n.updated_at
FROM notes n
WHERE n.metadata IS NOT NULL
  AND json_extract(n.metadata, '$.type') = 'email_intel';";

// Schema v20: atlas_memory proper table + idempotent backfill from notes
// (metadata.type='atlas_memory'). Same const-shared-with-the-test pattern as v19.
pub(crate) const ATLAS_MEMORY_V20_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS atlas_memory (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'atlas',
  category TEXT NOT NULL DEFAULT 'insight',
  confidence REAL NOT NULL DEFAULT 0.7,
  last_accessed INTEGER NOT NULL DEFAULT 0,
  access_count INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_atlas_memory_project ON atlas_memory(project_id);
CREATE INDEX IF NOT EXISTS idx_atlas_memory_category ON atlas_memory(category);
-- Migrate existing Atlas memories from notes (metadata.type='atlas_memory').
-- Additive: source notes are NOT deleted.
INSERT OR IGNORE INTO atlas_memory
  (id, project_id, title, content, source, category, confidence, last_accessed, access_count, tags, created_at, updated_at)
SELECT
  n.id,
  json_extract(n.metadata, '$.projectId'),
  n.title,
  COALESCE(n.content, ''),
  COALESCE(json_extract(n.metadata, '$.source'), 'atlas'),
  COALESCE(json_extract(n.metadata, '$.category'), 'insight'),
  COALESCE(json_extract(n.metadata, '$.confidence'), 0.7),
  COALESCE(json_extract(n.metadata, '$.lastAccessed'), n.updated_at),
  COALESCE(json_extract(n.metadata, '$.accessCount'), 0),
  COALESCE(json_extract(n.metadata, '$.tags'), '[]'),
  n.created_at,
  n.updated_at
FROM notes n
WHERE n.metadata IS NOT NULL
    AND json_extract(n.metadata, '$.type') = 'atlas_memory';";

// Schema v21: meeting_minutes proper table + idempotent backfill from notes
// (metadata.subtype='meeting_minutes' — NOTE: discriminator is `subtype`, not `type`).
// The full MeetingMinutesData object (nested attendees[]/items[]) is preserved verbatim
// in the `data` column = the entire note metadata JSON; a few scalar fields are flattened
// out for queryability (meeting_title/meeting_no/meeting_date/language). Additive — source
// notes are NOT deleted.
pub(crate) const MEETING_MINUTES_V21_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS meeting_minutes (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  meeting_title TEXT NOT NULL DEFAULT '',
  meeting_no TEXT NOT NULL DEFAULT '',
  meeting_date TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'en',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meeting_minutes_project ON meeting_minutes(project_id);
CREATE INDEX IF NOT EXISTS idx_meeting_minutes_date ON meeting_minutes(meeting_date);
INSERT OR IGNORE INTO meeting_minutes
  (id, project_id, title, summary, data, meeting_title, meeting_no, meeting_date, language, created_at, updated_at)
SELECT
  n.id,
  n.project_id,
  COALESCE(n.title, ''),
  COALESCE(n.content, ''),
  n.metadata,
  COALESCE(json_extract(n.metadata, '$.meetingTitle'), ''),
  COALESCE(json_extract(n.metadata, '$.meetingNo'), ''),
  COALESCE(json_extract(n.metadata, '$.date'), ''),
  COALESCE(json_extract(n.metadata, '$.language'), 'en'),
  n.created_at,
  n.updated_at
FROM notes n
WHERE n.metadata IS NOT NULL
  AND json_extract(n.metadata, '$.subtype') = 'meeting_minutes';";

// Schema v43 — B3 v1 P-8a storage foundation (meeting-originated proposals).
//
// BACKGROUND. B3 v1 turns ONE saved meeting item into an evidence-backed
// `create_task` PROPOSAL. P-8a is the storage foundation only: it adds the
// identity/evidence/occurrence columns the proposal needs, the one immutable
// proposal -> task link, and the indexes that make the invariants structural.
// It creates no task, approves nothing and executes nothing. The claim, dispatch
// and receipt columns are introduced now but stay completely INERT until P-8b
// implements the transactional lifecycle; a value in them is never read by this
// release.
//
// WHY EXTEND `atlas_action_proposals` RATHER THAN ADD A TABLE. Mission and
// communication proposals already share one durable, approval-gated proposal
// subsystem. A meeting proposal is a third PRODUCER of that subsystem, not a
// second proposal store: one table, one lifecycle vocabulary, one future
// executor. `source_kind='meeting'` is the discriminator, exactly as v36 added
// `'communication'`.
//
// ADDITIVE AND REPEAT-SAFE. Every statement is `ADD COLUMN` with a default or
// `CREATE ... IF NOT EXISTS`, so:
//   * every existing Mission/communication row keeps its meaning
//     (`source_meeting_id=''` excludes it from every meeting partial index);
//   * every existing task is unaffected (`created_by_proposal_id=''` excludes it
//     from the one-task-per-proposal index);
//   * the pre-v43 binary still reads and writes both tables — `map_proposal`
//     and `task_create` name their columns explicitly, and the extra columns
//     carry defaults.
//
// FAIL-CLOSED. `run_migrations` does not stamp v43 unless every statement
// succeeded (see `apply_migration_statements` / `advance_or_retry`). A
// half-applied schema is therefore retried on the next launch, and
// `b3_storage_readiness` refuses meeting-proposal reads and writes until the
// columns, the indexes and the version all agree.
//
// The one permitted promotion in B3 v1 is `no:<itemNo>` -> `id:<id>` on the same
// content item, so the token is stored separately from the audit ref. Position
// (`ord:`) is never stored: a reorder must never redirect a proposal.
pub(crate) const B3_V43_MIGRATION_STATEMENTS: &[&str] = &[
    // ── meeting identity, evidence and occurrence ───────────────────────────
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_item_key TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_item_ref TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_item_token TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_item_text_hash TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_quote TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_quote_offset INTEGER NOT NULL DEFAULT -1",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_updated_at INTEGER",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_date TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_extraction_engine TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN source_extraction_version TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN value_key TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN supersede_key TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN occurrence_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN certainty TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN field_evidence TEXT NOT NULL DEFAULT '{}'",
    // ── claim / dispatch / receipt: PRESENT BUT INERT IN P-8a ───────────────
    // P-8b owns the transactional lifecycle. Nothing in this release reads or
    // writes these columns; they exist so the schema is complete before the
    // apply path is written, not because an apply path exists.
    "ALTER TABLE atlas_action_proposals ADD COLUMN dispatch_started_at INTEGER",
    "ALTER TABLE atlas_action_proposals ADD COLUMN result_type TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN result_id TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN result_summary TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN claim_owner TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN claim_token TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE atlas_action_proposals ADD COLUMN claim_lease_until INTEGER",
    // ── structural identity ────────────────────────────────────────────────
    "CREATE INDEX IF NOT EXISTS idx_proposal_meeting ON atlas_action_proposals(source_kind, source_meeting_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_proposal_supersede ON atlas_action_proposals(source_meeting_id, supersede_key)",
    "CREATE INDEX IF NOT EXISTS idx_proposal_content ON atlas_action_proposals(source_meeting_id, source_item_text_hash, source_quote_offset, status)",
    // One ACTIONABLE row per (meeting, content anchor, stable token). A
    // tokenless row is excluded because it is not a valid actionable identity.
    // The bundled SQLite accepts `IN` in a partial-index predicate; if it ever
    // did not, the equivalent is `(status = 'pending' OR status = 'approved')`.
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_meeting_actionable ON atlas_action_proposals(source_meeting_id, supersede_key) WHERE source_meeting_id <> '' AND source_item_token <> '' AND status IN ('pending', 'approved')",
    // One child per parent: a failed/expired row can be re-raised at most once,
    // which is what makes the chain tip structural rather than a convention.
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_occurrence ON atlas_action_proposals(occurrence_id) WHERE occurrence_id <> ''",
    // ── the immutable proposal -> task link ────────────────────────────────
    "ALTER TABLE tasks ADD COLUMN created_by_proposal_id TEXT NOT NULL DEFAULT ''",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_task_proposal_link ON tasks(created_by_proposal_id) WHERE created_by_proposal_id <> ''",
];

/// The columns `b3_storage_readiness` requires on `atlas_action_proposals`.
/// `(name, not_null, default contains)` — the default fragment is compared
/// against `PRAGMA table_info.dflt_value`, so a column that exists with the WRONG
/// default (which would change what an old row means) is not "ready".
pub(crate) const B3_V43_PROPOSAL_COLUMNS: &[(&str, bool, &str)] = &[
    ("source_meeting_id", true, "''"),
    ("source_item_key", true, "''"),
    ("source_item_ref", true, "''"),
    ("source_item_token", true, "''"),
    ("source_item_text_hash", true, "''"),
    ("source_quote", true, "''"),
    ("source_quote_offset", true, "-1"),
    ("source_meeting_updated_at", false, ""),
    ("source_meeting_date", true, "''"),
    ("source_extraction_engine", true, "''"),
    ("source_extraction_version", true, "''"),
    ("value_key", true, "''"),
    ("supersede_key", true, "''"),
    ("occurrence_id", true, "''"),
    ("certainty", true, "''"),
    ("field_evidence", true, "'{}'"),
    ("dispatch_started_at", false, ""),
    ("result_type", true, "''"),
    ("result_id", true, "''"),
    ("result_summary", true, "''"),
    ("claim_owner", true, "''"),
    ("claim_token", true, "''"),
    ("claim_lease_until", false, ""),
];

/// The indexes `b3_storage_readiness` requires, with their exact column order,
/// uniqueness and partial-ness. An index that exists on the wrong columns is
/// worse than a missing one: it looks structural and enforces nothing.
pub(crate) const B3_V43_INDEXES: &[(&str, &str, &[&str], bool, bool)] = &[
    (
        "atlas_action_proposals",
        "idx_proposal_meeting",
        &["source_kind", "source_meeting_id", "status"],
        false,
        false,
    ),
    (
        "atlas_action_proposals",
        "idx_proposal_supersede",
        &["source_meeting_id", "supersede_key"],
        false,
        false,
    ),
    (
        "atlas_action_proposals",
        "idx_proposal_content",
        &["source_meeting_id", "source_item_text_hash", "source_quote_offset", "status"],
        false,
        false,
    ),
    (
        "atlas_action_proposals",
        "idx_proposal_meeting_actionable",
        &["source_meeting_id", "supersede_key"],
        true,
        true,
    ),
    (
        "atlas_action_proposals",
        "idx_proposal_occurrence",
        &["occurrence_id"],
        true,
        true,
    ),
    (
        "tasks",
        "idx_task_proposal_link",
        &["created_by_proposal_id"],
        true,
        true,
    ),
];

// Schema v22: procurement (tendering) register — proper tables, NOT notes-based.
// Two tables model the tender lifecycle:
//   procurement_packages — the tender work package (links to an existing GN project).
//   procurement_bidders  — companies invited to bid on a package.
// Scalar columns hold everything queryable / traffic-light-relevant (bid dates, validity,
// status, value); the `data` JSON TEXT column holds the deep nested detail (per-bidder
// milestone sub-dates, queries[], clarifications[], package addenda[] + config) — the same
// pragmatic split used by meeting_minutes (v21). Traffic-light status is COMPUTED in TS at
// read time, never stored. Additive: no migration from notes (this is a brand-new domain).
// Schema v44 — database-enforced Outlook OCCURRENCE identity for Dagatal.
//
// BACKGROUND. v30 added `events.outlook_entry_id` as a dedup hint, and M2-B1
// made the VALUE a composite occurrence key for recurring occurrences. That was
// still application-level dedup only: two writers racing the same occurrence
// could both pass a read-then-insert check and create two rows. This migration
// adds a separate nullable column for the VERIFIED occurrence identity and a
// partial UNIQUE index so the database is the final authority.
//
// ADDITIVE AND LEGACY-SAFE.
//   * `outlook_entry_id` keeps every existing value byte-for-byte. New sync
//     writes use it for the RAW provider identity (EntryID), which is provenance,
//     not occurrence uniqueness.
//   * `outlook_occurrence_key` is NULL for every pre-v44 row except an exact,
//     UNAMBIGUOUS composite key M2-B1 already verified (`occ:v1:`). A raw EntryID
//     on a legacy recurring row may be a series-level link, so it is deliberately
//     left NULL: guessing it would merge or block real occurrences.
//   * Existing duplicate legacy links stay duplicate rows. They are NULL in the
//     new column, so the partial unique index does not see them and the migration
//     cannot fail on them.
//   * Manual events and events with no provider identity are unaffected.
//
// The index is scoped by project and excludes NULL/empty identity, exactly as the
// calendar sync contract requires: one verified occurrence per project, siblings
// stay distinct, and a deleted project (project_id NULL) is not unique-enforced.
pub(crate) const EVENTS_OCCURRENCE_V44_MIGRATION: &[&str] = &[
    "ALTER TABLE events ADD COLUMN outlook_occurrence_key TEXT",
    // Promote ONLY a composite key that M2-B1 already wrote as verified identity,
    // and only when this project holds exactly one row carrying it. Duplicates
    // stay NULL rather than being merged or deleted.
    "UPDATE events \
     SET outlook_occurrence_key = outlook_entry_id \
     WHERE (outlook_occurrence_key IS NULL OR outlook_occurrence_key = '') \
       AND project_id IS NOT NULL \
       AND outlook_entry_id IS NOT NULL \
       AND outlook_entry_id LIKE 'occ:v1:%' \
       AND NOT EXISTS ( \
         SELECT 1 FROM events AS duplicate \
         WHERE duplicate.project_id = events.project_id \
           AND duplicate.outlook_entry_id = events.outlook_entry_id \
           AND duplicate.id <> events.id \
       )",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_events_project_occurrence \
     ON events(project_id, outlook_occurrence_key) \
     WHERE project_id IS NOT NULL \
       AND outlook_occurrence_key IS NOT NULL \
       AND outlook_occurrence_key <> ''",
];

pub(crate) const PROCUREMENT_V22_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS procurement_packages (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  package_no TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  resp_lead TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Planning',
  estimated_value REAL,
  currency TEXT NOT NULL DEFAULT 'ISK',
  description TEXT NOT NULL DEFAULT '',
  bid_invitation_date INTEGER,
  bid_close_date INTEGER,
  extension_date INTEGER,
  standstill_date INTEGER,
  award_date INTEGER,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proc_pkg_project ON procurement_packages(project_id);
CREATE TABLE IF NOT EXISTS procurement_bidders (
  id TEXT PRIMARY KEY,
  package_id TEXT REFERENCES procurement_packages(id) ON DELETE CASCADE,
  project_id TEXT,
  company_name TEXT NOT NULL DEFAULT '',
  contact_id TEXT,
  contact_person TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Invited',
  bid_amount REAL,
  currency TEXT NOT NULL DEFAULT 'ISK',
  bid_submitted_date INTEGER,
  original_bid_validity INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proc_bidder_package ON procurement_bidders(package_id);
CREATE INDEX IF NOT EXISTS idx_proc_bidder_project ON procurement_bidders(project_id);";

// Schema v23: design coordination (Samræming) register — proper tables, NOT notes-based.
// Two tables model multi-discipline design coordination:
//   coordination_milestones  — the phase gate (Frumhönnun/Forhönnun/Verkhönnun/Útboðsgögn…).
//   coordination_interfaces  — a cross-discipline handoff/dependency ("Burður → Lagnir: L2
//                              slab penetrations before the Verkhönnun gate").
// Discipline links (provider/consumer) are SOFT ids into project_disciplines PLUS a
// denormalized label, so a handoff stays readable even if a discipline row is renamed or
// removed. Traffic-light (RAG) status is COMPUTED in TS at read time, never stored (same as
// procurement v22). Additive brand-new domain — no backfill from notes.
pub(crate) const COORDINATION_V23_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS coordination_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  sequence INTEGER NOT NULL DEFAULT 0,
  target_date INTEGER,
  status TEXT NOT NULL DEFAULT 'upcoming',
  description TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coord_ms_project ON coordination_milestones(project_id);
CREATE TABLE IF NOT EXISTS coordination_interfaces (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id TEXT REFERENCES coordination_milestones(id) ON DELETE SET NULL,
  provider_discipline_id TEXT,
  consumer_discipline_id TEXT,
  provider_label TEXT NOT NULL DEFAULT '',
  consumer_label TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'not_started',
  criticality INTEGER NOT NULL DEFAULT 3,
  needed_by INTEGER,
  owner TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coord_if_project ON coordination_interfaces(project_id);
CREATE INDEX IF NOT EXISTS idx_coord_if_milestone ON coordination_interfaces(milestone_id);";

// Schema v24: coordination readiness — per-discipline per-gate self-reported % (the PM's
// weekly-standup snapshot), powering the discipline×gate heatmap + readiness trend.
// UNIQUE(project, discipline, gate, date) makes the upsert idempotent within a day while
// accumulating one row per day for the trend (health-history pattern). Gate delete cascades
// (readiness is meaningless without its gate).
pub(crate) const COORDINATION_READINESS_V24_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS coordination_readiness (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  discipline_label TEXT NOT NULL DEFAULT '',
  milestone_id TEXT REFERENCES coordination_milestones(id) ON DELETE CASCADE,
  percent REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'on_track',
  blockers TEXT NOT NULL DEFAULT '',
  recorded_date TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  UNIQUE(project_id, discipline_label, milestone_id, recorded_date)
);
CREATE INDEX IF NOT EXISTS idx_coord_ready_project ON coordination_readiness(project_id);
CREATE INDEX IF NOT EXISTS idx_coord_ready_milestone ON coordination_readiness(milestone_id);";

/// v25 — the two things that stopped Atlas being an operator rather than a reporter.
///
/// `scheduled_intents` is deferred, CONDITIONAL action. Nothing in the app could
/// act in the future: the only future-facing thing was `snoozeService`, which is
/// the inverse (it HIDES a task from the agent). So "remind me Friday if this is
/// still open" had nowhere to live, and Atlas could only ever act on now.
///
/// `entity_links` is the missing edge. The only cross-register links in the schema
/// were `change_orders.linked_rfi_id` and `transmittals.linked_rfi_id` — there was
/// no RFI-to-task link at all, so "this RFI answer affects Monday's pour" could
/// only ever be inferred from prose, never derived. One generic edge table serves
/// that and the conversation-to-entity links (email/meeting -> the work it concerns).
/// `meeting_intelligence` was created LAZILY, inside the command that writes to
/// it, and never by a migration. It is live data — the Meeting Intelligence panel
/// stores its AI analysis there — but it was invisible to the schema, which means
/// invisible to recovery: restoring a backup onto a fresh install silently
/// dropped it, because the table did not exist until somebody happened to open
/// that panel.
///
/// Found by the restore drill running against a copy of a real database, which
/// is the only thing that could have found it. Column types match the lazy
/// CREATE exactly (updated_at is TEXT, not an epoch) so an existing database is
/// unaffected.
/// Site photos were a register in every sense except persistence: the images
/// sat in `photos/<projectId>/` on disk and the RECORDS — category, status,
/// caption, tags, GPS, the whole AI analysis with its safety concerns and
/// quality issues — lived in **localStorage**, keyed `gunnars_notebook_photos`.
///
/// That put them outside the database, which means outside the backup: a user
/// could export a "full backup", lose the machine, restore, and find every
/// safety finding Atlas had ever made on a site photo simply gone. It also put
/// them outside every Rust-side reader, so nothing but the renderer could see
/// them.
///
/// Same shape as `meeting_minutes`: the columns worth querying are real, and
/// the rest of the record rides in a `data` JSON blob, so the service keeps one
/// source of truth for its own type.
/// Renderer state that is real user data but has no table of its own.
///
/// Several services kept their records in **localStorage alone** — the decision
/// and action tracker (`gunnars_notebook_decisions_actions`), and the project
/// state manager's decisions and action items (`gunnars_notebook_projects`).
/// Both are written from `aiIntegration.processMeetingNotes`, which Atlas can
/// reach through `toolExecutor`, so they are agent-authored records of what a
/// meeting decided and who owes what.
///
/// localStorage is per-install browser storage. It is in no backup, survives no
/// reinstall, and is invisible to every Rust-side reader. This is a generic
/// key/value home so those islands land in the backup like everything else —
/// coverage is derived from `sqlite_master`, so adding the table was enough.
///
/// For genuinely UI-local preferences (a collapsed group, a view mode) keep
/// using localStorage: this is for data whose loss would cost the user work.
pub(crate) const APP_STATE_V28_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);";

pub(crate) const SITE_PHOTOS_V27_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS site_photos (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '',
  task_id TEXT,
  file_name TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  status TEXT NOT NULL DEFAULT 'pending',
  captured_at INTEGER,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_photos_project ON site_photos(project_id);
CREATE INDEX IF NOT EXISTS idx_site_photos_status ON site_photos(status);";

pub(crate) const MEETING_INTELLIGENCE_V26_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS meeting_intelligence (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  notebook_id TEXT NOT NULL,
  analysis TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meeting_intel_project ON meeting_intelligence(project_id);";

pub(crate) const OPERATOR_V25_MIGRATION: &str = "CREATE TABLE IF NOT EXISTS scheduled_intents (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'reminder',
  title TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  fire_at INTEGER NOT NULL,
  condition_type TEXT NOT NULL DEFAULT 'always',
  condition_target_id TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT 'notify',
  action_payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  fired_at INTEGER,
  result_summary TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intents_due ON scheduled_intents(status, fire_at);
CREATE INDEX IF NOT EXISTS idx_intents_project ON scheduled_intents(project_id);
CREATE TABLE IF NOT EXISTS entity_links (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT 'affects',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(from_type, from_id, to_type, to_id, relation)
);
CREATE INDEX IF NOT EXISTS idx_links_from ON entity_links(from_type, from_id);
CREATE INDEX IF NOT EXISTS idx_links_to ON entity_links(to_type, to_id);
CREATE INDEX IF NOT EXISTS idx_links_project ON entity_links(project_id);";

pub fn init_database(db_path: &str) -> Result<()> {
    let conn = Connection::open(db_path)?;

    // Performance PRAGMAs — use execute_batch (sqlite3_exec) which discards result rows
    // Note: journal_mode and mmap_size return rows, so execute() would fail with ExecuteReturnedResults
    //
    // Stage 2D (N8): busy_timeout was unset, so any connection that found
    // the database locked — even briefly, by this app's OWN second
    // connection (DB_READ, below) or an external tool — failed the very
    // next statement instead of waiting, proven by
    // `concurrency_tests::without_busy_timeout_a_competing_writer_fails_immediately`.
    // 5s matches this app's other SQLite-adjacent timeouts in spirit
    // (short enough to fail loudly rather than hang the UI, long enough to
    // ride out a normal transaction). The single-instance guard (main.rs)
    // is the primary fix for cross-PROCESS contention; this is the
    // narrower, complementary fix for any two connections that legitimately
    // do coexist.
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA cache_size = -65536;
         PRAGMA temp_store = MEMORY;
         PRAGMA mmap_size = 134217728;
         PRAGMA busy_timeout = 5000;
         PRAGMA foreign_keys = ON;",
    )?;

    // Run migrations
    run_migrations(&conn)?;

    let mut db = DB.lock().unwrap();
    *db = Some(conn);

    // Store path for read connection
    {
        let mut path_guard = DB_PATH.lock().unwrap();
        *path_guard = db_path.to_string();
    }

    // Open read connection (WAL mode allows concurrent reads while writes happen)
    if let Ok(read_conn) = Connection::open(db_path) {
        read_conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA cache_size = -65536;
             PRAGMA temp_store = MEMORY;
             PRAGMA mmap_size = 134217728;
             PRAGMA busy_timeout = 5000;
             PRAGMA query_only = ON;",
        ).ok();
        let mut read_guard = DB_READ.lock().unwrap();
        *read_guard = Some(read_conn);
    }

    println!("[Database] Initialized at: {}", db_path);
    Ok(())
}

/// Advance `user_version` only when the migration genuinely succeeded.
///
/// "already exists" / "duplicate column" mean the change is already present, so
/// the migration is idempotent and the version should advance. Anything else is
/// a real failure: the version must stay where it is so the next launch retries.
///
/// Every one of these arms used to stamp the version regardless, which is how a
/// transient failure became permanent — a lock, disk pressure or a partial batch
/// recorded the migration as applied, it was never retried, and every later query
/// against the missing table failed forever on that one database. Migrations here
/// are written with IF NOT EXISTS, so a retry is safe and finishes whatever the
/// failed run left half-done.
///
/// Returns false when the caller should stop applying further migrations: a later
/// migration may depend on the one that just failed.
fn advance_or_retry(conn: &Connection, version: i64, err: &str) -> bool {
    if err.contains("already exists") || err.contains("duplicate column") {
        let _ = conn.execute_batch(&format!("PRAGMA user_version = {};", version));
        return true;
    }
    eprintln!(
        "[Database] Schema v{} FAILED and was NOT marked applied - it will be retried on next launch: {}",
        version, err
    );
    false
}

/// Apply an ordered, additive migration statement list.
///
/// Each statement is executed separately so a failure is attributable and the
/// caller can refuse to stamp the version. `duplicate column` / `already exists`
/// mean the change is already present (SQLite's only idempotent ALTER idiom), so
/// they are success — the same tolerance `advance_or_retry` encodes. Every other
/// error is returned unchanged: a partial schema must never be recorded as
/// applied.
///
/// This is a function rather than an inline loop so the v43 migration tests can
/// drive a PREFIX of the production statement list (a genuine partial migration)
/// without a second copy of the DDL.
pub(crate) fn apply_migration_statements(
    conn: &Connection,
    statements: &[&str],
) -> Result<(), String> {
    for sql in statements {
        if let Err(e) = conn.execute_batch(sql) {
            let msg = e.to_string().to_lowercase();
            if msg.contains("duplicate column") || msg.contains("already exists") {
                continue;
            }
            return Err(e.to_string());
        }
    }
    Ok(())
}

/// Is the B3 P-8a storage foundation fully present?
///
/// `user_version` ALONE is not trusted: a half-applied migration, an edited
/// database or a restore that lost one index can leave the version stamped while
/// the schema is unusable, and `atlas_meeting_proposal_upsert` would then write a
/// row whose identity/index guarantees do not exist. This probe checks all three
/// facts and refuses meeting-proposal reads AND writes if any is wrong.
///
/// Reads are refused too, deliberately: a list from a half-migrated schema would
/// silently omit every meeting proposal (the columns are missing), which reads as
/// "no proposals" — a fact about the schema presented as a fact about the project.
pub(crate) fn b3_storage_readiness(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|e| format!("B3 storage is not ready: could not read the schema version ({})", e))?;
    if version < 43 {
        return Err(format!(
            "B3 storage is not ready: schema v43 has not been applied (database is at v{})",
            version
        ));
    }

    let proposal_columns = table_columns(conn, "atlas_action_proposals")?;
    for (name, not_null, default_fragment) in B3_V43_PROPOSAL_COLUMNS {
        let Some((actual_not_null, actual_default)) = proposal_columns.get(*name) else {
            return Err(format!(
                "B3 storage is not ready: atlas_action_proposals is missing the {} column",
                name
            ));
        };
        if *not_null && !actual_not_null {
            return Err(format!(
                "B3 storage is not ready: atlas_action_proposals.{} must be NOT NULL",
                name
            ));
        }
        if !default_fragment.is_empty()
            && !actual_default
                .as_deref()
                .map(|value| value.contains(default_fragment))
                .unwrap_or(false)
        {
            return Err(format!(
                "B3 storage is not ready: atlas_action_proposals.{} has an unexpected default",
                name
            ));
        }
    }

    let task_columns = table_columns(conn, "tasks")?;
    match task_columns.get("created_by_proposal_id") {
        None => {
            return Err(
                "B3 storage is not ready: tasks is missing the created_by_proposal_id column"
                    .to_string(),
            )
        }
        Some((false, _)) => {
            return Err(
                "B3 storage is not ready: tasks.created_by_proposal_id must be NOT NULL".to_string(),
            )
        }
        Some((true, default)) => {
            if !default
                .as_deref()
                .map(|value| value.contains("''"))
                .unwrap_or(false)
            {
                return Err(
                    "B3 storage is not ready: tasks.created_by_proposal_id has an unexpected default"
                        .to_string(),
                );
            }
        }
    }

    for (table, index, expected_columns, unique, partial) in B3_V43_INDEXES {
        verify_index(conn, table, index, expected_columns, *unique, *partial)?;
    }
    Ok(())
}

/// `PRAGMA table_info` as `name -> (not_null, default)`.
fn table_columns(
    conn: &Connection,
    table: &str,
) -> Result<std::collections::HashMap<String, (bool, Option<String>)>, String> {
    let sql = format!("PRAGMA table_info({})", table);
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", table, e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(1)?,
                row.get::<_, i64>(3)? != 0,
                row.get::<_, Option<String>>(4)?,
            ))
        })
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", table, e))?;
    let mut map = std::collections::HashMap::new();
    for row in rows {
        let (name, not_null, default) =
            row.map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", table, e))?;
        map.insert(name, (not_null, default));
    }
    Ok(map)
}

fn verify_index(
    conn: &Connection,
    table: &str,
    index: &str,
    expected_columns: &[&str],
    expect_unique: bool,
    expect_partial: bool,
) -> Result<(), String> {
    let sql = format!("PRAGMA index_list({})", table);
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} indexes ({})", table, e))?;
    let rows = stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)? != 0,
                row.get::<_, i64>(4)? != 0,
            ))
        })
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} indexes ({})", table, e))?;

    let mut found: Option<(bool, bool)> = None;
    for row in rows {
        let (name, unique, partial) =
            row.map_err(|e| format!("B3 storage is not ready: cannot inspect {} indexes ({})", table, e))?;
        if name == index {
            found = Some((unique, partial));
            break;
        }
    }
    let Some((unique, partial)) = found else {
        return Err(format!(
            "B3 storage is not ready: {} is missing (expected on {})",
            index, table
        ));
    };
    if unique != expect_unique || partial != expect_partial {
        return Err(format!(
            "B3 storage is not ready: {} has the wrong uniqueness/partial shape",
            index
        ));
    }

    let sql = format!("PRAGMA index_info({})", index);
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", index, e))?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(2))
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", index, e))?
        .collect::<Result<Vec<String>, _>>()
        .map_err(|e| format!("B3 storage is not ready: cannot inspect {} ({})", index, e))?;
    if columns != expected_columns {
        return Err(format!(
            "B3 storage is not ready: {} is on the wrong columns (found {:?})",
            index, columns
        ));
    }
    Ok(())
}

pub(crate) fn run_migrations(conn: &Connection) -> Result<()> {
    let migrations = vec![
        // Projects table
        r#"CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            type TEXT NOT NULL DEFAULT 'general',
            status TEXT NOT NULL DEFAULT 'planning',
            start_date INTEGER,
            end_date INTEGER,
            budget REAL,
            color TEXT NOT NULL DEFAULT '#3b82f6',
            icon TEXT,
            metadata TEXT DEFAULT '{}',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Tasks table
        r#"CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'todo',
            priority TEXT NOT NULL DEFAULT 'medium',
            assignee TEXT,
            estimated_hours REAL,
            actual_hours REAL,
            dependencies TEXT DEFAULT '[]',
            tags TEXT DEFAULT '[]',
            due_date INTEGER,
            start_date INTEGER,
            kanban_column TEXT NOT NULL DEFAULT 'todo',
            sort_order INTEGER NOT NULL DEFAULT 0,
            completed_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            metadata TEXT DEFAULT '{}'
        )"#,
        
        // Notes table
        r#"CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            plain_text TEXT NOT NULL,
            tags TEXT DEFAULT '[]',
            linked_entities TEXT DEFAULT '[]',
            is_pinned INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Events table
        r#"CREATE TABLE IF NOT EXISTS events (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
            task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            type TEXT NOT NULL DEFAULT 'meeting',
            start_date INTEGER NOT NULL,
            end_date INTEGER NOT NULL,
            start_time INTEGER NOT NULL,
            end_time INTEGER NOT NULL,
            all_day INTEGER NOT NULL DEFAULT 0,
            recurrence TEXT,
            attendees TEXT DEFAULT '[]',
            location TEXT,
            color TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Settings table
        r#"CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY DEFAULT 1,
            theme TEXT NOT NULL DEFAULT 'system',
            -- Fresh installations start cloud-first (ONE ATLAS direction); the
            -- renderer resolves the pinned DeepSeek V4.1 Flash 1017 default and
            -- reports an actionable state when no credential exists. Existing
            -- rows keep their stored value — this default is never applied to
            -- them. Explicit Local remains available.
            ai_provider TEXT NOT NULL DEFAULT 'openrouter',
            cloud_provider TEXT NOT NULL DEFAULT 'openrouter',
            open_router_api_key TEXT,
            open_router_model TEXT,
            anthropic_api_key TEXT,
            gemini_api_key TEXT,
            gemini_model TEXT,
            ollama_cloud_model TEXT,
            foreground_model TEXT,
            openai_api_key TEXT,
            llama_server_binary TEXT,
            gguf_model_folder TEXT,
            auto_save INTEGER NOT NULL DEFAULT 1,
            auto_save_interval INTEGER NOT NULL DEFAULT 5,
            default_project_type TEXT NOT NULL DEFAULT 'general',
            date_format TEXT NOT NULL DEFAULT 'MMM dd, yyyy',
            time_format TEXT NOT NULL DEFAULT '24h',
            language TEXT NOT NULL DEFAULT 'en',
            strict_local_mode INTEGER NOT NULL DEFAULT 0,
            backup_enabled INTEGER NOT NULL DEFAULT 1,
            backup_frequency TEXT NOT NULL DEFAULT 'weekly',
            backup_location TEXT,
            updated_at INTEGER NOT NULL
        )"#,

        // Migration: Add settings columns for backward compatibility (if they don't exist)
        // These are already in the CREATE TABLE above, but migrations ensure upgrades work
        "ALTER TABLE settings ADD COLUMN cloud_provider TEXT NOT NULL DEFAULT 'openrouter'",
        "ALTER TABLE settings ADD COLUMN gemini_api_key TEXT",
        "ALTER TABLE settings ADD COLUMN gemini_model TEXT",
        "ALTER TABLE settings ADD COLUMN ollama_cloud_model TEXT",
        "ALTER TABLE settings ADD COLUMN foreground_model TEXT",

        // Knowledge Bases table
        r#"CREATE TABLE IF NOT EXISTS knowledge_bases (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Knowledge Base Documents table
        r#"CREATE TABLE IF NOT EXISTS knowledge_base_documents (
            id TEXT PRIMARY KEY,
            knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            content TEXT NOT NULL,
            type TEXT NOT NULL,
            metadata TEXT DEFAULT '{}',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Project-KnowledgeBase linking table
        r#"CREATE TABLE IF NOT EXISTS project_knowledge_bases (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            knowledge_base_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL,
            UNIQUE(project_id, knowledge_base_id)
        )"#,
        
        // AI Context table
        r#"CREATE TABLE IF NOT EXISTS ai_contexts (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            context_type TEXT NOT NULL DEFAULT 'general',
            context_data TEXT NOT NULL DEFAULT '{}',
            token_count INTEGER DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,

        // AI Conversations table
        r#"CREATE TABLE IF NOT EXISTS ai_conversations (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            messages TEXT NOT NULL, -- JSON array of messages
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Document Embeddings table (RAG persistence)
        r#"CREATE TABLE IF NOT EXISTS document_embeddings (
            id TEXT PRIMARY KEY,
            source TEXT NOT NULL,
            title TEXT,
            chunk_index INTEGER NOT NULL DEFAULT 0,
            content_preview TEXT NOT NULL DEFAULT '',
            embedding BLOB NOT NULL,
            page INTEGER,
            line_start INTEGER,
            line_end INTEGER,
            created_at INTEGER NOT NULL
        )"#,

        // Time Entries table (Phase 1.2 - Time Tracking)
        r#"CREATE TABLE IF NOT EXISTS time_entries (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
            user_name TEXT NOT NULL,
            description TEXT DEFAULT '',
            start_time INTEGER NOT NULL,
            end_time INTEGER,
            duration_minutes INTEGER NOT NULL DEFAULT 0,
            billable INTEGER NOT NULL DEFAULT 1,
            hourly_rate REAL,
            cost REAL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Ref Tree cache — stores parsed document structure for fast context building.
        // Each row is the compact ref tree for one KB document (keyed by doc_id).
        // The full tree_json contains all sections and the compact_view string.
        r#"CREATE TABLE IF NOT EXISTS ref_trees (
            doc_id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            tree_json TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            parsed_at INTEGER NOT NULL
        )"#,

        // Background Jobs table — long-running extractions that survive frontend navigation
        r#"CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            job_type TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            input_json TEXT NOT NULL,
            output_json TEXT,
            error TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,

        // User preferences key-value store
        "CREATE TABLE IF NOT EXISTS user_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)",

        // AI telemetry — per-request latency and fallback tracking (Phase 6)
        r#"CREATE TABLE IF NOT EXISTS ai_telemetry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER NOT NULL,
            model TEXT NOT NULL,
            provider TEXT NOT NULL,
            ttf_ms INTEGER,
            total_ms INTEGER NOT NULL,
            timed_out INTEGER NOT NULL DEFAULT 0,
            fallback_used INTEGER NOT NULL DEFAULT 0
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_ai_telemetry_ts ON ai_telemetry(ts)",

        // ============================================================================
        // CEO + Librarian + Field Workers Architecture (Phase 1)
        // ============================================================================
        
        // Assets table - original files (PDFs, images)
        r#"CREATE TABLE IF NOT EXISTS assets (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
            type TEXT NOT NULL CHECK(type IN ('pdf', 'image', 'document')),
            name TEXT NOT NULL,
            path TEXT NOT NULL,
            mime TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            size_bytes INTEGER NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'upload' CHECK(source IN ('upload', 'import', 'camera', 'telegram')),
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'searchable', 'failed')),
            processing_error TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Asset text extraction results
        r#"CREATE TABLE IF NOT EXISTS asset_text (
            asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
            extracted_text TEXT,
            extraction_quality TEXT NOT NULL DEFAULT 'none' 
                CHECK(extraction_quality IN ('native', 'ocr', 'vl_ocr', 'none')),
            language TEXT,
            page_count INTEGER DEFAULT 1,
            word_count INTEGER DEFAULT 0,
            extraction_model TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Asset vision analysis results (for construction photos)
        r#"CREATE TABLE IF NOT EXISTS asset_vision (
            asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
            caption TEXT NOT NULL DEFAULT '',
            observations TEXT NOT NULL DEFAULT '[]',
            safety_risks TEXT NOT NULL DEFAULT '[]',
            visible_text TEXT NOT NULL DEFAULT '',
            suggested_tasks TEXT NOT NULL DEFAULT '[]',
            confidence REAL NOT NULL DEFAULT 0.0 CHECK(confidence >= 0.0 AND confidence <= 1.0),
            details_json TEXT NOT NULL DEFAULT '{}',
            vision_model TEXT NOT NULL DEFAULT 'qwen3-vl:4b-instruct',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Text chunks for RAG
        r#"CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY,
            asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            chunk_index INTEGER NOT NULL,
            text TEXT NOT NULL,
            token_estimate INTEGER NOT NULL DEFAULT 0,
            char_count INTEGER NOT NULL DEFAULT 0,
            page_number INTEGER,
            section_title TEXT,
            created_at INTEGER NOT NULL,
            UNIQUE(asset_id, chunk_index)
        )"#,
        
        // Embeddings for chunks (separate from legacy document_embeddings)
        r#"CREATE TABLE IF NOT EXISTS chunk_embeddings (
            chunk_id TEXT PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
            embedding BLOB NOT NULL,
            model TEXT NOT NULL DEFAULT 'nomic-embed-text:latest',
            created_at INTEGER NOT NULL
        )"#,
        
        // Ingestion jobs - background processing queue
        r#"CREATE TABLE IF NOT EXISTS ingest_jobs (
            id TEXT PRIMARY KEY,
            asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            job_type TEXT NOT NULL CHECK(job_type IN ('PDF_PREPROCESS', 'IMAGE_PREPROCESS', 'LIVE_IMAGE_ANALYSIS')),
            status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'paused', 'completed', 'failed')),
            progress INTEGER NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 100),
            current_step TEXT,
            retry_count INTEGER NOT NULL DEFAULT 0,
            max_retries INTEGER NOT NULL DEFAULT 3,
            backoff_ms INTEGER NOT NULL DEFAULT 1000,
            error TEXT,
            started_at INTEGER,
            completed_at INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        
        // Doc notes - Notebook memory (structured document summaries)
        r#"CREATE TABLE IF NOT EXISTS doc_notes (
            id TEXT PRIMARY KEY,
            asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
            conversation_id TEXT,  -- NULL = global notes
            notes_markdown TEXT NOT NULL,
            key_facts TEXT NOT NULL DEFAULT '[]',
            dates TEXT NOT NULL DEFAULT '[]',
            decisions TEXT NOT NULL DEFAULT '[]',
            obligations TEXT NOT NULL DEFAULT '[]',
            action_items TEXT NOT NULL DEFAULT '[]',
            notes_version_hash TEXT NOT NULL,
            token_estimate INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(asset_id, conversation_id)
        )"#,
        
        // Synthetic questions per chunk — generated by the main model after embedding
        // Improves RAG recall by bridging the query-form vs answer-form embedding gap.
        r#"CREATE TABLE IF NOT EXISTS chunk_questions (
            id TEXT PRIMARY KEY,
            chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
            question TEXT NOT NULL,
            question_index INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            UNIQUE(chunk_id, question_index)
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_chunk_questions_chunk ON chunk_questions(chunk_id)",

        // Embeddings for synthetic questions (same model as chunk_embeddings)
        r#"CREATE TABLE IF NOT EXISTS question_embeddings (
            question_id TEXT PRIMARY KEY REFERENCES chunk_questions(id) ON DELETE CASCADE,
            embedding BLOB NOT NULL,
            model TEXT NOT NULL DEFAULT 'nomic-embed-text:latest',
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_question_embeddings_question ON question_embeddings(question_id)",

        // Indexes for new tables
        "CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status)",
        "CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type)",
        "CREATE INDEX IF NOT EXISTS idx_chunks_asset ON chunks(asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_ingest_jobs_asset ON ingest_jobs(asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_ingest_jobs_status ON ingest_jobs(status)",
        "CREATE INDEX IF NOT EXISTS idx_doc_notes_asset ON doc_notes(asset_id)",
        "CREATE INDEX IF NOT EXISTS idx_doc_notes_conv ON doc_notes(conversation_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_notes_global ON doc_notes(asset_id) WHERE conversation_id IS NULL",

        // Indexes
        "CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status)",
        "CREATE INDEX IF NOT EXISTS idx_notes_project_id ON notes(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_project_kb_project ON project_knowledge_bases(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_project_kb_kb ON project_knowledge_bases(knowledge_base_id)",
        "CREATE INDEX IF NOT EXISTS idx_ai_contexts_project ON ai_contexts(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_time_entries_project ON time_entries(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_time_entries_task ON time_entries(task_id)",
        "CREATE INDEX IF NOT EXISTS idx_time_entries_user ON time_entries(user_name)",
        "CREATE INDEX IF NOT EXISTS idx_ai_conv_project ON ai_conversations(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_embeddings_source ON document_embeddings(source)",
        // Event date range queries (Calendar page loads ±2 years on mount)
        "CREATE INDEX IF NOT EXISTS idx_events_dates ON events(start_date, end_date)",
        "CREATE INDEX IF NOT EXISTS idx_events_project ON events(project_id)",
        // Schema evolution — silently ignored if column already exists
        "ALTER TABLE ai_conversations ADD COLUMN history_summary TEXT",
        
        // RFI (Request for Information) table — full construction-management schema
        r#"CREATE TABLE IF NOT EXISTS rfis (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            rfi_number TEXT NOT NULL DEFAULT '',
            subject TEXT NOT NULL,
            description TEXT DEFAULT '',
            spec_ref TEXT DEFAULT '',
            category TEXT DEFAULT 'other',
            status TEXT NOT NULL DEFAULT 'draft',
            priority TEXT NOT NULL DEFAULT 'medium',
            raised_by TEXT DEFAULT '',
            sent_to TEXT DEFAULT '',
            assigned_to TEXT,
            date_raised INTEGER,
            due_date INTEGER,
            answered_at INTEGER,
            answer TEXT DEFAULT '',
            cost_impact INTEGER NOT NULL DEFAULT 0,
            cost_note TEXT DEFAULT '',
            tags TEXT DEFAULT '[]',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_rfis_project ON rfis(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_rfis_status ON rfis(status)",
        // Extend rfis on existing installs — silently ignored if columns already exist
        "ALTER TABLE rfis ADD COLUMN rfi_number TEXT DEFAULT ''",
        "ALTER TABLE rfis ADD COLUMN spec_ref TEXT DEFAULT ''",
        "ALTER TABLE rfis ADD COLUMN category TEXT DEFAULT 'other'",
        "ALTER TABLE rfis ADD COLUMN raised_by TEXT DEFAULT ''",
        "ALTER TABLE rfis ADD COLUMN sent_to TEXT DEFAULT ''",
        "ALTER TABLE rfis ADD COLUMN date_raised INTEGER",
        "ALTER TABLE rfis ADD COLUMN cost_impact INTEGER DEFAULT 0",
        "ALTER TABLE rfis ADD COLUMN cost_note TEXT DEFAULT ''",

        // =====================================================
        // FINANCE & DELIVERABLES TABLES (2026-03-16)
        // =====================================================
        
        // Project Finance Rows - budget control by work package/division
        r#"CREATE TABLE IF NOT EXISTS project_finance_rows (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            code TEXT,
            name TEXT NOT NULL,
            division TEXT,
            phase TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            budget_hours REAL NOT NULL DEFAULT 0,
            actual_hours REAL NOT NULL DEFAULT 0,
            progress_percent REAL NOT NULL DEFAULT 0,
            owner_user_id TEXT,
            target_date INTEGER,
            notes TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_finance_rows_project ON project_finance_rows(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_finance_rows_division ON project_finance_rows(division)",
        
        // Project Deliverables - Afurðir / output production tracking
        r#"CREATE TABLE IF NOT EXISTS project_deliverables (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            finance_row_id TEXT REFERENCES project_finance_rows(id) ON DELETE SET NULL,
            code TEXT,
            title TEXT NOT NULL,
            description TEXT,
            type TEXT NOT NULL,
            division TEXT,
            phase TEXT,
            status TEXT NOT NULL DEFAULT 'planned',
            priority TEXT NOT NULL DEFAULT 'medium',
            planned_start INTEGER,
            planned_due INTEGER,
            actual_completed_at INTEGER,
            owner_user_id TEXT,
            planned_hours REAL NOT NULL DEFAULT 0,
            actual_hours REAL NOT NULL DEFAULT 0,
            revision_count INTEGER NOT NULL DEFAULT 0,
            approval_status TEXT NOT NULL DEFAULT 'pending',
            notes TEXT,
            metadata_json TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_deliverables_project ON project_deliverables(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_deliverables_finance ON project_deliverables(finance_row_id)",
        "CREATE INDEX IF NOT EXISTS idx_deliverables_status ON project_deliverables(status)",
        "CREATE INDEX IF NOT EXISTS idx_deliverables_type ON project_deliverables(type)",
        
        // Link: Deliverable to Task
        r#"CREATE TABLE IF NOT EXISTS deliverable_tasks (
            id TEXT PRIMARY KEY,
            deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
            task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_deliverable_tasks_deliverable ON deliverable_tasks(deliverable_id)",
        "CREATE INDEX IF NOT EXISTS idx_deliverable_tasks_task ON deliverable_tasks(task_id)",
        
        // Link: Deliverable to Note
        r#"CREATE TABLE IF NOT EXISTS deliverable_notes (
            id TEXT PRIMARY KEY,
            deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
            note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_deliverable_notes_deliverable ON deliverable_notes(deliverable_id)",
        "CREATE INDEX IF NOT EXISTS idx_deliverable_notes_note ON deliverable_notes(note_id)",
        
        // Link: Deliverable to Knowledge Base Document
        r#"CREATE TABLE IF NOT EXISTS deliverable_documents (
            id TEXT PRIMARY KEY,
            deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
            document_id TEXT NOT NULL REFERENCES knowledge_base_documents(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_deliverable_docs_deliverable ON deliverable_documents(deliverable_id)",
        "CREATE INDEX IF NOT EXISTS idx_deliverable_docs_document ON deliverable_documents(document_id)",
        
        // Link: Finance Row to Note
        r#"CREATE TABLE IF NOT EXISTS finance_row_notes (
            id TEXT PRIMARY KEY,
            finance_row_id TEXT NOT NULL REFERENCES project_finance_rows(id) ON DELETE CASCADE,
            note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_finance_row_notes_row ON finance_row_notes(finance_row_id)",
        "CREATE INDEX IF NOT EXISTS idx_finance_row_notes_note ON finance_row_notes(note_id)",

        // Cost Estimates (parsed Excel workbook data, versioned per project)
        r#"CREATE TABLE IF NOT EXISTS cost_estimates (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            version INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'imported',
            currency TEXT NOT NULL DEFAULT 'ISK',
            grand_total REAL DEFAULT 0,
            sheet_count INTEGER DEFAULT 0,
            row_count INTEGER DEFAULT 0,
            item_count INTEGER DEFAULT 0,
            data_json TEXT NOT NULL DEFAULT '{}',
            notes TEXT DEFAULT '',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_cost_estimates_project ON cost_estimates(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_cost_estimates_updated ON cost_estimates(updated_at DESC)",

        // Cost Analytics (variance tracking and forecasting)
        r#"CREATE TABLE IF NOT EXISTS cost_analytics (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            estimate_id TEXT REFERENCES cost_estimates(id) ON DELETE CASCADE,
            period_start INTEGER NOT NULL,
            period_end INTEGER NOT NULL,
            budget_amount REAL NOT NULL DEFAULT 0,
            actual_amount REAL NOT NULL DEFAULT 0,
            variance_amount REAL NOT NULL DEFAULT 0,
            variance_percentage REAL NOT NULL DEFAULT 0,
            category TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_cost_analytics_project ON cost_analytics(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_cost_analytics_estimate ON cost_analytics(estimate_id)",
        "CREATE INDEX IF NOT EXISTS idx_cost_analytics_period ON cost_analytics(period_start, period_end)",
        "CREATE INDEX IF NOT EXISTS idx_cost_analytics_updated ON cost_analytics(updated_at DESC)",

        // Estimate Templates (reusable cost estimate templates)
        r#"CREATE TABLE IF NOT EXISTS estimate_templates (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            category TEXT NOT NULL,
            structure_json TEXT NOT NULL,
            metadata_json TEXT DEFAULT '{}',
            is_public BOOLEAN NOT NULL DEFAULT FALSE,
            author_id TEXT,
            version INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_estimate_templates_category ON estimate_templates(category)",
        "CREATE INDEX IF NOT EXISTS idx_estimate_templates_public ON estimate_templates(is_public)",
        "CREATE INDEX IF NOT EXISTS idx_estimate_templates_updated ON estimate_templates(updated_at DESC)",

        // Performance Metrics (AI and system performance tracking)
        r#"CREATE TABLE IF NOT EXISTS performance_metrics (
            id TEXT PRIMARY KEY,
            timestamp INTEGER NOT NULL,
            metric_type TEXT NOT NULL,
            value REAL NOT NULL,
            metadata_json TEXT DEFAULT '{}',
            session_id TEXT
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_performance_metrics_type ON performance_metrics(metric_type)",
        "CREATE INDEX IF NOT EXISTS idx_performance_metrics_timestamp ON performance_metrics(timestamp DESC)",

        // AI Insights (predictive analytics and suggestions)
        r#"CREATE TABLE IF NOT EXISTS ai_insights (
            id TEXT PRIMARY KEY,
            estimate_id TEXT REFERENCES cost_estimates(id) ON DELETE CASCADE,
            insight_type TEXT NOT NULL,
            confidence REAL NOT NULL DEFAULT 0.5,
            data_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_ai_insights_estimate ON ai_insights(estimate_id)",
        "CREATE INDEX IF NOT EXISTS idx_ai_insights_type ON ai_insights(insight_type)",
        "CREATE INDEX IF NOT EXISTS idx_ai_insights_created ON ai_insights(created_at DESC)",

        // ============================================================================
        // AI PERFORMANCE MONITORING TABLES (2026-03-26)
        // ============================================================================

        // AI Model Performance tracking
        r#"CREATE TABLE IF NOT EXISTS ai_model_performance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model_name TEXT NOT NULL,
            provider TEXT NOT NULL,
            response_time_ms INTEGER,
            token_count INTEGER,
            tokens_used INTEGER,
            error_count INTEGER DEFAULT 0,
            cost_cents INTEGER DEFAULT 0,
            cost_usd REAL,
            timestamp INTEGER NOT NULL,
            success BOOLEAN NOT NULL,
            error_message TEXT,
            request_type TEXT DEFAULT 'unknown'
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_model_provider ON ai_model_performance(model_name, provider)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_timestamp ON ai_model_performance(timestamp)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_success ON ai_model_performance(success)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_cost ON ai_model_performance(cost_cents)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_response_time ON ai_model_performance(response_time_ms)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_provider_timestamp ON ai_model_performance(provider, timestamp)",
        "CREATE INDEX IF NOT EXISTS idx_ai_performance_model_timestamp ON ai_model_performance(model_name, timestamp)",

        // Migration: Add ai_model_performance columns for backward compatibility
        // These are already in the CREATE TABLE above, but migrations ensure upgrades work
        "ALTER TABLE ai_model_performance ADD COLUMN tokens_used INTEGER",
        "ALTER TABLE ai_model_performance ADD COLUMN cost_usd REAL",
        "ALTER TABLE ai_model_performance ADD COLUMN request_type TEXT DEFAULT 'unknown'",

        // Available models registry
        r#"CREATE TABLE IF NOT EXISTS available_models (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model_name TEXT UNIQUE NOT NULL,
            provider TEXT NOT NULL,
            is_cloud BOOLEAN DEFAULT FALSE,
            last_checked INTEGER,
            status TEXT DEFAULT 'unknown',
            context_length INTEGER,
            description TEXT
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_available_models_provider ON available_models(provider)",

        // Migration: Add available_models columns for new model capabilities
        "ALTER TABLE available_models ADD COLUMN supports_function_calling BOOLEAN DEFAULT FALSE",
        "ALTER TABLE available_models ADD COLUMN supports_vision BOOLEAN DEFAULT FALSE",
        "ALTER TABLE available_models ADD COLUMN cost_per_1k_input_tokens REAL DEFAULT 0.0",
        "ALTER TABLE available_models ADD COLUMN cost_per_1k_output_tokens REAL DEFAULT 0.0",
        "ALTER TABLE available_models ADD COLUMN last_health_check INTEGER DEFAULT 0",

        // Model health status cache
        r#"CREATE TABLE IF NOT EXISTS model_health_cache (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model_name TEXT NOT NULL,
            provider TEXT NOT NULL,
            last_health_check INTEGER,
            is_healthy BOOLEAN,
            avg_response_time_ms INTEGER,
            error_rate REAL DEFAULT 0,
            last_error TEXT,
            UNIQUE(model_name, provider)
        )"#,

        // AI Operations Log — tracks every AI mutation with undo data
        r#"CREATE TABLE IF NOT EXISTS ai_operations_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            ts INTEGER NOT NULL,
            tool_name TEXT NOT NULL,
            entity_type TEXT,
            entity_id TEXT,
            action TEXT NOT NULL,
            args_json TEXT NOT NULL,
            result_json TEXT,
            undo_data TEXT,
            undone INTEGER NOT NULL DEFAULT 0,
            undone_at INTEGER
        )"#,

        // ── Scaffold & Template tables (Multi-Doc Synthesis Pipeline) ────────

        // Scaffold sessions — persists extraction results for review/apply lifecycle
        r#"CREATE TABLE IF NOT EXISTS scaffold_sessions (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            kb_ids TEXT NOT NULL DEFAULT '[]',
            status TEXT NOT NULL DEFAULT 'pending',
            extraction_json TEXT NOT NULL DEFAULT '{}',
            created_items TEXT NOT NULL DEFAULT '[]',
            pending_items TEXT NOT NULL DEFAULT '[]',
            template_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_scaffold_sessions_project ON scaffold_sessions(project_id)",
        "CREATE INDEX IF NOT EXISTS idx_scaffold_sessions_status ON scaffold_sessions(status)",

        // Project templates — built-in and user-created WBS templates
        r#"CREATE TABLE IF NOT EXISTS project_templates (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            project_type TEXT NOT NULL DEFAULT 'general',
            template_json TEXT NOT NULL,
            is_builtin INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_project_templates_type ON project_templates(project_type)",

        // Project briefs — generalized living project brief (Phase 4)
        r#"CREATE TABLE IF NOT EXISTS project_briefs (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            brief_json TEXT NOT NULL DEFAULT '{}',
            language TEXT NOT NULL DEFAULT 'en',
            version INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        )"#,
        "CREATE INDEX IF NOT EXISTS idx_project_briefs_project ON project_briefs(project_id)",
    ];

    // Fix corrupted TEXT timestamps (from old bug with RFC3339 format)
    // Delete any projects with non-integer timestamps - they'll be recreated
    if let Err(e) = conn.execute("DELETE FROM projects WHERE typeof(created_at) = 'text'", []) {
        eprintln!(
            "[Database] Failed to fix TEXT timestamps in projects: {}",
            e
        );
    }

    // Delete other corrupted entries — log count before deleting
    for table in ["tasks", "notes", "events", "assets"] {
        let count: i32 = conn.query_row(
            &format!("SELECT COUNT(*) FROM {} WHERE typeof(created_at) = 'text'", table),
            [],
            |r| r.get(0),
        ).unwrap_or(0);
        if count > 0 {
            eprintln!("[Database] WARNING: Deleting {} rows from '{}' with text timestamps (data corruption from previous bug)", count, table);
        }
        let _ = conn.execute(&format!("DELETE FROM {} WHERE typeof(created_at) = 'text'", table), []);
    }

    for migration in migrations {
        if let Err(e) = conn.execute(migration, []) {
            let err_str = e.to_string();
            // SQLite has no "ALTER TABLE IF NOT EXISTS" syntax.
            // "duplicate column" is the correct SQLite idiom for idempotent ADD COLUMN migrations.
            // "already exists" covers residual CREATE TABLE/INDEX edge cases on some SQLite versions.
            // All other errors are logged (non-fatal) to surface real schema problems.
            if !err_str.contains("duplicate column") && !err_str.contains("already exists") {
                eprintln!("[Database] Migration warning (non-fatal): {}", err_str);
            }
        }
    }

    // Insert default settings
    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "INSERT OR IGNORE INTO settings (id, updated_at) VALUES (1, ?1)",
        params![now],
    )?;

    // Schema v2: recreate rfis table — removes old CHECK constraints, adds construction fields
    let schema_version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap_or(0);
    if schema_version < 2 {
        let v2 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS rfis_v2 (
                id TEXT PRIMARY KEY,
                project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
                rfi_number TEXT NOT NULL DEFAULT '',
                subject TEXT NOT NULL,
                description TEXT DEFAULT '',
                spec_ref TEXT DEFAULT '',
                category TEXT DEFAULT 'other',
                status TEXT NOT NULL DEFAULT 'draft',
                priority TEXT NOT NULL DEFAULT 'medium',
                raised_by TEXT DEFAULT '',
                sent_to TEXT DEFAULT '',
                assigned_to TEXT,
                date_raised INTEGER,
                due_date INTEGER,
                answered_at INTEGER,
                answer TEXT DEFAULT '',
                cost_impact INTEGER NOT NULL DEFAULT 0,
                cost_note TEXT DEFAULT '',
                tags TEXT DEFAULT '[]',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            INSERT OR IGNORE INTO rfis_v2 (id, project_id, subject, description, status, priority, assigned_to, due_date, answered_at, answer, tags, created_at, updated_at)
                SELECT id, project_id, subject, description,
                    CASE status WHEN 'open' THEN 'draft' WHEN 'pending' THEN 'submitted' ELSE status END,
                    priority, assigned_to, due_date, answered_at, COALESCE(answer,''), tags, created_at, updated_at
                FROM rfis;
            DROP TABLE IF EXISTS rfis;
            ALTER TABLE rfis_v2 RENAME TO rfis;
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v2) {
            eprintln!("[Database] Schema v2 migration warning (non-fatal): {}", e);
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 2;");
            println!("[Database] Schema v2 migration complete");
        }
    }

    // Schema v3: add change_orders table
    if schema_version < 3 {
        let v3 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS change_orders (
                id TEXT PRIMARY KEY,
                project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
                co_number TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                co_type TEXT NOT NULL DEFAULT 'addition',
                status TEXT NOT NULL DEFAULT 'draft',
                raised_by TEXT DEFAULT '',
                submitted_to TEXT DEFAULT '',
                date_raised INTEGER,
                date_required INTEGER,
                date_approved INTEGER,
                cost_impact REAL NOT NULL DEFAULT 0.0,
                schedule_impact_days INTEGER NOT NULL DEFAULT 0,
                contract_ref TEXT DEFAULT '',
                linked_rfi_id TEXT DEFAULT '',
                linked_transmittal_id TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_co_project ON change_orders(project_id);
            CREATE INDEX IF NOT EXISTS idx_co_status ON change_orders(status);
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v3) {
            eprintln!("[Database] Schema v3 migration warning (non-fatal): {}", e);
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 3;");
            println!("[Database] Schema v3 migration complete");
        }
    }

    // Schema v4: autonomous agent action log
    if schema_version < 4 {
        let v4 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS agent_action_log (
                id TEXT PRIMARY KEY,
                timestamp INTEGER NOT NULL,
                project_id TEXT NOT NULL DEFAULT '',
                project_name TEXT NOT NULL DEFAULT '',
                goal_id TEXT NOT NULL DEFAULT '',
                tool_name TEXT NOT NULL,
                args_summary TEXT NOT NULL DEFAULT '',
                result TEXT NOT NULL DEFAULT 'failed',
                result_summary TEXT NOT NULL DEFAULT '',
                related_task_id TEXT DEFAULT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_aal_project ON agent_action_log(project_id);
            CREATE INDEX IF NOT EXISTS idx_aal_timestamp ON agent_action_log(timestamp);
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v4) {
            eprintln!("[Database] Schema v4 migration warning (non-fatal): {}", e);
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 4;");
            println!("[Database] Schema v4 migration complete");
        }
    }

    // Schema v5: autonomous agent approval queue — persists across restarts
    // NOTE: schema_version check uses the value read BEFORE any v5 migration ran,
    // so existing databases at v4 will run v5, and fresh installs skip straight through.
    if schema_version < 5 {
        let v5 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS agent_approvals (
                id TEXT PRIMARY KEY,
                goal_id TEXT NOT NULL DEFAULT '',
                project_id TEXT NOT NULL DEFAULT '',
                project_name TEXT NOT NULL DEFAULT '',
                tool_name TEXT NOT NULL,
                args_json TEXT NOT NULL DEFAULT '{}',
                reasoning TEXT NOT NULL DEFAULT '',
                requested_at INTEGER NOT NULL,
                plan_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX IF NOT EXISTS idx_agent_approvals_project ON agent_approvals(project_id);
            CREATE INDEX IF NOT EXISTS idx_agent_approvals_ts ON agent_approvals(requested_at);
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v5) {
            eprintln!("[Database] Schema v5 migration warning (non-fatal): {}", e);
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 5;");
            println!("[Database] Schema v5 migration complete");
        }
    }

    // Schema v6: add metadata column to notes (required by transmittals, future extensions)
    if schema_version < 6 {
        let v6 = "
            BEGIN;
            ALTER TABLE notes ADD COLUMN metadata TEXT DEFAULT '{}';
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v6) {
            // "duplicate column" means already added — safe to ignore
            let s = e.to_string();
            if !s.contains("duplicate column") {
                eprintln!("[Database] Schema v6 migration warning (non-fatal): {}", s);
            }
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 6;");
            println!("[Database] Schema v6 migration complete (notes.metadata added)");
        }
    }

    if schema_version < 7 {
        // Split into individual statements so a "duplicate column" on one does not
        // roll back the other.  Each ALTER TABLE is idempotent on its own.
        let add_col = |sql: &str| -> Result<()> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) if e.to_string().contains("duplicate column") => Ok(()),
                Err(e) => Err(e),
            }
        };
        let r1 = add_col("ALTER TABLE ingest_jobs ADD COLUMN current_page INTEGER NOT NULL DEFAULT 0");
        let r2 = add_col("ALTER TABLE ingest_jobs ADD COLUMN total_pages INTEGER NOT NULL DEFAULT 0");
        match (r1, r2) {
            (Ok(_), Ok(_)) => {
                let _ = conn.execute_batch("PRAGMA user_version = 7;");
                println!("[Database] Schema v7 migration complete (ingest_jobs page progress added)");
            }
            (Err(e), _) | (_, Err(e)) => {
                if !advance_or_retry(conn, 7, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    if schema_version < 8 {
        let v8 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS agent_feedback (
                id TEXT PRIMARY KEY,
                tool_name TEXT NOT NULL,
                args_summary TEXT NOT NULL DEFAULT '',
                decision TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT '',
                project_id TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v8) {
            let s = e.to_string();
            if !s.contains("already exists") {
                eprintln!("[Database] Schema v8 migration warning (non-fatal): {}", s);
            }
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 8;");
            println!("[Database] Schema v8 migration complete (agent_feedback table added)");
        }
    }

    if schema_version < 9 {
        let v9 = "
            BEGIN;
            CREATE TABLE IF NOT EXISTS project_risks (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'general',
                likelihood INTEGER NOT NULL DEFAULT 2,
                impact INTEGER NOT NULL DEFAULT 2,
                risk_score INTEGER NOT NULL DEFAULT 4,
                status TEXT NOT NULL DEFAULT 'open',
                mitigation TEXT NOT NULL DEFAULT '',
                owner TEXT NOT NULL DEFAULT '',
                due_date INTEGER,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS project_submittals (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                submittal_number TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                submittal_type TEXT NOT NULL DEFAULT 'shop_drawing',
                status TEXT NOT NULL DEFAULT 'draft',
                revision TEXT NOT NULL DEFAULT 'A',
                submitted_by TEXT NOT NULL DEFAULT '',
                submitted_to TEXT NOT NULL DEFAULT '',
                submitted_date INTEGER,
                due_date INTEGER,
                returned_date INTEGER,
                review_comments TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            COMMIT;
        ";
        if let Err(e) = conn.execute_batch(v9) {
            let s = e.to_string();
            if !s.contains("already exists") {
                eprintln!("[Database] Schema v9 migration warning (non-fatal): {}", s);
            }
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 9;");
            println!("[Database] Schema v9 migration complete (project_risks + project_submittals added)");
        }
    }

    if schema_version < 10 {
        let v10 = "
            CREATE TABLE IF NOT EXISTS agent_questions (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL DEFAULT '',
                project_name TEXT NOT NULL DEFAULT '',
                question TEXT NOT NULL,
                context TEXT NOT NULL DEFAULT '',
                proposed_tool TEXT NOT NULL DEFAULT '',
                proposed_args TEXT NOT NULL DEFAULT '{}',
                asked_at INTEGER NOT NULL,
                answer TEXT,
                answered_at INTEGER,
                executed INTEGER NOT NULL DEFAULT 0
            );
        ";
        if let Err(e) = conn.execute_batch(v10) {
            let s = e.to_string();
            if !s.contains("already exists") {
                eprintln!("[Database] Schema v10 migration warning (non-fatal): {}", s);
            }
        } else {
            let _ = conn.execute_batch("PRAGMA user_version = 10;");
            println!("[Database] Schema v10 migration complete (agent_questions added)");
        }
    }

    // Schema v11: Add reasoning column to agent_action_log
    if schema_version < 11 {
        let result = conn.execute_batch(
            "ALTER TABLE agent_action_log ADD COLUMN reasoning TEXT DEFAULT '';"
        );
        match result {
            Ok(_) => {
                let _ = conn.execute_batch("PRAGMA user_version = 11;");
                println!("[Database] Schema v11 migration complete (agent_action_log.reasoning added)");
            }
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 11, &s) {
                    return Ok(());
                }
            }
        }
    }

    // Schema v12: Custom workflow rules
    if schema_version < 12 {
        let result = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS workflow_rules (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                enabled INTEGER NOT NULL DEFAULT 1,
                project_id TEXT DEFAULT NULL,
                condition_type TEXT NOT NULL,
                condition_threshold INTEGER NOT NULL DEFAULT 7,
                action_type TEXT NOT NULL,
                action_args TEXT NOT NULL DEFAULT '{}',
                last_triggered INTEGER DEFAULT NULL,
                trigger_count INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
            PRAGMA user_version = 12;"
        );
        if let Err(e) = result {
            let s = e.to_string();
            if !advance_or_retry(conn, 12, &s) {
                return Ok(());
            }
        } else {
            println!("[Database] Schema v12 migration complete (workflow_rules added)");
        }
    }

    // Schema v13: Access tracking on document embeddings
    // Split into individual ALTER TABLE statements so a "duplicate column" on one
    // does not prevent the other from running (execute_batch is all-or-nothing).
    if schema_version < 13 {
        let add_col = |sql: &str| -> Result<()> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) if e.to_string().contains("duplicate column") => Ok(()),
                Err(e) => Err(e),
            }
        };
        let r1 = add_col("ALTER TABLE document_embeddings ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0");
        let r2 = add_col("ALTER TABLE document_embeddings ADD COLUMN last_accessed INTEGER");
        match (r1, r2) {
            (Ok(_), Ok(_)) => {
                let _ = conn.execute_batch("PRAGMA user_version = 13;");
                println!("[Database] Schema v13 migration complete (embedding access tracking added)");
            }
            (Err(e), _) | (_, Err(e)) => {
                if !advance_or_retry(conn, 13, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // ── v14: project_disciplines + monthly plan + monthly actuals ──────────────
    if schema_version < 14 {
        let r = conn.execute_batch(r#"
            CREATE TABLE IF NOT EXISTS project_disciplines (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                nr TEXT NOT NULL DEFAULT '',
                name TEXT NOT NULL,
                planned_hours REAL NOT NULL DEFAULT 0,
                progress_pct REAL NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_disciplines_project ON project_disciplines(project_id);

            CREATE TABLE IF NOT EXISTS discipline_monthly_plan (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                discipline_id TEXT NOT NULL REFERENCES project_disciplines(id) ON DELETE CASCADE,
                month TEXT NOT NULL,
                planned_hours REAL NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                UNIQUE(discipline_id, month)
            );
            CREATE INDEX IF NOT EXISTS idx_disc_monthly_plan_disc ON discipline_monthly_plan(discipline_id);
            CREATE INDEX IF NOT EXISTS idx_disc_monthly_plan_proj ON discipline_monthly_plan(project_id);

            CREATE TABLE IF NOT EXISTS discipline_monthly_actuals (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                discipline_id TEXT NOT NULL REFERENCES project_disciplines(id) ON DELETE CASCADE,
                month TEXT NOT NULL,
                actual_hours REAL NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                UNIQUE(discipline_id, month)
            );
            CREATE INDEX IF NOT EXISTS idx_disc_monthly_act_disc ON discipline_monthly_actuals(discipline_id);
            CREATE INDEX IF NOT EXISTS idx_disc_monthly_act_proj ON discipline_monthly_actuals(project_id);

            PRAGMA user_version = 14;
        "#);
        match r {
            Ok(_) => println!("[Database] Schema v14 migration complete (discipline hours tracking)"),
            Err(e) => {
                if !advance_or_retry(conn, 14, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // ── v15: project_nr column on projects ─────────────────────────────────────
    if schema_version < 15 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // The Result used to be discarded (`let _ =`), so a genuine ALTER
        // failure here — not "duplicate column", which add_col already
        // tolerates above — still stamped user_version = 15 on the next line
        // regardless. project_nr never existing but the version claiming it
        // does means every later project_create INSERT (14 columns,
        // project_nr among them) fails permanently on that install, with no
        // retry, because the version already says this migration ran.
        if let Err(e) = add_col("ALTER TABLE projects ADD COLUMN project_nr TEXT NOT NULL DEFAULT ''") {
            eprintln!(
                "[Database] Schema v15 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 15;");
        println!("[Database] Schema v15 migration complete (project_nr added)");
    }

    // ── v16: project_health_history — daily health snapshots for trend tracking ──
    if schema_version < 16 {
        let r = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS project_health_history (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                recorded_date TEXT NOT NULL,
                health_score INTEGER NOT NULL DEFAULT 0,
                urgency_score INTEGER NOT NULL DEFAULT 0,
                overdue_tasks INTEGER NOT NULL DEFAULT 0,
                overdue_rfis INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_phh_project_date
                ON project_health_history(project_id, recorded_date);
            PRAGMA user_version = 16;"
        );
        match r {
            Ok(_) => println!("[Database] Schema v16 migration complete (project_health_history)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 16, &s) {
                    return Ok(());
                }
            }
        }
    }

    // ── v17: project_contacts — contractor / consultant contact registry ──────────
    if schema_version < 17 {
        let r = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS project_contacts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                company TEXT NOT NULL DEFAULT '',
                email TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                role TEXT DEFAULT '',
                notes TEXT DEFAULT '',
                projects TEXT NOT NULL DEFAULT '[]',
                source TEXT NOT NULL DEFAULT 'manual',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_contacts_company ON project_contacts(company);
            CREATE INDEX IF NOT EXISTS idx_contacts_name ON project_contacts(name);
            PRAGMA user_version = 17;"
        );
        match r {
            Ok(_) => println!("[Database] Schema v17 migration complete (project_contacts)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 17, &s) {
                    return Ok(());
                }
            }
        }
    }

    // ── v18: proper transmittals table — migrated from notes metadata JSON ────────
    if schema_version < 18 {
        let r = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS transmittals (
                id TEXT PRIMARY KEY,
                project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                ref_no TEXT NOT NULL DEFAULT '',
                revision TEXT NOT NULL DEFAULT 'Rev A',
                type TEXT NOT NULL DEFAULT 'other',
                sent_to TEXT NOT NULL DEFAULT '',
                sent_date INTEGER,
                status TEXT NOT NULL DEFAULT 'draft',
                description TEXT NOT NULL DEFAULT '',
                drawings TEXT NOT NULL DEFAULT '[]',
                linked_rfi_id TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_transmittals_project ON transmittals(project_id);
            CREATE INDEX IF NOT EXISTS idx_transmittals_status ON transmittals(status);
            -- Migrate existing transmittals from notes table (notes with metadata.type='transmittal')
            INSERT OR IGNORE INTO transmittals
                (id, project_id, title, ref_no, revision, type, sent_to, sent_date, status, description, drawings, linked_rfi_id, created_at, updated_at)
            SELECT
                n.id,
                n.project_id,
                n.title,
                COALESCE(json_extract(n.metadata, '$.refNo'), ''),
                COALESCE(json_extract(n.metadata, '$.revision'), 'Rev A'),
                COALESCE(json_extract(n.metadata, '$.transmittalType'), 'other'),
                COALESCE(json_extract(n.metadata, '$.sentTo'), ''),
                json_extract(n.metadata, '$.sentDate'),
                COALESCE(json_extract(n.metadata, '$.status'), 'draft'),
                COALESCE(n.content, ''),
                COALESCE(json_extract(n.metadata, '$.drawings'), '[]'),
                json_extract(n.metadata, '$.linkedRfiId'),
                n.created_at,
                n.updated_at
            FROM notes n
            WHERE n.metadata IS NOT NULL
              AND json_extract(n.metadata, '$.type') = 'transmittal';
            PRAGMA user_version = 18;"
        );
        match r {
            Ok(_) => println!("[Database] Schema v18 migration complete (transmittals table + data migration from notes)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 18, &s) {
                    return Ok(());
                }
            }
        }
    }

    // ── v19: proper email_intel table — migrated from notes metadata JSON ─────────
    if schema_version < 19 {
        let r = conn
            .execute_batch(&format!("{}
PRAGMA user_version = 19;", EMAIL_INTEL_V19_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v19 migration complete (email_intel table + data migration from notes)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 19, &s) {
                    return Ok(());
                }
            }
        }
    }

    // // v20: atlas_memory proper table — migrated from notes metadata JSON
    if schema_version < 20 {
        let r = conn
            .execute_batch(&format!("{}\nPRAGMA user_version = 20;", ATLAS_MEMORY_V20_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v20 migration complete (atlas_memory table + data migration from notes)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 20, &s) {
                    return Ok(());
                }
            }
        }
    }

    // // v21: meeting_minutes proper table — migrated from notes metadata JSON
    if schema_version < 21 {
        let r = conn
            .execute_batch(&format!("{}\nPRAGMA user_version = 21;", MEETING_MINUTES_V21_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v21 migration complete (meeting_minutes table + data migration from notes)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 21, &s) {
                    return Ok(());
                }
            }
        }
    }
    // // v22: procurement (tendering) register — two proper tables, brand-new domain
    if schema_version < 22 {
        let r = conn
            .execute_batch(&format!("{}\nPRAGMA user_version = 22;", PROCUREMENT_V22_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v22 migration complete (procurement_packages + procurement_bidders)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 22, &s) {
                    return Ok(());
                }
            }
        }
    }
    // v23: design coordination (Samræming) register — two proper tables, brand-new domain
    if schema_version < 23 {
        let r = conn
            .execute_batch(&format!("{}\nPRAGMA user_version = 23;", COORDINATION_V23_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v23 migration complete (coordination_milestones + coordination_interfaces)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 23, &s) {
                    return Ok(());
                }
            }
        }
    }
    // v24: coordination readiness — per-discipline per-gate self-report snapshot
    if schema_version < 24 {
        let r = conn
            .execute_batch(&format!("{}\nPRAGMA user_version = 24;", COORDINATION_READINESS_V24_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v24 migration complete (coordination_readiness)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 24, &s) {
                    return Ok(());
                }
            }
        }
    }

    if schema_version < 25 {
        let r = conn.execute_batch(&format!("{}\nPRAGMA user_version = 25;", OPERATOR_V25_MIGRATION));
        match r {
            Ok(_) => println!("[Database] Schema v25 migration complete (scheduled_intents, entity_links)"),
            Err(e) => {
                if !advance_or_retry(conn, 25, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // v26: meeting_intelligence — see the constant above. The table has existed
    // in real databases for a long time; this exists so a FRESH install has it
    // too, and can therefore receive it from a backup.
    if schema_version < 26 {
        let r = conn.execute_batch(&format!(
            "{}\nPRAGMA user_version = 26;",
            MEETING_INTELLIGENCE_V26_MIGRATION
        ));
        match r {
            Ok(_) => println!("[Database] Schema v26 migration complete (meeting_intelligence)"),
            Err(e) => {
                if !advance_or_retry(conn, 26, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // v27: site_photos — see the constant above. Photo RECORDS lived in
    // localStorage, so they were in no backup and visible to nothing outside
    // the renderer. The renderer migrates its localStorage rows in on first
    // read; this only has to make the table exist.
    if schema_version < 27 {
        let r = conn.execute_batch(&format!(
            "{}\nPRAGMA user_version = 27;",
            SITE_PHOTOS_V27_MIGRATION
        ));
        match r {
            Ok(_) => println!("[Database] Schema v27 migration complete (site_photos)"),
            Err(e) => {
                if !advance_or_retry(conn, 27, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // v28: app_state — a home for renderer records that were localStorage-only
    // and therefore in no backup. See the constant above.
    if schema_version < 28 {
        let r = conn.execute_batch(&format!(
            "{}\nPRAGMA user_version = 28;",
            APP_STATE_V28_MIGRATION
        ));
        match r {
            Ok(_) => println!("[Database] Schema v28 migration complete (app_state)"),
            Err(e) => {
                if !advance_or_retry(conn, 28, &e.to_string()) {
                    return Ok(());
                }
            }
        }
    }

    // v29: project_contacts.is_internal — distinguishes Verkís staff (shown on the
    // Team page) from external client/contractor contacts. Also backfills the
    // `projects` links that contact_extract_from_registers used to hardcode to
    // '[]' on every extracted contact, orphaning it from the project its source
    // RFI/CO/submittal actually belonged to — see extract_and_link_contacts_impl.
    if schema_version < 29 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15: a genuine ALTER failure here used to still stamp
        // user_version = 29 two lines down, permanently breaking every read
        // that selects is_internal by name (CONTACT_COLUMNS) on that install
        // with no retry. The backfill below stays deliberately non-fatal on
        // its OWN failure — it is a data-quality nicety, not a schema
        // requirement — but the column must exist before it or anything
        // else that names it runs at all.
        if let Err(e) = add_col("ALTER TABLE project_contacts ADD COLUMN is_internal INTEGER NOT NULL DEFAULT 0") {
            eprintln!(
                "[Database] Schema v29 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        match crate::commands::extract_and_link_contacts_impl(conn) {
            Ok(n) => println!("[Database] Schema v29 backfill: {} new contact(s), existing ones re-linked to their project", n),
            Err(e) => eprintln!("[Database] Schema v29 contact backfill warning (non-fatal): {}", e),
        }
        let _ = conn.execute_batch("PRAGMA user_version = 29;");
        println!("[Database] Schema v29 migration complete (project_contacts.is_internal + link backfill)");
    }

    // v30: events.outlook_entry_id — dedup key for the Outlook Calendar watcher.
    // Without it, re-polling a still-open recurring meeting risks a fresh
    // create_event on every poll instead of recognising the same occurrence.
    // Plain column add, no backfill — no event was ever Outlook-sourced before this.
    if schema_version < 30 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15/v29: a genuine ALTER failure here used to still
        // stamp user_version = 30 regardless, permanently breaking
        // event_create's 18-column INSERT and event_list's row.get(17) on
        // that install with no retry — the calendar dead until someone
        // hand-edits the schema.
        if let Err(e) = add_col("ALTER TABLE events ADD COLUMN outlook_entry_id TEXT") {
            eprintln!(
                "[Database] Schema v30 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_events_outlook_entry ON events(outlook_entry_id) WHERE outlook_entry_id IS NOT NULL;",
        );
        let _ = conn.execute_batch("PRAGMA user_version = 30;");
        println!("[Database] Schema v30 migration complete (events.outlook_entry_id)");
    }

    // v31: scheduled_intents.commitment_kind + recurrence_rule — Atlas Routines.
    // Additive-only, per the ATLAS_EVOLUTION_PLAN.md Delivery 2 architectural
    // decision: extend the existing scheduled_intents primitive rather than
    // build a second automation engine. Every existing row defaults to
    // commitment_kind = 'deferred' (its current, unchanged, one-shot
    // behaviour) with recurrence_rule left NULL — no existing row is ever
    // reinterpreted as recurring by this migration.
    if schema_version < 31 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15/v29/v30: a genuine ALTER failure here must not
        // still stamp user_version = 31 — that would permanently break every
        // scheduled_intent_create/map_intent read on this install with no
        // retry, since both now read these two columns unconditionally.
        if let Err(e) = add_col(
            "ALTER TABLE scheduled_intents ADD COLUMN commitment_kind TEXT NOT NULL DEFAULT 'deferred'",
        ) {
            eprintln!(
                "[Database] Schema v31 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        if let Err(e) = add_col("ALTER TABLE scheduled_intents ADD COLUMN recurrence_rule TEXT") {
            eprintln!(
                "[Database] Schema v31 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 31;");
        println!("[Database] Schema v31 migration complete (scheduled_intents Routines: commitment_kind, recurrence_rule)");
    }

    // Schema v32 (ATLAS_EVOLUTION_PLAN.md Delivery 5): semantic event triggers.
    // EXTENDS the commitment primitive rather than standing up a second
    // automation engine — every existing row defaults to trigger_kind =
    // 'schedule' (its current, unchanged, fire_at-driven behaviour), so no
    // scheduled Routine is reinterpreted as event-driven by this migration.
    // `event_type`/`event_filter` are renderer-owned shapes stored opaquely.
    if schema_version < 32 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15/v29/v30/v31: a genuine ALTER failure here must not
        // still stamp user_version = 32 — `map_intent` reads these columns
        // unconditionally, so a half-applied migration would break every
        // scheduled_intent read on this install with no retry.
        if let Err(e) = add_col(
            "ALTER TABLE scheduled_intents ADD COLUMN trigger_kind TEXT NOT NULL DEFAULT 'schedule'",
        ) {
            eprintln!(
                "[Database] Schema v32 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        if let Err(e) = add_col("ALTER TABLE scheduled_intents ADD COLUMN event_type TEXT NOT NULL DEFAULT ''") {
            eprintln!(
                "[Database] Schema v32 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        if let Err(e) = add_col("ALTER TABLE scheduled_intents ADD COLUMN event_filter TEXT NOT NULL DEFAULT '{}'") {
            eprintln!(
                "[Database] Schema v32 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 32;");
        println!("[Database] Schema v32 migration complete (scheduled_intents event triggers: trigger_kind, event_type, event_filter)");
    }

    // Schema v33 (ATLAS_EVOLUTION_PLAN.md Delivery 6): Missions — persistent,
    // outcome-driven responsibilities on the SAME commitment substrate. Every
    // existing row defaults to '' / 0, i.e. "not a Mission", so no scheduled
    // Routine or event watch is reinterpreted. The Mission OUTCOME state is a
    // separate column from `status` deliberately: `status` stays the existing
    // lifecycle (pending/paused/cancelled/expired) that Pause/Resume/Cancel and
    // every existing filter already use.
    if schema_version < 33 {
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        let columns = [
            "ALTER TABLE scheduled_intents ADD COLUMN mission_kind TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_status TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_objective TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_target_type TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_target_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_deadline_at INTEGER",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_last_status TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_last_impact TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE scheduled_intents ADD COLUMN mission_monitor_impact INTEGER NOT NULL DEFAULT 0",
        ];
        // Same class as v15/v29/v30/v31/v32: `map_intent` reads these columns
        // unconditionally, so a half-applied migration must NOT stamp v33 — it
        // is retried on the next launch instead of permanently breaking reads.
        for sql in columns {
            if let Err(e) = add_col(sql) {
                eprintln!(
                    "[Database] Schema v33 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                    e
                );
                return Ok(());
            }
        }
        let _ = conn.execute_batch("PRAGMA user_version = 33;");
        println!("[Database] Schema v33 migration complete (scheduled_intents Missions: mission_kind/status/objective/target/deadline/last-status/last-impact/monitor-impact)");
    }

    // Schema v34 (ATLAS_EVOLUTION_PLAN.md Delivery 7): the Atlas Activity ledger.
    // A durable, structured, append-oriented record of what Atlas actually did or
    // observed in the background — the Inbox is a QUERY over it, never a second
    // table. Additive: nothing existing is touched, and every other table keeps
    // its current meaning.
    if schema_version < 34 {
        let sql = "CREATE TABLE IF NOT EXISTS atlas_activity (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'system',
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  requires_attention INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL DEFAULT '',
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  occurrence_id TEXT NOT NULL DEFAULT '',
  correlation_id TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  seen_at INTEGER,
  acknowledged_at INTEGER,
  resolved_at INTEGER,
  delivery_state TEXT NOT NULL DEFAULT ''
);
-- Structural idempotency: one row per (eventType, sourceId, occurrenceId),
-- enforced by the database rather than by caller discipline.
CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_dedupe ON atlas_activity(dedupe_key);
-- The Inbox projection and the timeline, indexed for the queries that exist.
CREATE INDEX IF NOT EXISTS idx_activity_attention ON atlas_activity(requires_attention, resolved_at);
CREATE INDEX IF NOT EXISTS idx_activity_created ON atlas_activity(created_at);
CREATE INDEX IF NOT EXISTS idx_activity_project ON atlas_activity(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activity_source ON atlas_activity(source_id);";
        if let Err(e) = conn.execute_batch(sql) {
            eprintln!(
                "[Database] Schema v34 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 34;");
        println!("[Database] Schema v34 migration complete (atlas_activity ledger)");
    }

    // Schema v35 (ATLAS_EVOLUTION_PLAN.md Delivery 9): durable Mission action
    // proposals. The interactive approval system is an in-memory Zustand array —
    // correct for pausing a cycle the user is watching, useless for a proposal
    // raised while they are away. Additive: nothing existing is touched.
    //
    // `tool_args` is the EXACT frozen payload. Approval binds it, and nothing
    // re-asks a model what it meant — the action that executes is the action that
    // was approved.
    if schema_version < 35 {
        let sql = "CREATE TABLE IF NOT EXISTS atlas_action_proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  commitment_id TEXT NOT NULL,
  mission_kind TEXT NOT NULL DEFAULT '',
  source_activity_id TEXT NOT NULL DEFAULT '',
  action_type TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  tool_args TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  dedupe_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  applied_at INTEGER,
  failed_at INTEGER,
  failure_reason TEXT NOT NULL DEFAULT ''
);
-- One proposal per (actionType, commitmentId, occurrence): a Mission that keeps
-- reevaluating while it stays in `needs_attention` cannot raise it again.
CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_dedupe ON atlas_action_proposals(dedupe_key);
CREATE INDEX IF NOT EXISTS idx_proposal_status ON atlas_action_proposals(status);
CREATE INDEX IF NOT EXISTS idx_proposal_commitment ON atlas_action_proposals(commitment_id);
CREATE INDEX IF NOT EXISTS idx_proposal_project ON atlas_action_proposals(project_id, created_at);";
        if let Err(e) = conn.execute_batch(sql) {
            eprintln!(
                "[Database] Schema v35 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 35;");
        println!("[Database] Schema v35 migration complete (atlas_action_proposals)");
    }

    // Schema v36 (Live Communications Intelligence): the communications ledger
    // plus the proposal columns that let ONE proposal subsystem carry both
    // Mission-originated and communication-originated proposed changes.
    //
    // Why a new table rather than `email_intel`: that register is a USER-VISIBLE
    // project record (summary, urgency, status, suggested actions) that the
    // watcher deliberately does not auto-file into. It has no provider identity,
    // no thread id and no analysis state, so it cannot be the dedup boundary —
    // the same mail seen ten times would be ten rows.
    //
    // `provider + external_id` is the canonical provider identity and the UNIQUE
    // index is what makes ingestion exactly-once: a restart, a re-poll over an
    // overlapping window and a catch-up after the app was closed all collapse
    // onto one row. Never subject/body text.
    //
    // Proposal columns: `source_kind` defaults to 'mission' so every existing
    // row keeps its meaning exactly, and Mission listing continues to filter on
    // it. Mission proposal semantics are deliberately NOT relaxed — a
    // communication proposal carries its own evidence and its own revalidation.
    if schema_version < 36 {
        let sql = "CREATE TABLE IF NOT EXISTS communications (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'outlook',
  account TEXT NOT NULL DEFAULT '',
  external_id TEXT NOT NULL,
  thread_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'email',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  timestamp INTEGER NOT NULL,
  end_timestamp INTEGER,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_email TEXT NOT NULL DEFAULT '',
  participants TEXT NOT NULL DEFAULT '[]',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  association_state TEXT NOT NULL DEFAULT 'unresolved',
  association_evidence TEXT NOT NULL DEFAULT '',
  association_source TEXT NOT NULL DEFAULT '',
  association_candidates TEXT NOT NULL DEFAULT '[]',
  analysis_state TEXT NOT NULL DEFAULT 'pending',
  analysis_version TEXT NOT NULL DEFAULT '',
  analysis_json TEXT NOT NULL DEFAULT '',
  analysis_error TEXT NOT NULL DEFAULT '',
  analysis_attempts INTEGER NOT NULL DEFAULT 0,
  analysis_at INTEGER,
  dismissed INTEGER NOT NULL DEFAULT 0,
  raw_metadata TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Canonical provider identity. THIS is the exactly-once boundary.
CREATE UNIQUE INDEX IF NOT EXISTS idx_communications_identity ON communications(provider, external_id);
-- Thread memory: a confirmed thread association is inherited by later messages.
CREATE INDEX IF NOT EXISTS idx_communications_thread ON communications(provider, thread_id);
-- The triage surface and per-project evidence lists.
CREATE INDEX IF NOT EXISTS idx_communications_project ON communications(project_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_communications_association ON communications(association_state);
-- The analysis queue.
CREATE INDEX IF NOT EXISTS idx_communications_analysis ON communications(analysis_state, timestamp)";
        if let Err(e) = conn.execute_batch(sql) {
            eprintln!(
                "[Database] Schema v36 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15/v29/v30/v31/v32/v33: `map_proposal` reads these
        // columns unconditionally, so a half-applied migration must NOT stamp
        // v36 — it is retried on the next launch instead.
        let columns = [
            "ALTER TABLE atlas_action_proposals ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'mission'",
            "ALTER TABLE atlas_action_proposals ADD COLUMN source_communication_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE atlas_action_proposals ADD COLUMN evidence_text TEXT NOT NULL DEFAULT ''",
        ];
        for sql in columns {
            if let Err(e) = add_col(sql) {
                eprintln!(
                    "[Database] Schema v36 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                    e
                );
                return Ok(());
            }
        }
        let _ = conn.execute_batch("PRAGMA user_version = 36;");
        println!("[Database] Schema v36 migration complete (communications ledger + proposal source identity)");
    }

    // Schema v37 (cloud provider pass): DeepSeek Direct credentials, and the
    // durable encrypted home for the custom OpenAI-compatible endpoint key.
    //
    // `deepseek_api_key` is the DeepSeek key, encrypted at rest by the same
    // `encryption.rs` path as every other provider key — never localStorage,
    // never a log, never source. `deepseek_model` stores the canonical id
    // (`deepseek-flash`); the legacy `deepseek-v4-flash` alias is deliberately
    // not used, because an alias can be re-pointed upstream without the app
    // noticing.
    //
    // The custom-endpoint key had been persisted in the renderer's zustand
    // store, i.e. localStorage. `openai_api_key` has existed (encrypted,
    // decrypted by `settings_get`, written by `settings_update` from the
    // `openaiApiKey` payload field) since v1 and was read by nothing — that
    // dormant column is now the one durable home for it. No second column.
    if schema_version < 37 {
        let columns = [
            "ALTER TABLE settings ADD COLUMN deepseek_api_key TEXT",
            "ALTER TABLE settings ADD COLUMN deepseek_model TEXT",
        ];
        for sql in columns {
            if let Err(e) = conn.execute_batch(sql) {
                let msg = e.to_string().to_lowercase();
                if !msg.contains("duplicate column") {
                    eprintln!(
                        "[Database] Schema v37 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                        e
                    );
                    return Ok(());
                }
            }
        }
        let _ = conn.execute_batch("PRAGMA user_version = 37;");
        println!("[Database] Schema v37 migration complete (DeepSeek Direct credentials)");
    }

    // Schema v38 (project lifecycle): the operational axis Atlas authority is
    // enforced on — Active / Frozen / Closed.
    //
    // A NEW column, deliberately, and NOT a reinterpretation of `status`.
    // `status` already carries real meaning the app renders and the user set
    // on purpose: `planning` vs `active` is a genuine distinction, `on_hold` is
    // "paused", and `completed`/`archived`/`cancelled` are descriptive
    // milestones. Mapping any of those onto "Atlas must not manage this" would
    // silently switch off autonomous management for projects whose owners never
    // asked for that — the precise class of surprise this migration exists to
    // avoid. The two axes are independent: a project can be `planning` and
    // Active, or `on_hold` and Frozen.
    //
    // `lifecycle` defaults to `active` for every existing row, which is the
    // release's required migration behaviour, and for every future insert that
    // does not name it. The three audit columns are the "who, when, why" the
    // product needs to answer for a state change that stops Atlas working: they
    // are written by `project_lifecycle_set` and never cleared, so history is
    // preserved rather than overwritten (freezing and closing never delete a
    // row or its registers).
    //
    // The index serves the one query the policy runs constantly — "which
    // projects may Atlas manage?" — which every loop cycle, watcher poll and
    // proposal revalidation issues.
    if schema_version < 38 {
        let columns = [
            "ALTER TABLE projects ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active'",
            "ALTER TABLE projects ADD COLUMN lifecycle_changed_at INTEGER",
            "ALTER TABLE projects ADD COLUMN lifecycle_changed_by TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN lifecycle_note TEXT NOT NULL DEFAULT ''",
        ];
        for sql in columns {
            if let Err(e) = conn.execute_batch(sql) {
                let msg = e.to_string().to_lowercase();
                if !msg.contains("duplicate column") {
                    eprintln!(
                        "[Database] Schema v38 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                        e
                    );
                    return Ok(());
                }
            }
        }
        if let Err(e) = conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_projects_lifecycle ON projects(lifecycle)",
        ) {
            eprintln!(
                "[Database] Schema v38 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        // Belt and braces: a row that somehow holds a value the normaliser does
        // not recognise must still be manageable-or-not deterministically rather
        // than depending on the reader. Anything not `frozen`/`closed` is active.
        let _ = conn.execute(
            "UPDATE projects SET lifecycle = 'active' WHERE lifecycle IS NULL OR lifecycle = ''",
            [],
        );
        let _ = conn.execute_batch("PRAGMA user_version = 38;");
        println!("[Database] Schema v38 migration complete (project lifecycle: active/frozen/closed)");
    }

    // Schema v39 (assistant memory): the two genuinely new persistence shapes
    // of Atlas 3.67.0 — open loops and project aliases.
    //
    // Neither duplicates the canonical world. An open loop is an unresolved
    // obligation that no register already represents; one that IS represented
    // carries the canonical row's id instead of a pseudo-task. A project alias
    // points AT a canonical project, and is the only place shorthand can live
    // without becoming a second set of project names.
    //
    // `assistant_open_loops.dedupe_key` is UNIQUE: re-analysing the same message
    // re-asserts the same row rather than creating a second one, which is the
    // exactly-once property every memory write in this release needs. Terminal
    // states are never reopened by an evidence refresh (see the command module).
    //
    // `assistant_alias.alias_key` is deliberately NOT unique on its own — the
    // command enforces at most one project per key and lets a USER correction
    // replace an earlier mapping, which a bare unique index could not express.
    // Both tables are dumped by the backup automatically (coverage is derived
    // from `sqlite_master`) and restored additively like every other record.
    if schema_version < 39 {
        let sql = "CREATE TABLE IF NOT EXISTS assistant_open_loops (
            id TEXT PRIMARY KEY,
            project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
            kind TEXT NOT NULL DEFAULT 'follow_up',
            state TEXT NOT NULL DEFAULT 'open',
            summary TEXT NOT NULL DEFAULT '',
            detail TEXT NOT NULL DEFAULT '',
            owner_kind TEXT NOT NULL DEFAULT 'unknown',
            owner_contact_id TEXT,
            owner_name TEXT NOT NULL DEFAULT '',
            waiting_on_contact_id TEXT,
            waiting_on_name TEXT NOT NULL DEFAULT '',
            due_at INTEGER,
            canonical_entity_type TEXT NOT NULL DEFAULT '',
            canonical_entity_id TEXT NOT NULL DEFAULT '',
            source_kind TEXT NOT NULL DEFAULT 'communication',
            source_id TEXT NOT NULL,
            source_quote TEXT NOT NULL DEFAULT '',
            source_at INTEGER,
            dedupe_key TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            last_evidence_at INTEGER,
            resolved_at INTEGER,
            resolution_source_id TEXT,
            resolution_note TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_open_loops_project ON assistant_open_loops(project_id, state);
        CREATE INDEX IF NOT EXISTS idx_open_loops_state_due ON assistant_open_loops(state, due_at);
        CREATE INDEX IF NOT EXISTS idx_open_loops_entity ON assistant_open_loops(canonical_entity_type, canonical_entity_id);
        CREATE INDEX IF NOT EXISTS idx_open_loops_owner ON assistant_open_loops(owner_contact_id);
        CREATE TABLE IF NOT EXISTS assistant_alias (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            alias TEXT NOT NULL DEFAULT '',
            alias_key TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'user',
            evidence TEXT NOT NULL DEFAULT '',
            source_communication_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(alias_key, project_id)
        );
        CREATE INDEX IF NOT EXISTS idx_aliases_key ON assistant_alias(alias_key);
        CREATE INDEX IF NOT EXISTS idx_aliases_project ON assistant_alias(project_id);";
        if let Err(e) = conn.execute_batch(sql) {
            eprintln!(
                "[Database] Schema v39 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 39;");
        println!("[Database] Schema v39 migration complete (assistant memory: open loops, project aliases)");
    }

    // Schema v40 (project artifacts): durable, structured, AUTHORED work
    // products — an execution plan, a risk review, meeting minutes, a checklist.
    //
    // Until now the app had two homes for content and neither fit: a Notebook
    // source is something the app READS, and `notes` is a flat text blob whose
    // whole body is replaced on every save. An artifact is a document with
    // STRUCTURE (blocks with stable ids, tables, checklists, entity links) and
    // HISTORY (revisions that can be compared and restored).
    //
    // Three tables, and the split is deliberate:
    //   • `artifacts` — identity and lifecycle of the work product.
    //   • `artifact_revisions` — one row per coherent edit. The CURRENT document
    //     is a row here, not a column on `artifacts`, so "compare with an older
    //     version" and "restore" are reads of the same shape as the current read
    //     and cannot drift apart. A restore APPENDS; nothing is ever rewritten.
    //   • `artifact_publications` — the formal documents rendered FROM a
    //     revision, with the derived label ("01", "02") and the library path.
    //     Keeping this separate is what makes "Revision 7 → Document Revision
    //     01" traceable in both directions without overloading either table.
    //
    // `blocks_json` is validated by `commands::artifacts::validate_blocks` on
    // every write: unique block ids, known block types, rectangular tables,
    // links that name a known entity type. The database stores the app's shape;
    // it does not grow its own opinion about what a plan is.
    //
    // NOT here: any copy of a task, RFI or risk. An entity link stores
    // `(type, id)` only, and display values resolve from the live register — the
    // rule that stops an artifact becoming a stale shadow register.
    //
    // Both new record tables are dumped by the backup automatically (coverage is
    // derived from `sqlite_master`) and restored additively like every other row.
    if schema_version < 40 {
        let sql = "CREATE TABLE IF NOT EXISTS artifacts (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            artifact_type TEXT NOT NULL DEFAULT 'freeform_professional',
            status TEXT NOT NULL DEFAULT 'draft',
            template_key TEXT NOT NULL DEFAULT '',
            current_revision_id TEXT NOT NULL DEFAULT '',
            current_revision_number INTEGER NOT NULL DEFAULT 1,
            published_document_id TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS artifact_revisions (
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
            revision_number INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            blocks_json TEXT NOT NULL DEFAULT '[]',
            change_summary TEXT NOT NULL DEFAULT '',
            source_manifest TEXT NOT NULL DEFAULT '[]',
            created_by TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL,
            UNIQUE(artifact_id, revision_number)
        );
        CREATE INDEX IF NOT EXISTS idx_artifact_revisions_artifact
            ON artifact_revisions(artifact_id, revision_number DESC);

        CREATE TABLE IF NOT EXISTS artifact_publications (
            id TEXT PRIMARY KEY,
            artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
            revision_id TEXT NOT NULL,
            revision_number INTEGER NOT NULL,
            document_revision TEXT NOT NULL,
            document_id TEXT NOT NULL DEFAULT '',
            knowledge_base_id TEXT NOT NULL DEFAULT '',
            format TEXT NOT NULL,
            file_name TEXT NOT NULL DEFAULT '',
            library_path TEXT NOT NULL DEFAULT '',
            content_sha256 TEXT NOT NULL DEFAULT '',
            bytes INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_artifact_publications_artifact
            ON artifact_publications(artifact_id, created_at DESC);

        PRAGMA user_version = 40;";
        match conn.execute_batch(sql) {
            Ok(_) => println!("[Database] Schema v40 migration complete (artifacts, artifact_revisions, artifact_publications)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 40, &s) {
                    return Ok(());
                }
            }
        }
    }

    // Schema v41 (Stage 6 — durable user assertions):
    // `project_memory_assertions` is the ONE explicit home for a durable user
    // claim — something the user deliberately promoted from a real source, or
    // typed directly. It is deliberately NOT a second project truth and NOT a
    // generic memory table: every row preserves the ORIGINAL Stage-5 semantic
    // axes (source_class / evidence_basis / epistemic / currentness) copied at
    // promotion, so a promoted belief stays a user belief rather than being
    // upgraded to project evidence merely because it became durable.
    //
    // Scope is PROJECT + GLOBAL only (no conversation scope): a project
    // assertion belongs to exactly one project (`ON DELETE CASCADE`, so deleting
    // the project removes its assertions) and a global assertion crosses the
    // boundary only because it was explicitly created global. `replaces_id` is
    // the structural correction lineage (`ON DELETE SET NULL`): a correction
    // APPENDS a new row rather than mutating history, and the prior row keeps
    // its own provenance for audit.
    //
    // The CHECK lists below are the source-text spelling of the frozen Stage-5
    // vocabularies (evidence/types.ts). The columns are free TEXT; the
    // TypeScript repository and the Rust command both parse against the one
    // vocabulary module rather than a retyped list (the registerStatusParity
    // lesson). SQLite cannot express the lineage rules (compatible scope, same
    // project, no cycle) — the Rust command (`commands/assertions.rs`) owns
    // them.
    //
    // No backfill: legacy `atlas_memory` and `project_briefs` rows are NOT
    // auto-promoted (that would fabricate provenance). Backup coverage is
    // derived from `sqlite_master`, so the new table is dumped automatically.
    //
    // Idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`); the failure arm does not
    // stamp the version and retries (`advance_or_retry`).
    if schema_version < 41 {
        let sql = "CREATE TABLE IF NOT EXISTS project_memory_assertions (
            id TEXT PRIMARY KEY,

            scope TEXT NOT NULL
                CHECK(scope IN ('project', 'global')),

            project_id TEXT
                REFERENCES projects(id) ON DELETE CASCADE,

            content TEXT NOT NULL,

            origin TEXT NOT NULL
                CHECK(origin IN ('user_promoted', 'user_manual')),

            source_class TEXT NOT NULL
                CHECK(source_class IN (
                    'application_state',
                    'project_evidence',
                    'reference_material',
                    'work_product',
                    'conversation',
                    'model_narrative',
                    'unknown'
                )),

            evidence_basis TEXT NOT NULL
                CHECK(evidence_basis IN (
                    'canonical_application_state',
                    'direct_visual_record',
                    'direct_site_observation',
                    'design_intent',
                    'regulatory_requirement',
                    'technical_reference',
                    'reported_information',
                    'user_confirmation',
                    'authored_work_product',
                    'model_interpretation',
                    'historical_precedent',
                    'unknown'
                )),

            epistemic TEXT NOT NULL
                CHECK(epistemic IN (
                    'confirmed',
                    'observed',
                    'inferred',
                    'tentative',
                    'unknown'
                )),

            currentness TEXT NOT NULL
                CHECK(currentness IN ('current', 'superseded', 'unknown')),

            status TEXT NOT NULL DEFAULT 'active'
                CHECK(status IN ('active', 'retracted')),

            replaces_id TEXT
                REFERENCES project_memory_assertions(id)
                ON DELETE SET NULL,

            dedupe_key TEXT NOT NULL UNIQUE,

            origin_source_type TEXT,
            origin_source_id TEXT,
            origin_source_revision TEXT,
            origin_excerpt TEXT,

            promoted_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,

            CHECK ((scope = 'project') = (project_id IS NOT NULL)),

            CHECK (NOT (
                status = 'retracted'
                AND currentness = 'current'
            )),

            CHECK (
                replaces_id IS NULL
                OR replaces_id <> id
            ),

            CHECK (
                origin = 'user_manual'
                OR (
                    origin = 'user_promoted'
                    AND origin_source_type IS NOT NULL
                    AND origin_source_id IS NOT NULL
                    AND origin_excerpt IS NOT NULL
                )
            )
        );
        CREATE INDEX IF NOT EXISTS idx_assertions_project ON project_memory_assertions(project_id);
        CREATE INDEX IF NOT EXISTS idx_assertions_scope ON project_memory_assertions(scope);
        CREATE INDEX IF NOT EXISTS idx_assertions_replaces ON project_memory_assertions(replaces_id);

        PRAGMA user_version = 41;";
        match conn.execute_batch(sql) {
            Ok(_) => println!("[Database] Schema v41 migration complete (project_memory_assertions: durable user memory)"),
            Err(e) => {
                let s = e.to_string();
                if !advance_or_retry(conn, 41, &s) {
                    return Ok(());
                }
            }
        }
    }

    // Schema v42 (vision analysis revision history):
    // `asset_vision` keeps ONE current row per asset (INSERT OR REPLACE), which
    // made re-analysis DESTROY the previous interpretation — unacceptable for an
    // evidence/Work-Product app. `asset_vision_revisions` is append-only: every
    // analysis (ingest, re-analysis, manual) writes a revision row, and
    // `asset_vision.latest_revision_id` points at the CURRENT one. The original
    // source asset is untouched throughout; a revision is analysis provenance,
    // never a copy of the pixels.
    //
    // A legacy `asset_vision` row (pre-v42) is backfilled as revision 1 with a
    // deterministic id, so its meaning stays recoverable after the first
    // re-analysis overwrites the current row.
    //
    // Idempotent: CREATE ... IF NOT EXISTS, a tolerant ALTER (duplicate column is
    // success), an INSERT OR IGNORE backfill, and an UPDATE guarded on the empty
    // default — all safe to run twice after a partial failure. The failure arm
    // does not stamp the version and retries (`advance_or_retry`).
    if schema_version < 42 {
        let create = conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS asset_vision_revisions (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
                revision_seq INTEGER NOT NULL,
                caption TEXT NOT NULL DEFAULT '',
                observations TEXT NOT NULL DEFAULT '[]',
                safety_risks TEXT NOT NULL DEFAULT '[]',
                visible_text TEXT NOT NULL DEFAULT '',
                suggested_tasks TEXT NOT NULL DEFAULT '[]',
                confidence REAL NOT NULL DEFAULT 0.0,
                details_json TEXT NOT NULL DEFAULT '{}',
                vision_model TEXT NOT NULL DEFAULT '',
                vision_provider TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL,
                UNIQUE(asset_id, revision_seq)
            );
            CREATE INDEX IF NOT EXISTS idx_asset_vision_revisions_asset
                ON asset_vision_revisions(asset_id, revision_seq DESC);",
        );
        if let Err(e) = create {
            let s = e.to_string();
            if !advance_or_retry(conn, 42, &s) {
                return Ok(());
            }
        }
        let add_col = |sql: &str| -> Result<(), String> {
            match conn.execute_batch(sql) {
                Ok(_) => Ok(()),
                Err(e) => {
                    let msg = e.to_string().to_lowercase();
                    if msg.contains("duplicate column") { Ok(()) } else { Err(e.to_string()) }
                }
            }
        };
        // Same class as v15/v29/v30/v31/v32: a genuine ALTER failure must NOT
        // stamp the version — `store_vision_results` writes this column on every
        // analysis, so a half-applied migration would break image ingest
        // permanently on that install with no retry.
        if let Err(e) = add_col(
            "ALTER TABLE asset_vision ADD COLUMN latest_revision_id TEXT NOT NULL DEFAULT ''",
        ) {
            eprintln!(
                "[Database] Schema v42 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        // Backfill every existing current row as its first revision. Deterministic
        // ids make the operation idempotent; the column update is guarded on the
        // empty default so a second run never re-points an existing pointer.
        let backfill = conn.execute_batch(
            "INSERT OR IGNORE INTO asset_vision_revisions
                (id, asset_id, revision_seq, caption, observations, safety_risks, visible_text,
                 suggested_tasks, confidence, details_json, vision_model, vision_provider, created_at)
             SELECT 'avr-legacy-' || asset_id, asset_id, 1, caption, observations, safety_risks,
                    visible_text, suggested_tasks, confidence, details_json, vision_model,
                    COALESCE(json_extract(details_json, '$.visionProvider'), ''), created_at
               FROM asset_vision;
             UPDATE asset_vision
                SET latest_revision_id = 'avr-legacy-' || asset_id
              WHERE latest_revision_id = '';",
        );
        if let Err(e) = backfill {
            eprintln!(
                "[Database] Schema v42 backfill FAILED and was NOT marked applied - it will be retried on next launch: {}",
                e
            );
            return Ok(());
        }
        let _ = conn.execute_batch("PRAGMA user_version = 42;");
        println!("[Database] Schema v42 migration complete (asset_vision_revisions: append-only vision analysis history)");
    }

    // Schema v43 (B3 v1 P-8a storage foundation): meeting-proposal identity,
    // evidence, occurrence and the immutable proposal -> task link.
    //
    // Additive only: no existing column changes type or meaning, no table is
    // rebuilt, no row is backfilled and no canonical task/meeting row is written.
    // See `B3_V43_MIGRATION_STATEMENTS` for what each object is for and why the
    // claim/dispatch/receipt columns are present but inert in this release.
    //
    // Fail-closed: a genuine failure does NOT stamp v43 and is retried on the
    // next launch. `b3_storage_readiness` independently verifies the columns,
    // the indexes AND the version, because a stamped version over a half-applied
    // schema would let the upsert write a row with no structural guarantee.
    if schema_version < 43 {
        match apply_migration_statements(conn, B3_V43_MIGRATION_STATEMENTS) {
            Ok(()) => {
                let _ = conn.execute_batch("PRAGMA user_version = 43;");
                println!(
                    "[Database] Schema v43 migration complete (B3 P-8a meeting-proposal storage)"
                );
            }
            Err(e) => {
                if !advance_or_retry(conn, 43, &e) {
                    return Ok(());
                }
            }
        }
    }

    // Schema v44 (M2-B2): database-enforced Outlook occurrence identity.
    //
    // Additive only: one nullable column plus a partial unique index. No existing
    // column changes meaning, no row is deleted or merged, and legacy duplicate
    // links are outside the index because their occurrence key stays NULL.
    //
    // Fail-closed: a genuine failure does NOT stamp v44 and is retried on the
    // next launch. Every statement is idempotent (`ADD COLUMN` duplicate-column
    // tolerance + `IF NOT EXISTS`), so a retry finishes a half-applied run.
    if schema_version < 44 {
        match apply_migration_statements(conn, EVENTS_OCCURRENCE_V44_MIGRATION) {
            Ok(()) => {
                let _ = conn.execute_batch("PRAGMA user_version = 44;");
                println!(
                    "[Database] Schema v44 migration complete (events occurrence uniqueness)"
                );
            }
            Err(e) => {
                if !advance_or_retry(conn, 44, &e) {
                    return Ok(());
                }
            }
        }
    }

    // Schema v45 (2026-11-06): text sources enter the SAME asset/chunk/embedding
    // pipeline as PDFs. The only schema obstacle was `assets.type`, whose CHECK
    // (written when only PDFs/images had assets) admitted just 'pdf'/'image'.
    // SQLite cannot relax a CHECK in place, so the table is rebuilt with
    // `'document'` added. The rebuild preserves every row, every child FK
    // (asset_text, asset_vision, asset_vision_revisions, chunks, ingest_jobs,
    // doc_notes) and the three indexes; `PRAGMA foreign_keys` is disabled ONLY
    // around the rebuild and restored on EVERY exit path.
    //
    // A fresh database is created with 'document' already in the CHECK, so the
    // detection below skips the rebuild and only stamps the version.
    if schema_version < 45 {
        let assets_sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'",
                [],
                |r| r.get(0),
            )
            .unwrap_or_default();
        let needs_rebuild = !assets_sql.contains("'document'");

        let result = if needs_rebuild {
            let rebuild = r#"
                BEGIN;
                CREATE TABLE assets_v45 (
                    id TEXT PRIMARY KEY,
                    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
                    type TEXT NOT NULL CHECK(type IN ('pdf', 'image', 'document')),
                    name TEXT NOT NULL,
                    path TEXT NOT NULL,
                    mime TEXT NOT NULL,
                    sha256 TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    source TEXT NOT NULL DEFAULT 'upload' CHECK(source IN ('upload', 'import', 'camera', 'telegram')),
                    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'searchable', 'failed')),
                    processing_error TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO assets_v45
                    (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, processing_error, created_at, updated_at)
                    SELECT id, project_id, type, name, path, mime, sha256, size_bytes, source, status, processing_error, created_at, updated_at
                    FROM assets;
                DROP TABLE assets;
                ALTER TABLE assets_v45 RENAME TO assets;
                CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);
                CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
                CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(type);
            "#;

            let r = (|| -> Result<(), String> {
                conn.execute_batch("PRAGMA foreign_keys = OFF;")
                    .map_err(|e| e.to_string())?;
                conn.execute_batch(rebuild).map_err(|e| e.to_string())?;
                let violations: i64 = conn
                    .query_row(
                        // Scope the check to the tables that reference `assets`.
                        // A pre-existing dangling row elsewhere (restore reports
                        // them rather than hiding them) is not something this
                        // rebuild can introduce or fix; counting it here would
                        // block the schema upgrade on every launch forever.
                        "SELECT COUNT(*) FROM pragma_foreign_key_check WHERE \"table\" IN \
                         ('asset_text', 'asset_vision', 'asset_vision_revisions', \
                          'chunks', 'ingest_jobs', 'doc_notes')",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if violations > 0 {
                    return Err(format!(
                        "assets rebuild left {} foreign-key violation(s)",
                        violations
                    ));
                }
                conn.execute_batch("COMMIT; PRAGMA foreign_keys = ON;")
                    .map_err(|e| e.to_string())?;
                Ok(())
            })();
            if r.is_err() {
                let _ = conn.execute_batch("ROLLBACK; PRAGMA foreign_keys = ON;");
            }
            r
        } else {
            Ok(())
        };

        match result {
            Ok(()) => {
                let _ = conn.execute_batch("PRAGMA user_version = 45;");
                println!(
                    "[Database] Schema v45 migration complete (assets.type admits text documents)"
                );
            }
            Err(e) => {
                // A table REBUILD is transactional: any error rolled the whole
                // change back, so v45 is NOT present. Unlike an additive
                // migration, "already exists" is not success here; stamping the
                // version would leave the old CHECK in place and every text
                // upload would fail. Record the failure and retry next launch.
                eprintln!(
                    "[Database] Schema v45 FAILED and was NOT marked applied - it will be retried on next launch: {}",
                    e
                );
                return Ok(());
            }
        }
    }

    // One-time data normalisation: projects saved via the UI edit dialog used
    // 'on-hold' (hyphen) while tool schemas used 'on_hold' (underscore).
    // Normalize all existing records to underscore form (idempotent).
    let _ = conn.execute(
        "UPDATE projects SET status = 'on_hold' WHERE status = 'on-hold'",
        [],
    );

    println!("[Database] Migrations completed");
    Ok(())
}

pub fn get_connection() -> std::sync::MutexGuard<'static, Option<Connection>> {
    let mut guard = DB.lock().unwrap();

    // Validate connection on checkout - ping the database
    if let Some(ref conn) = *guard {
        if conn.execute_batch("SELECT 1").is_err() {
            // Connection is stale — reconnect in-place while holding the lock
            let db_path = DB_PATH.lock().unwrap().clone();
            let db_path = if db_path.is_empty() {
                std::env::var("GUNNARS_DB_PATH").unwrap_or_else(|_| "database/gunnars.db".to_string())
            } else { db_path };
            match Connection::open(&db_path) {
                Ok(new_conn) => {
                    new_conn.execute_batch(
                        "PRAGMA journal_mode = WAL;
                         PRAGMA synchronous = NORMAL;
                         PRAGMA cache_size = -65536;
                         PRAGMA temp_store = MEMORY;
                         PRAGMA mmap_size = 134217728;
                         PRAGMA busy_timeout = 5000;
                         PRAGMA foreign_keys = ON;",
                    ).ok();
                    *guard = Some(new_conn);
                }
                Err(e) => {
                    eprintln!("[Database] Failed to reconnect: {}", e);
                }
            }
        }
    }

    guard
}

/// Get the read-only connection for concurrent reads in WAL mode.
/// Use this for read-heavy operations like chunk_search, semantic search, etc.
#[allow(dead_code)]
pub fn get_read_connection() -> std::sync::MutexGuard<'static, Option<Connection>> {
    let guard = DB_READ.lock().unwrap();
    if guard.is_some() {
        return guard;
    }

    // Lazily open read connection if not yet available
    drop(guard);
    let db_path_stored = DB_PATH.lock().unwrap().clone();
    let db_path = if db_path_stored.is_empty() {
        std::env::var("GUNNARS_DB_PATH").unwrap_or_else(|_| "database/gunnars.db".to_string())
    } else { db_path_stored };
    let mut read_guard = DB_READ.lock().unwrap();
    if read_guard.is_none() {
        if let Ok(read_conn) = Connection::open(&db_path) {
            read_conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA cache_size = -65536;
                 PRAGMA temp_store = MEMORY;
                 PRAGMA mmap_size = 134217728;
                 PRAGMA query_only = ON;",
            ).ok();
            *read_guard = Some(read_conn);
        }
    }
    read_guard
}

/// Try to get database connection without blocking - returns None if lock is held
pub fn try_get_connection() -> Option<std::sync::MutexGuard<'static, Option<Connection>>> {
    DB.try_lock().ok()
}

/// Close every pooled connection — the clean-close half of a real quit.
///
/// Dropping the last `Connection` lets SQLite perform its own clean shutdown:
/// it checkpoints the WAL and removes `-wal`/`-shm` through the normal path. We
/// deliberately do NOT issue a manual `wal_checkpoint` — SQLite's close
/// semantics are the correct mechanism, and a forced checkpoint here would be a
/// second opinion about durability. Idempotent: taking an already-`None`
/// connection is a no-op, so it is safe to call from both `quit_application`
/// and `RunEvent::Exit`.
pub fn close_connections() {
    if let Ok(mut db) = DB.lock() {
        let _ = db.take();
    }
    if let Ok(mut read) = DB_READ.lock() {
        let _ = read.take();
    }
}

/// Check database health - returns true if database is accessible
pub fn health_check() -> bool {
    if let Some(guard) = try_get_connection() {
        if let Some(conn) = guard.as_ref() {
            return conn.execute_batch("SELECT 1").is_ok();
        }
    }
    false
}

/// Non-blocking query - returns None if lock is held
#[allow(dead_code)]
pub fn try_query<T, F>(
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
    map_fn: F,
) -> Option<Result<Vec<T>>>
where
    F: Fn(&rusqlite::Row) -> Result<T>,
{
    let guard = try_get_connection()?;
    let conn = guard.as_ref()?;
    let mut stmt = conn.prepare(sql).ok()?;
    let rows = stmt.query_map(params, map_fn).ok()?;
    rows.collect::<Result<Vec<_>, _>>().ok().map(Ok)
}

/// Non-blocking execute - returns None if lock is held
#[allow(dead_code)]
pub fn try_execute(sql: &str, params: &[&dyn rusqlite::ToSql]) -> Option<Result<usize>> {
    let guard = try_get_connection()?;
    let conn = guard.as_ref()?;
    conn.execute(sql, params).ok().map(Ok)
}

#[allow(dead_code)]
pub fn query<T, F>(
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
    map_fn: F,
) -> Result<Vec<T>, rusqlite::Error>
where
    F: Fn(&rusqlite::Row) -> Result<T>,
{
    let guard = get_connection();
    let conn = guard.as_ref().ok_or(rusqlite::Error::InvalidQuery)?;
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params, map_fn)?;
    rows.collect()
}

pub fn execute(sql: &str, params: &[&dyn rusqlite::ToSql]) -> Result<usize, String> {
    let guard = get_connection();
    let conn = guard
        .as_ref()
        .ok_or_else(|| "Database not initialized or locked".to_string())?;
    conn.execute(sql, params).map_err(|e| e.to_string())
}

/// Execute a closure inside a SQLite transaction.
/// If the closure returns Ok, the transaction is committed.
/// If it returns Err, the transaction is rolled back.
///
/// A PANIC is not caught here: it unwinds out of this function and leaves the
/// `BEGIN IMMEDIATE` open on the shared connection (the mutex is poisoned on
/// the way out). Callers must not panic inside the closure; a process crash is
/// still safe because uncommitted work is rolled back by SQLite. If COMMIT
/// itself fails, a ROLLBACK is attempted so the connection is not left in a
/// transaction.
pub fn with_transaction<T, F>(callback: F) -> std::result::Result<T, String>
where
    F: FnOnce(&Connection) -> std::result::Result<T, String>,
{
    let guard = get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;
    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| format!("Failed to begin transaction: {}", e))?;
    match callback(conn) {
        Ok(result) => match conn.execute_batch("COMMIT") {
            Ok(()) => Ok(result),
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                Err(format!("Failed to commit transaction: {}", e))
            }
        },
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

#[allow(dead_code)]
pub fn query_json(
    sql: &str,
    params: Vec<serde_json::Value>,
) -> std::result::Result<Vec<serde_json::Value>, String> {
    let guard = get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let column_names: Vec<String> = stmt
        .column_names()
        .into_iter()
        .map(|s| s.to_string())
        .collect();

    // Convert serde_json::Value to rusqlite parameters
    let rusqlite_params = json_to_rusqlite_params(&params);
    let rusqlite_params_refs: Vec<&dyn rusqlite::ToSql> = rusqlite_params
        .iter()
        .map(|p| p as &dyn rusqlite::ToSql)
        .collect();

    let rows = stmt
        .query_map(&rusqlite_params_refs[..], |row| {
            let mut map = serde_json::Map::new();
            for (i, name) in column_names.iter().enumerate() {
                let value = match row.get_ref(i)? {
                    rusqlite::types::ValueRef::Null => serde_json::Value::Null,
                    rusqlite::types::ValueRef::Integer(i) => serde_json::Value::Number(i.into()),
                    rusqlite::types::ValueRef::Real(f) => serde_json::Value::Number(
                        serde_json::Number::from_f64(f).unwrap_or(serde_json::Number::from(0)),
                    ),
                    rusqlite::types::ValueRef::Text(t) => {
                        serde_json::Value::String(String::from_utf8_lossy(t).into_owned())
                    }
                    rusqlite::types::ValueRef::Blob(b) => {
                        serde_json::Value::String(general_purpose::STANDARD.encode(b))
                    } // Or handle as hex/array
                };
                map.insert(name.clone(), value);
            }
            Ok(serde_json::Value::Object(map))
        })
        .map_err(|e| e.to_string())?;

    rows.collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())
}

#[allow(dead_code)]
pub fn execute_json(
    sql: &str,
    params: Vec<serde_json::Value>,
) -> std::result::Result<usize, String> {
    let guard = get_connection();
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let rusqlite_params = json_to_rusqlite_params(&params);
    let rusqlite_params_refs: Vec<&dyn rusqlite::ToSql> = rusqlite_params
        .iter()
        .map(|p| p as &dyn rusqlite::ToSql)
        .collect();

    conn.execute(sql, &rusqlite_params_refs[..])
        .map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn json_to_rusqlite_params(params: &[serde_json::Value]) -> Vec<Box<dyn rusqlite::ToSql>> {
    params
        .iter()
        .map(|v| match v {
            serde_json::Value::Null => Box::new(rusqlite::types::Null) as Box<dyn rusqlite::ToSql>,
            serde_json::Value::Bool(b) => Box::new(*b) as Box<dyn rusqlite::ToSql>,
            serde_json::Value::Number(n) => {
                if let Some(i) = n.as_i64() {
                    Box::new(i) as Box<dyn rusqlite::ToSql>
                } else if let Some(f) = n.as_f64() {
                    Box::new(f) as Box<dyn rusqlite::ToSql>
                } else {
                    Box::new(rusqlite::types::Null) as Box<dyn rusqlite::ToSql>
                }
            }
            serde_json::Value::String(s) => Box::new(s.clone()) as Box<dyn rusqlite::ToSql>,
            _ => Box::new(v.to_string()) as Box<dyn rusqlite::ToSql>,
        })
        .collect()
}

#[cfg(test)]
mod migration_versioning_tests {
    use super::*;

    /// A migration that fails for a transient reason must NOT be recorded as
    /// applied. Every failure arm used to stamp `user_version` anyway, so one
    /// bad run left a table missing forever on that database and every query
    /// against it failed for good — invisible to everyone else.
    #[test]
    fn a_real_failure_does_not_advance_the_version() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA user_version = 24;").unwrap();

        let advanced = advance_or_retry(&conn, 25, "database is locked");
        assert!(!advanced, "caller must be told to stop applying migrations");

        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, 24, "a failed migration must be retried on next launch");
    }

    /// The idempotent case: the change is already there, so the version should
    /// advance. ALTER TABLE ADD COLUMN and CREATE TABLE both report this way,
    /// and refusing to advance would loop forever on an already-migrated DB.
    #[test]
    fn an_already_applied_change_does_advance() {
        for err in ["table rfis already exists", "duplicate column name: reasoning"] {
            let conn = Connection::open_in_memory().unwrap();
            conn.execute_batch("PRAGMA user_version = 10;").unwrap();

            assert!(advance_or_retry(&conn, 11, err), "should advance for: {}", err);
            let v: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(v, 11, "idempotent migration must not be retried forever");
        }
    }

    /// Schema v38 — the project lifecycle. Every EXISTING project must become
    /// Active, and re-running the migration must change nothing.
    ///
    /// The default is the whole migration's contract: a project that was being
    /// managed yesterday is still managed today. An empty or unrecognised value
    /// would be read by the renderer's policy as Active anyway — but the COLUMN
    /// is what the index and any future SQL filter looks at, so the stored value
    /// has to be right rather than merely readable.
    #[test]
    fn v38_gives_every_existing_project_the_active_lifecycle() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).expect("migrate");

        conn.execute_batch(
            "INSERT INTO projects (id, name, description, type, status, start_date, end_date, budget, color, icon, metadata, created_at, updated_at, project_nr, lifecycle)
             VALUES ('p1', 'Menningarhús', '', 'construction', 'active', 0, 0, 0, '', '', '{}', 0, 0, '24017', 'active'),
                    ('p2', 'Ölgerðin',      '', 'construction', 'on_hold', 0, 0, 0, '', '', '{}', 0, 0, '24018', 'active');",
        )
        .unwrap();
        // `NOT NULL` is enforced by the schema — proven here rather than assumed,
        // because a nullable lifecycle would let a NULL reach the policy on a
        // database where someone edited a row by hand.
        let null_rejected = conn
            .execute_batch("UPDATE projects SET lifecycle = NULL WHERE id = 'p1';")
            .is_err();
        assert!(null_rejected, "lifecycle must be NOT NULL at the schema level");
        conn.execute_batch("UPDATE projects SET lifecycle = '' WHERE id = 'p1';")
            .unwrap();

        // Re-running the v38 block is idempotent and re-normalises the empty value.
        conn.execute_batch("PRAGMA user_version = 37;").unwrap();
        run_migrations(&conn).expect("re-migrate");

        let p1: String = conn
            .query_row("SELECT lifecycle FROM projects WHERE id = 'p1'", [], |r| r.get(0))
            .unwrap();
        let p2: String = conn
            .query_row("SELECT lifecycle FROM projects WHERE id = 'p2'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(p1, "active", "an empty lifecycle must be normalised to active");
        assert_eq!(p2, "active", "on_hold is a STATUS, never a lifecycle");

        // The audit trio exists and defaults to empty rather than NULL, so the
        // renderer never has to distinguish "no note" from "the column is absent".
        let (changed_at, by, note): (Option<i64>, String, String) = conn
            .query_row(
                "SELECT lifecycle_changed_at, lifecycle_changed_by, lifecycle_note FROM projects WHERE id = 'p1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert!(changed_at.is_none(), "a project that never changed state has no stamp");
        assert_eq!(by, "");
        assert_eq!(note, "");
    }

    /// The lifecycle index — the query every loop cycle and proposal
    /// revalidation issues — must exist after migration.
    #[test]
    fn v38_creates_the_lifecycle_index() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).expect("migrate");

        let found: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_projects_lifecycle'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(found, 1, "idx_projects_lifecycle must exist");
    }

    /// Migrations must be safe to run twice, because that is now what happens
    /// after a partial failure: the next launch re-runs from the last good
    /// version and finishes whatever was left half-done.
    #[test]
    fn running_every_migration_twice_is_a_no_op() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).expect("first run");
        let first: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();

        run_migrations(&conn).expect("second run must not fail");
        let second: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();

        assert_eq!(first, second);
        assert!(first >= 25, "expected schema v25 or later, got v{}", first);
    }

    /// v42 backfills a legacy `asset_vision` row as its first revision, so the
    /// interpretation that existed before the migration stays recoverable after
    /// the first re-analysis overwrites the current row.
    #[test]
    fn v42_backfills_a_legacy_analysis_as_revision_one() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        // The PRE-v42 asset_vision shape (no latest_revision_id), minimal assets.
        conn.execute_batch(
            "CREATE TABLE assets (id TEXT PRIMARY KEY);
             CREATE TABLE asset_vision (
                asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
                caption TEXT NOT NULL DEFAULT '',
                observations TEXT NOT NULL DEFAULT '[]',
                safety_risks TEXT NOT NULL DEFAULT '[]',
                visible_text TEXT NOT NULL DEFAULT '',
                suggested_tasks TEXT NOT NULL DEFAULT '[]',
                confidence REAL NOT NULL DEFAULT 0.0,
                details_json TEXT NOT NULL DEFAULT '{}',
                vision_model TEXT NOT NULL DEFAULT 'qwen3-vl:4b-instruct',
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
             );",
        )
        .unwrap();
        conn.execute("INSERT INTO assets (id) VALUES ('a1')", []).unwrap();
        conn.execute(
            "INSERT INTO asset_vision (asset_id, caption, observations, safety_risks, visible_text, suggested_tasks, confidence, details_json, vision_model, created_at, updated_at) \
             VALUES ('a1','gamalt','[]','[]','','[]',0.4,'{\"visionProvider\":\"gemini\"}','gemini-3.1-flash-lite',42,42)",
            [],
        )
        .unwrap();
        conn.execute_batch("PRAGMA user_version = 41;").unwrap();

        run_migrations(&conn).expect("migrate");

        let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, 42, "v42 must advance after a successful backfill");
        let (id, model, provider, seq): (String, String, String, i64) = conn
            .query_row(
                "SELECT id, vision_model, vision_provider, revision_seq FROM asset_vision_revisions WHERE asset_id='a1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(id, "avr-legacy-a1");
        assert_eq!(model, "gemini-3.1-flash-lite");
        assert_eq!(provider, "gemini");
        assert_eq!(seq, 1);
        let current: String = conn
            .query_row("SELECT latest_revision_id FROM asset_vision WHERE asset_id='a1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(current, "avr-legacy-a1", "the legacy analysis is current until re-analysed");
    }

    /// A half-applied v25 must complete on the next run rather than being
    /// stranded. This is the exact shape of the bug: two CREATE TABLEs in one
    /// batch, the first succeeding and the version stamped regardless.
    #[test]
    fn a_half_applied_migration_completes_on_the_next_run() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).expect("migrate");

        // Simulate the damage the old code could leave behind: one of the v25
        // tables gone, but the version still claiming v25 was done.
        conn.execute_batch("DROP TABLE entity_links; PRAGMA user_version = 24;")
            .unwrap();

        run_migrations(&conn).expect("re-migrate");

        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='entity_links'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(exists, 1, "the retry must recreate the missing table");
    }

    /// v15/v29/v30 each used a copy-pasted `add_col` closure whose Result was
    /// discarded (`let _ = add_col(...)`), so PRAGMA user_version still
    /// advanced on the next line regardless of whether the ALTER actually
    /// succeeded. v15 in particular: project_nr missing but the version
    /// claiming it exists means every later project_create INSERT (14
    /// columns, project_nr among them) fails permanently on that install,
    /// with no retry, because the version already says this migration ran.
    ///
    /// v29's target table, project_contacts, is created inside the v17 gate
    /// — NOT in the unconditional base-schema vec every run_migrations call
    /// executes first — so starting from user_version = 28 on an empty
    /// database means v17 is skipped (already "applied" per the version),
    /// project_contacts never exists, and v29's ALTER genuinely fails with
    /// "no such table", not "duplicate column". This is a real, isolated
    /// repro through the actual run_migrations() path.
    #[test]
    fn v29_a_real_alter_failure_does_not_advance_the_version() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA user_version = 28;").unwrap();

        run_migrations(&conn).expect("run_migrations itself must not error");

        let v: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, 28, "v29 must not be marked applied when the ALTER genuinely failed");
    }

    /// v15 (projects.project_nr) and v30 (events.outlook_entry_id) cannot be
    /// isolated the same way v29 was: `projects` and `events` are both
    /// created by the UNCONDITIONAL base-schema vec at the very top of
    /// run_migrations (`CREATE TABLE IF NOT EXISTS`, executed before
    /// `PRAGMA user_version` is even read), so no starting version can make
    /// either table not-exist by the time their ALTER runs — the one
    /// mechanism that made v29's repro possible. Forcing a genuine ALTER
    /// failure on an otherwise-intact base table needs either a held
    /// database lock (which blocks every earlier migration too, and the run
    /// stops before v15 is even reached) or SQLite internals out of
    /// proportion to this fix.
    ///
    /// So this asserts the thing that actually matters and IS knowable
    /// without a contrived repro: v15 and v30 use the byte-identical
    /// success/failure shape v29's test just proved correct end-to-end —
    /// `if let Err(e) = add_col(...) { eprintln!(...); return Ok(()); }`
    /// before the PRAGMA user_version write, not after it unconditionally.
    /// A hand check, not a vague one: it fails if that shape regresses back
    /// to the old `let _ = add_col(...)` for either migration.
    #[test]
    fn v15_and_v30_use_the_same_proven_failure_shape_as_v29() {
        let src = include_str!("database.rs");
        for (version, table, column) in [
            (15, "projects", "project_nr"),
            (30, "events", "outlook_entry_id"),
        ] {
            let gate = format!("schema_version < {}", version);
            let gate_at = src.find(&gate).unwrap_or_else(|| panic!("v{} gate not found", version));
            // The block ends at the PRAGMA user_version write for this
            // version — everything between the gate and that line is this
            // migration's body.
            let stamp = format!("PRAGMA user_version = {};", version);
            let stamp_at = src[gate_at..]
                .find(&stamp)
                .unwrap_or_else(|| panic!("v{} stamp not found", version));
            let block = &src[gate_at..gate_at + stamp_at];

            assert!(
                block.contains(&format!("ALTER TABLE {} ADD COLUMN {}", table, column)),
                "v{} block does not add the expected column — check gate/stamp slicing",
                version
            );
            assert!(
                !block.contains("let _ = add_col("),
                "v{} discards the add_col Result again — the exact regression this guards",
                version
            );
            assert!(
                block.contains("if let Err(e) = add_col("),
                "v{} must check add_col's Result before stamping the version",
                version
            );
            assert!(
                block.contains("return Ok(());"),
                "v{} must stop the run on failure, not merely log and continue",
                version
            );
        }
    }
}

#[cfg(test)]
mod events_occurrence_migration_tests {
    //! M2-B2 — the occurrence column and partial UNIQUE index are additive and
    //! legacy-safe. These run the REAL migration statements against a REAL
    //! SQLite database, including a database that already holds duplicate legacy
    //! links and a database where the index cannot be built.
    use super::{run_migrations, EVENTS_OCCURRENCE_V44_MIGRATION};
    use rusqlite::{params, Connection};

    const PRE_V44_EVENTS: &str = "CREATE TABLE events (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        task_id TEXT,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        type TEXT NOT NULL DEFAULT 'meeting',
        start_date INTEGER NOT NULL,
        end_date INTEGER NOT NULL,
        start_time INTEGER NOT NULL,
        end_time INTEGER NOT NULL,
        all_day INTEGER NOT NULL DEFAULT 0,
        recurrence TEXT,
        attendees TEXT DEFAULT '[]',
        location TEXT,
        color TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        outlook_entry_id TEXT
    )";

    fn insert_legacy(
        conn: &Connection,
        id: &str,
        project: Option<&str>,
        provider: Option<&str>,
        title: &str,
        start: i64,
    ) {
        conn.execute(
            "INSERT INTO events (id, project_id, title, start_date, end_date, start_time, end_time, created_at, updated_at, outlook_entry_id) \
             VALUES (?1, ?2, ?3, ?4, ?4, 0, 0, 0, 0, ?5)",
            params![id, project, title, start, provider],
        )
        .unwrap();
    }

    fn index_shape(conn: &Connection) -> Option<(bool, bool, Vec<String>)> {
        let mut stmt = conn.prepare("PRAGMA index_list(events)").unwrap();
        let indexes = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(1)?, row.get::<_, i64>(2)? != 0, row.get::<_, i64>(4)? != 0))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let (unique, partial) = indexes
            .into_iter()
            .find(|(name, _, _)| name == "idx_events_project_occurrence")
            .map(|(_, unique, partial)| (unique, partial))?;
        let mut info = conn
            .prepare("PRAGMA index_info(idx_events_project_occurrence)")
            .unwrap();
        let columns = info
            .query_map([], |row| row.get::<_, String>(2))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        Some((unique, partial, columns))
    }

    fn occurrence_key(conn: &Connection, id: &str) -> Option<String> {
        conn.query_row(
            "SELECT outlook_occurrence_key FROM events WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .unwrap()
    }

    #[test]
    fn v44_adds_the_column_and_partial_unique_index() {
        let conn = Connection::open_in_memory().unwrap();
        run_migrations(&conn).unwrap();

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 45);

        let has_column: bool = conn
            .prepare("PRAGMA table_info(events)")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
            .iter()
            .any(|name| name == "outlook_occurrence_key");
        assert!(has_column, "v44 must add events.outlook_occurrence_key");

        let (unique, partial, columns) = index_shape(&conn).expect("occurrence index");
        assert!(unique, "the occurrence index must be UNIQUE");
        assert!(partial, "the occurrence index must be partial");
        assert_eq!(columns, vec!["project_id", "outlook_occurrence_key"]);
    }

    #[test]
    fn v44_preserves_legacy_duplicates_and_leaves_uncertain_keys_null() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(PRE_V44_EVENTS).unwrap();
        // Two duplicate composite links, two duplicate raw series links, a single,
        // a manual event, an empty identity and an orphaned (project NULL) row.
        for (id, project, provider, title, start) in [
            ("dup-composite-1", Some("pA"), Some("occ:v1:G:1000"), "Dup composite 1", 1),
            ("dup-composite-2", Some("pA"), Some("occ:v1:G:1000"), "Dup composite 2", 2),
            ("unique-composite", Some("pA"), Some("occ:v1:G:2000"), "Unique composite", 3),
            ("series-1", Some("pA"), Some("SERIES-1"), "Series 1", 4),
            ("series-2", Some("pA"), Some("SERIES-1"), "Series 2", 5),
            ("single", Some("pA"), Some("SINGLE-1"), "Single", 6),
            ("manual", Some("pA"), None, "Manual", 7),
            ("empty", Some("pA"), Some(""), "Empty", 8),
            ("orphan", None, Some("occ:v1:G:3000"), "Orphan", 9),
        ] {
            insert_legacy(&conn, id, project, provider, title, start);
        }
        conn.execute_batch("PRAGMA user_version = 43;").unwrap();

        run_migrations(&conn).unwrap();

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 45);
        assert_eq!(
            occurrence_key(&conn, "unique-composite").as_deref(),
            Some("occ:v1:G:2000"),
            "a single unambiguous composite key is promoted"
        );
        assert_eq!(occurrence_key(&conn, "dup-composite-1"), None);
        assert_eq!(occurrence_key(&conn, "dup-composite-2"), None);
        assert_eq!(occurrence_key(&conn, "series-1"), None);
        assert_eq!(occurrence_key(&conn, "series-2"), None);
        assert_eq!(occurrence_key(&conn, "single"), None);
        assert_eq!(occurrence_key(&conn, "manual"), None);
        assert_eq!(occurrence_key(&conn, "empty"), None);
        assert_eq!(
            occurrence_key(&conn, "orphan"),
            None,
            "a project-less row is outside the project-scoped index"
        );

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM events", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 9, "no legacy row is deleted or merged");
        assert!(index_shape(&conn).is_some());
    }

    #[test]
    fn a_failed_index_build_does_not_advance_or_damage_data() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(PRE_V44_EVENTS).unwrap();
        // Simulate a hand-edited/partially migrated database that already has the
        // column and TWO equal non-NULL occurrence keys. The partial index cannot
        // be created, so v44 must not be stamped and nothing may be rewritten.
        conn.execute_batch("ALTER TABLE events ADD COLUMN outlook_occurrence_key TEXT")
            .unwrap();
        for (id, key) in [("a", "occ:v1:G:1"), ("b", "occ:v1:G:1")] {
            conn.execute(
                "INSERT INTO events (id, project_id, title, start_date, end_date, start_time, end_time, created_at, updated_at, outlook_entry_id, outlook_occurrence_key) \
                 VALUES (?1, 'pA', ?1, 1, 1, 0, 0, 0, 0, 'RAW', ?2)",
                params![id, key],
            )
            .unwrap();
        }
        conn.execute_batch("PRAGMA user_version = 43;").unwrap();

        run_migrations(&conn).expect("run_migrations reports retry, not a panic");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 43, "a failed index build must not be recorded as applied");
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM events", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2, "the failure must not delete or merge rows");
        let keys: Vec<String> = conn
            .prepare("SELECT outlook_occurrence_key FROM events ORDER BY id")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(keys, vec!["occ:v1:G:1", "occ:v1:G:1"]);
        // The statement list itself remains the production source of truth.
        assert!(EVENTS_OCCURRENCE_V44_MIGRATION[2].contains("idx_events_project_occurrence"));
    }
}

#[cfg(test)]
mod assets_document_type_migration_tests {
    //! Schema v45 — text sources need an asset identity in the SAME chunk
    //! pipeline. The old CHECK admitted only pdf/image, so this drives the real
    //! rebuild against a real pre-v45 database and proves rows, children and FK
    //! integrity survive.
    use super::run_migrations;
    use rusqlite::Connection;

    const PRE_V45_ASSETS: &str = "CREATE TABLE assets (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        type TEXT NOT NULL CHECK(type IN ('pdf', 'image')),
        name TEXT NOT NULL,
        path TEXT NOT NULL,
        mime TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'upload' CHECK(source IN ('upload', 'import', 'camera', 'telegram')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'searchable', 'failed')),
        processing_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );";

    const PRE_V45_CHUNKS: &str = "CREATE TABLE chunks (
        id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        token_estimate INTEGER NOT NULL DEFAULT 0,
        char_count INTEGER NOT NULL DEFAULT 0,
        page_number INTEGER,
        section_title TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE(asset_id, chunk_index)
    );";

    #[test]
    fn v45_admits_document_assets_and_preserves_rows_and_children() {
        let conn = Connection::open_in_memory().unwrap();
        // The pre-v45 assets table references projects; satisfy the FK target
        // before the test inserts (run_migrations skips an existing table).
        conn.execute_batch("CREATE TABLE projects (id TEXT PRIMARY KEY);")
            .unwrap();
        conn.execute_batch(PRE_V45_ASSETS).unwrap();
        conn.execute_batch(PRE_V45_CHUNKS).unwrap();
        conn.execute_batch(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
             VALUES ('a-image', NULL, 'image', 'photo.png', 'p', 'image/png', 's', 1, 'upload', 'searchable', 1, 1);
             INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
             VALUES ('a-pdf', NULL, 'pdf', 'drawing.pdf', 'p', 'application/pdf', 's', 1, 'upload', 'searchable', 1, 1);
             INSERT INTO chunks (id, asset_id, chunk_index, text, token_estimate, char_count, created_at)
             VALUES ('c1', 'a-pdf', 0, 'body', 1, 4, 1);
             PRAGMA user_version = 44;",
        )
        .unwrap();

        run_migrations(&conn).unwrap();

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 45);
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(sql.contains("'document'"), "{}", sql);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM assets", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            2
        );
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM chunks", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        conn.execute(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
             VALUES ('a-doc', NULL, 'document', 'requirements.md', 'p', 'text/markdown', 's', 1, 'upload', 'pending', 1, 1)",
            [],
        )
        .expect("v45 must admit a document asset");
        let violations: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(violations, 0, "the rebuild must preserve FK integrity");
    }

    #[test]
    fn v45_is_not_blocked_by_a_preexisting_violation_outside_the_asset_graph() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE projects (id TEXT PRIMARY KEY);")
            .unwrap();
        conn.execute_batch(PRE_V45_ASSETS).unwrap();
        conn.execute_batch(PRE_V45_CHUNKS).unwrap();
        conn.execute_batch(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
             VALUES ('a-pdf', NULL, 'pdf', 'drawing.pdf', 'p', 'application/pdf', 's', 1, 'upload', 'searchable', 1, 1);
             CREATE TABLE unrelated_parent (id TEXT PRIMARY KEY);
             CREATE TABLE unrelated_child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES unrelated_parent(id));
             PRAGMA foreign_keys = OFF;
             INSERT INTO unrelated_child (id, parent_id) VALUES ('c1', 'missing-parent');
             PRAGMA foreign_keys = ON;
             PRAGMA user_version = 44;",
        )
        .unwrap();

        run_migrations(&conn).unwrap();

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 45, "an unrelated dangling row must not block v45");
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(sql.contains("'document'"), "{}", sql);
        // The migration neither hides nor "fixes" the pre-existing problem.
        let still_present: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_foreign_key_check WHERE \"table\" = 'unrelated_child'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(still_present, 1);
    }

    #[test]
    fn a_failed_rebuild_does_not_stamp_v45_or_lose_the_old_table() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE projects (id TEXT PRIMARY KEY);")
            .unwrap();
        conn.execute_batch(PRE_V45_ASSETS).unwrap();
        conn.execute_batch(PRE_V45_CHUNKS).unwrap();
        // Inject a failure: the rebuild's CREATE TABLE assets_v45 collides with
        // a pre-existing table, so the transactional rebuild rolls back.
        conn.execute_batch(
            "INSERT INTO assets (id, project_id, type, name, path, mime, sha256, size_bytes, source, status, created_at, updated_at)
             VALUES ('a-pdf', NULL, 'pdf', 'drawing.pdf', 'p', 'application/pdf', 's', 1, 'upload', 'searchable', 1, 1);
             CREATE TABLE assets_v45 (id TEXT);
             PRAGMA user_version = 44;",
        )
        .unwrap();

        run_migrations(&conn).expect("a failed migration reports via the version, not Err");

        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 44, "a rolled-back rebuild must not advance the version");
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!sql.contains("'document'"), "the old table must survive {}", sql);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM assets", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1,
            "no asset row may be lost by a failed rebuild"
        );
    }

    /// A real-database migration drill, not a synthetic fixture: point this at a
    /// consistent COPY of the installed schema-44 database. The v45 rebuild must
    /// preserve every row (assets, chunks, embeddings, questions, jobs, document
    /// rows), the asset relationships, both indexes, `integrity_check` and FK
    /// integrity, and advance `user_version` to 45 exactly once.
    #[test]
    #[ignore]
    fn v45_migration_drill_real_database() {
        use rusqlite::Connection;

        fn metrics(path: &str) -> (i64, Vec<(String, i64)>, String) {
            let conn = Connection::open(path).expect("copy must open");
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            let tables = [
                "projects",
                "tasks",
                "notes",
                "knowledge_base_documents",
                "assets",
                "chunks",
                "chunk_embeddings",
                "chunk_questions",
                "ingest_jobs",
                "artifacts",
                "artifact_revisions",
                "artifact_publications",
                "communications",
            ];
            let counts = tables
                .iter()
                .map(|t| {
                    let n: i64 = conn
                        .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0))
                        .unwrap_or_else(|e| panic!("table {t} must exist: {e}"));
                    (t.to_string(), n)
                })
                .collect();
            let integrity: String = conn
                .query_row("PRAGMA integrity_check", [], |r| r.get(0))
                .unwrap();
            (version, counts, integrity)
        }

        let path = std::env::var("GNN_V45_DRILL_DB").expect(
            "set GNN_V45_DRILL_DB to a consistent COPY of the schema-44 database (name must contain copy/drill)",
        );
        assert!(
            path.contains("copy") || path.contains("drill"),
            "refusing to migrate a file whose name does not say it is a copy: {path}"
        );

        let (version_before, counts_before, integrity_before) = metrics(&path);
        println!("[v45-drill] before: version={version_before} integrity={integrity_before}");
        for (table, n) in &counts_before {
            println!("[v45-drill] before {table} = {n}");
        }
        assert_eq!(version_before, 44, "the drill copy must start at schema 44");

        crate::database::init_database(&path).expect("the real copy must migrate");
        let (version_after, counts_after, integrity_after) = metrics(&path);
        println!("[v45-drill] after: version={version_after} integrity={integrity_after}");
        assert_eq!(version_after, 45, "v45 must be stamped after a committed rebuild");
        assert_eq!(integrity_after, "ok", "integrity_check must remain ok");
        assert_eq!(counts_after, counts_before, "no row may be lost by the rebuild");

        let conn = Connection::open(&path).unwrap();
        let assets_sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(
            assets_sql.contains("'document'"),
            "assets.type must admit text documents: {assets_sql}"
        );
        let indexes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name IN \
                 ('idx_assets_project','idx_assets_status','idx_assets_type')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(indexes, 3, "the asset indexes must survive the rebuild");
        let fk_violations: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk_violations, 0, "no dangling asset relationship after the rebuild");

        // Every asset keeps the same project/type/name identity it had before.
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        let orphan_assets: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM assets a WHERE a.project_id IS NOT NULL \
                 AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = a.project_id)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(orphan_assets, 0, "every asset must still name a real project");
        drop(conn);

        // Idempotent: a second boot from the same copy is a no-op, not a second rebuild.
        crate::database::init_database(&path).expect("second boot");
        let (version_again, counts_again, integrity_again) = metrics(&path);
        assert_eq!(version_again, 45);
        assert_eq!(integrity_again, "ok");
        assert_eq!(counts_again, counts_before, "a second boot must not move rows");
    }
}

#[cfg(test)]
mod email_intel_migration_tests {
    use super::EMAIL_INTEL_V19_MIGRATION;
    use rusqlite::Connection;

    /// Proves the v19 backfill copies email-intel notes into the email_intel table
    /// with the correct field mapping, against the real SQLite engine (json1).
    #[test]
    fn v19_backfills_email_intel_from_notes() {
        let conn = Connection::open_in_memory().unwrap();
        // FK enforcement off — the table has REFERENCES projects(id), absent from this
        // isolated test DB (production has projects). We're testing the backfill field
        // mapping, not foreign keys.
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        // Minimal notes table (the columns the migration reads).
        conn.execute_batch(
            "CREATE TABLE notes (id TEXT, project_id TEXT, title TEXT, content TEXT, metadata TEXT, created_at INTEGER, updated_at INTEGER);"
        ).unwrap();
        // One email_intel note (suggestedActions/linkedItems stored as JSON strings,
        // matching how the frontend persisted them pre-v19) + one unrelated note.
        conn.execute(
            "INSERT INTO notes VALUES ('e1','p1','Subject line','raw email body', ?1, 100, 200)",
            [r#"{"type":"email_intel","senderName":"Alice","senderEmail":"a@x.com","senderCompany":"ACME","summary":"sum","urgency":"urgent","status":"noted","suggestedActions":"[{\"id\":\"a1\",\"type\":\"task\"}]","linkedItems":"[]","emailDate":12345}"#],
        ).unwrap();
        conn.execute(
            "INSERT INTO notes VALUES ('n1','p1','Plain note','body', '{\"type\":\"plain\"}', 1, 2)",
            [],
        ).unwrap();

        // Run the EXACT migration SQL the app runs.
        conn.execute_batch(EMAIL_INTEL_V19_MIGRATION).unwrap();

        // Only only the email_intel note migrated (the plain note did not).
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM email_intel", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "only the email_intel note should migrate");

        let (sender, company, urgency, status, subject, raw, email_date, suggested): (
            String, String, String, String, String, String, Option<i64>, String,
        ) = conn
            .query_row(
                "SELECT sender_name, sender_company, urgency, status, subject, raw_text, email_date, suggested_actions FROM email_intel WHERE id='e1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
            )
            .unwrap();
        assert_eq!(sender, "Alice");
        assert_eq!(company, "ACME");
        assert_eq!(urgency, "urgent");
        assert_eq!(status, "noted");
        assert_eq!(subject, "Subject line");
        assert_eq!(raw, "raw email body");
        assert_eq!(email_date, Some(12345));
        // suggestedActions preserved as a JSON array (parable by the Rust read layer).
        assert_eq!(suggested, r#"[{"id":"a1","type":"task"}]"#);

        // Idempotent: re-running must not duplicate (INSERT OR IGNORE on id PK).
        conn.execute_batch(EMAIL_INTEL_V19_MIGRATION).unwrap();
        let count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM email_intel", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count2, 1, "re-running the migration must be idempotent");
    }
}

#[cfg(test)]
mod atlas_memory_migration_tests {
    use super::ATLAS_MEMORY_V20_MIGRATION;
    use rusqlite::Connection;

    /// Proves the v20 backfill copies atlas_memory notes into the atlas_memory table
    /// (field mapping + REAL confidence + idempotency) against the real SQLite engine.
    #[test]
    fn v20_backfills_atlas_memory_from_notes() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute_batch(
            "CREATE TABLE notes (id TEXT, project_id TEXT, title TEXT, content TEXT, metadata TEXT, created_at INTEGER, updated_at INTEGER);"
        ).unwrap();
        // One atlas_memory note (tags stored as a JSON array in metadata) + one unrelated note.
        conn.execute(
            "INSERT INTO notes VALUES ('m1','p1','Decided X','reasoning…', ?1, 100, 200)",
            [r#"{"type":"atlas_memory","source":"atlas","category":"decision","confidence":0.9,"projectId":"p1","lastAccessed":150,"accessCount":3,"tags":["ProjAlpha","create_rfi"]}"#],
        ).unwrap();
        conn.execute(
            "INSERT INTO notes VALUES ('n1','p1','Plain','body', '{\"type\":\"plain\"}', 1, 2)",
            [],
        ).unwrap();

        conn.execute_batch(ATLAS_MEMORY_V20_MIGRATION).unwrap();

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM atlas_memory", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "only the atlas_memory note should migrate");

        let (title, source, category, confidence, access, tags): (
            String, String, String, f64, i64, String,
        ) = conn
            .query_row(
                "SELECT title, source, category, confidence, access_count, tags FROM atlas_memory WHERE id='m1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(title, "Decided X");
        assert_eq!(source, "atlas");
        assert_eq!(category, "decision");
        assert_eq!(confidence, 0.9);
        assert_eq!(access, 3);
        assert_eq!(tags, r#"["ProjAlpha","create_rfi"]"#);

        // Idempotent re-run.
        conn.execute_batch(ATLAS_MEMORY_V20_MIGRATION).unwrap();
        let count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM atlas_memory", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count2, 1, "re-running the migration must be idempotent");
    }
}

#[cfg(test)]
mod meeting_minutes_migration_tests {
    use super::MEETING_MINUTES_V21_MIGRATION;
    use rusqlite::Connection;

    /// Proves the v21 backfill copies meeting_minutes notes (discriminator = `subtype`)
    /// into the meeting_minutes table: full MeetingMinutesData preserved in `data`,
    /// scalar fields flattened, nested items[] survive, idempotent.
    #[test]
    fn v21_backfills_meeting_minutes_from_notes() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute_batch(
            "CREATE TABLE notes (id TEXT, project_id TEXT, title TEXT, content TEXT, metadata TEXT, created_at INTEGER, updated_at INTEGER);"
        ).unwrap();
        // One meeting_minutes note (subtype discriminator, nested items[]) + one unrelated note.
        conn.execute(
            "INSERT INTO notes VALUES ('mm1','p1','COORDINATION MEETING 003 — Proj','summary text', ?1, 100, 200)",
            [r#"{"subtype":"meeting_minutes","language":"is","meetingTitle":"COORDINATION MEETING","meetingNo":"003","date":"2026-06-10","items":[{"itemNo":"1.1","topic":"Raflagnir","content":"detail","actionBy":"GOE","dateRequired":"2026-06-20"}],"attendees":[{"name":"Alice","present":true}]}"#],
        ).unwrap();
        conn.execute(
            "INSERT INTO notes VALUES ('n1','p1','Plain','body', '{\"type\":\"plain\"}', 1, 2)",
            [],
        ).unwrap();

        conn.execute_batch(MEETING_MINUTES_V21_MIGRATION).unwrap();

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM meeting_minutes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "only the meeting_minutes note should migrate");

        let (title, summary, meeting_title, meeting_no, meeting_date, language, data): (
            String, String, String, String, String, String, String,
        ) = conn
            .query_row(
                "SELECT title, summary, meeting_title, meeting_no, meeting_date, language, data FROM meeting_minutes WHERE id='mm1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
            )
            .unwrap();
        assert_eq!(title, "COORDINATION MEETING 003 — Proj");
        assert_eq!(summary, "summary text");
        assert_eq!(meeting_title, "COORDINATION MEETING");
        assert_eq!(meeting_no, "003");
        assert_eq!(meeting_date, "2026-06-10");
        assert_eq!(language, "is");
        // Full payload (incl. nested items[]) preserved verbatim in `data`.
        assert!(data.contains("\"itemNo\":\"1.1\""), "nested items must survive in data blob");
        assert!(data.contains("\"actionBy\":\"GOE\""));

        // Idempotent re-run.
        conn.execute_batch(MEETING_MINUTES_V21_MIGRATION).unwrap();
        let count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM meeting_minutes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count2, 1, "re-running the migration must be idempotent");
    }
}

#[cfg(test)]
mod procurement_migration_tests {
    use super::PROCUREMENT_V22_MIGRATION;
    use rusqlite::Connection;

    /// Proves the v22 migration creates both procurement tables with the expected
    /// columns and is idempotent. No backfill (brand-new domain) — schema-only test.
    #[test]
    fn v22_creates_procurement_tables() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute_batch(PROCUREMENT_V22_MIGRATION).unwrap();

        // Insert a package + bidder round-trips the key columns (incl. JSON data blob).
        conn.execute(
            "INSERT INTO procurement_packages (id, project_id, package_no, name, category, resp_lead, status, estimated_value, currency, description, bid_close_date, data, created_at, updated_at)
             VALUES ('pk1','p1','02-02','Borehole Pumps','WATER','Sindri','Bidding', 1000000.0, 'ISK', '', 1750000000000, ?1, 100, 100)",
            [r#"{"addenda":[{"number":1,"title":"Addendum 01"}],"config":{"queryCount":4}}"#],
        ).unwrap();
        conn.execute(
            "INSERT INTO procurement_bidders (id, package_id, project_id, company_name, status, bid_amount, original_bid_validity, data, created_at, updated_at)
             VALUES ('b1','pk1','p1','BEST Transformers','Submitted', 980000.0, 1760000000000, ?1, 100, 100)",
            [r#"{"queries":[{"index":1,"receivedDate":1750000000000}]}"#],
        ).unwrap();

        let pkg_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM procurement_packages", [], |r| r.get(0))
            .unwrap();
        let bidder_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM procurement_bidders WHERE package_id='pk1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pkg_count, 1);
        assert_eq!(bidder_count, 1);

        let validity: i64 = conn
            .query_row("SELECT original_bid_validity FROM procurement_bidders WHERE id='b1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(validity, 1760000000000);

        // Idempotent re-run (CREATE TABLE IF NOT EXISTS).
        conn.execute_batch(PROCUREMENT_V22_MIGRATION).unwrap();
        let pkg_count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM procurement_packages", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pkg_count2, 1, "re-running the migration must be idempotent");
    }
}

#[cfg(test)]
mod coordination_migration_tests {
    use super::COORDINATION_V23_MIGRATION;
    use rusqlite::Connection;

    /// Proves the v23 migration creates both coordination tables with the expected
    /// columns and is idempotent. Brand-new domain — schema-only test, no backfill.
    #[test]
    fn v23_creates_coordination_tables() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute_batch(COORDINATION_V23_MIGRATION).unwrap();

        // A gate + an interface round-trip the key columns (incl. JSON data blob).
        conn.execute(
            "INSERT INTO coordination_milestones (id, project_id, name, sequence, target_date, status, data, created_at, updated_at)
             VALUES ('ms1','p1','Verkhönnun', 3, 1760000000000, 'active', ?1, 100, 100)",
            [r#"{"strictGate":true,"requiredDisciplines":["Burður","Lagnir"]}"#],
        ).unwrap();
        conn.execute(
            "INSERT INTO coordination_interfaces (id, project_id, milestone_id, provider_label, consumer_label, title, status, criticality, needed_by, data, created_at, updated_at)
             VALUES ('if1','p1','ms1','Burður','Lagnir','L2 slab penetrations','blocked', 5, 1759000000000, ?1, 100, 100)",
            [r#"{"log":[{"at":100,"note":"awaiting structural sign-off"}]}"#],
        ).unwrap();

        let ms_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM coordination_milestones", [], |r| r.get(0))
            .unwrap();
        let if_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM coordination_interfaces WHERE milestone_id='ms1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ms_count, 1);
        assert_eq!(if_count, 1);

        let crit: i64 = conn
            .query_row("SELECT criticality FROM coordination_interfaces WHERE id='if1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(crit, 5);

        // Idempotent re-run (CREATE TABLE IF NOT EXISTS).
        conn.execute_batch(COORDINATION_V23_MIGRATION).unwrap();
        let ms_count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM coordination_milestones", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ms_count2, 1, "re-running the migration must be idempotent");
    }
}

#[cfg(test)]
mod coordination_readiness_migration_tests {
    use super::{COORDINATION_V23_MIGRATION, COORDINATION_READINESS_V24_MIGRATION};
    use rusqlite::Connection;

    /// Proves the v24 readiness table is created and that the UNIQUE(project, discipline,
    /// gate, date) constraint makes the upsert idempotent within a day.
    #[test]
    fn v24_readiness_table_upserts_per_day() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=OFF;").unwrap();
        conn.execute_batch(COORDINATION_V23_MIGRATION).unwrap();
        conn.execute_batch(COORDINATION_READINESS_V24_MIGRATION).unwrap();

        let insert = "INSERT INTO coordination_readiness (id, project_id, discipline_label, milestone_id, percent, status, blockers, recorded_date, updated_at)
             VALUES (?1,'p1','Burður','ms1',?2,'on_track','','2026-07-06',100)
             ON CONFLICT(project_id, discipline_label, milestone_id, recorded_date)
             DO UPDATE SET percent=excluded.percent, updated_at=excluded.updated_at";
        conn.execute(insert, rusqlite::params!["r1", 40.0]).unwrap();
        // Same discipline/gate/day → upsert overwrites, does not duplicate.
        conn.execute(insert, rusqlite::params!["r2", 75.0]).unwrap();

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM coordination_readiness", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "same discipline/gate/day must upsert, not duplicate");
        let pct: f64 = conn
            .query_row("SELECT percent FROM coordination_readiness", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pct, 75.0, "upsert must overwrite the percent");

        // A new day is a new snapshot row (trend).
        conn.execute(
            "INSERT INTO coordination_readiness (id, project_id, discipline_label, milestone_id, percent, status, blockers, recorded_date, updated_at)
             VALUES ('r3','p1','Burður','ms1',80.0,'on_track','','2026-07-13',100)",
            [],
        ).unwrap();
        let count2: i64 = conn
            .query_row("SELECT COUNT(*) FROM coordination_readiness", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count2, 2, "a new recorded_date is a new snapshot row");
    }
}

#[cfg(test)]
mod concurrency_tests {
    //! Stage 2D (N8) — SQLite concurrency behaviour, independent of the
    //! single-instance guard (which closes off duplicate-APP-process
    //! access, but a second raw connection to the same file — a backup
    //! tool, DB Browser, a future legitimate second connection — can still
    //! exist). Two real `Connection`s to the same ON-DISK file (an
    //! in-memory DB has no shared lock to contend over), matching
    //! `init_database`'s own pragmas exactly.
    use rusqlite::Connection;
    use std::sync::{Arc, Barrier};
    use std::time::Duration;

    fn open_like_init_database(path: &str) -> Connection {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        ).unwrap();
        conn.execute_batch("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)").unwrap();
        conn
    }

    /// Confirms the actual gap: with no `busy_timeout` set (this codebase's
    /// current state), a writer that arrives while another connection holds
    /// an open write transaction does not wait — it fails immediately.
    #[test]
    fn without_busy_timeout_a_competing_writer_fails_immediately() {
        let path_buf = std::env::temp_dir().join(format!("gn_concurrency_busy_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);

        let a = open_like_init_database(&path);
        let b = open_like_init_database(&path);

        a.execute_batch("BEGIN IMMEDIATE;").unwrap();
        a.execute("INSERT INTO t (v) VALUES ('from-a')", []).unwrap();
        // a's transaction is still open — it holds the write lock.

        let result = b.execute("INSERT INTO t (v) VALUES ('from-b')", []);
        assert!(
            result.is_err(),
            "with no busy_timeout, a competing writer must fail immediately, not silently corrupt or hang"
        );
        let msg = result.unwrap_err().to_string().to_lowercase();
        assert!(
            msg.contains("lock") || msg.contains("busy"),
            "unexpected error shape: {}",
            msg
        );

        a.execute_batch("COMMIT;").unwrap();
    }

    /// Proves `PRAGMA busy_timeout` changes "fails immediately" into "waits
    /// for the lock, then succeeds" — the behaviour to adopt for the
    /// legitimate case (this app's own two connections, or a brief window
    /// where an external tool touches the file), so a transient lock is
    /// recoverable rather than a hard error on the very next statement.
    #[test]
    fn with_busy_timeout_a_competing_writer_waits_then_succeeds() {
        let path_buf = std::env::temp_dir().join(format!("gn_concurrency_wait_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);

        let a = open_like_init_database(&path);
        let b = open_like_init_database(&path);
        b.busy_timeout(Duration::from_millis(2000)).unwrap();

        let barrier = Arc::new(Barrier::new(2));
        let barrier_a = barrier.clone();

        let handle = std::thread::spawn(move || {
            a.execute_batch("BEGIN IMMEDIATE;").unwrap();
            a.execute("INSERT INTO t (v) VALUES ('from-a')", []).unwrap();
            barrier_a.wait(); // signal b to start its write attempt now
            std::thread::sleep(Duration::from_millis(150));
            a.execute_batch("COMMIT;").unwrap();
        });

        barrier.wait(); // b starts only once a genuinely holds the lock
        let result = b.execute("INSERT INTO t (v) VALUES ('from-b')", []);
        handle.join().unwrap();

        assert!(
            result.is_ok(),
            "busy_timeout should have waited out a's ~150ms transaction, not failed: {:?}",
            result.err()
        );

        let count: i64 = b.query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 2, "both writers' rows must be present — no silent loss");
    }

    /// The read connection remains readable while a write transaction is
    /// open — WAL's actual point, verified rather than assumed.
    #[test]
    fn concurrent_reads_succeed_while_a_write_transaction_is_open() {
        let path_buf = std::env::temp_dir().join(format!("gn_concurrency_read_{}.db", std::process::id()));
        let path = path_buf.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);

        let a = open_like_init_database(&path);
        let reader = open_like_init_database(&path);
        reader.execute_batch("PRAGMA query_only = ON;").unwrap();

        a.execute("INSERT INTO t (v) VALUES ('pre-existing')", []).unwrap();
        a.execute_batch("BEGIN IMMEDIATE;").unwrap();
        a.execute("INSERT INTO t (v) VALUES ('uncommitted')", []).unwrap();

        // A reader must still be able to read the LAST COMMITTED state
        // without blocking on a's open write transaction.
        let count: i64 = reader.query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1, "reader sees only the committed row, and is not blocked by the open write");

        a.execute_batch("COMMIT;").unwrap();
    }
}

#[cfg(test)]
mod b3_v43_migration_tests {
    //! The additive v43 foundation is only safe if THREE facts agree: the
    //! version, the columns and the indexes. These tests drive a REAL on-disk
    //! SQLite (the partial-index predicates and ADD COLUMN defaults cannot be
    //! observed in a pure helper) and run serially (`--test-threads=1`).
    use super::*;

    fn fresh_db(name: &str) -> String {
        let path = std::env::temp_dir()
            .join(format!("gn_b3_v43_{}_{}.db", name, std::process::id()));
        let path = path.to_str().unwrap().to_string();
        let _ = std::fs::remove_file(&path);
        init_database(&path).expect("init db");
        path
    }

    fn open_raw(path: &str) -> Connection {
        close_connections();
        Connection::open(path).expect("open raw")
    }

    #[test]
    fn v43_adds_every_column_and_index_and_is_repeat_safe() {
        let path = fresh_db("complete");
        {
            let conn = open_raw(&path);
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            // v43 is no longer the newest migration (v44 follows it), but a
            // complete run must still have applied v43 before advancing.
            assert_eq!(version, 45, "the full migration run reaches the current version");
            b3_storage_readiness(&conn).expect("a complete v43 schema is ready");

            // Existing pre-v43 semantics survive: a row written with only the
            // original columns gets the documented defaults.
            conn.execute_batch(
                "INSERT OR IGNORE INTO projects (id, name, status, created_at, updated_at)
                   VALUES ('p1', 'Project p1', 'active', 1, 1);",
            )
            .unwrap();
            conn.execute_batch(
                "INSERT INTO atlas_action_proposals
                   (id, project_id, source_kind, commitment_id, action_type, tool_name,
                    tool_args, status, dedupe_key, created_at)
                 VALUES ('prop_legacy', 'p1', 'mission', 'mission_1', 'create_follow_up_task',
                         'create_task', '{}', 'pending', 'legacy|key', 1);",
            )
            .unwrap();
            let row: (String, String, i64, String) = conn
                .query_row(
                    "SELECT source_meeting_id, source_item_token, source_quote_offset, field_evidence
                       FROM atlas_action_proposals WHERE id = 'prop_legacy'",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .unwrap();
            assert_eq!(row.0, "");
            assert_eq!(row.1, "");
            assert_eq!(row.2, -1);
            assert_eq!(row.3, "{}");
        }

        // A second boot must not fail and must not move the version.
        init_database(&path).expect("second init");
        let conn = open_raw(&path);
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 45);
        b3_storage_readiness(&conn).expect("still ready after a repeat run");
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM atlas_action_proposals", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1, "a repeat run must not touch existing rows");
    }

    #[test]
    fn a_partial_v43_is_refused_by_readiness_and_a_retry_completes_it() {
        let path = fresh_db("partial");
        {
            let conn = open_raw(&path);
            conn.execute_batch(
                "DROP INDEX IF EXISTS idx_proposal_meeting;
                 DROP INDEX IF EXISTS idx_proposal_supersede;
                 DROP INDEX IF EXISTS idx_proposal_content;
                 DROP INDEX IF EXISTS idx_proposal_meeting_actionable;
                 DROP INDEX IF EXISTS idx_proposal_occurrence;
                 DROP INDEX IF EXISTS idx_task_proposal_link;
                 ALTER TABLE atlas_action_proposals DROP COLUMN claim_token;
                 ALTER TABLE atlas_action_proposals DROP COLUMN claim_lease_until;
                 ALTER TABLE atlas_action_proposals DROP COLUMN source_quote_offset;
                 ALTER TABLE tasks DROP COLUMN created_by_proposal_id;",
            )
            .unwrap();
            // A failed run leaves the version where it was, so this is the
            // exact state a transient failure produces.
            conn.execute_batch("PRAGMA user_version = 42;").unwrap();

            let err = b3_storage_readiness(&conn).unwrap_err();
            assert!(err.contains("not ready"), "got: {}", err);

            // The version ALONE is never trusted. Stamp 43 over the same
            // half-applied schema: readiness must still refuse, on the missing
            // columns/indexes rather than on the number.
            conn.execute_batch("PRAGMA user_version = 43;").unwrap();
            let err = b3_storage_readiness(&conn)
                .expect_err("a stamped version over a partial schema is not ready");
            assert!(
                err.contains("missing") || err.contains("wrong") || err.contains("NOT NULL"),
                "the refusal must name the broken object, got: {}",
                err
            );
            conn.execute_batch("PRAGMA user_version = 42;").unwrap();

            // The retry is the production migration path, not a copied DDL.
            run_migrations(&conn).expect("retry runs");
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(version, 45, "a completed retry stamps through the current version");
            b3_storage_readiness(&conn).expect("ready after the retry");

            let offset_default: String = conn
                .query_row(
                    "SELECT dflt_value FROM pragma_table_info('atlas_action_proposals')
                       WHERE name = 'source_quote_offset'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(offset_default, "-1");
        }
    }

    #[test]
    fn an_injected_failure_never_stamps_v43() {
        let path = fresh_db("injected");
        {
            let conn = open_raw(&path);
            // Make the first index creation fail for a reason that is NOT the
            // tolerated "already exists": a table with the index's name.
            conn.execute_batch(
                "DROP INDEX IF EXISTS idx_proposal_meeting;
                 CREATE TABLE idx_proposal_meeting (x INTEGER);
                 PRAGMA user_version = 42;",
            )
            .unwrap();

            run_migrations(&conn).expect("run_migrations reports via the version, not Err");
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(version, 42, "a failed migration must not be recorded as applied");
            assert!(b3_storage_readiness(&conn).is_err());

            // Clear the injected obstruction and retry: the additive statements
            // already applied are tolerated, and the rest completes.
            conn.execute_batch("DROP TABLE idx_proposal_meeting;").unwrap();
            run_migrations(&conn).expect("retry runs");
            let version: i64 = conn
                .query_row("PRAGMA user_version", [], |r| r.get(0))
                .unwrap();
            assert_eq!(version, 45);
            b3_storage_readiness(&conn).expect("ready after the obstruction is cleared");
        }
    }

    #[test]
    fn readiness_refuses_a_v42_database_with_no_v43_objects() {
        let path = fresh_db("v42");
        {
            let conn = open_raw(&path);
            conn.execute_batch("PRAGMA user_version = 42;").unwrap();
            let err = b3_storage_readiness(&conn).unwrap_err();
            assert!(err.contains("v43"), "got: {}", err);
        }
    }

    /// The new `tasks` column is additive for every existing writer. Two tasks
    /// created through the REAL command both succeed with the empty default, and
    /// the partial unique index ignores them — a UNIQUE index over a NOT NULL
    /// default would otherwise allow exactly one task in the whole app.
    #[test]
    fn existing_task_writes_still_work_and_the_proposal_link_stays_empty() {
        let path = fresh_db("tasks");
        {
            let conn = open_raw(&path);
            conn.execute_batch(
                "INSERT INTO projects (id, name, status, created_at, updated_at)
                 VALUES ('p1', 'Project p1', 'active', 1, 1);",
            )
            .unwrap();
            drop(conn);
        }
        init_database(&path).expect("re-init");

        let first = crate::commands::task_create(serde_json::json!({
            "projectId": "p1",
            "title": "First existing task",
        }))
        .expect("the existing task_create path still works");
        let second = crate::commands::task_create(serde_json::json!({
            "projectId": "p1",
            "title": "Second existing task",
        }))
        .expect("a second task with the same empty default is allowed");
        assert_ne!(first.id, second.id);

        let conn = open_raw(&path);
        let links: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tasks WHERE created_by_proposal_id = ''",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(links, 2, "existing work is unlinked, not constrained");
    }

    /// The backup contract is "everything the schema holds", and coverage is
    /// derived from `sqlite_master`, so the v43 columns are included without a
    /// hand-list. This test proves the ARTIFACT rather than the mechanism: a real
    /// meeting proposal is written, collected, restored into a FRESH migrated
    /// database, and every identity/evidence column is compared.
    #[test]
    fn backup_and_restore_preserve_meeting_proposal_columns_and_indexes() {
        let source_path = fresh_db("backup_source");
        {
            let conn = open_raw(&source_path);
            conn.execute_batch(
                "INSERT INTO projects (id, name, status, created_at, updated_at)
                 VALUES ('p1', 'Project p1', 'active', 1, 1);
                 INSERT INTO meeting_minutes
                   (id, project_id, title, summary, data, meeting_title, meeting_no,
                    meeting_date, language, created_at, updated_at)
                 VALUES ('m1', 'p1', 'Fundur', '', '{}', 'Fundur', '001',
                    '2026-03-12', 'is', 1, 1);",
            )
            .unwrap();
            conn.execute_batch(
                r#"UPDATE meeting_minutes SET data = '{"date":"2026-03-12","items":[{"id":"i-1","itemNo":"1.1","topic":"Steypa","content":"í kjallara","actionBy":"Jón Jónsson","dateRequired":"2026-03-20"}]}' WHERE id = 'm1';"#,
            )
            .unwrap();
            drop(conn);
        }
        init_database(&source_path).expect("re-init source");

        crate::commands::atlas_meeting_proposal_upsert(serde_json::json!({
            "projectId": "p1",
            "meetingId": "m1",
            "itemKey": "id:i-1",
            "quote": "steypa",
            "quoteOffset": 0,
            "certainty": "confirmed",
            "extractionEngine": "cloud",
            "extractionVersion": "b3.v1",
            "toolName": "create_task",
            "actionType": "create_task",
            "toolArgs": { "title": "Steypa í kjallara" }
        }))
        .expect("write a real meeting proposal");

        let data = {
            let guard = get_connection();
            crate::backup::collect(guard.as_ref().unwrap()).expect("collect")
        };

        let target_path = fresh_db("backup_target");
        let target = open_raw(&target_path);
        let summary = crate::backup::restore(&target, &data).expect("restore");
        assert_eq!(summary.failed, 0, "no rejected rows: {:?}", summary.failures);
        assert!(summary.missing_tables.is_empty(), "{:?}", summary.missing_tables);

        let restored: (String, String, String, String, i64, String, String, String, String) = target
            .query_row(
                "SELECT source_kind, source_meeting_id, source_item_token,
                        source_item_text_hash, source_quote_offset, source_quote,
                        supersede_key, dedupe_key, field_evidence
                   FROM atlas_action_proposals
                  WHERE source_kind = 'meeting'",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                        r.get(7)?,
                        r.get(8)?,
                    ))
                },
            )
            .expect("the restored proposal row");
        assert_eq!(restored.0, "meeting");
        assert_eq!(restored.1, "m1");
        assert_eq!(restored.2, "id:i-1");
        assert_eq!(restored.3.len(), 64);
        assert_eq!(restored.4, 0);
        assert_eq!(restored.5, "steypa");
        assert!(restored.6.starts_with("meeting|m1|"));
        assert!(restored.7.starts_with(&restored.6));
        assert_eq!(restored.8, "{}");

        // The fresh database migrated its own indexes; the restored ROWS are
        // what the backup carried. Readiness proves both meet.
        b3_storage_readiness(&target).expect("restored database is fully ready");

        // Restore is additive and idempotent: a second run rejects nothing and
        // cannot multiply the proposal.
        let second = crate::backup::restore(&target, &data).expect("second restore");
        assert_eq!(second.failed, 0);
        let count: i64 = target
            .query_row(
                "SELECT COUNT(*) FROM atlas_action_proposals WHERE source_kind = 'meeting'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 1, "a repeat restore must not duplicate the proposal");
    }
}
