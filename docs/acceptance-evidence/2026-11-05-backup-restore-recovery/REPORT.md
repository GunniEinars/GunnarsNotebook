# ONE ATLAS - backup/restore recovery drill and post-upgrade integrity audit

**Date:** 2026-11-05. **Builder verification, not independent certification and not a release.**
No installer was built or installed; no deployment, tag or push; the production database and data
root were read-only and are byte-identical afterwards. The installed application remains
**3.79.39-rc.1**.

Contract: [`../../BACKUP_RESTORE_RECOVERY.md`](../../BACKUP_RESTORE_RECOVERY.md).
Machine-readable evidence in this directory:
`native-recovery-acceptance.json`, `native-restore-deletion-semantics.json`,
`installed-binary-restore-smoke.json`, `after-delete-restore.json`,
`restored-notebook-sources.png`, `restored-atlas-grounded-answer.png`,
`restored-after-deletion.png`, `installed-binary-restored-notebook.png`.

---

## 1. Baseline (verified)

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `546af2120273ce7c85c187d94cffbbe7407fad2f` |
| Declared version | `3.79.39-rc.1` (package, Cargo, tauri.conf, lockfiles) |
| Installed version | `3.79.39-rc.1` |
| Installed exe | SHA-256 `9DA1D3F3...DF1814` (documented 3-byte NSIS marker) |
| Accepted test binary | unbundled changed-source build, 28,604,643 bytes, SHA-256 `D15A35D4D6F00D1F3EDD19F30ADD25B08D2A619DC2754155C27C0E094E49380E` |
| Schema | 44 |
| Pre-upgrade backup | `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824` - read only, never overwritten |

The pre-upgrade backup and the existing app auto-backups were left untouched. Two Git stashes and
all unrelated dirty/untracked files were preserved.

## 2. Production read-only integrity

A consistent snapshot was taken through the SQLite backup API (never a raw copy of a WAL-backed
file). The application was not running; it was never launched against the production root during
this audit.

* `PRAGMA integrity_check` = `ok`; `quick_check` = `ok`; journal mode `wal`.
* `PRAGMA foreign_key_check` = **0** rows.
* Schema `user_version` = **44**.
* Business counts: 2 projects, 6 notebooks, 124 documents, 110 assets, 100 tasks, 36 RFIs,
  12 change orders, 15 risks, 4 transmittals, 137 communications, 8 meeting minutes, 5 entity
  links, 7 open loops, 4,332 performance rows.
* Provider settings: `ai_provider=openrouter`, `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash`, all provider key columns populated (ciphertext).
* Release manifest: the six version owners agree on 3.79.39-rc.1, and BUILD_METADATA's installed-exe
  hash (`9DA1D3F3...DF1814`) matches the installed file. `release-archive/v3.79.39-rc.1/PROVENANCE.json`
  is internally **inconsistent**: its `build` block says `bundle: "none"`, `packaged: false`, and
  `knownExclusions` says "NSIS installer not built by this record", yet the same file carries an
  `installer` block with the 9,899,042-byte NSIS and the hash that BUILD_METADATA records; its
  `acceptanceEvidence` list is empty. This is a provenance-record defect, not a data-integrity
  defect; the archive was left unmodified and the correction belongs to the release-provenance
  contract.
* Production database SHA-256 `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA`;
  production data root 1,815 files / 966,283,307 bytes; both unchanged after every native run.

## 3. Table inventory reconciliation (81 vs 82)

**No table was lost.** The live database has **81 user tables** plus **`sqlite_sequence`**, SQLite's
internal AUTOINCREMENT bookkeeping table. The earlier audit's "82" counted that internal table; the
upgrade report's "81" excluded it. The current snapshot and the pre-upgrade backup have exactly the
same table list (added: none; removed: none).

Of the 81 user tables, **76 are dumped** and **5 are excluded**:

* derived vectors: `document_embeddings`, `chunk_embeddings`, `question_embeddings`;
* transient caches: `model_health_cache`, `available_models`.

The backup envelope records `tableCount: 76`, `rowCount: 8467`, `schemaVersion: 44`, and each
exclusion with its reason.

## 4. The `ai_model_performance` +1, and the only live change since the pre-upgrade backup

