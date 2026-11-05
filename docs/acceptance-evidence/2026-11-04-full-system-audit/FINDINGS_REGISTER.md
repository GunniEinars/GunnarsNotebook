# Findings register — ONE ATLAS full-system audit

**Audit date:** 2026-11-04
**Frozen source:** branch `feat/atlas-b2-project-intelligence`, HEAD
`37112cbbf6019df7712862d7683fe61c4b92decc`, tree
`ee3db8c4e693b2e07bf5c9e40643614734391a2e`.
**Installed release:** v3.79.38-rc.1 (unchanged, not launched by this audit).
**Audit binary:** unbundled, built this audit, SHA-256
`AE564D01F9AD6B6EF7755535192C48C8502306DFD5AD8F49144ABAF401D7C633`,
28,330,908 bytes.

**Verification vocabulary**

- **VERIFIED** — reproduced by direct source read (file:line cited) or by a test
  that actually ran in this audit.
- **SUSPECTED** — mechanism read in source, but reachability/impact not proved.
- **BLOCKED / NOT TESTED** — requires a runtime, provider, installer or
  environment action not performed.
- A finding is **not** "confirmed runtime" unless its reproduction was executed.

---

## P0 — CRITICAL

None confirmed. No data loss, corruption, destructive unauthorized action,
severe isolation failure or unrecoverable upgrade behaviour was reproduced in
this audit. The P1 items below must be closed before a candidate is built.

---

## P1 — HIGH (release-blocking)

### P1-01 — Telegram approval channel is not bound to the allowlist
- **Agent:** A6-F1. **Subsystem:** external access / human approval.
- **Boundary:** Telegram inbound → persisted push target → inline approval.
- **Files:** `src-tauri/src/telegram_bot.rs:604-641` (push target persisted
  before `is_sender_allowed`), `:490-536` (`handle_callback_query` has no
  allowlist/identity check), `:49-92`, `:2190-2234`.
- **Expected:** only an allowlisted sender can receive alerts or resolve an
  approval.
- **Observed:** any Telegram user who messages the bot overwrites
  `LAST_KNOWN_CHAT_ID`/the persisted push target *before* the allowlist check.
  The ✅/❌ keyboard is delivered to that chat, and the callback enqueues
  `(approval_id, true/false)` with no sender verification. The renderer drains by
  id only.
- **Reproduction (source):** message the bot from a non-allowlisted account;
  the code persists the chat id, then logs "Blocked message" and returns. Trigger
  an autonomous approval; the card is pushed to that chat; press ✅; the result
  is indistinguishable from the owner's.
- **Evidence:** source lines above; ADR-04 §6 itself says the allowlist is an
  access gate, not identity.
- **Impact:** an unlisted party can approve a high-impact write and receive
  project alerts.
- **Severity:** **P1**. **Confidence:** high. **Status:** VERIFIED (source);
  NOT TESTED live.
- **Superseding status (2026-11-04):** **CLOSED LOCALLY** in `fix(atlas): bind Telegram approvals to
  authorized identities`; not installed, tagged or pushed. The independent adversarial review
  reproduced and corrected two durability defects (a memory-only decision lost on restart; a failed
  resend unbinding a delivered card). Push-target registration is now gated by the allowlist; approval delivery is bound to
  an individually authorized operator, chat and project; a callback must match that binding, the
  live allowlist and the still-pending approval row before it is consumed and queued; legacy
  unbound approvals fail closed. Evidence:
  [`../2026-11-04-p1-01-telegram-approval-identity/REPORT.md`](../2026-11-04-p1-01-telegram-approval-identity/REPORT.md);
  decision: [`../../architecture-decisions/ADR-05-telegram-approval-identity.md`](../../architecture-decisions/ADR-05-telegram-approval-identity.md).
  The original finding above is preserved as the discovery record.
- **Minimal correction:** move `LAST_KNOWN_CHAT_ID`/`persist_push_target` after
  the allowlist pass; record the originating chat/user id with the approval
  result and reject a callback whose `from.id` is not the bound, allowlisted
  identity.
- **Regression:** blocked sender cannot change the push target; a callback from a
  non-allowlisted id enqueues nothing.

