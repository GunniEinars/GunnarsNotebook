# Rust / Tauri Backend — Scoped Instructions

> Loads when working under `src-tauri/`. Project-wide rules (build commands, IPC contract,
> pre-completion checklist) live in the root [CLAUDE.md](../CLAUDE.md) — read that too.

---

## Command modules

`src-tauri/src/commands/` is split into domain modules (v3.12.6 onward). Add new commands to the
matching one; `mod.rs` holds shared types + flat `pub use` re-exports.

| Module | Owns | Lines |
|---|---|---|
| `entities.rs` | project / task / note / event | 1958 |
| `registers.rs` | rfi / risk / change_order / submittal / transmittal / contact | 2490 |
| `knowledge.rs` | KB / embedding / RAG / scaffold | 3379 |
| `finance.rs` | disciplines, monthly plan/actuals, EVM | 2184 |
| `ai.rs` | inference, backend router | 1647 |
| `jarvis_local.rs` | offline JARVIS read-only local-worker transport; loopback/model/build identity, no cloud or Ollama fallback | — |
| `system.rs` | file / fs / backup / export | 1500 |
| `settings.rs` | preferences | 1843 |
| `telegram.rs` | bot IPC surface | — |

Other large files: `database.rs` (2608), `telegram_bot.rs` (2420), `api_server.rs` (2100),
`ingest_worker.rs` (1639), `main.rs` (630). **All are too big to read whole — grep for the
`pub fn` / `const` you need and read that range.**

---

## Hard rules

- **Every new `#[tauri::command]` fn must be added to `generate_handler![]` in `main.rs`**, and
  needs a typed wrapper in `src/renderer/lib/ipc.ts`. Missing either = silent runtime failure.
- IPC naming: frontend uses colons (`rfi:list`), the Rust fn uses underscores (`rfi_list`).
- New Tauri capability → must also be declared in `tauri.conf.json` permissions.
- Structs crossing IPC are annotated `#[derive(ts_rs::TS)] #[ts(export, export_to = "../../src/renderer/lib/bindings/")]`.
  After adding/renaming a field run **`npm run gen:bindings`** from the repo root.
- **Never run bare `cargo test`** — it regenerates raw `lib/bindings/` with ts-rs `bigint` types and
  skips the post-processing. Always `npm run gen:bindings` (= `cargo test export_bindings` +
  `scripts/fix-bindings.cjs`), which converts `bigint`→`number`, inlines `JsonValue` as `unknown`,
  removes the stray `src-tauri/bindings/` dir, and writes the barrel. Never hand-edit `lib/bindings/*`.
- Timestamps in the DB are **milliseconds**. Read paths must use `timestamp_millis()` and divide by
  `86_400_000` for day math.

---

## Offline JARVIS local transport (development, 2026-10-24)

`commands/jarvis_local.rs` is the ONLY bridge from the offline JARVIS worker to
the production llama.cpp server. `jarvis_local_worker_status` and
`jarvis_local_worker_chat`:

- accept only the configured loopback endpoint (`llama_client::base_url()`),
- verify `/props.model_path` or `/v1/models` against the production Qwen3.5-4B
  GGUF/alias before sending content,
- refuse a reported build other than **10453**,
- never call `ai_text_chat_blocking` (it silently falls back to Ollama), the
  cloud adapters, or any other backend,
- never start/stop/replace the server.

Do not "simplify" this by routing through `BackendRouter` or the general chat
command: both would break the offline identity/fallback guarantee. The renderer
side is `src/renderer/lib/jarvis/transport.ts`.

---

## Rust patterns (mandatory)

```rust
// Mutex deadlock prevention — ALWAYS fetch first, then open a new connection for the write.
let current = co_get(id.clone())?;   // releases the lock
let guard = database::get_connection();
let conn = guard.as_ref().ok_or("DB not initialized")?;
conn.execute("UPDATE ...", params![...])?;

// Clear-a-nullable-field — use .is_some(), NOT .or()
start_date: if data.get("startDate").is_some() {
    data.get("startDate").and_then(|v| v.as_i64())  // null payload clears the field
} else {
    current.start_date  // absent key keeps the current value
},
```

---

## Schema migrations — `database.rs`

The current schema version is the highest `PRAGMA user_version` stamped in `database.rs` — do not
record it here by hand. (The history table below stops at v30 and is not exhaustive after it.)

