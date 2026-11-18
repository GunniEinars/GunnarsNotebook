# ONE ATLAS 3.79.41-rc.1 — authorized production upgrade acceptance

**Date:** 2026-11-08
**Scope:** install and accept `3.79.41-rc.1` over the installed `3.79.40-rc.1` on the
existing Windows user profile, using the verified pre-upgrade backup.
**Verdict:** `ONE ATLAS 3.79.41-rc.1 INSTALLED — ACCEPTED`

---

## 1. Owner authorization

The owner explicitly authorized this upgrade: installing the verified
`3.79.41-rc.1` NSIS release candidate, using the verified pre-upgrade backup,
read-only production verification, opening/restarting the installed application,
isolated synthetic acceptance on the installed executable, provider-routing
verification without exposing credentials, and rollback if required. No
unrelated development, credential rotation, destructive cleanup, Windows policy
change or unrelated project change was performed.

## 2. Pre-upgrade installed version / hash

| Item | Value |
|---|---|
| Version | `3.79.40-rc.1` (FileVersion and ProductVersion) |
| Executable | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| Bytes | `28,693,836` |
| SHA-256 | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| SQLite schema | `45` |
| Integrity / FK violations | `ok` / `0` |
| Live database | `57,794,560` bytes, SHA-256 `47AE683C9F7891928C5C75B6B7065E8FF01866D2BDB3A17791CECE3778A859AD` |
| Encryption salt SHA-256 | `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA` (continuity only; never printed) |

The installed executable hash matched the recorded baseline exactly.

## 3. Candidate installer / hash

| Item | Value |
|---|---|
| Installer | `release-archive\v3.79.41-rc.1\Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` |
| Bytes | `9,960,021` |
| SHA-256 | `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA` |
| Authenticode | `NotSigned` (as documented; no signing claimed) |
| Mode | NSIS `currentUser`, `asInvoker`, no elevation, WebView2 `downloadBootstrapper` |
| Build commit / final evidence HEAD | `3a1ff496fd7ca467de484123ee14833c23ba35ad` / `5ccec667af24d24d2a13bc7e62ba154d926c0606` |

The archived installer re-hashed to the expected value before installation.

## 4. Fresh backup and its verification

Backup root: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.41-rc.1-20261108-032259`

Re-verified before installing:

- Snapshot `database\gunnars.db`: `57,344,000` bytes, SHA-256
  `19AFA43E8C8B0B7427218E5848BEEEFC9A14C4D6DC21A967664DEB48C01E0F3A`, schema 45,
  integrity `ok`, 0 FK violations, 81 tables.
- Backed-up 3.79.40 executable: `28,693,836` bytes, SHA-256
  `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` (matches the installed baseline).
- Both preserved installers (3.79.40 and 3.79.39) present with their recorded hashes.
- DPAPI salt backup present (`salt-dpapi`, CurrentUser + LocalMachine blobs).
- `SHA256SUMS-BACKUP.txt` present; the snapshot, installed executable, live database copy,
  both installers, DPAPI blobs, state files and tools were spot-checked against it.
- Free disk space: ~450 GiB. No ONE ATLAS process running.
- Production data had **not** changed since the snapshot: the live database still hashed to
  the recorded `47AE683C…59AD` and every business count matched at recheck. No new backup
  was therefore required.

Runbook, `POST_INSTALL_ACCEPTANCE.md` and `ROLLBACK-PROCEDURE.md` were read before starting.

## 5. Installer execution

- Invocation (silent, current-user; the previously accepted non-elevated invocation):

  ```powershell
  Start-Process -FilePath "<archived installer>" -ArgumentList "/S" -Wait -PassThru
  ```

- Start: `2026-11-08T07:45:20.611Z`
- End: `2026-11-08T07:45:43.812Z` (23.2 s)
- Exit code: `0`
- No UAC/elevation prompt; no Windows security or virtualization change; the existing
  application was not uninstalled first; no application data was removed or reset.
- Silent NSIS produced no stdout/stderr. `POST_INSTALL_ACCEPTANCE.md` was then executed in order.

## 6. Installed executable identity

| Item | Value |
|---|---|
| Path | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| FileVersion / ProductVersion | `3.79.41-rc.1` / `3.79.41-rc.1` |
| Bytes | `28,719,063` |
| SHA-256 | `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |
| `uninstall.exe` | present (189,193 bytes) |
| `WebView2Loader.dll` | present (160,320 bytes) |
| Start Menu shortcut | present, targets the installed executable |
| Desktop shortcut | present |
| HKCU uninstall entry | `Gunnars Notebook` / `3.79.41-rc.1` |

