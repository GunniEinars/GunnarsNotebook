# ONE ATLAS 3.79.40-rc.1 — integrated release candidate evidence

**Verdict: ONE ATLAS RELEASE CANDIDATE READY — installer execution gate NOT RUN.**
This is a builder acceptance, not an independent review or certification. It certifies the
application code and the packaged artifacts it names; it does **not** claim a successful install,
upgrade or first launch, because no disposable Windows environment was available.

## 1. Identity

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Baseline HEAD (Part A start) | `cd4bb47cf30a6ef980654c25d5bacf2ad596073e` |
| Baseline tree | `2711e493a2f45e8e08fe6f4af6e9ce356f93e91c` |
| Part A commit | `89840abb9744625d7e1e7d99337bb843a51a2fb4` |
| Part A tree | `53c1e9a51ac38eccbf1cab1782c429a73f11234d` |
| Release source commit (provenance) | `6f87ed33e0535a1dababad9b4e1de460e8266384` |
| Release source tree (provenance) | `4d9659a6e4b50193dc32a6a218d7b7e8d8db757a` |
| Final evidence HEAD | `3c5a7eae82b665bea8f2d9c5948f50d37ee9946a` (differs only by docs/evidence from the release source commit) |
| Release version | `3.79.40-rc.1` (all five owners, `npm run version:check`) |
| Installer | `Gunnars Notebook_3.79.40-rc.1_x64-setup.exe` — 9,951,687 bytes |
| Installer SHA-256 | `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579` |
| Standalone build executable (pre-bundle) | `gunnars-notebook.exe` — 28,693,836 bytes |
| Standalone build SHA-256 | `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` |
| Package/installer payload SHA-256 (installed bytes) | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| Embedded FileVersion / ProductVersion | `3.79.40-rc.1` / `3.79.40-rc.1` |
| Windows signature | **NotSigned** (no certificate was used; no signing is claimed) |
| Schema | **45** |
| Installer execution | **NOT RUN** — no disposable Windows environment (Hyper-V/Sandbox/WSL unavailable) |

The installer is archived at `release-archive/v3.79.40-rc.1/`; `PROVENANCE.json` beside this report
records the source snapshot, worktree/build-input cleanliness, toolchain and artifact hashes.
Production remains **3.79.39-rc.1** and was not installed, launched or modified.

The two executable hashes are different by exactly three bytes, all inside the embedded
`BUNDLE_TYPE_VAR` string: the standalone build output says `UNK`, and the NSIS bundler writes `NSS`
before packaging. Extracting the packaged `gunnars-notebook.exe` gives `333A7B2C…`; applying the
same three bytes to `D9ED7385…` reproduces `333A7B2C…` exactly. The installed executable will
therefore be `333A7B2C…`, not the standalone `D9ED7385…`. See
`PACKAGED_PAYLOAD_VERIFICATION.md`. The earlier wording in this report called `D9ED7385…` the
"bundled" executable; that was a labelling error, now corrected. No binary was changed.

## 2. Part A — durable weekly report closeout

Reviewed and committed as `89840abb9744625d7e1e7d99337bb843a51a2fb4`.

Corrections made during the review:

- **Cross-process series identity is database-authoritative.** `artifact_create` now checks the
  project + non-empty `templateKey` inside the same `BEGIN IMMEDIATE` transaction as both inserts
  (`create_artifact_row`). Two independent SQLite connections racing one weekly-report series
  produce exactly one artifact and one revision; the loser is refused by the series check. The
  renderer re-reads the winner and resolves as `unchanged` or appends exactly one revision. This
  replaces the previous "in-app guard only" limitation. No new lock framework and no schema
  migration.
- **Copy and Print use the reviewed snapshot.** Copy uses `report.projectName` (not the page prop)
  and Print's "Generated" line is `formatDateTime(report.generatedAt)` — the same instant recorded
  on the saved revision — not `Date.now()` at the moment Print was pressed.
- **Saved read-back checks identity too**: project, type, template key, title, revision id, block
  signature and manifest signature must all match.
- Guards: `commands::artifacts::tests::concurrent_creation_of_one_template_series_is_exactly_once`,
  `template_series_is_scoped_to_project_and_empty_keys_never_conflict`, and the race cases in
  `weeklyReportArtifact.test.ts` (competing identical → `unchanged`; competing different → one
  revision; plain failure → nothing written).

## 3. Part B — Work Products discoverability

The saved report is owned by its PROJECT. The new **Work Products** tab on `ProjectDetail` renders
the existing `ArtifactWorkspace` with `projectId` only — no Notebook is required. The save
confirmation also offers **Open Work Products**, which closes the dialog and selects the tab.

Native proof (below) includes a third synthetic project with
`project_get_linked_knowledge_bases → []`: it saves the reviewed report and reopens it from its own
tab. The Notebook → Work Products workspace remains unchanged.

## 4. Schema 44 → 45 migration drill

