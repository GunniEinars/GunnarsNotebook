# ATLAS B2 — PROJECT ISOLATION AND DETERMINISTIC ACCEPTANCE CLOSURE

**Status:** correction implemented, tested and natively accepted against an isolated synthetic
environment. **Not** installed, **not** pushed and **not** declared B2-accepted. Production
**v3.79.36** and the frozen **v3.79.37** installer/RC are untouched.

- Date: 2026-10-26
- Base: uncommitted B2 working tree on the frozen v3.79.37 RC source
- Acceptance binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  — **27,693,725 bytes**, SHA-256
  `5393194811DC32E52F0BD7A196216F141D7F75F301B90AE07B9325435FAFC7CB`,
  FileVersion 3.79.37, **unbundled** (no NSIS installer built or executed).
- Manifest: [`ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md`](ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md)

> **Superseded for binary/source identity by C3.** The independent acceptance of this C2 build
> found one remaining blocker, **B2-RESIDUAL-01 - standalone-page conversation history and project
> identity divergence**. The C3 correction is recorded in
> [`ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md`](ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md) and
> the C3 binary is **27,695,261 bytes / `DB3ED7DD...64D32`**. The C2 results below remain the
> historical record and were re-run green against the C3 binary (see the manifest).

---

## 1. Actual root causes

### BLOCKER-01 — cross-project tool-result disclosure

The B2 egress gate asked the tool SCHEMA a question about its INTERFACE:

```ts
toolAcceptsProjectId(name)  // does function.parameters.properties.projectId exist?
```

That is not a statement about what the handler reads. Three failures followed:

| Tool | Schema | Handler | Consequence |
|---|---|---|---|
| `list_contacts` | no `projectId` | `contact:list {}` returns the whole address book | Project B contacts entered a Project A cloud follow-up |
| `whats_next` | no `projectId` | `project:list`, then `task:list {}` / `event:list {}` across every project; then **wrote/updated a "Today's Plan" note in `activeProjects[0]`** | cross-project tasks/events in the payload **and** an undeclared project mutation chosen by list order |
| `fetch_inbox`, `check_calendar`, `review_communications`, `list_projects`, `global_search`, `get_dashboard_insights`, `list_knowledge_bases`, `autonomous_list_goals` | no `projectId` (or not project-addressable) | portfolio-wide reads | could enter a project-scoped payload unless exempted |

The post-handler check only inspected `metadata.projectId` / `metadata.projectIds`. `list_contacts`
and `whats_next` return no such metadata, so a foreign payload had nothing to trip. `review_commu‑
nications` was exempted as "self-gated", but its own gate authorises a PORTFOLIO batch, not the
Project A follow-up that receives its result.

`whats_next` was classified as a read by `isWriteOperationName` and was in `KNOWN_READS`, so the
mutation bypassed the mutation authority, the write envelope, the lifecycle gate and approval.

### BLOCKER-02 — canonical project identity

The controller computed:

```ts
const effectiveProjectId = turnOperation?.projectId ?? projectId ?? surfaceProjectId ?? undefined;
```

but built the prompt with `this.getRoutingContext(projectId)` and
`getContextSnapshot(routingContext.lastEntityId)`. On a standalone register page (`/tasks`, `/rfis`,
`/risks`) the route has no project id while the page publishes `surfaceProjectId`; the consent
request was therefore bound to the surface project while the snapshot was built with `undefined` —
a **project-scoped authorization accompanying a portfolio-wide payload**. The consent bar had the
matching symptom: `projectId` was set while `projectName` came from `routingContext.projectInfo`,
so it could display "No project scope" for a project-scoped grant.

A second identity leak lived in conversation history: the global chat panel uses ONE conversation
id across project pages, and history was stored and replayed without a project tag. Switching from
Project A to Project B replayed A's messages in B's request, and a save in one project overwrote
the other project's transcript.

### Native timeout acceptance