Rules:
- All migrations use `CREATE TABLE IF NOT EXISTS`.
- `ALTER TABLE` errors for duplicate columns are caught and logged (non-fatal).
- `PRAGMA user_version` is bumped **only on success**. `advance_or_retry()` advances it for an
  idempotent error ("already exists" / "duplicate column") and leaves it alone for anything else,
  so a transient failure is retried on the next launch instead of being recorded as done forever.
  Fourteen blocks used to stamp it in the failure arm.
- Checked at startup: `if schema_version < N { run migration }`.
- Each v19+ migration's SQL is extracted to a `*_MIGRATION` const and unit-tested.

### History

| v | Table(s) | Notes |
|---|---|---|
| 14 | `project_disciplines` + monthly plan/actuals | Tímayfirlit / EVM |
| 15 | `projects.project_nr` | column add |
| 16 | `project_health_history` | daily snapshots, `UNIQUE(project_id, recorded_date)` |
| 17 | `project_contacts` | name/company/email/phone/role/notes/projects JSON/source |
| 18 | `transmittals` | proper table + SQL migration from notes on boot |
| 19 | `email_intel` | proper table + idempotent backfill from notes. `EMAIL_INTEL_V19_MIGRATION` |
| 20 | `atlas_memory` | backfill from notes where `metadata.type='atlas_memory'`. `ATLAS_MEMORY_V20_MIGRATION` |
| 21 | `meeting_minutes` | backfill from notes where **`metadata.subtype`**`='meeting_minutes'`. `MEETING_MINUTES_V21_MIGRATION` |
| 22 | `procurement_packages` + `procurement_bidders` | new, no backfill. `PROCUREMENT_V22_MIGRATION` |
| 23 | `coordination_milestones` + `coordination_interfaces` | new, no backfill. `COORDINATION_V23_MIGRATION` |
| 24 | `coordination_readiness` | new. `COORDINATION_READINESS_V24_MIGRATION` |
| 25 | `scheduled_intents` + `entity_links` | deferred conditional action + the cross-register edge table. `OPERATOR_V25_MIGRATION` |
| 26 | `meeting_intelligence` | a table that had only ever been created LAZILY by its own command. `MEETING_INTELLIGENCE_V26_MIGRATION` |
| 27 | `site_photos` | photo records left localStorage. `SITE_PHOTOS_V27_MIGRATION` |
| 28 | `app_state` | key/value home for renderer records that had no table. `APP_STATE_V28_MIGRATION` |
| 29 | `project_contacts.is_internal` | staff-vs-external flag for the Team page; also runs the contact-project-link backfill once. Plain `ALTER TABLE ADD COLUMN` + `extract_and_link_contacts_impl()` call, no new-table const |
| 30 | `events.outlook_entry_id` | dedup key for the Outlook Calendar watcher (`calendarWatcher.ts`) — stops a still-open recurring meeting being re-created on every poll. Plain `ALTER TABLE ADD COLUMN` + partial index, no backfill |
| 45 | `assets.type` admits `document` | text-extractable Notebook sources (MD/TXT/DOCX/XLSX/structured text) reuse the PDF chunk/embedding pipeline. SQLite cannot relax a CHECK, so the table is REBUILT with every row, six child FK references and three indexes preserved; `PRAGMA foreign_keys` is OFF only around the rebuild and restored on every exit path. Guard: `database::assets_document_type_migration_tests` |

### Detail worth knowing before editing these

- **v20 `atlas_memory`** — columns are flattened (source / category / confidence / last_accessed /
  access_count / tags JSON); the command layer maps them back into a nested `metadata` object.
  Frontend `atlasMemory.ts` derives its types from the ts-rs `AtlasMemory` / `AtlasMemoryMeta`.
- **v45 `assets.type`** — only a CHECK change, but SQLite has no `ALTER TABLE … DROP CONSTRAINT`.
  The rebuild is the SQLite table-rebuild procedure (`CREATE assets_v45` → copy → `DROP assets` →
  rename → recreate indexes) with foreign keys OFF for exactly that window; a failure rolls back
  and does NOT stamp the version. The children (`asset_text`, `asset_vision`,
  `asset_vision_revisions`, `chunks`, `ingest_jobs`, `doc_notes`) keep referencing `assets` by name
  and survive because the rebuild runs in one transaction. A fresh database already contains
  `document` in the base DDL, so the migration only stamps it.
