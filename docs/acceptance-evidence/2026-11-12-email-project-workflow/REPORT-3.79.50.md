# ONE ATLAS — real email-to-project workflow (3.79.50-rc.1)

**Date:** 2026-11-12
**Status:** builder acceptance on an isolated copy of the real G9 data, with the real configured
DeepSeek Direct route and the real Outlook mailbox (read-only). **No installer was executed; no
production data, settings or application was modified.**
**Verdicts:** `REAL EMAIL RETRIEVAL PASSED` · `EMAIL-TO-PROJECT RECONCILIATION PASSED` ·
`SAFE PROJECT UPDATES PASSED` · `COMPLETE FIRST-TURN OWNER WORKFLOW PASSED`

Evidence: [`real-email-project-workflow.json`](real-email-project-workflow.json) and
[`final-first-turn-answer-3.79.50-rc.1.md`](final-first-turn-answer-3.79.50-rc.1.md).
The JSON is the authoritative record (checks, tool calls, provider rows, before/after counts and
the exact answers).

## The failure that was reproduced

The installed 3.79.49-rc.1 conversation of 2026-11-12 was read directly from
`ai_conversations` (read-only copy) and replayed. The owner's two requests were:

> 09:03 — „Ok nú vil ég að þú skoðir emailin mín 3 vikur aftur í tímann og takir saman allar
> upplýsingar um G9 - Ölgerðina og sameinir því sem þú varst að rifja upp um verkenið. Uppfærir
> svo verkefnið eftir bestu getu með öllum nýjum upplýsingum…"

> 09:07 — the same request, sent again.

The recorded turn showed:

- `fetch_inbox` and `review_communications` were refused **before their handlers ran** with
  `PROJECT_NOT_AUTHORIZED` — both were classified as PORTFOLIO reads, so a one-project cloud grant
  could not use them.
- `search_communications({ projectId, sinceDate })` produced **no provider pass at all**: the
  project id was not a search criterion, so it answered from the existing ledger only.
- The answer then became a raw execution trace and receipts (the 09:07 stored content was a tool
  dump). The `read_communication` bodies were appended because `wasApplied()` treated their
  "Read-only. Nothing was changed." sentence as a refusal.
- 57 communications had been ingested by an earlier search with `project_id = NULL`; an exact
  project filter could not see them.

**Neither failed turn wrote anything.** The production window 08:57–09:12 contained 0 rows in
`ai_operations_log`, `agent_action_log`, `atlas_activity` or `communications`; 0 changed rows in
tasks, notes, RFIs, change orders, risks, meeting minutes or projects. The 57 historical rows were
left in place.

## What changed