The old harness used a 42 KB prompt and assumed the real Qwen3.5-4B would exceed the first-token
deadline. That is a hardware measurement: on this machine the same prompt sometimes timed out and
sometimes completed in 343–600 s. It was not a reproducible gate.

The investigation also found a separate correctness issue in the Rust transport:

- the streaming reqwest client had a **300 s total** timeout;
- the renderer's own total-stream budget is **600 s**;
- the transport therefore preempted the product's truthful "response was cut short" notice;
- a live run then exposed the same race at **600 s**: with the transport cap equal to 600 s, the
  body was closed at 600,759 ms and the renderer recorded
  `Stream read error: error decoding response body` with a partial answer, instead of a timeout
  notice.

The 300 s cap is a real user-visible correctness issue: a legitimate completion measured at
343 s (and another at 600.759 s) would have been killed by it. The transport must be a **backstop
later than** the renderer deadline, never the first limit to fire.

---

## 2. Phase 0 — code-grounded tool classification

The ONE runtime classification is
[`src/renderer/lib/atlasRuntime/toolScope.ts`](../src/renderer/lib/atlasRuntime/toolScope.ts).
It is a classification layer over the existing catalogue (`toolSchemas.ts` / `getChatTools()`),
not a second tool registry: no schemas, descriptions or handlers are duplicated.

| Kind | Meaning | Egress rule under a project-scoped cloud grant |
|---|---|---|
| `project` | reads/writes rows of ONE project; resolved from `projectId` or the trusted turn context | allowed only when bound to the authorised project |
| `portfolio` | reads/writes across projects | **refused** — the result cannot be proved to belong to the grant |
| `global` | external/web data or the UI Results panel; carries no project record | allowed |
| `target` | addresses ONE row by id; the row's project is known only after the read | allowed; a read must state a matching `projectId` in its result |
| `unknown` | not classified | **refused** |

**Project-scoped classes (handler evidence):**

- `list_tasks`, `list_events`, `list_notes`, `search_notes`, `list_photos`, `check_schedule`,
  `summarize_project`, `get_project_context`, `get_project_overview`, `list_rfis`, `list_risks`,
  `list_submittals`, `list_transmittals`, `list_change_orders`, `list_procurement`,
  `list_coordination`, `list_coordination_readiness`, `list_meeting_minutes`,
  `read_meeting_minutes`, `list_deliverables`, `list_emails`, `read_attachment`,
  `list_communications`, `search_communications`, `list_open_loops`, `list_memories`,
  `list_atlas_activity`, `list_reminders`, `list_links`, `list_finance_rows`,
  `list_cost_estimates`, `summarize_cost_estimate`, `compare_cost_estimates`,
  `reconcile_estimate`, `search_knowledge_base`, `list_vision_assets`, `run_skill`,
  `list_artifacts`, `read_artifact`, `extract_artifact_actions`, `propose_canonical_records`,
  `folder_list`, `folder_read_file`, `folder_file_exists`.
  Every handler resolves a project through `resolveProjectRef`/`resolveTargetProject` and passes
  it to the Rust command (e.g. `task:list {projectId}`, `emailIntel:list {projectId}`,
  `finance_row_list {projectId}`, `ipc.scheduledIntent.list(project)`).
- Writes: the register `create_*`, `update_*` (schema `projectId`), `reschedule_project`,
  `update_tasks`, `sync_calendar`, `link_entities`, `log_email`, `schedule_reminder`,
  `watch_for_event`, `create_mission`, artifact create/edit/publish, coordination/procurement,
  `folder_write_file`/`folder_create_directory`/`folder_delete`, `apply_workflow_proposals`,
  `generate_stakeholder_report`, `export_project_document`, `update_estimate_index`,
  `reanalyze_image`, `start_jarvis_workflow`.

**Portfolio classes:**