The old 3.79.40 executable is no longer the active installed executable; it is preserved
only in the backup.

## 7. Actual vs derived packaged-payload identity

The derived packaged payload was `92F144EC…7B186`. The **actually installed** executable
hashes to exactly that value, so the release evidence is upgraded:

**`PACKAGED PAYLOAD IDENTITY — ACTUALLY VERIFIED`**

(The standalone build remains `A1CC7B53…0562`; the 3-byte Tauri `BUNDLE_TYPE_VAR_UNK → NSS`
marker transformation is now confirmed by the installed artifact, not only derived.)

## 8. Database schema / integrity / FK — before and after

| Check | Before | After first run | After restart | Final |
|---|---|---|---|---|
| `PRAGMA user_version` | 45 | 45 | 45 | 45 |
| `PRAGMA schema_version` | 297 | 297 | 297 | 297 (no DDL) |
| `integrity_check` | ok | ok | ok | ok |
| `foreign_key_check` | 0 | 0 | 0 | 0 |
| Tables | 81 | 81 | 81 | 81 |
| `assets` admits `document` | true | true | true | true |
| Assets indexes | 3 | 3 | 3 | 3 |

No schema migration occurred. `compare_state.py` reported **PASS** after the first run and
after the restart; its final report is `compare-final.json` in this directory.

## 9. Business-count comparison

Every business table count is identical to `state-before.json` (projects 2, tasks 100, notes 39,
events 11, RFIs 36, change orders 12, risks 15, transmittals 4, coordination milestones 14,
email intel 19, meeting minutes 8, meeting intelligence 1, contacts 21, Notebooks 6, Notebook
documents 124, assets 110, chunks 371, chunk embeddings 371, chunk questions 1839, ingest jobs
110, artifacts 0, artifact revisions 0, artifact publications 0, communications 137, scheduled
intents 0, entity links 5, action proposals 17, conversations 14, action log 578).

Logical row-content comparison (snapshot vs live, all columns hashed per table):

- Identical for every compared business table, including `chunks`, `chunk_embeddings`,
  `project_knowledge_bases`, `knowledge_base_documents`, `assets`, registers and settings.
- Project IDs, task IDs, document IDs and project↔Notebook link IDs are identical as sets.
- Only `ai_conversations` content changed: the single row `default-main-chat` (same row, same
  count 14) gained the authorized synthetic read-only test turn and the app's provider health
  probe messages. No register row was added, edited or deleted.

Non-business deltas: `ai_model_performance` 4339 → 4348 and `ai_telemetry` 219 → 220 (provider
health probes and the manual model test). `compare_state.py` reports these and does not treat
them as failures.

## 10. Settings and encrypted-credential continuity

Unchanged before and after, and surviving restart:

- `ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`
- `gemini_model=gemini-3.1-flash-lite`, `open_router_model=google/gemini-3.1-flash-lite`
- `foreground_model=qwen3.5:4b`, `language=auto`, `theme=dark`
- Encrypted credentials present: OpenRouter, Gemini, DeepSeek (presence only; values never
  read, printed, hashed individually, exported or logged).
- Encryption salt SHA-256 unchanged: `8374AD5E…6DBA`.

Credential usability is proven positively: the installed app decrypted and used the configured
DeepSeek key for real provider turns (below). No credential was rotated.

## 11. Installed application UI / IPC acceptance (read-only, production data)

Launched the installed application twice through the owner's established launcher (a
localhost-only WebView2 control port; no Windows change), and inspected the real UI:

- **Startup/Dashboard:** renders, greeting + date 08.11.2026, 1 active / 21 open / 8 in progress
  tasks, 6 overdue, health 85, 2 pending update proposals, parked-row notice (101 rows set aside),
  Atlas panel reports `SKÝJA-AI VIRKT · DEEPSEEK DIRECT`.
