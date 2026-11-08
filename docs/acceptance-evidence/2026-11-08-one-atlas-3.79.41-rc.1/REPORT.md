# ONE ATLAS 3.79.41-rc.1 - integrated release-candidate preparation report

**Status:** builder acceptance. **Installed production remains `3.79.40-rc.1` (schema 45) and was
not installed, launched or modified.** No push, no tag, no installer execution.

This increment consolidates the already-accepted structured-planning work into one Windows release
candidate. It does **not** add a feature cycle and does **not** change application behaviour: the
only source change since the accepted closeout is the five-owner version bump.

---

## 1. Git baseline and accepted source inventory

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Accepted code closeout (HEAD at start) | `f9295bc58cadf0116da23abc291f3b994df0c3fa`, tree `084d394060a4f4d7b46a1657981356726365afa5` |
| Build HEAD (this increment) | `3a1ff496fd7ca467de484123ee14833c23ba35ad`, tree `063fe3f663ebf34a1356fc378f276b16b9a331fc` |
| Build HEAD delta vs closeout | 5 files, 6 lines: version strings only (`3.79.40-rc.1` -> `3.79.41-rc.1`) |
| Stashes | both intact: `stash@{0}` `1e58ed50...`, `stash@{1}` `393895b2...` |

Accepted implementation confirmed present and committed at the closeout:
`atlasRuntime/proposalIntake.ts`, `atlasRuntime/ownerProvenance.ts`,
`atlasRuntime/taskRequestedFields.ts`, `atlasRuntime/chatAuthority.ts`, `taskBatch.ts`,
`toolExecutor.ts`, `agentController.ts`, `ragService.ts`, `commands/entities.rs`, plus their tests
(`structuredPlanIntake`, `groundedOwnerResolution`, `structuredPlanProviderCompatibility`,
`taskBatchContinuityPersistence`, `freshConversationSourceGrounding`). `git status` shows no
modified source or build-input file; the only untracked files inside `src` were two throwaway
`tmpProbe` debug scripts, which were preserved (temporarily relocated out of `src` for the build and
provenance record, then restored).

Unrelated tracked documentation edits and untracked acceptance evidence were preserved, not
committed. The recorded dirty paths are documentation/evidence only; `buildInputsClean = true`.

## 2. Candidate identity and artifacts