- reads: `list_projects` (`project:list`), `list_contacts` (`contact:list {}`),
  `global_search` (`search:global`), `get_dashboard_insights` (portfolio KPIs),
  `list_knowledge_bases` (notebooks across projects), `check_calendar`
  (`outlook_fetch_calendar`), `fetch_inbox` (`runInboxSync` ledger), `review_communications`
  (portfolio review batch), `whats_next` (all projects), `autonomous_list_goals`.
- writes: `create_project`, `create_project_from_documents`, `link_notebook_to_project`.

**Global classes:** `web_search`, `show_result` (UI-only), `create_document`, `generate_document`.

**Target classes:**

- read: `read_communication` (`communication_get` by id; must return matching `projectId`).
- writes addressed by row id/name: `update_project`, `update_project_profile`, `delete_project`,
  `delete_task`, `update_event`, `delete_event`, `update_note`, `delete_note`,
  `update_rfi`, `update_risk`, `update_submittal`, `update_transmittal`, `update_change_order`,
  `add_bidder`, `update_bidder`, `update_interface`, `update_contact`, `update_email`,
  `save_cost_estimate_to_notebook`, `resolve_open_loop`, `retract_memory`.

**Explicit side-effect reads** (documented, not silently allowed):
`fetch_inbox` (communications ledger), `review_communications` (analysis/proposals),
`propose_canonical_records` (conversation proposal set). `whats_next` is no longer one: its
Today's Plan write was removed.

**Completeness is enforced twice:**

1. Runtime — `toolScopeFor(name)` returns `unknown` for anything unclassified, and the egress gate
   refuses it.
2. Test — `toolScopeCoverage.test.ts` enumerates `getChatTools()` ∪ `getLocalChatTools()` and fails
   on any unclassified tool, any stale classification, any schema `projectId` tool not classified
   `project`, and any write/read disagreement with `isWriteOperationName` (except the documented
   `start_jarvis_workflow` planning-read and the side-effect reads). A future tool cannot silently
   inherit a permissive default.

---

## 3. Implementation changes

### 3.1 Tool scope and execution boundary

- **New `atlasRuntime/toolScope.ts`** — the classification above; `unknown` fails closed.
- **`toolExecutor.enforceCloudEgressScope()`** now:
  - refuses `portfolio` and `unknown` before the handler;
  - resolves explicit project references (`projectId`, `_projectName`, `projectName`,
    `project`, `project_name`) and refuses a different project;
  - resolves the project CONTAINER writes (`update_project`, `update_project_profile`,
    `delete_project`) by `id`/`targetName`/`_projectName` — not by the new `name` field;
  - binds a project-scoped tool with no argument to the authorised project (canonical UUID only);
  - refuses a project tool whose trusted context resolves to a different project;
  - fails closed when a project tool has neither a schema `projectId` nor a trusted context.
- **`cloudEgressResultMismatch(result, context, toolName)`** now:
  - checks `metadata.projectId` / `metadata.projectIds`;
  - requires a matching `projectId` for a TARGET read; absence is a refusal;
  - scans the result text for every OTHER project's id (36 chars), name (≥4) and project number
    (≥3), Unicode-boundary aware, from the same validated project read that authorised the turn;
  - treats `notApplied` / `isError` results as refusals, not rows.
- **`whats_next`** no longer creates or updates a note. Its plan is a true read. Persisting a plan
  is now an explicit `create_note`/`update_note` write with its own authority, envelope and
  lifecycle gate. This removes the arbitrary-project mutation path entirely.

### 3.2 ONE project identity

- **New `atlasRuntime/turnProjectScope.ts`** — pure resolver with precedence
  `typed operation → trusted user-named project → route → standalone surface`. A supplied but
  unreadable project is `invalid`; it never falls through to "no project" (portfolio). Also owns
  history/summary egress rules and foreign identity markers.
