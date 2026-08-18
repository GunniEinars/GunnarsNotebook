# Rust / Tauri Backend — Scoped Instructions

> Loads when working under `src-tauri/`. Project-wide rules (build commands, IPC contract,
> pre-completion checklist) live in the root [CLAUDE.md](../CLAUDE.md) — read that too.

---

## Command modules

`src-tauri/src/commands/` is split into 8 domain modules (v3.12.6). Add new commands to the
matching one; `mod.rs` holds shared types + flat `pub use` re-exports.

| Module | Owns | Lines |
|---|---|---|
| `entities.rs` | project / task / note / event | 1958 |
| `registers.rs` | rfi / risk / change_order / submittal / transmittal / contact | 2369 |
| `knowledge.rs` | KB / embedding / RAG / scaffold | 3379 |
| `finance.rs` | disciplines, monthly plan/actuals, EVM | 2184 |
| `ai.rs` | inference, backend router | 1647 |
| `system.rs` | file / fs / backup / export | 1500 |
| `settings.rs` | preferences | 1843 |
| `telegram.rs` | bot IPC surface | — |

Other large files: `database.rs` (2297), `telegram_bot.rs` (2420), `api_server.rs` (2100),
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

**PRAGMA user_version = 24.**

Rules:
- All migrations use `CREATE TABLE IF NOT EXISTS`.
- `ALTER TABLE` errors for duplicate columns are caught and logged (non-fatal).
- `PRAGMA user_version` is bumped at the end of every migration block.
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

### Detail worth knowing before editing these

- **v20 `atlas_memory`** — columns are flattened (source / category / confidence / last_accessed /
  access_count / tags JSON); the command layer maps them back into a nested `metadata` object.
  Frontend `atlasMemory.ts` derives its types from the ts-rs `AtlasMemory` / `AtlasMemoryMeta`.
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

Only the notes-based pattern that remains is **Tilkynning** — it lives in `change_orders.notes` JSON
with `subtype:'tilkynning'`. Re-serialize the entire metadata blob on every save, never partially.