### P1-02 — Cloud consent does not cover feature-level cloud egress
- **Agent:** A4-F1 / A4-F2. **Subsystem:** cloud egress / privacy.
- **Boundary:** any provider request → consent store.
- **Files:** `src/renderer/lib/cloudConsent.ts:411-457` (the gate),
  `src/renderer/lib/cloudProviderFactory.ts:446-510` (plain factory, no consent),
  `src/renderer/lib/artifacts/repair.ts:331-342,360,376`,
  `src/renderer/lib/photoDocumentationService.ts:357-368`, plus
  `atlasGanttService.ts:129`, `atlasRiskNarrativeService.ts:162`,
  `catchup/CloudCatchUpHandler.ts:132`, `digestService.ts:289`,
  `kickoffWizardService.ts:173`, `multiDocSynthesisService.ts:249,850,896`,
  `scaffoldService.ts:237`, `scaffoldSessionService.ts:567`,
  `weeklyStatusService.ts:256`, `playbooks/modelRouter.ts:303,335,343`,
  `playbooks/PlaybookEngine.ts:696`, `visionInput.ts:313`.
- **Expected:** the module header says "Every cloud dispatch asks FIRST"; a
  provider selection is not consent.
- **Observed:** the gate is applied on the chat/follow-up/communications/meeting/
  chat-vision paths only. Feature services call `getCloudService()` directly.
  Two are confirmed: photo AI analysis sends image content with only an
  `aiProvider` check; artifact structure repair calls
  `getCloudServiceWithFallback()` with **no `allowedRecipients`**, so a second
  provider request can reach a fallback provider the user never authorized,
  carrying document structure.
- **Impact:** project/document/image content can leave the machine without a
  consent grant or recipient binding; the repair can be answered by an
  unauthorised fallback.
- **Severity:** **P1** (privacy/egress boundary). **Confidence:** high for the
  two confirmed sites; the other 11 call sites are source-confirmed as ungated but
  their runtime reachability is not exhaustively traced.
- **Status:** VERIFIED (source), NOT TESTED live.
- **Minimal correction:** route every `getCloudService*` call through
  `buildCloudDispatchRequest` + `authorizeCloudDispatchWithConsent` with the
  correct surface and `cloudDispatchRecipients()`; for a repair, pass the turn's
  authorized recipients and refuse when the repair recipient is not covered.
- **Regression:** a source-level guard enumerating every `getCloudService*` call
  site and requiring a consent call; a denied grant dispatches zero requests; a
  repair on a grant naming provider A never reaches provider B.

### P1-03 — Missions and event watches are reported armed while they cannot run
- **Agent:** A5-F1. **Subsystem:** commitments / proactive runtime.
- **Files:** `src/renderer/lib/toolExecutor.ts:12647-12755`,
  `:12835-12879`; `autonomousAgent/index.ts:111-129`;
  `AutonomousAgent.ts:279-282,592-604`;
  `useAiSettingsStore.ts:253-255,339-346`;
  `commitmentRuntime.ts:19-24`.
- **Expected:** a commitment the user is told is armed is actually evaluated, or
  the reply states that monitoring is off.
- **Observed:** `create_mission` returns "Mission created — I'll keep on …" and
  `watch_for_event` returns "I'll let you know …" unconditionally. Missions are
  evaluated only from the proactive loop, and event triggers start only inside
  `AutonomousAgent.start()`, which requires `autonomousAgentEnabled` (default
  **false**, fail-closed). No handler checks or qualifies this.
- **Impact:** a PM believes an RFI/deliverable is watched; it never fires until
  monitoring is enabled. Silent.
- **Severity:** **P1**. **Confidence:** high. **Status:** VERIFIED (source).
- **Minimal correction:** read the live autonomy decision in both handlers and
  either refuse creation or return a truthful "created, but proactive monitoring
  is off and will not evaluate it" result.
- **Regression:** monitoring OFF → create Mission/watch → response states
  dormancy and promises no future notification.

### P1-04 — Release baseline and provenance are not reconciled
- **Agent:** A9-F9 / PROV. **Subsystem:** release process.
- **Files:** `package.json:3`, `src-tauri/Cargo.toml:3`,
  `src-tauri/tauri.conf.json:5`; `release-archive/v3.79.38-rc.1/*`.
- **Expected:** the installed binary, the archived source identity and the
  current source agree, and a version-consistent candidate can be built.
- **Observed:** the archive records HEAD `98c9958` / tree `ba155c6`, but that tree
  declares **3.79.37**; the version-consistent commit is `6bc537d` / tree
  `5d5c57b` (direct child, includes the documented retention correction). All five
  version owners still declare `3.79.38-rc.1`, so a fresh build is
  indistinguishable by version. No installer exists for HEAD; upgrade/rollback
  unverified.
