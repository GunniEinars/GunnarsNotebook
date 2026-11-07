# Backup, restore and recovery contract

**Status:** implemented and builder-verified 2026-11-05 (uncommitted in the working tree).
The installed application remains **3.79.39-rc.1**; no installer, installation, push or production
data change was performed by this increment.

This is the ONE description of what a ONE ATLAS backup contains, what a restore guarantees, and
what it deliberately does not. Source of truth: `src-tauri/src/backup.rs`,
`src-tauri/src/scheduled_backup.rs`, `src-tauri/src/commands/system.rs`
(`export_backup` / `import_backup` / `backup_run_now` / `backup_status`) and
`src/renderer/pages/Settings.tsx`.

---

## 1. Data classes

| Class | Where it lives | Backup | Restore | Notes |
|---|---|---|---|---|
| Projects, tasks, RFIs, change orders, risks, submittals, transmittals, procurement, coordination, contacts, deliverables, meeting minutes, notes, events, finance | SQLite tables | Included (generic dump of every table) | Additive (`INSERT OR IGNORE`) | Coverage is DERIVED from `sqlite_master`; only exclusions are named, each with a reason inside the file. |
| Notebook documents, assets, extracted text, vision, chunks, questions, ingest jobs, ref trees, doc notes | SQLite | Included | Directory-owned rows come back with the document | Derived embeddings are excluded deliberately (see §2). |
| Communications ledger, proposal source identity, assistant open loops, project aliases, entity links, Activity, approvals, agent logs, artifacts + revisions + publications, cost estimates, app state | SQLite | Included | Additive | `agent_approvals` and `agent_action_log` are records, not authority; a restored run still needs approval. |
| Settings | SQLite `settings` row | Included | **Replaced** (`REPLACE_ON_RESTORE`) | Theme, language, provider selection, models and encrypted keys are replaced because `INSERT OR IGNORE` would have kept the new machine's defaults. |
| App state (`app_state`) | SQLite | Included | Replaced per key | Includes the autonomy-permission mirror, briefing watermarks, sync cursor, backup last-run. A restore can therefore restore the BACKUP's permission state. |
| Managed images | `source_assets/<assetId>/` | Included, whole directory | Copied back | App-owned source copy. External originals are not copied. |
| Notebook library files | `library/<kbId>/` | Included, whole directory | Copied back | Generated documents / exports. |
| Site photos | `photos/<projectId>/` | Included, whole directory | Copied back | |
| Task attachments | `task_attachments/<taskId>/` | Included, whole directory | Copied back | |
| Companion completeness manifest | `<name>-files/files-manifest.json` | **Written by this build** | **Verified** | Each entry: relative path, bytes, SHA-256. A missing or altered managed file is REPORTED. Older backups have no manifest and restore as "not verified", never as "verified". |
| Derived vectors | `document_embeddings`, `chunk_embeddings`, `question_embeddings` | **Excluded** | Not restored | Rebuilt only by re-processing the document. See §2. |
| Transient caches | `model_health_cache`, `available_models` | **Excluded** | Not restored | Re-derived at runtime. |
| SQLite bookkeeping | `sqlite_sequence` | **Excluded** | Recomputed by SQLite | This is the 81-vs-82 table-count difference. |
| Encryption salt | `%APPDATA%\gunnars-notebook\.encryption_salt` (machine-bound) | **Not included** | Not restored | This is the PBKDF2 salt for AES-256-GCM credential encryption — **not** Windows DPAPI. A restored encrypted key cannot be decrypted on another machine; `credentialsNeedReentry` names every affected provider key (including `deepseekApiKey`). |
| External original files | user-chosen folders (e.g. OneDrive) | **Not included** | Referenced by the stored path | On the original machine they still resolve. On another machine the source must be supplied; the app must not invent bytes. |
| Conversation prose history | `ai_conversations` | Included | Additive | Tool results were never stored as messages. |
| Telegram / cloud credentials | `user_preferences` / `settings` | Included | Additive / replaced | Provider keys in `settings` are ciphertext. `user_preferences` may hold the Telegram bot token and the loopback API key in PLAINTEXT (a pre-existing storage decision); a harness must neutralise outbound credentials in a copy before booting it (`neutralise-outbound.mjs`), and a backup file should be handled as secret material. |
| Pre-existing backups | backup folder | Not included | Not restored | Restore never deletes or rewrites a backup file. |

Total at the audited baseline: **81 user tables** (76 dumped + 5 excluded) + `sqlite_sequence`
= 82 objects including the SQLite bookkeeping table. Schema **44**.

---

## 2. Derived indexes are excluded, and retrieval says so

A backup carries the document text, chunks and questions; it does **not** carry the vectors. That
is deliberate: vectors are derived, large, and are the one thing a stale restore must not resurrect.

After a restore:

* `knowledgebase_semantic_search` finds no stored vectors and falls back to keyword scoring over
  the restored chunks (or `knowledgebase_query` falls back to keyword over the document text).