- **`agentController`** resolves the scope once, from a live `project:list`, before the prompt is
  built. That id/name is used for:
  - `getRoutingContext`;
  - `buildAssistantPrompt(activeProjectId)`;
  - `getContextSnapshot(activeProjectId)`;
  - `gatherChatLiveContext(projectId)`;
  - the tool contexts (`projectId`, `cloudEgressProjectId`, `cloudEgressProjectName`,
    `cloudEgressForeignProjects`);
  - the follow-up context;
  - the consent request (`projectId` AND `projectName`).
  If the scope is `invalid`, `authorizeTurnCloudDispatch` returns `local-only` with
  `PROJECT_SCOPE_UNVERIFIED_NOTICE`; no cloud content is dispatched. Local turns still run.
- **Per-project transcript storage** — `conversationStorageId(conversationId, projectId)` keys the
  durable transcript (`<conversation>::<project>`) with a one-time legacy fallback. History entries
  carry their own `projectId`. A project-scoped cloud payload replays only entries tagged with that
  project; an untagged legacy entry is excluded. A rolling summary written under another project
  is withheld. `ChatInterface` loads and clears the current project's transcript.
- **Consent UI** — `CloudConsentBar` exposes `data-cloud-consent-scope` (`project` | `portfolio`)
  and `data-cloud-consent-project-name`; a project grant always names the validated project; a
  portfolio grant says **"All projects (portfolio scope)"** / **"Öll verkefni (safnsvið)"** instead
  of "No project scope".

### 3.3 Transport backstop

`STREAM_TRANSPORT_TIMEOUT_SECS` in `src-tauri/src/commands/ai.rs` is **660 s**, deliberately later
than the renderer's 600 s total deadline. A Rust unit test asserts it is >600 and 660. The
user-visible limit remains 600 s, enforced by the renderer so its truthful "cut short" notice and
cancellation are what the user sees. No production timeout was silently increased.

---

## 4. Cross-project payload and mutation results

All native runs used the rebuilt acceptance binary, an isolated `GUNNARS_DATA_DIR`, and a
localhost provider. The scripted suite seeded deliberately distinguishable records:

- Project A: `B2 ALPHA CONTACT UNIQUE`, alpha task.
- Project B (decoy): `B2 DECOY CONTACT UNIQUE`, `B2 — DECOY overdue`.

Section J of `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs`:

| Check | Result |
|---|---|
| J1 `list_contacts` refused under a Project A grant | PASS — refusal, no `contact:list` |
| J1 outgoing payload contains no decoy contact/task/project | PASS — **81,515 chars scanned**, 0 markers |
| J2 `whats_next` refused before reading projects or writing a note | PASS |
| J2 outgoing payload contains no decoy task/project | PASS — **40,480 chars scanned**, 0 markers |
| J2 Today's Plan note not written | PASS — notes `0 → 0` |
| J3 probes changed no register row | PASS — tasks 3, RFIs 1, risks 0, minutes 1, notes 0, contacts 2 before/after |

Real-executor unit regressions (`b2ProjectIsolation.test.ts`) additionally prove:
every classified portfolio tool is refused before execution (a matrix over the whole set);
`list_contacts`/`whats_next` never reach their handlers; an unclassified future tool is refused;
`list_tasks` with no argument is bound to `{ projectId: A }`; a Project B reference is refused;
`read_communication` with a Project B row is refused; a result naming another project is refused
even with silent metadata; the authorised project's own name is not flagged.

`turnProjectScope.test.ts` and `b2ProjectHistory.test.ts` prove:
route beats a stale surface project; a standalone surface project is used when the route is absent;
a trusted named project wins; a typed operation wins; an unreadable explicit project is `invalid`
(no portfolio fallback); Tasks/RFIs/Risks publish `surfaceProjectId`; per-project transcripts do
not mix; an untagged legacy message is included only when the stored row's project matches.