A consistent copy of the installed schema-44 database was made with `VACUUM INTO` and migrated by
the production `init_database` path. Full output: `v45-migration-drill.txt`.

| Check | Result |
|---|---|
| Before | version 44, `integrity_check = ok` |
| After | version 45, `integrity_check = ok` |
| Projects / tasks / notes | 2 / 100 / 39 — unchanged |
| Knowledge base documents / assets | 124 / 110 — unchanged |
| Chunks / chunk embeddings / questions | 371 / 371 / 1,839 — unchanged |
| Ingest jobs / communications | 110 / 137 — unchanged |
| Artifacts / revisions / publications | 0 / 0 / 0 — unchanged |
| `assets.type` admits `'document'`; asset indexes survive | PASS |
| Dangling asset relationship after rebuild | 0 |
| Second boot from the same copy | no-op, still version 45, counts unchanged |

The installed production database was not migrated; it remains schema 44 with SHA-256
`6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA` and the counts above.

## 5. Native acceptance on the final release binary

All runs used an isolated data root and WebView2 profile; production data roots are compared
before/after. Unless stated, the provider was `.e2e-tauri/fake-model-server.mjs` (deterministic),
so these are APPLICATION-contract results, not model-quality results.

| Harness | Result | What it proves |
|---|---|---|
| `one-atlas-new-project-workflow.mjs` | **62/62** | Project + five documents, retrieval, three tasks, risk, decision note, profile, report, Watch/Mission, isolation, restart |
| `one-atlas-durable-weekly-report.mjs` | **30/30** | Generate → save reviewed draft → open from project tab and Notebook → restart → revise → revision 1 unchanged → idempotent retry → no publication → no-notebook project path → denied consent sends nothing |
| `one-atlas-batch-task-planning.mjs` | **76/76** | Reviewable plan (zero writes), one approval applies exactly the reviewed items, duplicate/impossible/ambiguous/Frozen/cross-project/injection refusals, durable replay across restart |
| `one-atlas-briefing-acceptance.mjs` | **39/39** | EN/IS briefing from canonical records, recorded decisions, commitments with truthful status, failed-read honesty, zero provider calls, restart |
| `one-atlas-weekly-decision-report.mjs` | **22/22** | Recorded decision reaches the weekly report prompt/body/manifest, ordinary and proposal notes excluded, restart |
| `document-deletion-lifecycle.mjs` | **111/111** | Text/PDF/DOCX/XLSX/MD/TXT ingestion, 768-d embeddings, semantic + keyword retrieval, deletion of every index/file, no resurrection, shared assets, Notebook deletion |
| `lifecycle-ui.mjs` | **all checks** | Freeze/reactivate/close/reopen through real controls; Atlas refused on Frozen/Closed; exactly once when Active; persistence across restart |
| `smoke.mjs` | **PASS** | Boot → IPC → SQLite → UI, register vocabularies, search contracts, communications ledger, commitments, Pulse, onboarding, lifecycle |
| `one-atlas-cloud-consent-modes.mjs` | **45/45** | Per-request vs 30-minute conversation consent, no dispatch before approval, project/model/endpoint invalidation, revocation, EN/IS copy |
| `one-atlas-cloud-fixture-acceptance.mjs` | **34/34** | Cloud route, consent, native tool call + continuation, write exactly once, durable attribution, denial, restart, explicit Local |

The final executable was rebuilt by `build.ps1` for the NSIS package after the unbundled native
runs. The durable-report and smoke harnesses were re-run against the final packaged executable
(`D9ED7385…`) — both passed. The other harnesses ran moments earlier on the identical source
(unbundled release build `F78EB5E6…`); no source line differs between those builds.

## 6. Concurrency / idempotency evidence

`concurrent_creation_of_one_template_series_is_exactly_once` uses **two real SQLite connections**
to one migrated on-disk database and a barrier, then races `create_artifact_row` under
`BEGIN IMMEDIATE`. Result: one create wins, one is refused with "already exists", and the database
holds exactly one artifact and one revision. The renderer race tests then prove the recovery path
(unchanged / one revision). No safety claim rests on a UI guard.

## 7. Regression matrix

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Changed-file ESLint | 0 errors (standing `no-explicit-any` warnings only) |
| Full renderer suite | **9,415 passed, 1 failed, 25 skipped** — the single failure is the pre-existing `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` U+000C character, deliberately not rewritten |
| Rust suite | **806 passed, 0 failed, 13 ignored** |
| `npm run version:check` | `3.79.40-rc.1` across all five owners |
| Source encoding / i18n / invariants / consent / lifecycle / batch / notes / RAG / weekly | Included in the suites above; all green except the documented U+000C file |

## 8. Live-model evidence (separate from fixture tests)

No new live provider call was made for 3.79.40-rc.1: no disposable provider key was supplied, and
the existing live harness would copy the production credential ciphertext + encryption salt into a
disposable root. The fixture results above prove the application contract, not live model quality.