* Every hit now carries `matchType: "semantic" | "keyword"` (including the legacy
  document-text branch).
* `ragService.mapBackendSemanticResult` labels the model-facing `[Source: …]` as `backend-semantic`
  only when the backend explicitly said `semantic`; a missing or unrecognised value is `keyword`.
  The app may under-claim; it never over-claims semantic retrieval.
* `knowledgebase_query.info` and `usedSemanticSearch` are derived from the actual hits:
  * a real cosine hit → "semantic chunk search";
  * keyword over restored chunks → "keyword search over indexed document chunks … the semantic
    index is not available";
  * keyword over document text → "legacy keyword search".
* A keyword hit is NEVER described as semantic search. There is no automatic vector rebuild:
  re-process the document to recreate the embedding rows. The UI/assistant states the limitation
  rather than implying semantic capability.

---

## 3. Creating a backup

* `collect()` iterates `sqlite_master`, so a table added by a future migration is included the day
  it is created. Exclusions are a named list with reasons. The table dumps run inside ONE read
  transaction, so every table is read at the same WAL snapshot.
* Reads happen through the application's ONE database connection while the connection mutex is
  held. The live file is never copied directly: WAL pages are read through the connection.
* The envelope is built before the save dialog opens; a failure is reported before the user picks
  a destination.
* The file is written to `.part`, synced and renamed through the ONE production writer. The
  companion folder carries the managed directories and the completeness manifest, which records
  whether the managed-file copy itself was complete.
* Scheduled backups use the same writer into the app-owned backup directory, keep at most five, and
  prune only files they wrote. A missed window runs at the next opportunity. If the managed-file
  copy fails, the run is reported as a failure and pruning is SKIPPED, so an incomplete backup
  cannot displace a complete older one.
* An AUTO backup is **not** a whole-file SQLite copy. For a byte-for-byte snapshot, use the
  host's SQLite backup API (`sqlite3.Connection.backup` / `VACUUM INTO`) against the live file.

---

## 4. Restore

`import_backup` reads the file through `backup::read_backup_file` (stage-labelled errors), then:

1. `restore_with_foreign_keys`:
   * `PRAGMA foreign_keys = OFF` (a no-op inside a transaction, so it must be outside);
   * a Drop guard exists **before** any early return, and it rolls back and re-enables the pragma
     even on an unwind;
   * `BEGIN IMMEDIATE` → `restore()` → `COMMIT`, or `ROLLBACK` on error;
   * the pragma is read back afterwards; a failure to restore it is an ERROR, not a silent
     unprotected session;
   * `PRAGMA foreign_key_check` is counted and returned as `foreignKeyViolations`.
2. Managed files are copied back, then the completeness manifest is verified.
3. Settings and app state are replaced per key; records are additive.
4. The result reports `success` (the transaction completed), `partial` (anything did not land),
   imported / skipped / rejected counts, rejected examples, unknown tables, **ignored columns**, the
   backup and current schema versions (`schemaMismatch` when they differ), file errors, manifest
   verification, dangling references and credentials needing re-entry. The same facts are written
   to `app_state.backup.lastRestore`.

`success: true` never means "everything landed"; `partial: true` is the honest signal. A rejected
row is never folded into "already present": records are inserted only after proving their primary
key is absent, so a NOT NULL / CHECK / UNIQUE violation is a REPORTED failure, not a silent skip.
A malformed table or row shape is reported too.

### Failure behaviour

| Failure | Behaviour |
|---|---|
| Missing file | `Failed to read backup file` (stage named), nothing written |
| Truncated / corrupt JSON | `Failed to parse backup JSON`, nothing written |
| Wrong-shaped but valid JSON | Routed to the legacy importer, not treated as an empty v2 backup |
| Another writer holds the lock (`BEGIN` fails) | Error names the transaction stage; foreign keys are restored; nothing written |
| `restore()` returns an error | ROLLBACK; foreign keys restored; nothing written |
| `COMMIT` fails | ROLLBACK attempted; the error names the commit stage; foreign keys restored or the command fails loudly instructing a restart |
| Process killed mid-restore | SQLite rolls the transaction back on next open; a new process starts with foreign keys ON from initialisation |
| Missing/altered managed file | The manifest is verified against the SOURCE **before** copying; a per-entry failure means the copy is skipped and `fileErrors`/`fileManifestFailures` report it, `partial: true`. A corrupt companion cannot overwrite a good live file. |
| Manifest cannot be read/parsed | The companion is DISTRUSTED: nothing is copied, the failure is reported and `partial` is set. |
| Backup recorded an incomplete copy (`complete:false`) | The files that ARE present and hash-correct still restore; the recorded copy problem is reported and `partial` is set. |
| Backup itself has orphan rows | Rows land while enforcement is suspended; `foreignKeyViolations` and a UI warning report them; no data is deleted |
| Backup from a newer schema | Unknown tables are reported, unknown columns are reported, `schemaMismatch` is set; the restore is partial, never a silent success |
| Destination already holds data | Records stay additive; config is replaced; restart reads the merged state |

