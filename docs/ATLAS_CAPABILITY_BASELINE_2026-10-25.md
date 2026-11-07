# Atlas capability baseline — 2026-10-25

**Status:** evidence-based inventory and proposed development order. **No implementation, build,
install, production write, cloud call or Git push was performed for this baseline.**
**Purpose:** establish what Atlas can actually do now, what the cloud and offline paths each
provide, where the material gaps are, and in what order the gaps should be addressed.

Read this together with the policy:
[`GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md).

---

## 0. Scope and baselines

Three states exist and must not be conflated:

| Baseline | Identity | Meaning |
|---|---|---|
| **Installed production** | v3.79.36, executable `49A48593…410F`, schema 42 | What the owner actually runs |
| **v3.79.37 release candidate** | source `dc0143121f13c27f918917e180a335a55e46c27a`; unbundled binary `AFFF29BE…B35E2`; installer archived | Built, native-accepted on isolated data, **not installed** |
| **Current source (HEAD)** | `0f01fe0` (documentation-only commits after the RC source) | What the next authorised build would compile |

The 2026-10-25 work added documentation and an installer archive only. The source code of the RC
and HEAD is the same; no code changed.

**Evidence classes used here:**

- **NATIVE VERIFIED** — exercised end to end on a built binary with isolated data and a real
  WebView2/SQLite/IPC path.
- **IMPLEMENTED** — the code path exists and is unit/source verified, but there is no current
  end-to-end native proof for the capability as a whole.
- **PARTIAL** — some sub-capabilities exist and work; material parts are missing, cloud-only,
  read-only, or unverified on this machine.
- **NOT IMPLEMENTED** — no production code path.
- **BLOCKED** — the capability exists but cannot be exercised because of an environmental or
  authorisation restriction.

**Not re-run for this baseline:** no live model inference, mailbox read, cloud request, installer
execution, application launch or production database query. The evidence below is source
inspection plus the accepted native/unit records.

---

## 1. Measured facts (source of truth)

| Fact | Measured value | Source |
|---|---:|---|
| Advertised chat tools | **127** | `toolSchemas.ts` (`name:` entries) |
| Tools advertised on the local path | **104** | `LOCAL_TOOL_NAMES` |
| Cloud-only tools | **23** | set difference |
| Database schema | **42** | installed production record |
| JARVIS analysis workers | **3** max | `JARVIS_LIMITS.maxWorkers` |
| JARVIS analysis steps | **3** max | `JARVIS_LIMITS.maxAnalysisSteps` |
| JARVIS total steps | **6** max | `JARVIS_LIMITS.maxSteps` |
| JARVIS cloud model calls | **5** max / run | `JARVIS_LIMITS.maxModelCalls` |
| JARVIS cloud cost ceiling | **$0.50** / run | `JARVIS_LIMITS.maxCostUsd` |
| JARVIS local model calls | **3** / run, 1 attempt per worker | `JARVIS_LIMITS` |
| JARVIS local tokens | **16,000** / run | `JARVIS_LIMITS` |
| JARVIS local request ceiling | **300 s** | pinned Rust + renderer |
| JARVIS pause recovery | **3** dispatched attempts | attempt ledger |
| Local runtime | Qwen3.5-4B Q4_K_M, llama.cpp **10453**, `127.0.0.1:8080`, 16,384 ctx, 1 slot | closeout / RC preparation |
| Local directive reserve | **23,000** chars; total local budget **25,000** | `atlasPrompt.ts` / settings |

The count of 104 local tools is substantially higher than older documentation (79). The catalogue
has grown since v3.53.0; the old number is historical, not current.

### Cloud-only tools (23)

`autonomous_list_goals`, `create_artifact`, `delete_project`, `edit_artifact`,
`export_project_document`, `folder_create_directory`, `folder_delete`, `folder_file_exists`,
`folder_write_file`, `generate_stakeholder_report`, `get_dashboard_insights`,
`link_notebook_to_project`, `list_vision_assets`, `promote_memory`, `publish_artifact`,
`reanalyze_image`, `retract_memory`, `run_skill`, `save_cost_estimate_to_notebook`,
`start_jarvis_workflow`, `update_document_classification`, `update_estimate_index`, `web_search`.

Everything else in the catalogue is advertised on local, including every register create/update
verb, task/event/note/contact/deliverable writes, procurement and coordination writes, meeting
minutes, communications reading and ingestion, reminders, entity links, open loops and artifact
reading/action extraction. **Advertising on local is not proof that the 4B executes it reliably**;
that distinction is carried in the matrix.

---

## 2. Capability matrix

Statuses use the five requested labels: **NATIVE VERIFIED**, **IMPLEMENTED**, **PARTIAL**,
**NOT IMPLEMENTED**, **BLOCKED**.

| # | Capability | Status | Installed v3.79.36 | v3.79.37 RC / HEAD | Evidence and boundary |
|---|---|---|---|---|---|
| 1 | Natural-language project management | **PARTIAL** | Core CRUD/register turns work | Same, plus authority fix | One chat identity over 127 tools; native smoke/Atlas scenarios cover bounded turns. No benchmark of broad conversational PM. Local 4B multi-step is the documented weak point. |
| 2 | Create, update and track tasks and milestones | **PARTIAL** | Tasks/deliverables full lifecycle; dependencies; `whats_next` | Same | Task/deliverable CRUD and dependencies are native-verified. **There is no project-wide milestone/phase object integrated with tasks, deliverables and the schedule.** `coordination_milestones` is a design-coordination phase-gate register (Frumhönnun/Forhönnun/Verkhönnun/Útboðsgögn), not a project milestone roll-up. |
| 3 | Project status, dependencies and follow-up | **NATIVE VERIFIED** | Works | Works | `update_project`, task dependencies, `check_schedule`, `reschedule_project` (forward pass, cycle refusal), reminders, Missions, inbox/calendar senses. Native smoke + artifact journey + master acceptance. |
| 4 | Document retrieval, summaries and evidence | **NATIVE VERIFIED** | Works | Works | `search_knowledge_base`, RAG, `list_knowledge_bases`, `read_attachment`, `read_communication`, `summarize_project`, `get_project_context`, artifact source manifests and citations. Native smoke search contracts + artifact grounding. OCR/drawing quality limits remain (see §5). |
| 5 | Meeting notes and action extraction | **PARTIAL** | Minutes create/read/update with attendees, decisions and action items; items patchable | Same | Native master acceptance 36/36 covers an exact minutes correction with items/attendees byte-identical. **Automatic extraction from minutes into tasks is not a dedicated path**; deterministic action extraction exists for Work Products (`extract_artifact_actions` / `create_artifact_tasks`). |
| 6 | Planning and prioritisation | **PARTIAL** | `whats_next`, urgency observation, autonomous loop | Same | Deterministic today-plan and portfolio urgency; `reschedule_project` computes schedule. No multi-week or portfolio planning surface. Proactive monitoring is OFF by default; Playbooks are quarantined. |
| 7 | Permissioned tool execution | **NATIVE VERIFIED** | Works | Works | One executor: sandbox → project scope → mutation authority → write envelope → lifecycle → human approval → handler → `wasApplied` / read-back. Native authority 19/19 and master 36/36. |
| 8 | Human approval and durable action confirmation | **NATIVE VERIFIED** | Works | Works | Gated set: every `delete_*`, folder delete/write/create, `publish_artifact`, non-preview `sync_calendar`. Bound, non-editable, argument-fingerprinted, one-shot; pending approval survives restart without executing; verified confirmations are app-generated. |
| 9 | JARVIS planning and specialised workers | **NATIVE VERIFIED** | Cloud workers, Phase B | Cloud + **read-only local** lane | Deterministic planner; up to 3 read-only workers (task/RFI/risk or per-document extraction); one parent synthesis; parent-only actions. Cloud Phase B native/live DeepSeek verified. Offline JARVIS 53/53 + pause delta 45/45 on the RC binary, real Qwen3.5-4B. |
| 10 | Multi-step workflows and checkpoints | **NATIVE VERIFIED** | JARVIS durable runs | JARVIS durable runs | Durable `app_state` run document, checkpoints, pause/resume/cancel, restart recovery, no duplicate writes, action attestations. Phase C M1+ (proactive proposal/trigger) is **not implemented**. Playbook automatic execution is quarantined. |
| 11 | Creative problem-solving and recommendations | **PARTIAL** | Model prose + summaries/insights | Same | Atlas can reason over project context and produce recommendations, but there is no structured option/trade-off/decision-brief capability and no PM-task quality benchmark. Output quality is provider-dependent; the verified local model is a 4B. |
| 12 | Long-running project context and memory | **PARTIAL** | Project profile, working focus, open loops, ledger, briefing watermark | Same + durable assertions | `projectProfile` is durable per project; `assistant/workingMemory` is conversation-scoped with a 12 h TTL; `assistant_open_loops` stores unresolved obligations; the communications ledger and `entity_links` preserve evidence. **Minni (`atlas_memory`) is legacy read-only**; durable user memory is `project_memory_assertions`. No semantic/vector memory over registers. Not native-benchmarked as a memory system. |
| 13 | Offline read-only analysis | **NATIVE VERIFIED** (RC only) | **Not available** | **Available** | Explicit `workerRuntime: 'local'`; pinned Qwen3.5-4B / build 10453; loopback only; no cloud fallback; no tools, no actions, deterministic local summary. 53/53 native + 45/45 pause delta on isolated data. Not installed in v3.79.36. |
| 14 | Offline tool access and restrictions | **PARTIAL** | Local chat path exists | Same | 104 local tools; local chat uses textual action blocks (no native schemas). Local writes pass the same authority/envelope/lifecycle/approval stack. 23 cloud-only tools; no offline artifact authoring/publishing, no web search, no folder writes, no `delete_project`; offline JARVIS plans **zero** actions. Local 4B multi-step reliability is the limiter. |
| 15 | Cloud versus local execution capabilities | **PARTIAL** | Cloud primary / explicit local | Same | Explicit local wins; hybrid scores shape and measured first-token latency; local→cloud escalation once. **Cloud→local fallback before the first streamed token is absent** in the streaming path: a configured-but-unreachable cloud yields an error, not a local answer. Local authoring/publishing and communications analysis remain cloud-only. |

### What "not implemented" means here

- **Project-wide milestone/phase roll-up integrated with tasks, deliverables and the schedule** —
  not implemented; the coordination phase-gate register is separate.
- **Proactive JARVIS proposal lane (Phase C M1+)** — not implemented; JARVIS is manual.
- **Offline JARVIS actions/writes** — deliberately not implemented; read-only by construction.
- **Local artifact create/edit/publish** — not advertised locally; cloud-only.
- **Local communications semantic analysis** — deliberately cloud-only; local mode defers.
- **Generic semantic/vector memory over registers** — not implemented; the design keeps canonical
  rows as truth.

---

## 3. Evidence detail by capability

### 3.1 Natural-language PM and tool execution

The chat path is one controller with one prompt assembly and one executor. It classifies the turn,
routes cloud/local, narrows the tool set, resolves references where the app can be certain, and
dispatches through `toolExecutor`. Every write is gated by the same stack.

The native evidence proves bounded flows: create/update records, register vocabularies, lifecycle,
search contracts, approval, minutes correction, readiness upsert, and one chat turn. It does not
prove a broad natural-language PM benchmark. The 161-turn cloud-model benchmark exists as a harness
but its live run is pending provider keys.

### 3.2 Tasks, deliverables and the missing milestone object

Tasks support status, priority, assignee, due date, dependencies and the batch `update_tasks` path.
Deliverables support lifecycle status and re-dating. `reschedule_project` computes a forward pass
over the real dependency graph, preserves duration, refuses cycles and previews by default.

There is no project-wide milestone/phase model integrated with tasks, deliverables and the
schedule. `coordination_milestones` is a design-coordination phase-gate register (Samræming:
Frumhönnun/Forhönnun/Verkhönnun/Útboðsgögn), not a project milestone roll-up. The absence is a
real PM gap, not a naming issue: "roll up progress to the next project milestone" and "which
project stage gate is blocked?" have no canonical object that spans the project's work.

### 3.3 Documents, retrieval and evidence

Text documents are extracted in Rust; notebooks are chunked and embedded; `search_knowledge_base`
and RAG retrieve them; `read_attachment` reads a file a consultant sent; `read_communication` reads
the ledger row; Work Products carry a source manifest and cite live entity labels.

Known limits (from the offline capability audit, source-verified and unchanged):

- Scanned-PDF OCR handles full-page JPEG images up to 20 pages at 1024 px; PNG/CCITT/JBIG2 scans
  and dense engineering drawings are unreliable.
- The local vision prompt is construction-site-shaped, not drawing-reading-shaped.
- `performOCR` (the legacy chat OCR tier) does not attach an image and is not a working OCR path.
- `extract_xlsx_text` reads every sheet, but `ingest_worker` has no xlsx job type, so a workbook is
  keyword-searchable but not chunked/embedded for semantic search.

### 3.4 Meeting minutes and actions

`create_meeting_minutes` records attendees, decisions and action items. `read_meeting_minutes`
returns numbered items with action owner and required date. `update_meeting_minutes` patches only
supplied fields, resolves one record, refuses ambiguity/staleness and reads back.

What is missing is the deterministic bridge from a meeting-minutes record to task rows. The
artifact path has that bridge (`extract_artifact_actions` → `create_artifact_tasks`, with duplicate
suppression). Minutes do not. A PM can ask Atlas to create tasks from minutes, but it is a model
tool choice rather than a bounded, deduplicated extraction.

### 3.5 Planning, prioritisation and proactive work

`whats_next` builds a deterministic today plan (overdue, due today, in-progress, upcoming events).
The autonomous loop observes all registers, scores urgency and can generate a plan. It is OFF by
default and fail-closed. Playbooks are quarantined (`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED =
true`); manual Run Now and approved continuations remain.

JARVIS is manual: explicit marker or `start_jarvis_workflow`. `proposeJarvisWorkflow()` exists but
has no production caller. Phase C M1 (proposal contract) and later are not implemented. This is a
capability gap if "personal project manager" is intended to include proactive multi-step analysis.

### 3.6 Approvals, authority and truthful completion

This is the strongest area. The order is enforced in the one executor:

```
sandbox → project scope/policy → mutation authority → write envelope
→ project lifecycle (fresh read) → human approval → handler
→ wasApplied() → read-back → data-changed
```

Native evidence: authority 19/19, master approval/minutes/readiness 36/36, UI closeout 29/29.
The approval card is non-editable, names the resolved target, is bound to tool + arguments, is
one-shot, and a pending card survives a restart without executing. A failed execution does not
burn the approval; an applied one stays claimed.

Telegram's write path fails closed by design: the renderer bridge supplies no mutation authority,
so a Telegram-origin write is refused `NO_AUTHORITY`. The Telegram chat **turn** runs on the local
backend, but its textual execution claims are now verified through the one claim verifier, and the
verifier fails closed if unavailable. (Older documentation says this gap remains; source is newer.)

### 3.7 JARVIS

JARVIS is one engine, not a second agent system:

- deterministic planner; model never chooses a tool at the plan layer;
- up to 3 read-only workers with no tools, no executor, no approval path, no write credential;
- strict evidence validation: a finding must cite a supplied source and a quote present in it;
- one parent synthesis; the parent alone executes actions through the one executor;
- durable run document in `app_state`, checkpoints, pause/resume/cancel, restart recovery;
- action attestations bind run/step/tool/fingerprint/result; a missing attestation fails closed and
  never replays a write;
- cloud mode: workers run in parallel (up to 3), parent actions allowed only with explicit write
  authority;
- local mode: sequential, read-only, no cloud fallback, pinned model/build, deterministic summary.

Cloud evidence: Phase B native suite and the live DeepSeek Direct three-worker acceptance
(15/15 ground truth, 0 invented sources, no production writes). Offline evidence: 53/53 native
checks with the real 4B, plus 45/45 pause/recovery delta. The pause-attempt accounting fix is in
v3.79.37 (and therefore not in installed v3.79.36).

Limits: offline workers may take up to 300 s each; the 4B can exceed even that under load; a
mid-run pause now has a bounded 3-attempt recovery allowance; cross-document contradiction
detection is deliberately narrow (direct negation, same proposition, different documents); no
proactive trigger; no create-then-edit in one run; no rollback of an earlier applied action.

### 3.8 Memory and long-running context

The current memory design is **not** a generic vector memory:

| Mechanism | Scope | Durability | What it is for |
|---|---|---|---|
| `projects.metadata.profile` (`projectProfile.ts`) | Per project | SQLite, backed up | Contract type, client disposition, phase, priority notes; read into every planning cycle; never decays |
| `assistant/workingMemory` | Per conversation | `app_state`, 12 h TTL | Focus (project/person/topic/message) so a follow-up does not re-search from zero |
| `assistant_open_loops` | Per project | SQLite v39, backed up | Unresolved obligations not represented by a register row; evidence excerpt required |
| `communications` ledger | Global | SQLite v36, exactly-once | Mail as project evidence; association, thread memory, proposals |
| `entity_links` (v25) | Global | SQLite, backed up | Derived edges between registers and conversations |
| `briefingWatermark` | Global/per project | `app_state`, backed up | "Since we last spoke" boundary; advances on delivery, not analysis |
| `project_memory_assertions` | Project/global | SQLite (Stage 6), backed up | Durable user memory promoted from a real source; explicit, provenance-carrying |
| `atlas_memory` ("Minni") | Legacy | SQLite v20, read-only | Historical model-generated rows; **no writer, no prompt injection** |

There is no semantic/vector index over registers, deliberately: canonical rows are the truth and a
second index would drift. Retrieval over registers is deterministic (SQL, lexical matching,
reference resolution) plus the model reading supplied rows.

---

## 4. Cloud Atlas versus Offline Atlas

"Offline Atlas" here means the **local chat path** plus the **Offline JARVIS read-only lane** on the
v3.79.37 RC. It does **not** mean full offline tool autonomy. The installed v3.79.36 has the local
chat path but **not** the Offline JARVIS lane.

| Capability | Cloud Atlas | Offline Atlas (local chat) | Offline JARVIS (RC only) |
|---|---|---|---|
| Chat generation | OpenRouter / Gemini / DeepSeek / custom endpoint | Qwen3.5-4B on llama.cpp; slower; no native tool schemas | n/a (bounded workers) |
| Tool use | 127 advertised, native or action-block dispatch | 104 advertised; textual action JSON; same executor guards | **No tools** |
| Register reads | Yes | Yes | Reads only the sources the parent supplies |
| Register writes | Yes, gated | Yes, gated; 4B reliability is the limiter | **No** |
| Task/deliverable/meeting writes | Yes, gated | Yes, gated | **No** |
| Work Product create/edit/publish | Yes (cloud only) | **No** (read/list/extract/tasks only) | **No** |
| Knowledge-base search | Yes | Yes; embeddings need Ollama | Sources must be supplied as documents |
| Mailbox ingestion | Yes | Yes (Classic Outlook COM, local) | No direct mailbox read |
| Mailbox semantic analysis | Yes | **No** (defers; queue stays pending) | No |
| JARVIS cloud workers | Yes | No | No |
| JARVIS local workers | n/a | No | Yes, sequential, read-only |
| Human approval | Yes | Yes (local SQLite queue) | No actions to approve |
| Durable checkpoints/recovery | Yes | n/a (chat is stateless) | Yes |
| Background/proactive | Opt-in OFF; loop; Playbooks quarantined | Same | Manual only |
| Vision/OCR | Cloud vision or local Ollama fallback | Local Ollama (vision/OCR) | No vision in the worker |
| Cost | Provider-dependent | $0 | $0 |
| Main constraint | Rate limits, quality, keys | 4B latency/reliability; no local authoring | Read-only; 300 s per worker; no actions |

**The honest offline statement:** offline Atlas can read project records, answer from supplied
context, run bounded register writes through the same guards, and run a read-only multi-worker
analysis on the local model. It cannot author/publish a Work Product, cannot semantically analyse
mail, and cannot execute a multi-step workflow with writes.

---

## 5. Highest-priority functional gaps

Ranked by utility to a single PM managing real projects, not by novelty.

### G1 — Production is one accepted release behind

Installed v3.79.36 does not contain the v3.79.37 RC's Offline JARVIS read-only lane, the
full-message JARVIS tool-authority fix, or the pause/recovery attempt accounting. The RC is built
and native-accepted on isolated data; the upgrade path is **UNVERIFIED**.

**Impact:** the owner cannot use the offline analysis capability in production, and the installed
build retains the older authority and pause behaviour.
**Next step:** a separately authorised upgrade gate (backup + restore drill + rollback archive +
install + first-launch acceptance). Not authorised by this baseline.

### G2 — No project-wide milestone or phase roll-up

Tasks, deliverables and a design-coordination phase-gate register exist; a project-wide milestone
object integrated with tasks, deliverables and the schedule does not. "Roll progress up to the next
project milestone" and "which project stage gate is blocked?" have no canonical answer.

**Impact:** a PM's central control object is missing. Reports can show tasks and deliverables, but
not a defensible milestone plan.
**Next step:** decide between extending `projects`/`deliverables` and adding a milestone table;
then schedule roll-up, backup/restore and hand-over coverage.

### G3 — A configured-but-unreachable cloud fails the streaming turn instead of using local

`agentController` computes `canFallback = !useCloud && useCloudConfigured` — i.e. local→cloud.
The cloud stream path catches a failure and yields an error; it does not retry locally. Cloud→cloud
fallback exists (`getCloudServiceWithFallback`), but cloud→local does not on the streaming path.

**Impact:** with a stored cloud key and no internet (or a provider outage), an ordinary chat turn
fails even though the local model is available. The user must switch to explicit Local manually.
**Next step:** a bounded fallback before the first streamed chunk, with an explicit notice and a
recorded provider-attribution. Do not splice providers mid-stream.

### G4 — Offline multi-step work is read-only; local multi-step is 4B-limited

Offline JARVIS plans zero actions by construction. Local chat can write, but the 4B's known weak
point is list → resolve → batch update → verify. The guards make failure safe, not capable.

**Impact:** the most valuable offline work (analyse documents, then propose/execute the resulting
register changes) cannot be completed offline.
**Next step:** first ship the Phase C M1 analysis-only proposal lane; then consider offline action
**proposals** under human approval, never automatic writes, and only after a measured benchmark.

### G5 — Meeting minutes do not deterministically produce tasks

Minutes capture action items; artifacts can extract actions into tasks with dedupe. Minutes cannot.
The bridge is a model tool choice rather than a bounded extraction.

**Impact:** the most common PM follow-up ("turn the fundargerð actions into tasks") is less reliable
than the document equivalent and can duplicate work.
**Next step:** reuse the artifact action-extraction/dedupe pattern for meeting-minutes records,
with a preview and creation through the one executor.

### G6 — Local artifact authoring and publishing are cloud-only

`create_artifact`, `edit_artifact` and `publish_artifact` are cloud-only; local keeps
`list_artifacts`, `read_artifact`, `extract_artifact_actions` and `create_artifact_tasks`.

**Impact:** no professional Work Product can be created or published offline. This is a deliberate
quality boundary, not an accident: the 4B cannot reliably produce a valid structured document.
**Next step:** keep cloud-only unless a measured local authoring benchmark justifies a narrow,
template-bound path. Do not advertise an authoring capability the local model cannot honour.

### G7 — Mailbox analysis is cloud-only

Ingestion, association, thread memory and the ledger work offline. Semantic analysis
(`communications/analysis.ts`) requires cloud by design. Local mode leaves messages pending and
reports the cap honestly.

**Impact:** offline, Atlas can retrieve mail but cannot interpret it into findings/proposals.
**Next step:** keep the cloud-only contract; improve the deferral/queue UI and the retry/attempt
reporting. Do not ask the 4B to stand in for the communications analyzer.

### G8 — No proactive JARVIS trigger

`proposeJarvisWorkflow()` has no production caller; Phase C M1+ is not implemented. JARVIS starts
only from an explicit marker or the `start_jarvis_workflow` tool.

**Impact:** Atlas can run a multi-worker analysis when asked, not when it notices something. The
"personal project manager" remains reactive.
**Next step:** Phase C M1 (proposal contract + manual Propose entry), then a single
evidence-backed trigger. Analysis-only; no automatic writes.

### G9 — Long-term memory is partial and not benchmarked

Project profile, working focus (12 h), open loops, ledger, entity links, briefing watermark and
durable assertions exist. There is no semantic memory over the register corpus, and the retrieval
quality of the memory bundle has not been measured against real PM questions.

**Impact:** Atlas can be well-grounded in the current project and poor at recalling a decision from
months ago unless it is in a canonical row.
**Next step:** measure retrieval quality on a corpus of real PM questions; improve ranking/recency
before considering any second index. Do not add a generic memory table.

### G10 — No live benchmark of Atlas on real PM tasks with cloud models

The 161-turn cloud-model benchmark exists (`scripts/benchmarks/atlas-cloud-models/`) but its live
run is blocked on provider keys. The local 35-case corpus is measured; the cloud PM corpus is not.

**Impact:** model/routing choices are based on shape heuristics and latency, not measured PM task
success.
**Next step:** run the benchmark when keys are available; use it to tune `routeTurn`, tool
subsetting and model choice. Do not adopt a model from reputation.

---

## 6. Proposed development order

**No item below is authorised by this document.** The order is a recommendation for the owner to
approve, reject or resequence. Each item states its acceptance evidence so a future phase cannot
claim more than it proved.

### B0 — Production alignment gate (no feature work)

- Prerequisites: normal closure; fresh full backup + file companion folder; copy of the DB with
  WAL/SHM; restore drill on a **copy**; `rollback-v3.79.36-before-v3.79.37-<stamp>` archive.
- Action: install archived v3.79.37 under a separate explicit authorisation; no automatic launch.
- Acceptance: installed payload hash matches the authorised value; FileVersion 3.79.37; schema 42;
  record counts unchanged; proactive OFF; Playbook quarantine true; no automatic workflow/JARVIS
  run; one read-only Atlas turn answers.
- Explicit non-goal: no feature development, no settings change beyond what the install requires.
- Why first: it aligns production with the accepted RC and removes the largest "what the owner
  actually runs" gap.

### B1 — Model-path reliability (cloud→local before first token)

- Add a bounded cloud→local fallback only when no content has been streamed; show which backend
  answered and why; never splice providers mid-stream.
- Add a local health/TTF signal to routing so "local is available" is measured, not assumed.
- Acceptance: a configured-but-unreachable cloud answers locally once, with an explicit notice; a
  mid-stream failure still surfaces as a failure; unit + native proof on a dead endpoint.
- Reuse: `getCloudServiceWithFallback`, `ttfEma`, `cloudErrors`, `routing.ts`. No new router.

### B2 — Project milestone / phase model

- Decide the smallest canonical model: extend deliverables/projects or add a milestone row with
  project scope, date, status, dependencies and owner.
- Roll-up from tasks/deliverables; include in `whats_next`, project health, hand-over and backup.
- Acceptance: create/update/read one milestone; a task/deliverable links to it; schedule respect;
  hand-over section renders even when empty; backup/restore proves it.
- Guard: do not create a second task system or a parallel source of truth.

### B3 — Meeting minutes → actions → tasks

- Deterministic extraction from a meeting-minutes record, using the existing artifact action
  extraction/dedupe pattern; preview first; create through the one executor.
- Acceptance: one real fundargerð yields the expected actions; a second run creates zero; an
  ambiguous owner/date is left unset rather than invented; read-back verifies the rows.
- Reuse: `extract_artifact_actions`, `create_artifact_tasks`, `meetingMinutesEdit`,
  `targetResolution`, `wasApplied`.

### B4 — Offline supervised workflow

- Phase C M1: proposal contract + manual Propose entry; analysis-only, paused, zero requests until
  Resume.
- Later, and only with measured evidence: offline action **proposals** under the existing human
  approval, never automatic writes.
- Acceptance: a proposal is persisted before it is shown, survives restart, runs zero model calls
  until resumed, and a frozen/closed project cancels truthfully.
- Non-goal: full offline tool autonomy; no second executor or approval queue.

### B5 — Communications: honest deferral and analysis quality

- Keep analysis cloud-only. Improve the queue/deferral surface and the retry/attempt reporting.
- Measure precision/recall of findings against a synthetic corpus before changing prompts.
- Acceptance: Local mode says what remains queued; a provider outage leaves the row pending, not
  silently failed; a re-analysis of an unchanged message is not repeated.
- Non-goal: local 4B mail analysis.

### B6 — Long-term context quality

- Measure the current context bundle (project profile, focus, open loops, ledger, assertions) on a
  corpus of real PM questions.
- Improve ranking/recency and explicit "I don't have that on record" behaviour.
- Acceptance: a question whose answer is in a canonical row is answered with the row's id; a
  question whose answer is not recorded says so rather than inventing.
- Non-goal: a generic vector memory or a second truth store.

### B7 — Benchmark and tune

- Run the 161-turn cloud PM benchmark when provider keys are available; publish the report; use it
  to tune routing, tool subsetting and model choice.
- Acceptance: deterministic scorer, per-arm report, no fabricated numbers; the harness refuses to
  invent results.
- Non-goal: adopting a model from reputation or benchmark-by-press-release.

### B8 — Creative problem-solving (conditional)

- Only if B2–B6 show a real need: a structured decision brief / option trade-off template with
  evidence links, read-only, cloud-authored.
- Acceptance: options are grounded in project rows, uncertainty is explicit, and the output is a
  Work Product the user can edit.
- Non-goal: an "autonomous strategist" or a second planner.

**Suggested order:** B0 → B1 → B2 → B3 → B4 → B5 → B6 → B7 → B8.
B0 is a deployment gate, not a feature. B1 and B2 are the highest utility per unit of risk.

---

## 7. Outstanding production-upgrade risks

1. **Installer is unsigned.** Integrity rests on the recorded SHA-256 and operator verification.
2. **Installed payload hash is unverified.** `B9BD44E6…D1F0` cannot be confirmed until a controlled
   installation or a faithful extraction; builds are not byte-reproducible.
3. **No isolated install/upgrade test.** Gate 0 is BLOCKED; no disposable Windows environment.
   Installer behaviour, upgrade recognition, elevation, WebView2 bootstrap, shortcut/registry
   changes, automatic-launch suppression and downgrade handling are unproven.
4. **No first-launch acceptance for v3.79.37.** Schema 42 continuity, settings preservation,
   proactive OFF, Playbook quarantine, JARVIS idle state, local runtime identity and a legitimate
   write are unverified on an installed v3.79.37.
5. **No rollback proof.** v3.79.36 → v3.79.37 and back has not been exercised.
6. **No pre-upgrade backup/restore drill for this specific upgrade.** A fresh backup and a drill on
   a copy are prerequisites, not optional.
7. **Production data is real.** The database is 57.7 MB with live projects, registers, documents
   and credentials; a failed upgrade risks the contractual record.
8. **The RC changes behaviour.** It adds Offline JARVIS, the full-message authority fix and pause
   accounting. These are accepted on isolated data, not on the production profile.
9. **The production database has WAL/SHM sidecars** (disclosed from read-only inspection). Any
   backup/restore procedure must copy or checkpoint them consistently.
10. **The app is a single-user install with a machine-local PBKDF2 salt and AES-256-GCM-encrypted
    provider credentials.** The encryption key is derived from `COMPUTERNAME:USERNAME:USERPROFILE`
    plus the user-readable `.encryption_salt` file beside the database. This is **not Windows
    DPAPI**, and no DPAPI operation is involved. Do not copy, restore or migrate credentials
    casually: the salt is not portable, so a restored encrypted key cannot be decrypted on another
    machine.

---

## 8. Documentation conflicts found (source is authoritative)

These are recorded rather than silently "fixed" in historical reports.

| Older claim | Current source |
|---|---|
| "Minni decisions are extracted to `atlas_memory` and top-5 injected into the planning prompt." | `atlasMemory.ts` header: Minni is **legacy read-only**; writer and prompt injection removed in Stage 6. Durable user memory is `project_memory_assertions`. |
| "95 cloud tools, 79 local." | Measured 2026-10-25: **127 advertised, 104 local, 23 cloud-only**. |
| "Telegram chat turn does not run `checkTurnClaim`." | `api_server.rs` now calls the one claim verifier on `handle_notebook_chat_completions` and fails closed. Telegram **writes** still fail closed (no mutation authority). |
| "JARVIS is cloud-only; Offline JARVIS does not exist." | The v3.79.37 RC/development tree has a read-only local lane. It is **not installed**; installed v3.79.36 is cloud-only. |
| "No NSIS installer was built." | True for the RC preparation. An installer was built later and is now archived at `release-archive/v3.79.37/`. |
| "The frozen installer is not in `release-archive/`." | Corrected by the archive; the BLOCKED verdict is unchanged. |
| "`list_photos`, `whats_next`, `fetch_inbox` etc. are cloud-only." | They are in the current local set. The old cloud-only list is historical. |

The historical audits and reviews are preserved unchanged. This baseline states the current
status; it does not rewrite past PASS/BLOCKED/CONDITIONAL verdicts.

---

## 9. Deliverable status

| Requested deliverable | Where |
|---|---|
| 1. Confirmed single-user/single-machine policy | [`GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md) |
| 2. Archived v3.79.37 installer and verification manifest | [`release-archive/v3.79.37/RELEASE_MANIFEST.md`](../release-archive/v3.79.37/RELEASE_MANIFEST.md) + `SHA256SUMS.txt` |
| 3. Current Atlas capability matrix | §2 of this document |
| 4. Cloud Atlas versus Offline Atlas comparison | §4 of this document |
| 5. Highest-priority functional gaps | §5 of this document |
| 6. Proposed development order | §6 of this document |
| 7. Outstanding production-upgrade risks | §7 of this document |
| 8. Documentation updates and repository status | §8 and this section; root policy sections in `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`; `README.md` |

### Repository status at the time of writing

- **No source code changed.**
- No build, installer execution, application launch, production database/Settings write, DPAPI or
  credential operation, model/runtime replacement, cloud inference or Git push.
- The v3.79.37 installer was copied into `release-archive/v3.79.37/` and re-hashed; the copy matches
  the frozen hash `7B86FDF5…6D6C`.
- Installed production remains v3.79.36 (`49A48593…410F`); the production database remains
  `17E03585…FAF0`, 57,724,928 bytes, mtime 2026-10-23T23:19:33Z; no process was running.
- The installer-upgrade path remains **UNVERIFIED**.

### What this baseline does not claim

- It is not an independent review or certification.
- It does not claim full Offline Atlas tool autonomy.
- It does not claim that Atlas can execute arbitrary user requests.
- It does not authorise a new development phase, an installation, a production launch or a push.

---

**ATLAS — PERSONAL SINGLE-MACHINE ARCHITECTURE AND CAPABILITY BASELINE COMPLETE**