Native consent closure (16/16) additionally asserts the prompt names Project A and its
`data-cloud-consent-scope="project"`, the grant does not cross to Project B, and global Atlas states
`data-cloud-consent-scope="portfolio"` with "All projects (portfolio scope)".

---

## 5. Deterministic native timeout / cancellation acceptance

`.e2e-tauri/atlas-b2-timeout-deterministic.mjs` keeps the real application, renderer, Rust
`ai_stream_chat`/`ai_stream_cancel` path and timeout settlement, and replaces only the local
inference server with a controlled backend on `127.0.0.1:8080`:

- request #1 accepts and never sends a first token;
- request #2 answers immediately;
- request #3 sends the first token immediately, then streams for longer than the measured TTF.

Result: **18/18 PASS**.

| Requirement | Evidence |
|---|---|
| Truthful, non-empty final answer | 507-char timeout notice (“…did not respond in time… asked the local backend to cancel…”) |
| Notice survives persistence | matching assistant message in `ai_conversations` |
| Timeout initiates backend cancellation | controlled backend observed the client socket close for task 1 |
| Correct task correlated and released | task 1 `timeout` launch → cancel → release; no other task cancelled |
| Metrics record failure with cause | `llamacpp: Local model produced no first token within 246s.` |
| Subsequent request succeeds | task 2 answered “Já. Staðbundna líkanið svarar.”; new released task |
| Normal long completion not falsely timed out | task 3 streamed **262,373 ms**, longer than the **246,000 ms** TTF, with no timeout |
| Production untouched | data root and local root digests identical before/after |

The real-Qwen harness (`.e2e-tauri/atlas-b2-timeout-reliability.mjs`) is retained as a
**characterization**: 15/15, outcome “completed” in **343,477 ms**, metrics success, no cancellation,
new task for the follow-up (111,130 ms). It accepts either truthful outcome (timeout or completion)
instead of depending on a favourable CPU timing.

**Transport-cap finding:** the same real-Qwen prompt previously completed at **600,759 ms** while
the transport cap was 600 s, producing `Stream read error: error decoding response body` and a
false failure row. The cap is now 660 s so the renderer's 600 s deadline wins and yields a truthful
notice. A 343 s completion now succeeds where the old 300 s cap would have killed it.

---

## 6. Regression results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full TypeScript suite | **7,859 passed / 23 skipped / 0 failed** (461 files passed, 16 skipped; 477 total) |
| Rust suite (`--test-threads=1 --skip export_bindings`) | **581 passed / 0 failed / 10 ignored** |
| ESLint (`--quiet`) | **0 errors** |
| PowerShell lint | **19 scripts clean** |
| Native consent | **16/16** |
| Native local-wait | **13/13** |
| Native scripted B2 (A–J) | **26/26** |
| Native deterministic timeout/cancel | **18/18** |
| Native real-Qwen characterization | **15/15** |

The full unit suite was re-run after the project-history and UI-provenance changes. Two fixture
expectations required updating because the underlying contract changed deliberately:
`jarvisFifthGateAuthority.test.ts` now supplies the validated project row, and
`stage6DurableRetentionIntegration.test.ts` reads the per-project storage key. No production
assertion was weakened.

---

## 7. Remaining risks and explicitly unverified paths

1. **Standalone register native consent is not separately driven.** Tasks/RFIs/Risks publisher and
   resolver behavior is unit-tested (including the page’s `setSurfaceProject` call); the native
   consent/payload run covers project-detail and global Atlas, not a `/tasks`/`/rfis`/`/risks`
   page end to end. **Addressed in C3**: `.e2e-tauri/atlas-b2-standalone-history.mjs` drives all
   three pages and asserts the project-scoped consent/payload.
2. **Notebook Atlas cloud payload is not separately driven natively.** Its project propagation is
   unit-tested (`atlasUiProvenanceFifthGate.test.tsx`) and the local-wait native suite covers the
   Notebook surface; no Notebook cloud run with a decoy project was performed.