Restore does **not** switch the database path and does not restart services. It restores into the
active data root, and the renderer reloads on the next read. In isolated mode
(`GUNNARS_DATA_DIR`) that root is the disposable one.

---

## 5. Deletion vs restore

Deleting a document (or a whole Notebook) removes the source-owned rows, indexes, caches and
app-owned files in one transaction; see [`DOCUMENT_LIFECYCLE_AND_DELETION.md`](DOCUMENT_LIFECYCLE_AND_DELETION.md).

Restoring an older backup may intentionally bring back a document that existed when that backup
was made. That is **restore retention**, not resurrection by a worker and not an undo guarantee.
A restore does not bring back the derived vectors, so a restored document is keyword-retrievable
until it is re-processed. Deleting a document does not erase existing backup files, and this
documentation makes no claim of permanent erasure.

---

## 6. Measured recovery acceptance (2026-11-05)

Environment: Windows 11, installed **3.79.39-rc.1**, schema 44; changed-source unbundled build
28,604,643 bytes, SHA-256 `D15A35D4D6F00D1F3EDD19F30ADD25B08D2A619DC2754155C27C0E094E49380E`,
FileVersion/ProductVersion 3.79.39-rc.1. Isolated data roots only; deterministic localhost
provider; production database 57,737,216 bytes and its data root (1,815 files / 966,283,307 bytes)
byte-identical before and after.

* Current-data drill: 76 tables / 8,467 rows exported from a consistent snapshot; restored into a
  fresh migrated database; 0 rejected, 0 dangling, FK on, `integrity_check = ok`; 378 managed
  files / 164,397,114 bytes restored and **manifest-verified**; 124 documents, 110 assets, 2
  projects, 6 notebooks, 100 tasks, 36 RFIs, 12 change orders, 15 risks, 4 transmittals, 137
  communications, 7 open loops; all three embedding tables 0.
* Historical drill (real app backup `gunnars-auto-20261102-092348`): 8,464 rows restored; the
  backup predates the manifest, so completeness is reported **not verified** (legacy), not failed.
* Native restored-data acceptance: **48/48**. Native deletion-on-restored-data: **29/29**, and a
  fresh restore afterwards brings the deleted document back with **0 vectors**
  (`after-delete-restore.json`).
* Installed-binary smoke (the approved 3.79.39-rc.1 executable, isolated root): **11/11** -
  schema 44, integrity ok, 0 FK violations, 2 projects, 124 documents, 100 tasks, a restored
  document read, and retrieval returning restored evidence; production untouched. The installed
  binary predates the uncommitted corrections; this proves boot/read only.
* Exit codes and full evidence:
  `docs/acceptance-evidence/2026-11-05-backup-restore-recovery/`.

## 7. Known limitations

* External original files are not carried in the backup; a restore on another machine needs them.
* The machine-bound encryption salt is not portable; provider keys must be re-entered (the result
  names them, DeepSeek included).
* There is no automatic vector rebuild and no reindex entry point; re-processing a document is the
  rebuild.
* A restore cannot roll back managed files that were already overwritten if a later file fails; the
  failure is reported and the database itself is intact. (A corrupt companion is now detected
  BEFORE any copy, so this applies only to a copy that fails part-way through a verified set.)
* A backup file is user-supplied input. Table and column names are validated; manifest paths are
  refused when absolute or containing `..`.
* A live SQLite file must not be copied raw while WAL may be non-empty; use the app's export or the
  SQLite backup API.
* **Absolute app-owned paths are not rewritten on a cross-root restore.** `metadata.libraryPath`,
  `artifact_publications.library_path` and `meeting_minutes.data.files[].storedPath` keep the path
  recorded on the machine that made the backup. The bytes are copied to the new root and the
  library/list routes find them there; a later document delete treats the stale path as outside the
  current root and RETAINS the file (fail-closed, not a wrong delete). On the same root these paths
  resolve normally.
* **The legacy v1.1 importer is unchanged.** A pre-2.0 backup is dispatched by shape to the old
  hand-listed importer, which has no transaction, no per-row failure list and only a coarse
  imported/skipped summary. Current backups are format 2.0.
* `search_knowledge_base` returns the retrieval evidence block; with several documents it is not a
  synthesised prose answer. It is grounded and labelled, and adding it to the follow-up loop is a
  separate product change.
* A SQLite panic while the restore holds the shared connection mutex would poison that mutex, which
  is an app-wide property of `database::get_connection`, not of this restore path.
* A scheduled backup whose managed-file copy fails records the error and skips pruning, but its
  last-run timestamp has already advanced, so the next automatic attempt waits a full interval; use
  "Back up now" to retry immediately. The backup's manifest marks it incomplete, so a restore of it
  says so.
* A cross-machine restore onto a database that already holds logically equivalent rows with
  different ids now reports a UNIQUE-constraint failure for those rows instead of silently skipping
  them. That is deliberate honesty; merge or clear the destination first if duplicates are expected.