- **v21 `meeting_minutes`** — discriminator is `subtype`, **NOT** `type` (this cost a real bug). The
  full Verkís FS-013-05 `MeetingMinutesData` (nested `attendees[]` / `items[]`) is preserved verbatim
  in the `data` JSON column; scalars (meeting_title / meeting_no / meeting_date / language) are
  flattened out for queryability. This was the last notes→table migration; the old `noteTo*()` /
  `*ToNotePayload()` helpers are deleted.
- **v22 procurement** — scalar columns hold everything queryable / traffic-light-relevant (bid dates,
  `original_bid_validity`, status, value); `data` JSON holds nested detail (per-bidder milestones,
  queries[], clarifications[], addenda[]). Same split as meeting_minutes. Traffic-light risk is
  **computed in TS at read time** (`lib/procurement/trafficLight.ts`), never stored.
  FK package→project `ON DELETE CASCADE`.
- **v23 coordination** — discipline links are **soft ids** into `project_disciplines` plus a
  denormalized `provider_label` / `consumer_label`, so a handoff stays readable if a discipline
  changes. `milestone_id` FK is `ON DELETE SET NULL` — deleting a gate detaches its handoffs rather
  than deleting them. RAG computed in TS (`lib/coordination/trafficLight.ts`), never stored.
- **v24 readiness** — `UNIQUE(project_id, discipline_label, milestone_id, recorded_date)` makes
  `coordination_readiness_upsert` (`ON CONFLICT DO UPDATE`) idempotent within a day while keeping one
  row per day for the trend. Same pattern as `project_health_history`. Gate FK `ON DELETE CASCADE`.
- **v25 operator** — two tables that let Atlas act in the future and reason across registers.
  `scheduled_intents` stores a deferred CONDITIONAL commitment; `scheduled_intent_due` returns
  rows whose time has come, and the **condition is evaluated caller-side** because what "still
  open" means lives in `taskStatus.ts` and SQL must not grow a second opinion about it. A fired
  intent is never deleted — it is marked `fired`/`expired` with a `result_summary`, so what the
  agent did (or declined to do) in your absence stays auditable.
  `entity_links` is one generic edge table; before it the ONLY cross-register links in the whole
  schema were `change_orders.linked_rfi_id` and `transmittals.linked_rfi_id`, so there was no
  RFI→task edge and downstream impact could only be inferred from prose. `entity_link_list`
  matches in BOTH directions, and re-asserting the same edge is idempotent (`INSERT OR IGNORE`).
- **v26 meeting_intelligence** — a table that had existed in real databases for years and in the
  schema never. It was created *lazily*, inside `meeting_intelligence_save`, so it did not exist
  on a fresh install until somebody happened to open that panel — which meant a backup restore
  silently dropped it. Found by running the restore drill against a copy of a live database;
  no synthetic fixture could have. **A table created outside `run_migrations` does not exist as
  far as backup, restore or a fresh install is concerned.** Column types match the lazy CREATE
  exactly (`updated_at` is TEXT, not an epoch) so existing databases are untouched.
- **v27 site_photos** — photo RECORDS (category, status, caption, tags, GPS, the whole AI
  analysis with its safety concerns) lived in **localStorage** while the images sat in
  `photos/<projectId>/`. In no backup, surviving no reinstall, invisible to every Rust reader.
  Same shape as `meeting_minutes`: queryable columns real, the rest in a `data` JSON blob.
  `site_photo_sync` mirrors the whole-set semantics the localStorage write always had — upsert
  everything given, delete what is gone — which is what made the swap safe.
- **v28 app_state** — a generic key/value home for renderer records that had no table:
  the decision/action tracker and the project state manager, both written by
  `aiIntegration.processMeetingNotes`, which Atlas reaches through `toolExecutor`. **A table per
  island would have been four migrations and the same problem again the next time.** The
  renderer mirrors through `durableState.ts`; the database wins on read, which is what makes a
  restore work.
- **`events.attendees` was never writable.** The column has existed since v1 and round-trips on
  read, but `event_create` hardcoded `vec![]` and `event_update` dropped any incoming value AND
  omitted the column from its UPDATE — exactly the `task_create` `dependencies` bug, on a
  different column. Fixed with `parse_attendees`, which accepts an array, a single string, or a
  comma/semicolon list, because a 4B local model produces all three.