| Item | Value |
|---|---|
| Candidate version | `3.79.41-rc.1` (package.json, package-lock.json x2, Cargo.toml, Cargo.lock, tauri.conf.json all agree; `npm run version:check` OK) |
| Standalone executable | 28,719,063 bytes, SHA-256 `A1CC7B539AE87F083D70B74FBC122A9914BD4901196B342581709E75BA120562` |
| NSIS installer | 9,960,021 bytes, SHA-256 `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA` |
| Derived packaged payload | 28,719,063 bytes, SHA-256 `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |
| FileVersion / ProductVersion | `3.79.41-rc.1` / `3.79.41-rc.1` |
| Signature | NotSigned (installer and executable) |
| Embedded icon | matches approved `src-tauri/icons/icon.ico` (0 mismatched pixels) |
| Schema | 45 |
| Install mode | NSIS currentUser, WebView2 `downloadBootstrapper` |

The packaged-payload hash is **derived**, not extracted: this machine has no 7-Zip/NSIS extractor.
The derivation is the deterministic Tauri 3-byte bundle marker (`BUNDLE_TYPE_VAR_UNK` -> `_NSS`) at
offset 20,492,741; exactly 3 bytes differ. See
`release-archive/v3.79.41-rc.1/PACKAGED_PAYLOAD_VERIFICATION.md`. The installer was **not executed**.

## 3. Test gates on the final source

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Focused structured-planning tests (8 files) | **154/154 passed** |
| Full renderer suite | **9,508 passed / 25 skipped / 1 failed** (known U+000C, below) |
| Rust suite (`--test-threads=1 --skip export_bindings`) | **833 passed / 0 failed / 13 ignored** |
| Source encoding guard (alone) | **4/4 passed** |
| `npm run lint:ps1` | **19 scripts clean** |
| `npm run lint` | **1 error** (known pre-existing test-only `prefer-const`), 5,355 warnings |

Reported separately, not fixed (pre-existing; not caused by this increment):

- **U+000C historical evidence (full-suite failure).** `markdownIntegrity.test.ts` flags a form-feed
  at `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`. This is the
  documented historical control-character file; it is evidence, not source, and was deliberately not
  rewritten.
- **ESLint `prefer-const`.** `src/renderer/tests/meetingExtractionRealModel.benchmark.test.ts:147`
  (`createTaskCalls`). Test-only and pre-existing; not changed to avoid altering an accepted
  benchmark fixture for a lint pass.
- **Load-sensitive encoding flake.** `sourceEncoding.test.ts` timed out at 30 s when run in a small
  7-file batch under transform contention; it passes 4/4 alone (1.2 s) and passed inside the full
  suite. Recorded as a contention flake, not a content failure.

## 4. Native integrated acceptance (built binary)

| Harness | Result | Coverage |
|---|---|---|
| `smoke.mjs` | **PASS** | boot -> IPC -> Rust -> SQLite -> DOM; registers; isolation; document library; both search contracts; communications ledger; Commitments; Deliverable Issuance; Project Pulse; onboarding; full lifecycle (freeze/reactivate/close/reopen, invalid-state refusal, injected unrecognised lifecycle fail-closed) |
| `one-atlas-batch-task-planning.mjs` | **93/93, 0 failures** | first-turn structured proposal; zero writes before approval; one approval creates the reviewed tasks; dependency persistence; explicit/suggested/ambiguous/unassigned owner provenance; ambiguous-owner refusal; duplicate approval idempotency; frozen/cross-project isolation; injected instruction refused; restart persistence; fresh-conversation source grounding |
| `one-atlas-new-project-workflow.mjs` | **61/62 (both runs)** | project create/reopen; 5-document ingestion; RAG retrieval returns both conflicting tender dates; risk + decision note + profile; status report file on disk and searchable; refused write; Watch/Mission saved (monitoring OFF); restart counts unchanged; isolation; explicit local. The single failure is `document-review-answer-has-both-tender-dates`: the turn is asserted against the raw retrieval answer, whose rendered chunk is truncated after the retrieval check passed. Documented pre-existing harness/rendering limitation; no write, isolation or restart assertion failed. |
| `one-atlas-durable-weekly-report.mjs` | **30/30** | weekly report as a versioned Work Product draft; revision append; idempotent re-save; no-notebook project; no publication fabricated; consent denial sends nothing; production data/profile byte-identical |
| `one-atlas-briefing-acceptance.mjs` | **39/39** | recorded decisions in briefing; fresh-conversation/restart deterministic status with zero provider requests; production unchanged |
| `one-atlas-cloud-fixture-acceptance.mjs` | **34/34** | cloud selection, consent bar, denial sends nothing, tool call/execution/continuation, explicit local makes no cloud request |
| `schema45-boot-drill` (new, temp) | **23/23** | see section 5 |

### 4a. Part B coverage matrix

| # | Integrated item | Evidence |
|---|---|---|
| 1 | Project creation and reopening | new-project workflow (create, restart-project-recovered, counts unchanged); schema drill `project_list` twice |
| 2 | Document ingestion and RAG | new-project workflow (5 sources; PDF/MD text; both tender dates retrieved; status report searchable); schema drill 124 documents / 371 embeddings preserved |
| 3 | First-turn structured proposal | batch planning 93/93 (plan before any write) |
| 4 | Zero writes before approval | batch planning (17 -> 17) |
| 5 | One approval creates reviewed tasks | batch planning; live owner run (one approval, exact rows) |
| 6 | Dependency persistence and read-back | batch planning; `taskBatchContinuityPersistence` 9/9; Rust `task_create_batch`/dependency validation in the Rust suite |
| 7 | Explicit vs missing owner | batch planning; `groundedOwnerResolution`; live owner run 37/37 (explicit / suggested / unassigned) |
| 8 | Ambiguous owner refusal | batch planning; live owner run 37/37 (ambiguous contact refused at apply) |
| 9 | Duplicate approval idempotency | batch planning (replay 0 rows); live run (9 -> 9) |
| 10 | Risk and decision-note persistence | new-project workflow (`risk-created-once`, `decision-note-created`); briefing 39/39 |
| 11 | Fresh-conversation document attribution | batch planning M (answer names the retrieved document; app supplies the name); live structured-planning 25/25. The earlier live project-manager turn did not name the source (model-quality miss, app supplied it) - recorded, not hidden. |
| 12 | Cost Estimate -> Notebook | focused `costEstimate` tests **72/72**; accepted live project-manager run recorded **PASS** (app-resolved estimate, linked cost Notebook document, amount/index preserved, survived restart); source unchanged since that run |
| 13 | Project Knowledge document counts | new-project workflow (`document-count` 5, status report searchable); schema drill 124 documents unchanged |
| 14 | Weekly report and Work Products | durable weekly report 30/30 (draft, revision 2, idempotent, no-notebook project); accepted live run PASS |
| 15 | Restart persistence | batch planning restart (8 assertions), new-project restart, briefing restart; schema drill two boots |
| 16 | Cloud consent denial | cloud fixture 34/34; durable weekly denied-consent 0 requests; full renderer consent suites |
| 17 | Frozen/Closed lifecycle refusal | smoke (freeze/close/reopen; injected unrecognised lifecycle fails closed); batch planning frozen + cross-project; lifecycle renderer suites |
| 18 | Cross-project isolation | batch planning (0 decoy rows); new-project workflow (`isolation-decoy-absent`); live project A/B untouched |

## 5. Migration and installation safety (schema 45)

A consistent `VACUUM INTO` copy of the production database was booted twice with the candidate,
isolated data root and WebView2 profile:

- copy is schema **45**, `integrity_check = ok`, 0 foreign-key violations;
- both boots: schema remains **45**, integrity ok, 0 FK violations, **all table counts identical**,
  settings identical, IPC `project_list` answers (2 projects);
- preserved: 124 `knowledge_base_documents`, 371 `chunk_embeddings`, 0 artifacts/revisions/
  publications (production currently has none);
- settings provider/model preserved (`openrouter` / `deepseek` / `deepseek-flash`);
- encrypted credentials present as ciphertext (non-zero lengths for `open_router_api_key`,
  `gemini_api_key`, `deepseek_api_key`);
- production database and encryption salt **byte-identical** afterwards (hashes unchanged). The
  salt was not copied; no key material moved.

**No schema-45 migration occurred.** Installer execution remains **NOT RUN** (no disposable Windows
environment). The candidate is installer-*built*, not installer-*executed*.

## 6. Model-facing changes since the last accepted live DeepSeek run

**None.** The accepted owner-provenance live run was performed at the same code commit
(`f9295bc`, binary `487AE3D7...`, DeepSeek Direct `deepseek-flash`, 37/37). This candidate's only
source delta is the version bump, which is not model-facing. Per the mission, no large live
benchmark was repeated. The earlier accepted live project-manager run (cost-estimate -> Notebook,
source-grounded answers) also predates this increment's version-only delta. Live OpenRouter/Gemini
were not required (their routes are unchanged by this candidate).

## 7. Production preservation

- Installed application `3.79.40-rc.1` untouched.
- Production database `gunnars.db` unchanged (SHA-256 `47AE683C...A859AD` before and after).
- Encryption salt unchanged (SHA-256 `8374AD5E...86DBA`).
- Both Git stashes intact.
- Unrelated dirty/untracked work preserved.
- No push, no tag.

## 8. Remaining blockers and owner decision

- **Installer execution is unproven** (no disposable Windows environment). Installation, file
  placement, upgrade-in-place and first launch must be checked by the owner, after a fresh verified
  pre-upgrade snapshot.
- **Packaged payload hash is derived, not extracted** (no 7-Zip). Exact derivation; see the
  packaged-payload document.
- Known pre-existing suite noise: U+000C evidence failure and one test-only lint error (sections 3).
- The candidate is unsigned.

**Recommendation:** ready for an owner-controlled installation test **only after** creating the
fresh pre-upgrade snapshot in `OWNER_UPGRADE_RUNBOOK.md`. Do not install without that snapshot.