- **Impact:** the release identity cannot be trusted; a candidate would inherit
  an ambiguous version.
- **Severity:** **P1** (release process). **Confidence:** high for the
  inconsistency; medium for the exact binary↔commit relation.
- **Status:** VERIFIED (source/metadata); provenance addendum written.
- **Minimal correction:** publish a provenance addendum (done), correct the
  archive metadata non-destructively, bump all five owners, and build an
  unbundled audit binary (done) before any NSIS package.
- **Regression:** an automated version/provenance consistency check.

---

## P2 — MEDIUM

| ID | Agent | Area | Summary | Status |
|---|---|---|---|---|
| P2-01 | A6-F2 | API integration | `/v1/tasks|transmittals|email-register` write through Rust with no lifecycle/approval/claim; frozen projects can receive rows. | VERIFIED (source) |
| P2-02 | A5-F2 | Notifications | Toast is fire-and-forget and reported `sent`; a failed Telegram push returns before the in-app chat record. | VERIFIED (source) |
| P2-03 | A5-F3 | Commitments | Mission/watch creation returns `notApplied` after the row may already exist (create succeeded, read-back failed), with no compensation. | VERIFIED (source) |
| P2-04 | A5-F4 | Approval durability | `agent_approval_save` failure is only `console.warn`; the card can vanish on restart with no visible warning. | VERIFIED (source) |
| P2-05 | A8-F1 | Credentials | Custom-endpoint API key is re-hydrated into the persisted zustand store at boot; `persist` has no `partialize`, so a plaintext key is at rest in WebView2 localStorage. | VERIFIED (source, Lead spot-check) |
| P2-06 | A8-F2 | Credentials | "DPAPI" claim is false: AES-GCM under a derivable key + user-readable salt; legacy plaintext values are never re-encrypted. | VERIFIED (source) |
| P2-07 | A8-F3 | Approval replay | One-shot approval is process-scoped; a failed delete + restart + second click can replay the write. | VERIFIED (source) |
| P2-08 | A1-F3 | Restore | `import_backup` can leave `foreign_keys = OFF` after a failed BEGIN/COMMIT. | VERIFIED (source, Lead spot-check) |
| P2-09 | A1-F2 | Migrations | A failed early `BEGIN…COMMIT` batch can leave an open transaction. | SUSPECTED |
| P2-10 | A1-F4 | Transactions | `with_transaction` does not roll back on panic despite its contract. | VERIFIED (code) |
| P2-11 | A1-F5 | Scheduled backup | No fsync; file-copy failures not recorded, so a backup missing files can report success. | VERIFIED (source) |
| P2-12 | A1-F6 | Restore | Dangling FK references are logged only, never surfaced as a failure. | VERIFIED (source) |
| P2-13 | A1-F7 | Scaffold | `create_project_from_documents` has no compensation; a later failure leaves a partial project. | VERIFIED (source) |
| P2-14 | A2-F1 | RAG | Only PDF/image are chunked+embedded; DOCX/XLSX/MD/TXT are keyword-only (XLSX documented; DOCX/MD not). | VERIFIED (source) |
| P2-15 | A2-F2 | RAG isolation | `search_knowledge_base` accepts an explicit KB id with no project-membership check; `list_knowledge_bases` returns every KB. | VERIFIED (source) |
| P2-16 | A2-F3 | RAG restore | Embeddings are excluded from backup with no Rust re-embed job; after restore semantic search is silently empty. | VERIFIED (source) |
| P2-17 | A2-F4 | RAG | A partially embedded document is marked `searchable`; failures are skipped. | VERIFIED (source) |
| P2-18 | A2-F6 | Provenance | A failed extraction still stamps `modality=native_text`, which reads as `observed`. | VERIFIED (source) |
| P2-19 | A2-F7 | Retention | Deleting a document leaves chunks/embeddings/asset/vision text/source bytes. **CORRECTED 2026-11-05** — see the status update below. | VERIFIED (source) |
| P2-20 | A2-F8 | Visibility | A failed ingest is invisible; the document was already stamped `completed`. | VERIFIED (source) |
| P2-21 | A2-F9 | Grounding | Document citations are prompt-only; no app verification that a passage supports the answer. | VERIFIED (source) |
| P2-22 | A3-F1 | Context | Portfolio turns silently lose the canonical snapshot and situation block (`missing_project_id`). | VERIFIED (static) |
| P2-23 | A3-F2 | Memory isolation | Focus is shared across projects (one main-chat id); the `search_communications` date shortcut returns the focused message with no project check. | VERIFIED (source, Lead spot-check) |
| P2-24 | A3-F3 | Memory | Rolling summary is dead/documented as active; long chats silently forget (local 2-turn window). | VERIFIED (static) |
| P2-25 | A3-F4 | Memory | `promote_memory` uses the base session id, not the project-scoped storage id; fails closed in project chats. | VERIFIED (static) |
| P2-26 | A4-F3 | JARVIS egress | Workers prefer DeepSeek Direct whenever configured, regardless of selected provider; no consent binding. | VERIFIED (source, Lead spot-check) |
| P2-27 | A4-F4 | Tooling | Gate admits write-capable tools advertised to nobody (`analyze_and_create_tasks`, `delete_*`, `send_telegram_message`, scaffold/link tools). | VERIFIED (source, Lead spot-check) |
| P2-28 | A6-F3 | Telegram/API | Telegram's POST to the Notebook API sends no `Authorization`; with a key configured every message 401s. Latent (no key setter). | VERIFIED (source) |
| P2-29 | A7-F1 | UI load | Failed register reads render "nothing recorded" (Email/CO/Transmittal/Notebook). | VERIFIED (source) |
| P2-30 | A7-F2 | UI load | Risk Register has no `try/catch`; a failed read is an unhandled promise and shows "no risks". | VERIFIED (source) |
| P2-31 | A7-F4 | Guard | `uiDiscipline` silent-catch guard is structurally vacuous; it cannot detect `console.error`-only catches. | VERIFIED (source, Lead spot-check) |
| P2-32 | A7-F5 | i18n | Many visible components remain English-only or Icelandic-only, including aria labels and Coordination toasts. | VERIFIED (source) |
| P2-33 | A9-F1 | Startup | Production renders a UI with no backend if `__TAURI__` is absent; adapter gives up in ~300 ms. | VERIFIED (source) |
| P2-34 | A9-F2 | Startup | Telegram/API can issue a tool request before the renderer bridge listener exists; waits 45 s. | SUSPECTED |
| P2-35 | A9-F4 | Startup | Migration failure is not a user-visible startup outcome (partial schema `Ok`, or `.expect` panic). | VERIFIED (source) |