- **v29 `is_internal` also runs a data backfill, not just a schema change.** Before this,
  `contact_extract_from_registers()` selected only the name column from RFI/CO/submittal tables —
  never `project_id` — and hardcoded `projects:'[]'` on every insert, so every auto-extracted
  contact belonged to no project. The migration doesn't just add the column; it calls
  `commands::extract_and_link_contacts_impl(conn)` (now project-aware) once, which re-derives the
  correct `projects` link for every already-orphaned contact from the current register data.
  Both the column add and the backfill call are best-effort and non-fatal — a backfill failure
  logs and moves on rather than blocking the schema version forever, because the backfill is data
  correction, not a structural requirement. Test: `contact_extraction_tests` in `registers.rs`
  drives the real function against an on-disk SQLite DB and asserts the exact old-orphan row gets
  linked, a brand-new candidate is linked on creation, and running it twice does not duplicate
  either the contact or the project id in its array.

Only the notes-based pattern that remains is **Tilkynning** — it lives in `change_orders.notes` JSON
with `subtype:'tilkynning'`. Re-serialize the entire metadata blob on every save, never partially.

### v39 — assistant memory (`commands/assistant_memory.rs`)

Two tables, and they are the only new persistence of the 3.67.0 assistant-memory release. Neither
duplicates the canonical world:

- **`assistant_open_loops`** — an unresolved obligation no register already represents ("waiting
  for Hekla to confirm", "Gunnar must answer by Friday"). `dedupe_key` is UNIQUE and occurrence
  scoped (`project|kind|communication`), so re-analysing the same message re-asserts ONE row; a
  terminal row is never reopened by an evidence refresh. `kind` and `state` are validated against
  the const vocabularies in the module — an unknown value is REFUSED, the `resolveStatus` rule.
  The module's tests replay the idempotency and the refusal.
- **`assistant_alias`** — a shorthand → ONE canonical project, with provenance (`user` |
  `observed` | `field`). At most one project per `alias_key`, enforced in the upsert: an observed
  alias that would MOVE an existing mapping is refused, and a `user` confirmation replaces it
  while preserving the superseded mapping in the evidence text. A bare unique index could not
  express that rule, so `alias_key` is indexed but not unique.

Both are dumped and restored like every other table (backup coverage is derived from
`sqlite_master`), and `migration_drill_real_database` (ignored by default) migrates a COPY of a
real database and asserts the counts are unchanged and the write path works. **Never point it at
the original file.**

---

## Document purge — one transaction, then files (2026-11-05)

Deleting a Notebook document owns more than `knowledge_base_documents`. The purge is
`commands/knowledge.rs::purge_one_document_in`, used by BOTH `knowledgebase_delete_document` and
`knowledgebase_delete`:

1. ONE `database::with_transaction` (BEGIN IMMEDIATE, global mutex held) deletes the document,
   its `document_embeddings` (`source = doc id`) and `ref_trees` (`doc_id`), then — only when no
   OTHER document references `metadata.assetId` — the `assets` row, whose FK cascade removes
   `asset_text`, `asset_vision`, `asset_vision_revisions`, `chunks`, `chunk_embeddings`,
   `chunk_questions`, `question_embeddings`, `ingest_jobs` and `doc_notes`.
2. After commit, `apply_pending_files` unlinks app-owned files only: a path directly inside
   `source_assets/<assetId>/` (or a managed copy found by stored hash) and a generated
   `library/<sanitized kb id>/` file that no `artifact_publications` row references and no other
   document records as its `metadata.libraryPath`. An external
   original is never deleted; a shared asset is never deleted; an empty asset directory is
   pruned. Failures are returned in `fileCleanupErrors`.
3. `PRAGMA foreign_keys = ON` is what makes a running ingest job harmless: its chunk/asset_text
   inserts fail and its job row is already cascaded away. A queued job cannot be picked up.
4. `knowledgebase_semantic_search` / the legacy keyword branch revalidate the owning document at
   the END, so a delete that commits mid-retrieval is not served.

Do not add a second deletion path, a broad `remove_dir_all` over the app-data root, or a
"best effort" insert that bypasses the FK. Pre-fix orphans are deliberately NOT destroyed by a
migration; a blanket sweep cannot distinguish them from an intentionally retained asset.
Canonical contract: `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`; tests:
`commands::knowledge::document_purge_tests` (real on-disk SQLite).