3. **Target writes by row id rely on the existing mutation authority.** The egress gate validates
   an explicit project reference and project-container writes; a target write with no project
   argument is still bound by the pre-existing single-record grant and lifecycle gate. This was not
   re-proven for every one of the target-write handlers.
4. **Behavior change (intentional):** under a project-scoped cloud grant, `list_contacts`,
   `whats_next`, `fetch_inbox`, `check_calendar`, `review_communications`, `list_projects`,
   `global_search`, `get_dashboard_insights`, `list_knowledge_bases` and `autonomous_list_goals`
   are refused. Use global/portfolio Atlas or a portfolio-scoped authorization. Local turns are
   unchanged.
5. **Behavior change (intentional):** `whats_next` no longer persists a Today's Plan note. Saving
   a plan is an explicit `create_note`/`update_note` write.
6. **Foreign-marker backstop is name/id/number based.** A foreign row with no project marker in its
   text and no `projectId` metadata could pass if a project-scoped handler ignored its project
   argument. The audited project-scoped read handlers all pass a resolved project to Rust, but this
   is an audit, not a formal proof for every future handler.
7. **Global memories** (`list_memories` with `scope: 'global'`) are not project rows; the text
   backstop still refuses a known foreign project name/id if one appears.
8. **The 660 s backstop was not exercised by a >600 s completion** after the change. The earlier
   600 s equal-cap failure is recorded; the 660 s value is a reasoned correction with a Rust unit
   test, and the 343 s / 262 s runs show no preemption below the product deadline.
9. **`start_jarvis_workflow`** is `project-write` in the egress classification although the one
   write predicate calls it a planning read. Its run actions remain separately
   authority/approval/lifecycle gated; that path was not re-proven in this pass.
10. **Production and installer:** v3.79.36 remains installed and untouched; the frozen v3.79.37
    installer/RC was not executed or modified.
11. **Proactive/global messages are not replayed into a project transcript.** The durable
    transcript is keyed by project, so the base conversation used for unattended/global messages no
    longer appears on a project page. That is deliberate: the alternative is a cross-project
    history. It can be revisited only with a project tag on each proactive message. **C3 confirms
    the standalone pages now load their own project transcript and clearing one project never
    touches the portfolio or another project.**

---

## 8. Source, binary and production integrity

- The updated manifest lists every changed source, test, harness and evidence artifact with
  SHA-256 and byte size:
  [`ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md`](ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md) §2–§5.
- Acceptance binary: **27,693,725 bytes**,
  SHA-256 `5393194811DC32E52F0BD7A196216F141D7F75F301B90AE07B9325435FAFC7CB`.
- Production snapshot before/after every native run:
  - data root: 1,460 files / 800,029,989 bytes / digest
    `25e91fa54ce0713b67ae90c20171ea41d8f12ef65c7c8bbcf70bc40bd6ff16ab`
  - local root: 5,508 files / 264,027,823 bytes / digest
    `efc06b60bb0c992bcfead4ada69c8b6598ace17963643076f5848354b9efdca6`
  - identical before and after; no production DB, Settings, credential or installer operation.
- No commit, stage, push, install or installer execution was performed.

---

## 9. Independent acceptance recommendation

The two blockers are closed at their root:

- no portfolio/unknown tool can run under a project-scoped cloud grant;
- project results are bound and validated before and after execution;
- the snapshot, consent, tool context and consent label use the SAME validated project identity;
- conversation history is per project;
- the timeout path is deterministic and reproducible, with a real-Qwen characterization kept
  separate;
- the transport is a backstop above the renderer deadline, not a competing timeout.

**Recommendation:** submit this working tree for independent adversarial review. This report does
**not** declare B2 finally accepted. The unverified paths in §7 — especially standalone-register and
Notebook cloud payloads, and target-write-by-id depth — are the first things an independent reviewer
should attack.