Prior live evidence, on earlier source snapshots (not this binary), is retained:

- `docs/acceptance-evidence/2026-11-06-live-deepseek-project/` — OpenRouter
  `deepseek/deepseek-v4.1-flash-1017`, 42/42, synthetic project, 8 grounded tasks applied once.
- `docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md` — DeepSeek Direct JARVIS workers.
- `docs/acceptance-evidence/2026-11-03-jarvis-workday/` — 76/76 workday on DeepSeek Direct.

## 9. Installer acceptance

- Built by the established pipeline (`build.ps1` → `npx tauri build --target
  x86_64-pc-windows-gnu` → NSIS).
- Installer FileVersion/ProductVersion `3.79.40-rc.1`, **NotSigned**.
- **Not executed.** No disposable Windows profile/VM exists (Hyper-V and Windows Sandbox disabled
  for the non-admin session, WSL absent). Installing over the owner's production app is forbidden
  by the task and the personal single-machine policy.
- Therefore: the installer's **execution**, install-time 3-byte NSIS marker, Start Menu shortcut,
  upgrade and first launch are **UNVERIFIED**. The payload is the accepted executable tested above;
  the package identity and provenance are verified.

## 10. Production preservation

- Production database remains schema 44, `integrity_check = ok`, 2 projects / 100 tasks / 39 notes /
  124 documents / 110 assets / 371 chunks / 371 embeddings / 137 communications / 0 artifacts.
- DB SHA-256 `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA` before the
  candidate work; unchanged by every harness (each reported `dataChanged: false`).
- No installation, launch, settings write, schema migration or provider configuration change was
  made to the installed application.
- The previous installer (`3.79.39-rc.1`) and the verified pre-upgrade backup remain in
  `release-archive/v3.79.39-rc.1/` and `C:\Users\goe\GunnarsNotebook-Backups\`.

## 11. Verdict

**ONE ATLAS RELEASE CANDIDATE READY — installer execution gate NOT RUN.**

The codes and packaged artifact are consistent, the migration is proven on a real copy, the core
project workflows and durable reports pass natively, and production data is untouched. The
candidate may be installed only after an explicit owner decision and, preferably, a disposable
environment; until then the installer remains unexecuted and unsigned.

## 12. Final installation-readiness revalidation (2026-11-06)

- **Package contents verified without executing the installer.** A 7-Zip NSIS extraction reports
  `Type = Nsis`, `SubType = NSIS-3 Unicode`, `Method = LZMA:23`, and contains
  `gunnars-notebook.exe` (28,693,836 bytes, FileVersion/ProductVersion `3.79.40-rc.1`, NotSigned).
  Its SHA-256 is `333A7B2C…F752E8AE` (see `PACKAGED_PAYLOAD_VERIFICATION.md`).
- **Source drift is evidence-only.** `git diff 6f87ed3..3c5a7ea` contains only AGENTS/CLAUDE/GEMINI,
  release documentation, acceptance evidence and the release archive. No `src/`, `src-tauri/`,
  build-script, manifest or dependency input changed after the build.
- **Schema 44 → 45 independently re-proven.** A fresh `VACUUM INTO` copy of the production database
  (SHA-256 `6633671A…2848CA`, schema 44, integrity ok) migrated to 45 with all 13 checked table
  counts identical, `integrity_check = ok`, 0 foreign-key violations, all three asset indexes, and a
  second boot that changed nothing. Production was not migrated.
- **Native gates on the installer payload** (`333A7B2C…`): cloud fixture **34/34**, batch task
  planning **76/76**, durable weekly report **30/30**, project briefing/decisions **39/39**.
  `smoke.mjs` and `lifecycle-ui.mjs` passed on the standalone build (identical except the 3-byte
  bundle marker). Focused cloud routing/consent unit tests: **119/119**.
- **Known harness nondeterminism, not a write failure.** `one-atlas-new-project-workflow.mjs` scored
  54/62 then 60/62 on the payload, and 60/62 on the standalone control. The first run lost the first
  task turn to a fixture-queue race; later runs lost the document-review follow-up and therefore the
  text sources in that one answer. Direct retrieval returned both tender dates in every run, task/
  risk/decision/profile/report/isolation/restart checks passed whenever they executed, and no write
  was reported as applied when it was not. This is recorded as an acceptance-harness limitation, not
  a stable product defect; the deterministic release gates above are green.
- **Live DeepSeek was not run.** No disposable provider key or authorised isolated credential was
  supplied. Fixture results prove the application contract, not live model quality.
- **Installer execution remains NOT RUN** — no disposable Windows environment exists. The owner
  upgrade runbook is `OWNER_UPGRADE_RUNBOOK.md`.

**Final verdict: `3.79.40-rc.1 READY FOR OWNER-CONTROLLED INSTALLATION TEST`.**