| Area | Change |
|---|---|
| Project identity | `projectCodeToken()` — a project's own leading code (`G9` from `G9 - Ölgerðin`) is a whole-word, name-strength identifier. `G9` does not match `G9b`. This is the deterministic improvement the Jev corpus predicted; `ref-05` was reclassified as `ctrl-07`. |
| `fetch_inbox` | Project scope. The provider read is local; messages are filtered by the canonical project matcher before anything is returned or stored. A strong match is filed with evidence; a token-only match stays `unresolved`. Unrelated mail is counted and withheld. |
| `review_communications` | Project scope (`projectId`, `windowDays`). Only that project's queue is associated and analysed; the cloud analysis batch is bound to that project. The result reports read coverage, exact pending proposals and bounded key findings with `[id:…]`. |
| `search_communications` | A resolved project now produces provider passes from its number, code and name words; the ledger is also searched for existing unresolved matches. Project-scoped results are filtered locally — another project's row is never included. |
| `list_communications` | An exact-project row set is supplemented with existing unassigned messages that name the project, labelled “association pending”; nothing is assigned automatically. |
| Tool scope | `fetch_inbox` and `review_communications` moved from PORTFOLIO to PROJECT reads. They accept `projectId`; the executor binds the grant. |
| Visible answer | Successful reads are no longer appended to the owner-facing body. A single read no longer renders the literal `undefined`. The follow-up budget is 4,096 tokens; a final answer step runs with the tool-free Atlas identity. A short/empty answer is completed from the review's own key findings and proposal block. |
| Rust | `communication_pending_analysis` accepts an optional `project_id` so a scoped review sees its own queue (not another project's backlog filling the page). |

## Acceptance (24/24 on the built 3.79.50-rc.1 binary)

Environment: disposable VACUUM copy of the production database, the 57 communications preserved,
conversations/telemetry cleared, outbound Telegram credentials neutralised, the real configured
DeepSeek Direct route (`deepseek-flash`), and the real Outlook mailbox read-only. The exact 08:57
context turn, 09:03 first email request and 09:07 retry were replayed.

Key evidence:

- **Mailbox read succeeded:** 93–94 messages checked, 36–37 new on the communications record;
  `review_communications` was not blocked.
- **Project isolation:** no unrelated-project marker in the mailbox tool output or the answer; no
  communication created for another project; no historical row reclassified onto another project.
- **Answer:** the final 09:03 run is **4,869 characters**. The model attempted three unauthorised
  `create_rfi` calls (the ONE executor refused each), produced no prose, and the application
  appended its own review floor: name `G9 - Ölgerðin`, coverage (24 of 47 analysed, 24 queued),
  **KEY FINDINGS** with `[id:…]` citations (Krones, smoke extraction, Securitas, meetings), and the
  exact two pending proposals with evidence. An earlier run of the same binary produced a
  **6,205-character model synthesis** with the same facts. The acceptance does not depend on model
  prose: the app-authored review floor is deterministic and sourced, and the model can never claim
  an unapplied write.
- **09:07 retry:** 3,835 characters. The model again attempted broad project writes, which the ONE
  executor refused; the answer is the app-authored review with key findings and the two pending
  proposals rather than a false success.
- **No duplicate/accidental writes:** 0 applied writes in both turns; every other project's
  register counts unchanged.
- **The 57 historical communications still exist** (IDs checked), and the production database hash
  is byte-identical before and after.
- Provider route: every request `deepseek`/`deepseek-flash`; no OpenRouter/Gemini/unknown host.

## Before / after (isolated copy)

| Table | Before | After | Meaning |
|---|---:|---:|---|
| tasks | 100 | 100 | no task written |
| notes | 39 | 39 | no note written |
| rfis | 36 | 36 | no RFI written |
| change_orders | 12 | 12 | unchanged |
| project_risks | 15 | 15 | unchanged |
| meeting_minutes | 8 | 8 | unchanged |
| knowledge_base_documents | 159 | 159 | unchanged |
| communications | 194 | 233 | 39 new local ledger rows (2 filed on G9, 37 remain unassigned) |
| atlas_action_proposals | 0 | 46 | 46 proposals raised (2 pending after supersede; none applied) |

The 39 new communications are the review's local mailbox window: they are **not** project-row
writes, and the 37 unassigned rows are not sent to cloud unless a later project-scoped read finds
them by evidence. The 57 historical rows are all still present (`missingHistorical: []`) and none
was moved to another project (`reclassifiedHistorical: []`). No other project's register count
changed. Production database hash unchanged.

## What is NOT claimed

- **This is not full coverage of the three-week mailbox.** The read is paged and the review
  analysed 24 of 47 project messages; 24 remained queued. The answer says so. A later review
  continues from the stored cursor.
- **The 09:07 retry did not produce a model-authored synthesis.** The model attempted
  `update_project`, `update_project_profile`, `create_task`/`create_note` without authority; the
  ONE executor refused them, and the visible answer is the review's app-authored key findings and
  pending proposals. That is useful and honest, but model quality is variable.
- The pending project updates are **not applied**. They are approved in the Project Intelligence
  panel; the chat tool `apply_workflow_proposals` applies only a task proposal set from
  `propose_canonical_records`, not communications proposals.
- **Not live-tested:** OpenRouter's `deepseek/deepseek-v4.1-flash-1017` snapshot, Gemini Direct,
  explicit Local, Telegram, or install/upgrade.

## Data safety

The failed 3.79.49 turns wrote nothing (see above). The acceptance ran against a copy; the
production database was byte-identical (`4fc0638f…c2e8f`) before and after. The copy's historical
57 rows were preserved by ID; the review may associate a related row with evidence, and this run
did not move any row to another project.

## Gates

- `npx tsc --noEmit` — **0 errors**.
- Full renderer unit suite — **9,832 passed / 25 skipped / 0 failed** (603 files passed, 17 skipped).
- Focused suites: `emailProjectWorkflow` 5/5, `assistantProgressiveSearch` (project is a criterion),
  `communicationSearch` (project-only walk), `readToolPresentation` (read receipt + source ordering),
  `projectOverviewController` 36/36, `claimCheck` 124/124, `communicationIntelligence.e2e` 30/30.
- Rust `commands::communications::tests` — **9 passed / 0 failed**, including
  `the_analysis_queue_can_be_scoped_to_one_project`.
- `node scripts/version-consistency.cjs` — **OK: 3.79.50-rc.1**.
- `git diff --check` — clean.
- Native acceptance on the built binary — **24/24**.

## Built artifact (not installed, not pushed)

- Version identity: **3.79.50-rc.1** in `package.json`, `package-lock.json`, `Cargo.toml`,
  `Cargo.lock` and `tauri.conf.json` (`node scripts/version-consistency.cjs` OK).
- `gunnars-notebook.exe` — 29,129,353 bytes, SHA-256
  `7D4CE562E027161D58DCAE94780E959ADF297474ABBA3FED6A9DE38518EE0FE3`,
  FileVersion/ProductVersion `3.79.50-rc.1`.
- `Gunnars Notebook_3.79.50-rc.1_x64-setup.exe` — 44,462,462 bytes, SHA-256
  `E57A20674E6EE97F540B5012258F359B72465802339CA604216D310E1830CA9A`,
  unsigned. **Installer execution NOT RUN.**
- Production remains the installed 3.79.49-rc.1; no installation, launch, production write, push
  or tag was performed.