---

## P3 — LOW

A1-F1 (early migrations continue), A1-F8 (dead `history_summary`), A1-F9
(unbounded `ai_operations_log`), A1-F10 (RFI number allocation), A2-F5 (PDF
chunk collapse, SUSPECTED), A2-F10 (byte-slice bound), A2-F11 (unbatched
embeddings), A2-F12 (metadata replacement), A2-F13 (silent semantic degrade),
A2-F14 (dead xlsx parser), A3-F5 (portfolio open-loop reads), A3-F6 (local
snapshot portfolio-wide), A3-F7 (silent memory read failure), A3-F8 (30 s stale
snapshot), A4-F5 (envelope reads pasted content), A4-F6 (compound widening by
design), A4-F7 (`wasApplied` fail-open), A4-F8 (mojibake comments), A5-F5 (JARVIS
cancel boundary), A5-F6 (event marked handled before evaluation), A6-F4 (client
`claim_scope`), A6-F5 (no Telegram update dedup), A6-F6 (public read routes), A6-F7
(`/v1/email-register` writes a note), A6-F8 (callback ack target), A7-F3 (project
"not found" on failed read), A7-F6 (mojibake arrow), A7-F7 (missing
`DATA_CHANGED`), A7-F8 (guard scope), A7-F9 (doc drift), A8-F4..F10 (approval
origin exemption, path junction, raw provider errors, key-length logs, rejection
path, guard realpath, non-cryptographic consent hash), A9-F3 (two ingest-reset
owners), A9-F5 (no UI quit control), A9-F6 (silent API bind failure), A9-F7
(foreign :8080 accepted), A9-F8 (fire-and-forget hydrate), A9-F10 (no IPC parity
guard), A9-F11 (acceptance gate transient failure), A9-F12 (broad CSP/fs caps
— for security review).

---

## Native acceptance regressions found in this audit