- **Projects:** 2 total (1 active, 1 frozen, 0 closed/unknown); `G9 - Ölgerðin` (#98007013) and
  the frozen `Menningarhús í Skagafirði`.
- **Project Detail (`G9 - Ölgerðin`):** all 19 tabs render; header counts 34 tasks / 8 in
  progress / 13 done / 6 milestones; profile, contract type and phase intact.
- **Tasks:** real register rows with owners, dates, statuses and priorities.
- **Project Knowledge:** 5 linked Notebooks with 7 / 37 / 5 / 26 / 12 documents, plus the
  available Notebook list.
- **Notebook:** sources render (37 field photos listed with sizes); collection selector intact.
- **Registers:** Risks shows the live critical risk (score 25, owner); Meetings shows the 7
  fundargerðir; Cost Estimate view renders its empty production state.
- **Work Products:** renders the correct empty state ("Engar vinnslur í þessu verkefni ennþá");
  production has 0 artifacts, and no synthetic artifact was inserted.
- **Settings:** DeepSeek Direct / `deepseek-flash` / DeepSeek-V4.1-Flash selected, live pricing and
  1,048,576-token context shown; encrypted key field present (masked).
- IPC verified through the app bridge: `project_list` returns the same two project IDs;
  `project:get`/register reads return live rows.
- No unexpected application error was observed; the app remained responsive.

## 12. Synthetic structured-planning acceptance (installed executable)

All harnesses used the **installed** executable (`GNN_APP_EXE`), a disposable data root,
and the deterministic fixture provider (no production data, no real provider).

| Harness | Result | Coverage |
|---|---|---|
| `one-atlas-batch-task-planning.mjs` | **93/93 assertions, 0 failures** | project + document setup; semantic retrieval; first-turn structured plan with **zero writes**; one approval applies exactly the 8 reviewed tasks; owners/dates/priorities exact; dependency visible and persisted; replay creates nothing (before and after restart); ambiguous owner blocked; impossible date refused; Frozen project refused; cross-project substitution refused; native concurrent idempotency (exactly one row); explicit named batch in one turn; injected instruction refused whole; fresh-conversation source grounding names `requirements.md`; restart persistence; fixture-only provider isolation |
| `cost-estimate-notebook.mjs` | **33/33 passed** | cost estimate → project-scoped Notebook; one document per save; versioned name; content/provenance preserved; no cross-project write; invalid target refused; UI Project Knowledge counts; restart; delete drops canonical count |
| `one-atlas-new-project-workflow.mjs` | **61/62 assertions** (one known pre-existing fixture failure) | creation of a project through Atlas; 5 synthetic documents (PDF/MD/DOCX/TXT/XLSX) ingested; both tender dates retrieved; three tasks created exactly once with explicit assignees and due dates; risk; decision note; project profile; real status report file + searchable; refused write not claimed as done; cross-project isolation; Watch/Mission saved with proactive monitoring OFF; restart recovery; **local route exercised in isolation (2 local requests, 0 cloud dispatch, no consent prompt)** |
| `one-atlas-owner-provenance-live.mjs` | **36/36 checks, 0 failures** | real configured DeepSeek Direct route in an isolated fixture: explicit owners classified `explicit` and persisted verbatim; pasted/model owners `suggested`; missing owners `unassigned`; ambiguous owner blocked; duplicate identical contact records not falsely ambiguous; one approval applies exactly the reviewed items; repeated approval idempotent; production data and profile untouched |

Known pre-existing failure, reported honestly: `document-review-answer-has-both-tender-dates`
in the new-project fixture. Retrieval returned the text containing both dates, but the fixture
model's final answer did not surface them. This is the same single fixture assertion recorded
for the 3.79.41-rc.1 candidate (61/62) and is a fixture/model-output limitation, not an upgrade
regression.

## 13. Owner / dependency / idempotency findings

- Explicit owners requested in the user's instruction are classified `explicit`, reviewed, and
  persisted verbatim (live DeepSeek case 1 and the new-project tasks).
- Model-proposed owners are `suggested`; missing owners are `unassigned`; an ambiguous name is
  blocked with the candidate list rather than guessed; duplicate identical contact records are
  not treated as ambiguity.
- The reviewed dependency is bound to the reviewed item and persisted; apply replays create
  nothing; concurrent native replays create exactly one row.
- Plans create zero rows before approval; approval is the single write authority.

## 14. Project Knowledge and Notebook findings

Production Notebook links and document counts render unchanged after the upgrade and after a
restart. Synthetic ingestion in the installed app extracts PDF/Markdown/DOCX/TXT/XLSX text,
retrieves evidence with the app's own labels, names the owning document in the answer, and
creates a searchable status-report document. Cost-estimate saves create/extend a project-scoped
"Cost Estimates" Notebook and appear in Project Knowledge.

## 15. Cloud / local routing findings

- **Cloud (configured route):** `openrouter` / `deepseek` / `deepseek-flash`, endpoint
  `https://api.deepseek.com`, reported by the app as `DEEPSEEK DIRECT`.
- One authorized synthetic read-only turn (`Svaraðu aðeins orðinu PONG…`) raised the normal
  cloud-consent bar naming **DeepSeek · deepseek-flash** (and the configured fallbacks), was
  approved for that one request, and answered `PONG` in ~11 s. The answer and a durable
  attribution survive the restart.
- The explicit **Test Model** action then reported
  `✓ Tenging í lagi — verkfæraköll staðfest` (connection OK, tool calling verified).
  The mount-time automatic plain probe had once shown "no response" (empty provider reply);
  the explicit test succeeded, and live turns succeeded. This is provider behaviour on a
  trivial probe prompt, not a routing or migration failure; it is the documented DeepSeek
  Direct empty-response limitation.
- **Live owner-provenance acceptance:** 10 real DeepSeek requests on
  `deepseek-flash`, 150,393 tokens, ~`$0.01476`; every consent named
  `deepseek/deepseek-flash`; 0 failures; production data/profile untouched.
- **Local:** the configured local text model is `qwen3.5:4b` (llama.cpp). `llama-server`
  was **not running**, so a live local-model turn was not performed; Ollama was reachable
  (vision/embeddings). The installed app's local routing contract was exercised in the
  isolated new-project harness (2 local requests, no cloud request, no consent prompt).
  Local unavailability is a runtime state, not a DeepSeek or upgrade failure.

## 16. Restart results

- Closed the production app cleanly (`CloseMainWindow`), confirmed the process exited and the
  WAL was checkpointed.
- Relaunched through the established launcher: version and SHA-256 unchanged; Dashboard
  identical; project IDs unchanged; Project Knowledge links and document counts unchanged;
  the synthetic conversation turn (`PONG`) and `DEEPSEEK DIRECT` attribution were still present.
- Re-ran the database state comparison after the restart: **PASS**, schema 45 / ok / 0 FK,
  business counts identical.

## 17. Production data preservation

`PRAGMA user_version` 45, `schema_version` 297 (no DDL), `integrity_check = ok`,
`foreign_key_check = 0`, 81 tables, `assets` still admits `document`. Business content is
logically identical to the pre-upgrade snapshot; IDs and Notebook relationships are preserved;
chunks and embeddings are intact; artifacts remain 0 (no insert/delete). The only changed rows
are the authorized synthetic conversation and provider telemetry/performance rows.

## 18. Git / stash preservation

- Branch `feat/atlas-b2-project-intelligence`, HEAD `5ccec667af24d24d2a13bc7e62ba154d926c0606`,
  tree `84250c10f319e5fe782361e825ba65dd907a7783` — unchanged.
- `stash@{0}` `gn3796-prior-session-diagnostics` and `stash@{1}` `Teleport auto-stash` — both present.
- No commit, reset, clean, push or tag; no source change.
- Working tree entry count 85 vs 83 at baseline: the difference is acceptance-evidence output
  (`2026-11-07-grounded-owner-live/owner-live-2026-11-08T07-59-45-724Z.json` is new; the
  cost-estimate/batch/new-project evidence JSONs were refreshed). Pre-existing dirty/untracked
  files, including the two `tmpProbe` test files, are untouched.

## 19. Remaining limitations

- The single new-project fixture assertion (`document-review-answer-has-both-tender-dates`)
  remains failing for the known fixture/model-output reason (61/62); the retrieval half passes.
- The harnesses prove the application contract with a deterministic fixture; the owner-provenance
  run and the one production chat turn are the live-model evidence. This is not a model-quality
  benchmark.
- A live local (`llama-server`) turn was not run because the local runtime was not running;
  local routing was proven only through the isolated fixture.
- The installed package is unsigned (`NotSigned`), as documented.
- No disposable Windows profile exists, so installation was performed on the authorized machine
  after the verified backup, not in a separate profile.

## 20. Rollback

**Not performed.** No critical failure occurred: the installed hash/version match, schema,
integrity, FK, business counts, settings, credentials, UI, structured planning, live routing and
restart all passed. The verified 3.79.40 backup and rollback procedure remain intact and
unmodified (snapshot hash `19AFA43E…0F3A` unchanged; salt unchanged).

---

## Final verdict

`ONE ATLAS 3.79.41-rc.1 INSTALLED — ACCEPTED`

The installed executable is the actual 3.79.41-rc.1 payload (hash verified), production
business data and settings are preserved, structured planning works on the installed
executable, live DeepSeek Direct routing works through the consent gate, and the application
survives a full restart.