The pre-upgrade backup copy (`BE432DF4...A05F`) and the current live snapshot differ in **exactly
one table count**: `ai_model_performance` 4,331 -> 4,332. Every other table, including every
business register, is count-identical; `settings` has no changed value; both are schema 44; the
table inventories are identical. The single added row is id 4332 at 2026-11-05 17:44:04,
`model_name=qwen3.5:4b`, `provider=llamacpp`, `request_type=chat`, `response_time_ms=6892`,
`tokens_used=0`, success. It is the header status dot's **local** model health probe after
llama-server started - not a user action and **not a cloud request**. The upgrade report described
it as a cloud health check; that description is corrected. No cloud-provider row exists for that
launch, and the production database has not changed since this audit snapshot.

## 5. Isolated restore drills (production functions)

Both drills call the production functions only: `collect()` -> `write_backup_file()` (or an existing
backup) -> `read_backup_file()` -> `restore_with_foreign_keys()` -> `import_files()`.

| Drill | Source | Rows | Rejected | Dangling | FK after | Integrity | Managed files | Manifest |
|---|---|---|---|---|---|---|---|---|
| Current data | consistent snapshot of live DB | 8,467 | 0 | 0 | ON | ok | 378 / 164,397,114 B | verified (378 entries) |
| Historical | `gunnars-auto-20261102-092348` | 8,464 | 0 | 0 | ON | ok | 378 / 164,397,114 B | not verified (legacy, 0 entries) |

Every carried table's restored row count equals the file's own header. All three embedding tables
are 0 after restore. Managed source-asset directories: 45/45 hold bytes. Recorded library files:
2/2 present in the restored root.

## 6. Native restored-data acceptance - 48/48

`backup-restore-recovery.mjs` on the changed-source binary against an isolated restored root and a
localhost deterministic provider:

* boot on the restored root (`data_root_status.root` = the disposable root, isolated=true), schema
  44, integrity ok, 0 FK violations;
* 2 projects, 6 notebooks, 124 documents, all register counts; project record read; a restored
  document read (144,182 chars) and rendered in the real Sources panel;
* retrieval returns retained evidence and reports **legacy keyword** search, never semantic;
  the result links to the restored document;
* Atlas executes `search_knowledge_base` against the restored data and returns the evidence block
  labelled "keyword search";
* cloud consent: one prompt naming provider/model/endpoint/project, **zero dispatch before
  approval**, approval dispatches; denial dispatches nothing and no provider content is captured;
* explicit Local: no consent prompt, zero cloud dispatch;
* restart: integrity ok, restored counts unchanged, conversation durable, **no inherited consent**
  (a new turn prompts again);
* post-run: 0 FK violations, no duplicate documents, counts held;
* production DB hash and both production roots byte-identical; only `llamacpp` and
  `openai-compatible` rows appeared during the run - **no external provider request**.

Pre-launch neutralisation of the disposable copy: 4 Telegram credentials removed, provider keys
emptied, `ai_provider=ollama`, autonomy permissions forced off, scheduled backup off; the in-memory
provider override also suppresses Telegram and backups.

**Supplementary installed-binary smoke - 11/11.** The INSTALLED approved executable
(`9DA1D3F3...DF1814`, 3.79.39-rc.1) was booted on a disposable restored root with the same
fail-closed launcher and neutralisation: schema 44, integrity ok, 0 FK violations, 2 projects,
124 documents, 100 tasks, a project record read, a 32,685-character restored document read, and
retrieval returning 6 results for a restored token; production DB and both production roots
byte-identical. This proves the installed build can boot and read recovered data; it does not
contain the uncommitted corrections (the 48/48 run is the changed-source build).

## 7. Deletion vs restore semantics - 29/29

On a copy of a restored root, through the real Sources panel: an image source with an app-owned
managed copy was deleted. The document, asset, chunks, asset text, ingest jobs, captured chunk
embeddings, document embedding row, ref tree and managed directory were all gone; a sibling source
in the same notebook and a document in the other project stayed retrievable; the deleted source was
not served as evidence (another document legitimately shares the word); the deletion survived a
restart (123 -> 123 documents, 0 rows for the deleted id); retrieval stayed honest keyword mode.

Restoring the same backup into a fresh root afterwards **intentionally** brings the document back:
1 document row, 1 asset, 1 chunk, managed copy present, 124 documents, and **0** document/chunk/
question embeddings (`after-delete-restore.json`). This is restore retention, not permanent erasure
and not a worker resurrecting data.

## 8. Failure injection

Covered by focused Rust tests against a real on-disk/in-memory migrated database:

* missing backup file, truncated JSON, valid-but-wrong-shape JSON - each refused with its stage and
  nothing written;
* a second writer holding the write lock (`BEGIN IMMEDIATE` fails): error names the transaction
  stage, foreign keys restored, nothing written - and the pre-fix caller-side sequence is asserted
  to leave `foreign_keys=OFF` (the audit finding, non-vacuous);