### N-01 — Lifecycle UI native gate fails 3 assertions at HEAD (P2)
- **Gate:** `.e2e-tauri/lifecycle-ui.mjs` on audit binary `AE564D01…C633`.
- **Result:** `❌ FAILED: 3 assertion(s) failed`, `EXITCODE=1`.
- **Failures:**
  1. `5b-container` — a frozen project's profile update is correctly refused
     (no profile stored), but the refusal names the request's authority
     (`I did not run "update_project_profile" — that change is not covered by the
     request's authority`) instead of the frozen state.
  2. `5b-switch` — `update_project_profile` aimed at the **active** resolved
     target did not apply while the conversation/page was on the frozen project.
     Expected `row.metadata.profile.contractType === 'E2E active target'`.
  3. `8b-container` — a closed project's status change is correctly refused, but
     the refusal names request authority instead of the closed state.
- **Interpretation:** the writes were **refused**, so this is not data loss or an
  authority bypass. It is (a) a refusal-specificity regression and (b) a
  resolved-target authority change: the instruction-write-gate / mutation
  authority appears to bind to the conversation's project (the frozen one) rather
  than the resolved target, or the request wording no longer settles a grant.
- **Status:** VERIFIED native; **root cause SUSPECTED** (needs a focused trace of
  `instructionWriteGate` + `mutationAuthority` on the `update_project_profile`
  path).
- **Impact:** a PM cannot update a resolvable active project from a conversation
  scoped to a frozen project; refusal reasons are less truthful. It also means the
  previously claimed "lifecycle 39/0" is not reproducible at HEAD.
- **Correction:** decide the intended contract. If resolved-target authority is
  intended, authorize the app-resolved target while keeping the on-screen frozen
  project protected; otherwise update the harness and document the tightened
  cross-project rule. In both cases, make the refusal name the lifecycle state
  when lifecycle is the cause.
- **Regression:** the lifecycle harness plus a focused unit for the resolved-target
  grant.

---

## Test / release hygiene

### F-TEST-01 — Full unit suite is not reproducible in one run (P2)
- `npm run test`: 549 files, **528 passed / 4 failed / 17 skipped**; 9,109 tests,
  **9,060 passed / 24 failed / 25 skipped**. All 4 failed files pass individually
  (**78/78**). Symptom: `toolExecutor` undefined after dynamic import under
  parallel load. This is the documented load-sensitivity, but it means a single
  green full-suite run cannot be produced on this machine.

### F-LINT-01 — ESLint exits non-zero on a test-only error (P2)
- `npm run lint`: **1 error**, `prefer-const` at
  `meetingExtractionRealModel.benchmark.test.ts:147`; 5,150 warnings. The
  Definition of Done requires 0 errors, so this gate is not met.

---

## Status update — P2-19 / A2-F7 (2026-11-05)

The finding above is preserved as found. It was reproduced and corrected in the development
tree (uncommitted; installed production remains `3.79.38-rc.1`).

- `knowledgebase_delete_document` and `knowledgebase_delete` now run the ONE purge
  (`commands/knowledge.rs::purge_one_document_in`): document row + `document_embeddings` +
  `ref_trees` + (when the asset is not shared) the `assets` row and every FK cascade; then
  app-owned files only. External originals and `artifact_publications`-referenced library files
  are retained.
- Retrieval revalidates the owning document at the end; the image inventory/re-analysis fail
  closed on an asset with no document; the renderer's live `vectorStore` index is cleared by
  the same UI path, by `delete_notebook` and by `undo_last`.
- **Pre-fix orphans are NOT destroyed by a migration** — they are unreachable but retained, and
  a future preview/confirmation cleanup is the right place to reclaim them.
- Native acceptance: `.e2e-tauri/document-deletion-lifecycle.mjs` **79/79** on an unbundled
  changed-source binary against an isolated data root (including whole-Notebook deletion through
  the real UI, a shared asset, invalid deletes and a legacy-style orphan); `lifecycle-ui.mjs`
  still passes.
- Contract: `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`. Evidence:
  `docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/`.

---

## Cross-cutting notes

- **No finding is certified by the same agent that found it.** Each P1 was
  independently re-read by the Lead Architect at the cited lines.
- **A passing unit test is not acceptance.** Gate results are recorded separately;
  where a gate was not run it is marked NOT TESTED.
- **P1-04 is a process blocker, not an application defect.** It does not by
  itself require code change, but it prevents a trustworthy candidate build.