* `restore()` error: ROLLBACK, foreign keys ON, no open transaction;
* constraint-rejected row: reported as `failed`, not counted as "already present";
* row missing its primary key: refused and reported;
* malformed table/row shape: reported, not treated as empty;
* orphan foreign-key row from a hand-edited backup: restored, counted, reported;
* missing/same-size-changed managed file: detected before any copy; the destination is not
  overwritten;
* manifest claiming the backup itself was incomplete: reported;
* path-escaping manifest entry: refused;
* restore into a caller-owned transaction: refused, caller transaction untouched;
* process killed mid-restore: SQLite rolls back on next open; a new process initialises foreign keys
  ON (the guarantee is connection-scoped and re-established at boot).

Not deterministically injected: a COMMIT failure after a successful restore loop. It uses the same
Drop guard; the test suite proves the guard on the BEGIN-failure and error paths.

## 9. Corrections confirmed by this increment

1. **Restore could leave `foreign_keys=OFF` on the shared connection.** Now one guarded transaction
   (OFF -> BEGIN -> restore -> COMMIT/ROLLBACK -> ON) with rollback-first Drop, read-back
   verification and an idle-connection requirement.
2. **`deepseek_api_key` missing from `credentialsNeedReentry`.** Added; a restored install now names
   the provider it actually uses.
3. **A keyword fallback was announced as semantic retrieval.** `matchType` on chunk hits, `matchType`
   on legacy hits, derived `usedSemanticSearch`/`source`/info. `ragService` now labels the model's
   `[Source: ...]` as `backend-keyword` for a keyword hit.
4. **A companion folder missing a managed file restored as clean success.** Completeness manifest
   (path/bytes/SHA-256/complete flag) written by export, verified against the SOURCE before copy.
5. **`INSERT OR IGNORE` could not distinguish a constraint rejection from an existing row.** Records
   are inserted only after their primary key is proven absent; constraint violations are failures.
6. **Ignored columns, unknown shapes and schema mismatches were not surfaced.** Now in the result,
   `partial` and the durable Settings panel.
7. **Scheduled backup ignored managed-file copy errors and pruned anyway.** Now uses the one writer,
   reports failure, records the error and skips pruning.
8. **Harnesses could reach real services.** Restored copies are neutralised before boot; the
   in-memory provider override suppresses Telegram/backups; provider rows and production roots are
   asserted after the run.

## 10. Independent (fresh-context) review and disposition

A separate read-only reviewer challenged WAL consistency, partial restore, FK restoration, manifest
completeness, source/file references, unrestorable indexes, schema mismatch, credential
preservation, egress, wrong-root targeting and rollback assumptions. Findings and disposition:

| Finding | Severity (reviewer) | Disposition |
|---|---|---|
| `INSERT OR IGNORE` masks constraint rejection as "already present" | BLOCKER | **Fixed**; test proves a rejected row is failed |
| Legacy v1.1 importer still swallows rows | HIGH | **Documented limitation**; current backups are format 2.0; not rewritten |
| `ignoredColumns` never surfaced | HIGH | **Fixed** |
| `ragService` still labels keyword hits `backend-semantic` in the model context | HIGH | **Fixed** + unit test |
| Scheduled backup ignores file errors and prunes | HIGH | **Fixed** |
| Harnesses did not neutralise provider keys; real cloud/Telegram possible | HIGH | **Fixed** in both harnesses |
| Drill root guard could be spelled around | HIGH | **Fixed** (normalised components) |
| Manifest built from the file tree, not verified before copy | MEDIUM | **Fixed** (verify source before copy, fail closed) |
| `collect()` not a snapshot across tables | MEDIUM | **Fixed** (read transaction) |
| Durable panel shows green for a partial restore | MEDIUM | **Fixed** |
| `schemaVersion` never compared | LOW | **Fixed** |
| No cross-check of DB references vs managed files; absolute `libraryPath` not rewritten | LOW | **Documented limitations** |
| Guard could roll back a caller's transaction if the pragma failed | LOW | **Fixed** (idle requirement, armed guard) |
| Malformed table/row shapes ignored | LOW | **Fixed** |
| Harness vacuity (global orphan count, managed-copy assertion) | LOW | **Addressed**: per-chunk ids, prefer a managed-copy source |
| `user_preferences` holds plaintext Telegram/API key | LOW | **Documented** (pre-existing storage; copies neutralised) |
| Exclusion reason claimed automatic re-indexing | LOW | **Fixed** |
| Drill did not assert `dangling == 0` | LOW | **Fixed** |

The review was performed with a fresh context but by the same builder: this is **not** independent
certification.

A second fresh-context pass over the corrections found and closed: a `complete:false` backup no
longer suppresses every verified file (present files restore, the gap is reported); an unreadable
or unparseable manifest now DISTRUSTS the companion instead of copying it unverified; the restore
TOAST now honours `partial` and names ignored columns/schema mismatch; a v2-marked file with a
broken `tables` value is corrupt (refused with its stage) instead of being dispatched to the
legacy importer as a clean empty success; `collect()` rolls back if its snapshot COMMIT fails; the
per-row existence check caches the primary key per table; the manifest count message reports
entries correctly; the dangling-reference wording no longer blames the backup for pre-existing
orphans; malformed-row counts are attributed to their table; and `mapBackendSemanticResult` now
labels an unknown `match_type` as keyword, never semantic. The remaining second-pass items are
documented limitations: the legacy v1.1 importer's coarse reporting, scheduled-backup retry
cadence after a file failure, and absolute app-owned paths on a cross-root restore.

## 11. Regression gates (exact counts)

* `npx tsc --noEmit`: **0 errors**.
* Changed-file ESLint (`Settings.tsx`, `toolExecutor.ts`, `ragService.ts`,
  `ragRetrievalHonesty.test.ts`): **0 errors**, 564 standing warnings.
* Rust `backup::tests` + `scheduled_backup::tests`: **40 passed, 0 failed, 1 ignored**.
* Rust `commands::knowledge`: **54 passed, 0 failed, 3 ignored**.
* **Full Rust suite:** `cargo test -- --skip export_bindings --test-threads=1` -> **781 passed,
  0 failed, 12 ignored, 66 filtered**.
* **Full renderer suite:** **9,225 passed, 1 failed, 25 skipped** across 563 files. The single
  failure is the tracked historical `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122`
  U+000C Markdown-integrity fixture; it was deliberately not rewritten to force a green suite.
* Focused recovery-adjacent batch (document deletion, indexer tombstone, vector-store deletion
  queue, KB-scoped retrieval, project lifecycle + authority, N-01 write authority, cloud consent
  + status + egress coverage, document-turn routing/write, RAG retrieval honesty, i18n discipline):
  **228 passed / 0 failed** across 18 files.
* `npm run version:check`: **Version consistency OK: 3.79.39-rc.1**.
* `npm run lint:ps1`: **19 scripts clean**.
* `npm run test:native-guard`: **16 passed / 0 failed**.

## 12. Remaining recovery limitations

* External original files are not in the backup; the encryption salt is machine-bound.
* No automatic vector rebuild and no reindex entry point; re-process a document to rebuild.
* Legacy v1.1 backups use the old importer with coarse reporting.
* Absolute app-owned paths inside restored metadata are not rewritten (bytes are copied; deletion
  retains a stale file fail-closed).
* `search_knowledge_base` returns the evidence block, not a synthesised prose answer (grounded and
  labelled, but a product improvement for a later increment).
* A copy that fails part-way through a verified set cannot roll back files already written; the DB
  is intact and the failure is reported.
* Test hygiene: the **first exploratory deletion-harness run** booted a restored copy before the
  Telegram neutralisation was added. That copy carried 4 Telegram credentials. No notification or
  action occurred and the production app was not running, but a Telegram poll cannot be excluded
  from surviving artifacts. Both harnesses now neutralise before launch; the final evidence above is
  from the neutralised runs.

## 13. Remaining release blockers

* The corrections are **uncommitted and unbundled**; the installed 3.79.39-rc.1 does not contain
  them. A review, commit, version bump and new installer are separate authorisations.
* `release-archive/v3.79.39-rc.1/PROVENANCE.json` is internally inconsistent (build block vs
  installer block, empty `acceptanceEvidence`); the next provenance record must be regenerated
  consistently.
* The tracked historical U+000C `RELEASE_GO_NO_GO.md` fixture keeps the full renderer suite at
  9,225/1; it was deliberately not rewritten.
* The legacy v1.1 importer still has coarse reporting, and there is no vector-rebuild/reindex
  entry point. Both are recorded recovery limitations, not regressions from this audit.

## 14. Verdict

`BACKUP/RESTORE RECOVERY ACCEPTED` for format-2.0 backups of the current data state, in isolation,
with the limitations and the legacy-importer gap recorded above. Not a release, not independent
certification, and the source corrections are uncommitted and unbundled.
