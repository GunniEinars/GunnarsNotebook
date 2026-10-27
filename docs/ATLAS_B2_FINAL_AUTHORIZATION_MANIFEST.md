# ATLAS B2 - SOURCE AND ACCEPTANCE MANIFEST

**Purpose:** make the complete B2 working-tree source identifiable and independently reviewable
without `git add -u`. This manifest distinguishes:

- **C** - created or changed by this correction (the authorization-boundary pass).
- **B** - pre-existing uncommitted B2 layer required by this correction (project intelligence,
  reliability fixes, consent UI, cloud-consent primitives). **Not created by this correction**; it
  must be reviewed as its own layer.
- **D** - documentation of the B2 layer.
- **X** - excluded from the correction commit: release-control files, generated artifacts,
  build output, rollback archives, benchmark JSONs and unrelated pre-existing files.

- Date: 2026-10-27 (updated for the **C8 documentation and source-control closeout**; C8 remains the
  current Global Atlas pending-Clear identity, C7 the historical Notebook pending-Clear boundary and
  isolated Clear-after-unmount record, C6 the remount/identity-keyed store correction, C5 the
  pending-Clear identity race and C4 the final M1/M2 closeout)
- Working tree: uncommitted, based on the frozen v3.79.37 RC tree
- Installed production: **v3.79.36 - untouched** (`C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe`,
  27,451,415 bytes, SHA-256 `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`)
- Frozen installer / RC: **untouched** (`release-archive/v3.79.37/Gunnars Notebook_3.79.37_x64-setup.exe`,
  9,446,896 bytes, SHA-256 `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C`)
- No commit, push, clean or discard performed.
- **Documentation closeout (2026-10-27):** the C7 report identity is corrected to
  `14A764C594D5A767BE969500E6CFCCCDCE92F671DA97DAF3DECD67D8BAF72B0B` (16,900 bytes), superseding
  the previously recorded `2AA75DD7...3218` (16,636 bytes); §8 is one consolidated, explicitly
  staged C/C2/C3/C4/C5/C6/C7/C8/B plan. No product source, test, harness, binary or build
  configuration was changed by this closeout.
- **C8 is the authoritative source/binary identity for the Global Atlas pending-Clear closure.**
  C7 remains the authoritative historical record of the Notebook pending-Clear submission boundary
  and the isolated Clear-after-unmount evidence; its acceptance binary is `ECD411FA...9792` (not
  `D8828B99...34FA`, which was the C7 pre-guard build). C6 remains the record of identity-keyed
  remount and asynchronous Clear completion; C5 remains the record of the mounted-navigation
  pending-Clear race; C4 remains the record of the durable Clear chat and named-project conversation
  closeout; C3 remains the record of the standalone surface-identity correction; C and C2 remain the
  record of the earlier authorization/isolation passes.

---

## 1. Acceptance binary identity

| Field | Value |
|---|---|
| Path | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Size | **27,697,309 bytes** |
| SHA-256 | `C0C8036B008014EC11D819B812581C53DA5032CBB334D473741BE0BC920D0CCE` |
| FileVersion | 3.79.37 (working-tree build; not installed) |
| Bundle | **none** - `tauri build --no-bundle`; no NSIS installer built |
| Superseded binaries | `ECD411FA...9792` (C7 acceptance binary, 27,696,285 bytes), `D8828B99...34FA` (C7 pre-guard build), `323BD1DE...8991` (C6), `70714E0A...5B9B` (C5), `4E252C9B...840A5` (C4), 27,695,773 bytes / `97476433...D80A0` (C4 sequence-guard build) and 27,695,261 bytes / `DB3ED7DD...64D32` (C3 standalone identity build), 27,693,725 bytes / `53931948...FC7CB` (C2 authorization/isolation build) and 27,693,725 bytes / `2B181707...8FEDC` (intermediate 600 s transport build) |

Build command:

```powershell
$env:PATH="C:\Users\goe\msys64\mingw64\bin;C:\Users\goe\nodejs;C:\Users\goe\.cargo\bin;$env:PATH"
$env:LIBRARY_PATH="C:\Users\goe\msys64\mingw64\lib"
$env:CPATH="C:\Users\goe\msys64\mingw64\include"
$env:CARGO_BUILD_TARGET="x86_64-pc-windows-gnu"
npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu
```

No `cargo clean` was run. The C5 rebuild completed in about 9m 49s; the C6 rebuild in about 14m 45s;
the final C7 rebuild (after the async-append generation guard) in about 13m 45s after a 1m 34s
renderer build. The C8 rebuild completed in **9m 28s** after a **56.08s** renderer build; no
installer or bundle was produced.

---

## 2. Changed files by layer (tracked modifications and new files)

> The tracked-modified subset is exactly the `M` entries of `git status --porcelain`. Rows marked
> **new** are untracked (`??`) and are enumerated with the other new files in §3; they belong to the
> same layer and are staged explicitly in §8. The classification below decides what belongs in the
> consolidated B2 commit.

### C - correction source / tests

| File | Role |
|---|---|
| `src/renderer/lib/agentController.ts` | follow-up gate, recipient-constrained dispatch, project-scoped snapshot, clear-chat, compression, legacy path, hybrid notices |
| `src/renderer/lib/cloudProviderFactory.ts` | recipient-constrained `FallbackCloudService`, live identity per attempt |
| `src/renderer/lib/communications/analysis.ts` | required live authorization; no provider call without it |
| `src/renderer/lib/communications/pipeline.ts` | batch authorization, prepare-before-authorize, truthful not-authorized outcome |
| `src/renderer/lib/communications/reviewNow.ts` | surface/conversation/signal forwarding, truthful report |
| `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` | background analysis source |
| `src/renderer/lib/rendererToolBridge.ts` | headless surface classification |
| `src/renderer/lib/toolExecutor.ts` | cloud-egress project boundary before execution + result check |
| `src/renderer/lib/visionInput.ts` | recipient-bound live identity check |
| `src/renderer/components/ai/ChatInterface.tsx` | vision request/dispatch recipients |
| `src/renderer/i18n/locales/en/ai.json` | consent bar keys (model/endpoint/fallback/counts/titles) |
| `src/renderer/i18n/locales/is/ai.json` | same, Icelandic |
| `src/renderer/i18n/locales/en/settings.json` | corrected cloud-egress disclosure |
| `src/renderer/i18n/locales/is/settings.json` | same, Icelandic |
| `src/renderer/tests/atlasRuntime.test.ts` | accepts the constrained dispatch shape |
| `src/renderer/tests/claimCheck.test.ts` | asserts the follow-up gate |
| `src/renderer/tests/cloudCertificationFixes.test.ts` | snapshot-scoping source assertion |
| `src/renderer/tests/communicationAnalysisCause.test.ts` | analysis requires a real grant |
| `src/renderer/tests/communicationIntelligence.e2e.test.ts` | E2E-23/24/25 consent/headless/background |
| `src/renderer/tests/historyCompression369.test.ts` | conversation-scope compression seed |
| `src/renderer/tests/sharedWriteAuthorityBoundary.test.ts` | non-UUID egress compatibility (no regression) |
| `src/renderer/tests/stage6ContextBundleCommunicationPath.test.ts` | analysis requires a real grant |

### C2 - B2 project-isolation + deterministic-timeout correction (C2 pass, historical)

| File | Role |
|---|---|
| `src/renderer/lib/atlasRuntime/toolScope.ts` | **new** code-grounded classification of every advertised tool (project / portfolio / global / target); runtime unknown fails closed; coverage guard |
| `src/renderer/lib/atlasRuntime/turnProjectScope.ts` | **new** ONE validated project scope for a turn; per-project history/summary egress rules; foreign project markers |
| `src/renderer/lib/toolExecutor.ts` | pre-execution scope gate, result-metadata + text backstop, `whats_next` undeclared project write removed |
| `src/renderer/lib/agentController.ts` | scope resolved once and used for snapshot/context/tools/consent; invalid scope withholds cloud; per-project transcript storage |
| `src/renderer/types/agent.ts` | `projectId` on history entries; `historyProjectId` |
| `src/renderer/components/ai/ChatInterface.tsx` | loads and clears the CURRENT project's transcript |
| `src/renderer/components/ai/CloudConsentBar.tsx` | `data-cloud-consent-scope`; project name required when project-scoped |
| `src/renderer/i18n/locales/en/ai.json` | portfolio scope is stated as "All projects (portfolio scope)" |
| `src/renderer/i18n/locales/is/ai.json` | same, Icelandic |
| `src-tauri/src/commands/ai.rs` | stream transport cap 300 s → **660 s backstop** above the renderer's 600 s total timeout |
| `src/renderer/tests/toolScopeCoverage.test.ts` | **new** completeness + predicate-consistency guard |
| `src/renderer/tests/b2ProjectIsolation.test.ts` | **new** real-executor cross-project disclosure/mutation tests |
| `src/renderer/tests/turnProjectScope.test.ts` | **new** identity resolution, history egress, standalone Tasks/RFIs/Risks |
| `src/renderer/tests/b2ProjectHistory.test.ts` | **new** per-project transcript isolation |
| `src/renderer/tests/jarvisFifthGateAuthority.test.ts` | fixture supplies the validated project row |
| `src/renderer/tests/stage6DurableRetentionIntegration.test.ts` | asserts the per-project storage key |
| `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` | route + Notebook project context assertions |
| `.e2e-tauri/atlas-b2-timeout-deterministic.mjs` | **new** deterministic timeout/cancel/recover/long-stream gate |
| `.e2e-tauri/atlas-b2-timeout-reliability.mjs` | real-Qwen characterization (timeout OR completion, truthful either way) |
| `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs` | J1-J3 outgoing-payload isolation probes |
| `.e2e-tauri/atlas-b2-consent-closure.mjs` | scope attributes + global portfolio scope check |
| `docs/ATLAS_B2_PROJECT_ISOLATION_CLOSURE.md` | this pass report |

### C3 - B2-RESIDUAL-01 standalone conversation identity (authoritative for this build)

| File | Role |
|---|---|
| `src/renderer/lib/agentController.ts` | `resolveSurfaceProjectScope` (same resolver + live rows), scoped clear + empty project tombstone, scoped grant revocation, RAG uses `effectiveProjectId` |
| `src/renderer/components/ai/ChatInterface.tsx` | route + surface identity, validated history load/send/clear/vision, fail-closed invalid identity, sequence guard, in-flight identity pin + abort |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | loads/clears the same project-scoped Notebook conversation it sends |
| `src/renderer/lib/cloudConsent.ts` | `clearCloudConsentForConversation(conversationId, projectId?)` - scope-filtered revocation/prompt close |
| `src/renderer/i18n/locales/en/ai.json` | unverified-scope refusal strings |
| `src/renderer/i18n/locales/is/ai.json` | same, Icelandic |
| `src/renderer/tests/b2ProjectHistory.test.ts` | controller clear semantics, legacy preservation, tombstone |
| `src/renderer/tests/b2StandaloneConversation.test.tsx` | **new** real `ChatInterface` + real controller history/clear/vision/in-flight tests |
| `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` | updated controller mock for the new scope call |
| `src/renderer/tests/projectOverviewController.test.ts` | **new** standalone RAG scope test |
| `src/renderer/tests/cloudConsent.test.ts` | **new** project-scoped clear/revocation tests |
| `src/renderer/tests/stage6KbScope.test.ts` | **new** Project A retrieval cannot search Project B linked KBs |
| `.e2e-tauri/atlas-b2-standalone-history.mjs` | **new** 29-check native standalone history/consent/persistence/clear acceptance |
| `docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md` | C3 handoff report |
| `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` | native standalone evidence |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/regression-before-after.md` | updated before/after + final gates (classified in §6) |

### C4 - final M1/M2 closeout (historical; superseded by C5/C6)

| File | Role |
|---|---|
| `src/renderer/lib/agentController.ts` | fail-closed durable clear, clear generation, explicit conversation identity, named-project mismatch refusal, effective-project message tags |
| `src/renderer/lib/atlasRuntime/turnProjectScope.ts` | conversation/project mismatch notices and unverified-conversation notice |
| `src/renderer/types/agent.ts` | internal `conversationProjectId` + `clearEpoch` on `AgentContext` |
| `src/renderer/components/ai/ChatInterface.tsx` | pins the displayed identity on every turn; failed clear keeps the thread and reports it |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | pins the displayed Notebook identity; reloads on project change; failed clear keeps the thread and reports it |
| `src/renderer/pages/Notebook.tsx` | a typed operation's selected project becomes the Atlas/display project |
| `src/renderer/i18n/locales/en/ai.json` | truthful clear-failure strings |
| `src/renderer/i18n/locales/is/ai.json` | same, Icelandic |
| `src/renderer/tests/b2ProjectHistory.test.ts` | injected clear failures, retry, stale-save suppression, portfolio named turn, mismatch refusal |
| `src/renderer/tests/b2StandaloneConversation.test.tsx` | real ChatInterface failed-clear UI/retry and pinned identity |
| `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` | Notebook conversation identity assertions |
| `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` | C4 handoff report |

### C5 - pending-Clear identity race closure (historical; superseded by C6)

| File | Role |
|---|---|
| `src/renderer/components/ai/ChatInterface.tsx` | pins the identity at Clear start; applies a successful clear only while that identity is still displayed; suppresses a failure toast after navigation; invalidates in-flight history reads |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | same rule for the Notebook surface, whose message store is keyed by conversation id only |
| `src/renderer/tests/b2StandaloneConversation.test.tsx` | deferred `conversation_save`/`conversation_load` race tests (A->B success/failure, A->B->A, portfolio, two clears, reload, stale read) |
| `src/renderer/tests/b2NotebookClearIdentityRace.test.tsx` | **new** the same matrix against the real Notebook panel and real controller |
| `.e2e-tauri/atlas-b2-standalone-history.mjs` | test-harness cleanup corrected to `session.stop()` (the previous `session.quit()` is not a session method and could leak the driver chain); no assertion changed |
| `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` | C5 section (cause, correction, before/after, gates, limitations) |
| `docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/clear-identity-race.json` | C5 unit/before-after/native summary |
| `docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/SUMMARY.json` | C5 identity and gate update |

### C6 - Notebook remount and asynchronous Clear lifecycle (authoritative for this build)

| File | Role |
|---|---|
| `src/renderer/lib/conversationIdentity.ts` | **new** the ONE durable/display conversation identity (`conversationStorageId`) |
| `src/renderer/lib/agentController.ts` | imports the shared identity helper; no behavioural change to persistence, clear generation or named-project handling |
| `src/renderer/store/useNotebookChatStore.ts` | identity-keyed messages/streams/pending responses; per-identity clear generation; `recordConversationCleared` |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | all store calls keyed by conversation+project; history reads gated by live instance/identity/generation; Clear component effects gated by live instance + displayed identity + clear attempt + dialog identity |
| `src/renderer/tests/b2NotebookRemountLifecycle.test.tsx` | **new** real-component/real-store/real-controller deferred-IPC remount and Clear lifecycle matrix |
| `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` | C6 section (§8) and C5 limitation supersession |
| `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/` | C6 before/after logs, five native reports, preserved C5 evidence, `SUMMARY.json` |

### C7 - Notebook pending-Clear submission boundary and isolated Clear-after-unmount evidence (historical Notebook closure; C8 is the current build identity)

| File | Role |
|---|---|
| `src/renderer/store/useNotebookChatStore.ts` | per-identity `clearingByConversation` + `clearAttemptByConversation`; `begin/endConversationClear`; `isConversationClearing`; `getClearAttempt`; clear-success drops the identity's loading flag; `startStream` writes are generation-gated per chunk, per pending response and in its error/finally paths |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | shared clearing subscription and visible `Clearing conversation…` status; Send/Enter/auto-send guard in `sendMessage`; dispatch-time re-check that withdraws an overtaken optimistic turn; clear lifecycle on the shared store with latest-attempt completion gating; stale `pendingResponse` cannot be applied after a clear |
| `src/renderer/i18n/locales/en/notebook.json` | `chatClearingConversation`, `chatClearInProgressTitle`, `chatClearInProgressMessage` |
| `src/renderer/i18n/locales/is/notebook.json` | same, Icelandic |
| `src/renderer/tests/b2NotebookClearLifecycle.test.tsx` | **new** real-component/real-store/real-controller deferred-IPC suite: Send/Enter/auto-send blocked, success/failure/retry, unmount/reopen, A→B→A, B independence, repeated attempts, delayed pre-clear read, in-flight response |
| `src/renderer/tests/b2NotebookClearAfterUnmountIsolation.test.tsx` | **new** controlled before/after that keeps C6's identity-keyed store and restores ONLY the old Clear completion, then restores the corrected source byte-for-byte |
| `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md` | C7 report: cause, implementation, lifecycle, before/after, regression, gates, limitations |
| `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/` | C7 before/after logs, gate logs, native logs and `SUMMARY.json` |

### C8 - Global Atlas pending-Clear submission boundary (current build identity)

| File | Role |
|---|---|
| `src/renderer/store/useGlobalChatClearStore.ts` | **new** Global-Atlas-owned in-flight bookkeeping only: per-canonical-identity clearing count, clear-attempt ordinal and clear generation; no transcript, no persistence |
| `src/renderer/components/ai/ChatInterface.tsx` | derives the displayed canonical identity; begins the Clear synchronously; visible clearing status; Send/Enter/attach/Clear blocked; `handleSend` guards at entry, after resolved-scope validation and immediately before dispatch; optimistic bubble appended only after the dispatch guard; generation + turn-token guards on stream/final/catch/finally writes; latest-attempt completion gating |
| `src/renderer/i18n/locales/en/ai.json` | `clearChatInProgress`, `clearChatInProgressTitle`, `clearChatInProgressMessage` |
| `src/renderer/i18n/locales/is/ai.json` | same, Icelandic |
| `src/renderer/tests/b2GlobalChatClearLifecycle.test.tsx` | **new** real-ChatInterface/real-controller deferred-IPC suite: Send/Enter/button while pending, success/failure/retry, B and portfolio independence, A→B→A, in-flight turn, delayed history read, overlapping attempts |
| `docs/ATLAS_B2_C8_GLOBAL_CLEAR_CLOSURE.md` | C8 report: proven defect, implementation, contract, before/after, gates, native results, limitations, identity |
| `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/` | C8 before/after, focused/full/Rust/lint logs, five native logs and reports, production snapshots and `SUMMARY.json` |

### B - pre-existing B2 layer (required by the correction)

| File | Layer |
|---|---|
| `src-tauri/src/commands/ai.rs` | project intelligence / cloud provider commands |
| `src-tauri/src/main.rs` | command registration |
| `src/renderer/components/notebook/EnhancedChatPanel.tsx` | notebook Atlas wait/consent surface |
| `src/renderer/components/performance/PerformanceMonitor.tsx` | B2 reliability |
| `src/renderer/lib/aiPerformanceTracker.ts` | B2 reliability |
| `src/renderer/lib/atlasRuntime/index.ts` | runtime exports |
| `src/renderer/lib/models.ts` | B2 reliability/model routing |
| `src/renderer/lib/ollamaService.ts` | local outcome / cancellation |
| `src/renderer/lib/projectIntelligence/index.ts` | project intelligence |
| `src/renderer/lib/projectIntelligence/overview.ts` | project intelligence |
| `src/renderer/lib/projectIntelligence/render.ts` | project intelligence |
| `src/renderer/lib/projectIntelligence/reviewWatermark.ts` | review watermark durability |
| `src/renderer/lib/projectIntelligence/types.ts` | project intelligence |
| `src/renderer/lib/registerStatus.ts` | status vocabulary |
| `src/renderer/lib/rfiStatus.ts` | RFI status |
| `src/renderer/lib/taskStatus.ts` | task status |
| `src/renderer/lib/textAiService.ts` | local timeout wording |
| `src/renderer/lib/toolResultPresentation.ts` | result presentation |
| `src/renderer/pages/Settings.tsx` | B2 settings surface |
| `src/renderer/tests/acceptanceIsolation.test.ts` | B2 acceptance isolation |
| `src/renderer/tests/emptyAnswerVisibility.test.ts` | B2 reliability |
| `src/renderer/tests/harnessLifecycle.test.ts` | B2 harness |
| `src/renderer/tests/jarvisFifthGateAuthority.test.ts` | B2 security layer |
| `src/renderer/tests/jarvisFinalH1Continuity.test.ts` | B2 security layer |
| `src/renderer/tests/jarvisH2WriteAuthorityFinal.test.ts` | B2 security layer |
| `src/renderer/tests/jarvisSixthGateH1.test.ts` | B2 security layer |
| `src/renderer/tests/jarvisSixthGateH2.test.ts` | B2 security layer |
| `src/renderer/tests/projectOverviewTool.test.ts` | project intelligence |
| `src/renderer/tests/rescheduleProject.test.ts` | B2 reliability |
| `.e2e-tauri/atlas-acceptance-chat-image-live.mjs` | B2 live harness |
| `.e2e-tauri/atlas-acceptance-ordinary-chat-live.mjs` | B2 live harness |

### D - documentation of the B2 layer

| File | Note |
|---|---|
| `AGENTS.md` | B2 sections already in the working tree; has pre-existing trailing whitespace |
| `CLAUDE.md` | same |
| `GEMINI.md` | same |
| `README.md` | B2 release notes |
| `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md` | prior B2 report |
| `docs/ATLAS_RUNTIME_CURRENT_STATE.md` | prior B2 state |

### X - exclude from the correction commit

| File | Reason |
|---|---|
| `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md` | release-control file; frozen RC identity must be decided separately |
| `release-archive/**` (untracked) | archived installers and rollback backups; never part of a source commit |
| `.e2e-tauri/*.json` benchmark reports (untracked) | generated benchmark evidence; not B2 source |
| `.e2e-tauri/deepseek-narrow-live.mjs`, `atlas-jarvis-costs.mjs` | unrelated exploratory tooling |
| `docs/acceptance-evidence/2026-10-25-*`, `docs/V3_79_37_*`, `docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md` | prior/installer evidence, not this correction |
| `src-tauri/target/**` | build output |
| `node_modules/**`, `.kilo/**` | tooling/cache |

---

## 3. Essential untracked B2 source (not in `git diff`)

### C - created by this correction

| File | Role |
|---|---|
| `src/renderer/lib/cloudDestination.ts` | recipient list, endpoint identity re-export, live identity |
| `src/renderer/lib/cloudEndpoint.ts` | the one endpoint identity |
| `src/renderer/tests/b2AuthorizationCorrection.test.ts` | adversarial authorization/egress/recipient matrix |
| `src/renderer/lib/atlasRuntime/toolScope.ts` | tool-scope classification registry |
| `src/renderer/lib/atlasRuntime/turnProjectScope.ts` | ONE validated turn project scope + history egress rules |
| `src/renderer/tests/toolScopeCoverage.test.ts` | classification completeness guard |
| `src/renderer/tests/b2ProjectIsolation.test.ts` | real-executor isolation regressions |
| `src/renderer/tests/turnProjectScope.test.ts` | identity/history/standalone regressions |
| `src/renderer/tests/b2ProjectHistory.test.ts` | per-project transcript regressions |
| `.e2e-tauri/atlas-b2-timeout-deterministic.mjs` | deterministic controlled-backend timeout gate |
| `.e2e-tauri/atlas-b2-consent-closure.mjs` | native consent acceptance |
| `.e2e-tauri/atlas-b2-local-wait-status.mjs` | native local-wait acceptance |
| `.e2e-tauri/atlas-b2-timeout-reliability.mjs` | native timeout/cancel acceptance |
| `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs` | native B2 scripted regression |
| `src/renderer/tests/b2StandaloneConversation.test.tsx` | **C3** real component + controller standalone identity tests |
| `.e2e-tauri/atlas-b2-standalone-history.mjs` | **C3** native standalone history/consent/persistence/clear gate |
| `docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md` | **C3** handoff report |
| `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` | **C3** native evidence |
| `src/renderer/lib/conversationIdentity.ts` | **C6** the ONE durable/display conversation identity |
| `src/renderer/tests/b2NotebookRemountLifecycle.test.tsx` | **C6** real-component remount and asynchronous Clear lifecycle regressions |
| `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/SUMMARY.json` | **C6** before/after, gates, native, integrity and source hashes |
| `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/preserved-c5/` | **C6** C5 evidence preserved before the C6 native re-runs |

### B - pre-existing B2 layer required by the correction

| File | Role |
|---|---|
| `src/renderer/lib/cloudConsent.ts` | the ONE consent/grant policy (extended by C) |
| `src/renderer/lib/useCloudConsent.ts` | React binding to the pending prompt |
| `src/renderer/components/ai/CloudConsentBar.tsx` | the ONE consent prompt (extended by C) |
| `src/renderer/lib/localModelStatus.ts` | truthful local wait states |
| `src/renderer/lib/assistantFinalContent.ts` | final-content filtering |
| `src/renderer/lib/dateOnly.ts` | date-only handling |
| `src/renderer/lib/atlasRuntime/projectOverviewRoute.ts` | deterministic project overview routing |
| `src/renderer/tests/assistantPresentationReliability.test.ts` | B2 acceptance |
| `src/renderer/tests/cloudConsent.test.ts` | consent policy |
| `src/renderer/tests/cloudConsentTestUtils.ts` | shared seeding (extended by C) |
| `src/renderer/tests/dateOnlyDeadline.test.ts` | B2 acceptance |
| `src/renderer/tests/localRequestOutcome.test.ts` | B2 acceptance |
| `src/renderer/tests/projectOverviewController.test.ts` | project intelligence |
| `src/renderer/tests/projectOverviewGrounding.test.ts` | project intelligence |
| `src/renderer/tests/projectOverviewRoute.test.ts` | project overview route |
| `src/renderer/tests/projectOverviewRouteMatrix.test.ts` | project overview route |
| `src/renderer/tests/reviewWatermarkDurability.test.ts` | review watermark |
| `src/renderer/tests/streamCancellation.test.ts` | B2 reliability |
| `src/renderer/tests/streamCancellationRace.test.ts` | B2 reliability |
| `.e2e-tauri/atlas-b2-final-remediation.mjs` | B2 real-model acceptance (pre-existing) |
| `.e2e-tauri/atlas-b2-reliability-closeout.mjs` | B2 reliability closeout (pre-existing) |
| `docs/ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md` | prior B2 report |
| `docs/ATLAS_B2_FINAL_CONSENT_CLOSURE.md` | prior B2 report |
| `docs/ATLAS_B2_FINAL_RELIABILITY_REMEDIATION.md` | prior B2 report |
| `docs/ATLAS_B2_RELIABILITY_CLOSEOUT.md` | prior B2 report |
| `docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md` | capability baseline |
| `docs/acceptance-evidence/2026-10-25-b2-closeout/**` | prior B2 evidence; retained on disk but excluded from this commit as X-class prior evidence (§8.8) |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/*` (except the four reports listed below) | prior/updated evidence |

### C - new documentation and evidence

| File | Role |
|---|---|
| `docs/ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md` | this correction report |
| `docs/ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md` | this manifest |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-scripted.json` | native scripted result |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/atlas-b2-consent-closure.json` | native consent result |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-local-wait-native.json` | native local-wait result |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-timeout-native.json` | native timeout result |
| `docs/acceptance-evidence/2026-10-26-b2-final-remediation/build-identity.json` | current binary + gate identity |

---

## 4. Hashes - essential source, tests, harnesses

All SHA-256, captured 2026-10-26 after the final build and runs.

| SHA-256 | Bytes | File |
|---|---|---|
| `234836A73B8F3104BDC5AD3E4127AE50F4DA5EEAEB00960913B1886387F22BC6` | 30136 | `src/renderer/lib/cloudConsent.ts` |
| `93FCD9255C9C5918857C7D15DEC62F3351E459D6AA318D13247B44F0247D06A4` | 4188 | `src/renderer/lib/cloudDestination.ts` |
| `60E52F040B13180048261DA7CC3FFA3BC4DD98F9E2010386F064F2AC3E4DB1E8` | 868 | `src/renderer/lib/cloudEndpoint.ts` |
| `307E39F091FEAD3951AA865BF1120334C170CD0DF737600E7D087EB3FB2A8C22` | 930 | `src/renderer/lib/useCloudConsent.ts` |
| `7E35F598E4B4307AC0AB7FFC9DDB02BF158FAEF8023800777E49419F571F25BA` | 5536 | `src/renderer/components/ai/CloudConsentBar.tsx` |
| `E4593B3D6A5F9C8479B9F0539F31A9FE05A6092396B52D2B868709EE0DD9B2F9` | 2149 | `src/renderer/lib/localModelStatus.ts` |
| `31F1138C04C89EC51D614C5FFD3CE24A4829156AD11A1BCEFF555A57FE3B0E4A` | 395748 | `src/renderer/lib/agentController.ts` |
| `BD1F24501DA24E24DA2C23A99C3DFDE9F6F239FB32DB7EA00689D1D78ABC8243` | 48914 | `src/renderer/lib/cloudProviderFactory.ts` |
| `A8CA9E3A27BC35E12E535034BDD4244151038AFC68028B6103146B0292F60328` | 22904 | `src/renderer/lib/communications/analysis.ts` |
| `134E3F8BFAC84E6CBF522A3E37E957BDBC772CDAE47D69F91880BAEA77CE4AA6` | 53396 | `src/renderer/lib/communications/pipeline.ts` |
| `EFB263259F93DB0EC9909A78C2782BB7878D781FB6338426533BF0B75DF4F343` | 13922 | `src/renderer/lib/communications/reviewNow.ts` |
| `EBCC9067A115586DD854122CFC5F41886A948788B194BCC1421DBBF710F86266` | 62018 | `src/renderer/lib/autonomousAgent/AutonomousAgent.ts` |
| `946436CBA81C4F0495C6642012C49F5BCB1BCAAAFA4C316C809B6A4D3211CA77` | 21153 | `src/renderer/lib/rendererToolBridge.ts` |
| `EF64A22AAF82C411AC04D095D5A944C1C13F4AF7880D36313257611F49D7C6CC` | 681311 | `src/renderer/lib/toolExecutor.ts` |
| `415E4E362E4DCE6EC35001DDA78CE7557EB3DBBCFB842D002B4008A9D74EA8FA` | 18107 | `src/renderer/lib/visionInput.ts` |
| `EBB1745EC0B9FD2137B90FC704C66D4A5FEC3DDF7A0B3D01260BEAE4585B5A9F` | 46978 | `src/renderer/components/ai/ChatInterface.tsx` |
| `750FF32FDB9E9A335784BD317E72380A00FF08D3C67A2167086E3A5A3600BB76` | 87023 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `F345A1CDF8E0260403030200617832D676FD7DB1584EC3A978E31AE1C9C9B660` | 8144 | `src/renderer/i18n/locales/en/ai.json` |
| `F1FFDAB5A240F383919D685239D6A48A376B002C4349314B2138B43598C44193` | 8783 | `src/renderer/i18n/locales/is/ai.json` |
| `F721BB53CD369C242A4DD513D162465BAD3E2539E2325ED38708447FD9E35DFD` | 34322 | `src/renderer/i18n/locales/en/settings.json` |
| `60486E73E3B3D6AD9B5C04A579B98DBAEAB17E565EBC15B7789F910A38B34235` | 37702 | `src/renderer/i18n/locales/is/settings.json` |
| `05F56411784436BE953703A4C03E22BAEC24106392304C8E350D2FC6B4D88410` | 11559 | `src/renderer/tests/b2AuthorizationCorrection.test.ts` |
| `A55EF80D2EE3E9AB1E501F9BF8D0508645159839128C5A34C91FFB99FE7D8373` | 11433 | `src/renderer/tests/cloudConsent.test.ts` |
| `432D4A287E365593742CE24022A18F5A90678C19604BD2B23768169760C0C53A` | 2762 | `src/renderer/tests/cloudConsentTestUtils.ts` |
| `4CE7DADCB284B1B8B6AB85F42E49F1E4F74F72ED547A0A4A7B41C03B307BE9C8` | 3779 | `src/renderer/tests/communicationAnalysisCause.test.ts` |
| `B0266106F85706898D8D4F78005C27375068AD8F6E4C1E3CCB30E48475453A1B` | 9377 | `src/renderer/tests/stage6ContextBundleCommunicationPath.test.ts` |
| `CF428472EA2968A2BB126E73F197370ECE55BFCD098279B2BCA469F8C2181976` | 80115 | `src/renderer/tests/communicationIntelligence.e2e.test.ts` |
| `599294A470B978E8074377A133F7182F27A8D6E47F697D3C9C2E59D124E3919A` | 34577 | `src/renderer/tests/claimCheck.test.ts` |
| `C33AB171B9B2F71ABC6D938D146E9A3B34357F081EBA68D560C7290495AFCAC1` | 39807 | `src/renderer/tests/atlasRuntime.test.ts` |
| `D16E74EBD08A855E349ACBB5918707E6C532CA11C16ED3C6182DFB20CB9B6370` | 12992 | `src/renderer/tests/cloudCertificationFixes.test.ts` |
| `1DB5F870694D0A7C6944FD5022D9D2CA0167C63E2D604C688B1B98B367254CB8` | 5164 | `src/renderer/tests/historyCompression369.test.ts` |
| `8FD1D0D69FA010ABF7196A200BED9AA489B3173BD02E73DBF7E02EA495FE75F8` | 22444 | `.e2e-tauri/atlas-b2-consent-closure.mjs` |
| `4BAFF4FC04CE4345955B923F1C356CE01B1E0B9995BB2E58F87244C5D518BE05` | 17804 | `.e2e-tauri/atlas-b2-local-wait-status.mjs` |
| `AAD27ED6A9984A199EAFF14993620DCB02B5595940A303808D4D27B237E61C98` | 29408 | `.e2e-tauri/atlas-b2-timeout-reliability.mjs` |
| `4A2F6056E32C933FF7F8453CB0EFAD4F82EAF98DA157D57E5E7AD3FB9DD310B0` | 42017 | `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs` |
| `E7C4E615A5B750FE5C9366925E1A71BE9C4C34498A335F8476CBC5FA43F57DFA` | 11332 | `src/renderer/lib/atlasRuntime/toolScope.ts` |
| `339D479F001A96E0014405091DF84BAF18D7A46C6F9E8B69841D90E08849F862` | 6211 | `src/renderer/lib/atlasRuntime/turnProjectScope.ts` |
| `56585E67EB4C696DBC868D07D3F34A938C8CD03A142F05ED701FBCD22517F23D` | 3726 | `src/renderer/types/agent.ts` |
| `16E988176347E8F8178EE5B4B9C4F79C53C17E834F8DD2728E60580531DEB472` | 76502 | `src-tauri/src/commands/ai.rs` |
| `C2686DDD655CA7B7B0C6F5CF31808FC2719AD0DB0055190848D1101941A534EE` | 5094 | `src/renderer/tests/toolScopeCoverage.test.ts` |
| `5C72F2AB10016104C9F17F67C7FCE148A6539113169C0918988EC1F2074FFEA6` | 8296 | `src/renderer/tests/b2ProjectIsolation.test.ts` |
| `0F68C87698AD9F614BC4C49C662E178720E383F2D7E0B8B1BBAAF9BCD8964C7E` | 6606 | `src/renderer/tests/turnProjectScope.test.ts` |
| `0D2C134EA1B3F4EB69F16D4CC248F31E027551EE53FDC6B4E419F2ACF9BCC712` | 3151 | `src/renderer/tests/b2ProjectHistory.test.ts` |
| `5BB982CDF07BBEF2BB5E66909AFBFB101A21B8AA44A17F4837EC2959ABC645AA` | 27781 | `src/renderer/tests/jarvisFifthGateAuthority.test.ts` |
| `221DC145F24121B03ACDD4D26B118668619B7F575318B6893F9C4DF84C530971` | 6065 | `src/renderer/tests/stage6DurableRetentionIntegration.test.ts` |
| `63E76B45F24457B81222CC940C124AAE1669EE06966BE5461C12BED9B83702BE` | 11742 | `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` |
| `65B61AF963EE1AFB16572A9A36F44E27454B92460F8E9D916BB55885C2599ECE` | 27436 | `.e2e-tauri/atlas-b2-timeout-deterministic.mjs` |

### C4 - authoritative hashes for the final M1/M2 closeout

These supersede the earlier rows for the same paths.

| SHA-256 | Bytes | File |
|---|---|---|
| `6D848095E0FE04DC8B7CFF3462C81D985B028E4A18BECA97E51E9993A84B7815` | 406940 | `src/renderer/lib/agentController.ts` |
| `92DC0FB4F3B7FA8489D6DD2038EFF04B0AB639F006B5EC4CF97CA0C1BF9BA3F4` | 7487 | `src/renderer/lib/atlasRuntime/turnProjectScope.ts` |
| `E99071D548D3E09B1349C7D6C9C0C02C4D71C86F3DB210B435A0CC68BD366831` | 4594 | `src/renderer/types/agent.ts` |
| `3A4F69FE9EF8204C80F9EA2F8A08FEFF641952C6124A5E232735E351B623B431` | 55384 | `src/renderer/components/ai/ChatInterface.tsx` |
| `688A390F5722FFC919556A82233F6E41B0C60B299A21F70AD374D60F886BADDB` | 90338 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `F73A85252CF450B4905BBBCD09EB558D1384A279E2B484D16A7C8A7FD974E6C9` | 80332 | `src/renderer/pages/Notebook.tsx` |
| `7F0F1C1C56B2500055D489642EE9AEE42C0E2A8C056C7191246D886912669938` | 8584 | `src/renderer/i18n/locales/en/ai.json` |
| `60DEDFFA49A33905AB41374EEB2BE088BE2086DD4192CCE317D1F9EFE6B40D07` | 9255 | `src/renderer/i18n/locales/is/ai.json` |
| `2CAE3679B7F69C29044A2EB984F269A7171850B1FC7D6BA58FB9B32E722B754F` | 14175 | `src/renderer/tests/b2ProjectHistory.test.ts` |
| `A749CFB4FBBF36269C58F113EB7A71F345C4AFAAD6806BE082E687FFAABA5D8A` | 21673 | `src/renderer/tests/b2StandaloneConversation.test.tsx` |
| `C7F59A78CB67C39BE0DCC06DD8DAC2AECEC4FAD345A0831D2D6769A474D1AC46` | 12505 | `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` |
| `4E252C9B7C5E943112B245CCF90C50CBA32A760A80EA1086ED17C04F987840A5` | 27695261 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |

### C5 - authoritative hashes for the pending-Clear identity race

These supersede the C4 rows for the same paths and are the current build identity.

| SHA-256 | Bytes | File |
|---|---|---|
| `F90403F4ED3B046723C7E6087FE06D3B39AA08573752A30D05EBC0D82698740F` | 56,499 | `src/renderer/components/ai/ChatInterface.tsx` |
| `5886F59B923210092DE5010133739E555216FDB33EC4D94AD7F423151DA00C9E` | 91,960 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `9CFDED29D75F8D74940FE67B0D3BDD994CF7E696B0F0852F71F8EB10011285C2` | 31,024 | `src/renderer/tests/b2StandaloneConversation.test.tsx` |
| `5C6EEC622758003A14D5EB1E11D5F8C9230FF95B93C873BCD9C4ECDDD20D4A30` | 15,652 | `src/renderer/tests/b2NotebookClearIdentityRace.test.tsx` |
| `CF73505E6FD99476394206F6F6CE1EAA5D6173FABD96546F892B008F67E6F069` | 26,689 | `.e2e-tauri/atlas-b2-standalone-history.mjs` |
| `70714E0A5145CDB927A083452929D9FEC262F4BB603011B951ECF20A63F15B9B` | 27,695,261 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| `7CCA7BE5EAA741612EF679DECC7FF37966252590372BFA9D1DE33212D693BA54` | 49,157 | `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` |
| `3FEF9E9746798D8FB9D3FA62D6194ADA4CC01BD4B0C7AB6FB8CD84ABE9BE0F59` | 7,609 | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/atlas-b2-consent-closure.json` |
| `E7D423B15819C080265E121ED98F69AA495643F693D8B9160ADC8919FC12840F` | 327,297 | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-scripted.json` |
| `C0777DCE54AFF76F4B5F2EA9B3F372949A1D204AA4F0C1C6FFF8C9FA1B67D37F` | 9,312 | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-local-wait-native.json` |
| `BFBFB891C1B57316C07F2B0CD0EDA82396391A27CD411BCA60B4E3AFD5A85E98` | 10,898 | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-timeout-deterministic.json` |

### C6 - authoritative hashes for the Notebook remount and asynchronous Clear lifecycle

These supersede the C5 rows for the same paths and are the current build identity.

| SHA-256 | Bytes | File |
|---|---|---|
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` |
| `06B93FDB65096374FF5447D07D0803F17F67C0F9866DA9EAC8DB7A67A5D0D498` | 11,280 | `src/renderer/store/useNotebookChatStore.ts` |
| `39E930583EB0D08969CD0A186577EBA75CE718FF0C9FA4421A987E216814A981` | 95,302 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` |
| `48706F6EA0145EB25F4B37DE8403EBFF135F7C03489E715FB370A2A7BA7AB8AA` | 18,476 | `src/renderer/tests/b2NotebookRemountLifecycle.test.tsx` |
| `323BD1DEA86F2B620C1F4894002C6B23A6DF051B8503AD5133C8976809278991` | 27,695,773 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| `7CDC5021501D17D10E008E507249BF230F5B9136F99E4A148FE61A9F1F614F30` | 49,157 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/standalone-history-report.json` |
| `CA86C2D712DD97258C6A6CFB2E13A0A4E7A07729CA11E386144867D8F5C63959` | 7,609 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/consent-closure-report.json` |
| `41EAF83C2136388C72582805F6A2889B156A8C16E201339A698736FD967DEDCC` | 327,296 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/scripted-isolation-report.json` |
| `FF92EBA8793B21DEE58A6DE43B8FCDD7918E1381A1AB13F45C23A592B1F52D79` | 9,305 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/local-wait-report.json` |
| `84F464E65D5CED1DAECEF2ADBB5C9CAC590C60A4CE73710FE202A16A115F969B` | 10,898 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/timeout-deterministic-report.json` |

### C7 - authoritative hashes for the Notebook Clear lifecycle closure

These supersede the C6 rows for the same paths and are the C7 build identity for the Notebook
closure. They are historical for the C8 build; the C8 section below is the current acceptance
identity. C7 adds no Rust, schema, migration, credential, Settings, provider or model change.

| SHA-256 | Bytes | File |
|---|---|---|
| `8F7509F2FFEEB476609D90B253F3FEFA5291645E758B25AC4391B4CF597F0F50` | 15,654 | `src/renderer/store/useNotebookChatStore.ts` |
| `5B4983F7C152570415E571529EFB1D9CCC5F314CC5380F376AD5D9C922320069` | 101,420 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `C3EE7950B5AEE20AC9160DDA2F8A02F85B896AD0F864943A8B667746CCDF595A` | 31,373 | `src/renderer/i18n/locales/en/notebook.json` |
| `AC80178948C2A804BB6BAA4A87E7960933A6CE1B67D45E550C988F1B422BC397` | 33,382 | `src/renderer/i18n/locales/is/notebook.json` |
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` |
| `CD91633C85FDC4F1DAE2521D9588CCF3FF13A2E95BB8349BF2515CC3B0716679` | 23,505 | `src/renderer/tests/b2NotebookClearLifecycle.test.tsx` |
| `9B7740D7FE347C97D0C7E556BCA688630ECDF67E7D56296457B851D3EB119ED7` | 11,171 | `src/renderer/tests/b2NotebookClearAfterUnmountIsolation.test.tsx` |
| `ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792` | 27,696,285 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` (C7 acceptance binary; historical, superseded by C8) |

### C8 - authoritative hashes for the Global Atlas pending-Clear closure

These are the current build identity for C8. C8 adds no Rust, schema, migration, credential,
Settings, provider or model change. The Notebook C7 implementation hashes above are unchanged.

| SHA-256 | Bytes | File |
|---|---|---|
| `329626EF12B63363DF18DEE060EB62A87F62AD5896E5170F48E68B33542D946B` | 66,799 | `src/renderer/components/ai/ChatInterface.tsx` |
| `5BE1C76AF312A42039FD0B86DACA87ED205AE9C263C613B2D8E49C79A7B1B558` | 3,435 | `src/renderer/store/useGlobalChatClearStore.ts` |
| `9800D1170CC1036ACE26298DA32B3626F592DDDE9DDA3A56C5E3EE2DA6971697` | 8,794 | `src/renderer/i18n/locales/en/ai.json` |
| `6F40D8F6B3959BAED214BD5F119D0AD71ABD09941ED6C3E7CD75F03A617C45F4` | 9,471 | `src/renderer/i18n/locales/is/ai.json` |
| `A88DDBED179DFB57FA2B86C3B0FBD6C50140B41563D3B5F19957D170955DF828` | 27,026 | `src/renderer/tests/b2GlobalChatClearLifecycle.test.tsx` |
| `48AFC935D4CBBA193A9275A3DE849B584199B721D0F022B4439D90B726A2BE42` | 782 | `src/renderer/lib/conversationIdentity.ts` (unchanged by C8) |
| `4D0DD06018857B5296951940D0F13312F9F003524AB5C6E1E681853AE64B3B86` | 406,543 | `src/renderer/lib/agentController.ts` (unchanged by C8) |
| `C0C8036B008014EC11D819B812581C53DA5032CBB334D473741BE0BC920D0CCE` | 27,697,309 | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` (C8 acceptance binary) |

### C3 - authoritative hashes for the standalone identity correction

These supersede the earlier rows for the same paths and are themselves superseded by C4.

| SHA-256 | Bytes | File |
|---|---|---|
| `C652E607DFCC1CE1F490B3872BE645A9FA9D9B9EDE755E4242F29C6E459E56B3` | 398939 | `src/renderer/lib/agentController.ts` |
| `1DB1A24158E22853551A3E334A357DA9F2D809742D1880D5AFAABD7E5C677C3A` | 54460 | `src/renderer/components/ai/ChatInterface.tsx` |
| `0206CE00E1C51FCBFC9266E96E872D06B6A35496D63419D845A31CC6A1EABF95` | 87321 | `src/renderer/components/notebook/EnhancedChatPanel.tsx` |
| `41F8FB5B9255916C993F7E7BD2BFB8DD798A6F73A0FF5B4F3F8C522233F4E7E3` | 30864 | `src/renderer/lib/cloudConsent.ts` |
| `E265C996C53393EC4C57486B52B42A2D872AB6E3F16419535F0FAEF6348E6A2E` | 8370 | `src/renderer/i18n/locales/en/ai.json` |
| `175A48FEE689B36B8C7EE7DAB9026964CB6C3A71B1D92B3C6AD6B47468B7CA7D` | 9033 | `src/renderer/i18n/locales/is/ai.json` |
| `D7854A7D42B3ECCD324946B5CF57B95599AE4F5564FE4E9EF7CC22FC838C2D02` | 6315 | `src/renderer/tests/b2ProjectHistory.test.ts` |
| `BAD26B65E25E6CC3B91913401EA15F3EEBEF5CD3F07FB82D03A35DA9A598F300` | 18678 | `src/renderer/tests/b2StandaloneConversation.test.tsx` |
| `2AE674735B91E9E4868B4ADFBFC7EEB4D991806CADD696862DA95E3C46D84D20` | 12179 | `src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx` |
| `E043C3924010EFF122D94340CFE3B1A1B5E917975C96AF782D54E9F4ADAE27EC` | 42078 | `src/renderer/tests/projectOverviewController.test.ts` |
| `143AE34B9161C6F91D4A5886A0B651DE260F59A5099817F2BBB0FC86AED70820` | 13309 | `src/renderer/tests/cloudConsent.test.ts` |
| `EBE21DCF839B2A3267E0732DA7A6E4457F8F70D73305324E145F411071A7D603` | 3421 | `src/renderer/tests/stage6KbScope.test.ts` |
| `589B8E001BA2440D55B2A17F7E9ACF904604C3349329BC368E123D7FD2020911` | 26689 | `.e2e-tauri/atlas-b2-standalone-history.mjs` |
| `DB7D7C690223A681E0F4756EA8536DB5E734F1EADE2E7F87D1EF698E647693AA` | 13805 | `docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md` |
| `F64791C7A4A1BCF22C55CE608C58A334F748E056A61D8CACD5E0EC30CE850BF5` | 11039 | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/regression-before-after.md` |

---

## 5. Hashes - report, evidence, binary

| SHA-256 | Bytes | File |
|---|---|---|
| `18F82DF59C62580ACD5890091E1BDCA27435B3AD0F167706CE9B93A63A01C483` | 24396 | `docs/ATLAS_B2_PROJECT_ISOLATION_CLOSURE.md` (C2 report + C3 supersession note) |
| `88C05A38A79C2D73E5DCC99B43E514BAAA09D494D7CE33F83A5CDA4E5CA034B1` | 327297 | `.../report-scripted.json` (C3 run) |
| `1AF7BF76BEDD46648FAA27EBFF56F3CE43EDE50862002996DF1D95E2583FFED2` | 7609 | `.../atlas-b2-consent-closure.json` (C3 run) |
| `4C67FD9037239E371AC4054940671EFC0EC57B177F40C932367D34FFBC7641A3` | 9264 | `.../report-local-wait-native.json` (C3 run) |
| `7A11DB11A831C622E82E269A322FA7FE512BD729840A6677E35F4948D1456215` | 18748 | `.../report-timeout-native.json` (prior C2 characterization) |
| `1BB2C8681ABDD2F58A790EAC4E66B1B06FBADF554D52EC969BB51BA6D784028D` | 10897 | `.../report-timeout-deterministic.json` (C3 run) |
| `5495F8933F786B613E34020904979015CCB24F69F2BD327B73B3EED946F7D481` | 1996 | `.../build-identity.json` |
| `42845B8D51CD8A5106D6E9089B3631A4DA58AE8F4237325DA8C386B2976E5849` | 49156 | `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` (C7 run; current canonical path) |
| `DB7D7C690223A681E0F4756EA8536DB5E734F1EADE2E7F87D1EF698E647693AA` | 13805 | `docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md` |
| `F64791C7A4A1BCF22C55CE608C58A334F748E056A61D8CACD5E0EC30CE850BF5` | 11039 | `.../regression-before-after.md` |
| `DB3ED7DD7A94C7A0A9FC4720B6D6B7374EF284FEADAD8566054D478F33664D32` | 27695261 | C3 `gunnars-notebook.exe` (superseded by C4) |
| `AD54924FB610495F1655067B5106EBBF8B9C66586DEE1001A8CC3A4B58B7F47E` | 11601 | `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` (C4) |
| `147F326F042B65E2113ADA6E6D051E42C0861EE2FAC6EC01206717D5F96FCCD9` | 3194 | `docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/SUMMARY.json` (C4) |
| `4E252C9B7C5E943112B245CCF90C50CBA32A760A80EA1086ED17C04F987840A5` | 27695261 | C4 `gunnars-notebook.exe` (superseded by C5) |
| `70714E0A5145CDB927A083452929D9FEC262F4BB603011B951ECF20A63F15B9B` | 27695261 | C5 `gunnars-notebook.exe` |
| `F143BC47C8DF3685562CB8D61952F1734D5F2A7598BD6DBD72AB77CEA93E72FE` | 18848 | `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` (C5) |
| `B0D33D22F0230CA93642181FA0D0025177C26B4B5813CE19E891526103B92037` | 5411 | `docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/SUMMARY.json` (C5) |
| `3069DCAD1ADB62671E45BF0EEE18AFAD5C83E6A457C725F70F78BFCA4141BAA9` | 5507 | `docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout/clear-identity-race.json` (C5) |
| `16C1C73355CAC32C85E0618738BC62DEF9009655653A10C58DF9F535DEDF6312` | 28679 | `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` (C6) |
| `CAC1574A1DDE75D1FD1A126230B80875326090655481BCBA66B2DB1C0624027C` | 6347 | `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/SUMMARY.json` (C6) |
| `14A764C594D5A767BE969500E6CFCCCDCE92F671DA97DAF3DECD67D8BAF72B0B` | 16900 | `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md` (C7; current) |
| `4615A46BF065B25A02F800EF497C8CAF23DF2FCDEA60EB5CBB2DB839F98F2AD6` | 13923 | `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/SUMMARY.json` (C7) |
| `5A49855C43A70E77C489509E50565B85A8F75E1BF133F5CDA32EBF2FA4E7B9B4` | 34449 | `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` (C7) |
| `E754480767277216B9DA8B30359EF9DA6607E0C4D25958ADB608BED9FE8FD0BB` | 15138825 | `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/full-renderer-unit.txt` (C7 green, consent file excluded) |
| `214B764D9AAD58F1E162C6D06F57938FBDBEFB3D541FCB817CEA9F87CB91932C` | 26760 | `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/b2StandaloneConversation-alone.txt` (C7 green, timing-sensitive file alone) |
| `1DD26F9C6048376BDC3C808B597563D5A4C897BAE5BABD4326E6345C79343AD4` | 15163016 | `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/full-renderer-unit-default-parallel.txt` (C7 timing failure, preserved) |
| `ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792` | 27696285 | C7 `gunnars-notebook.exe` (C7 acceptance binary; historical, superseded by C8) |
| `2DA9491EA8DFD1A373ACC24E8E50E7B39556BD69E7B664FDA98DFC4BB31C259F` | 17412 | `docs/ATLAS_B2_C8_GLOBAL_CLEAR_CLOSURE.md` (C8) |
| `F9848A52CB116AD8C54772E3E29D38C2F99B00855A4EFAA0DC1993C5F7F31B0F` | 13253 | `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/SUMMARY.json` (C8) |
| `D644D9843BF17A7E798C83F218173118855DD871C5D2AAAE9E4EA9F186F989DA` | 14620 | C8 `global-clear-before.txt` (pre-fix failure) |
| `80282B9FE98CDB1D155F3390738F92B782C2AEF4392328AFC142473DDC55E705` | 52500 | C8 `global-clear-after.txt` (post-fix 8/8) |
| `4F3DB4A1CD81BF691F92E4B6975BB6AFEFB0D1692948D92A5703993FDE6465CA` | 243942 | C8 `focused-b2-set.txt` (131/131, final source) |
| `B641A69C6BD77510B281C5388261FC23BD410261D3F6140AEA5D51D578F12058` | 30448960 | C8 `full-renderer-unit-excluding-consent.txt` (green) |
| `F5CE5A27B75AE2D21C8FF55D144A7F13E3ADA54C4E432152726791B0D1ABBA23` | 50758 | C8 `b2StandaloneConversation-alone.txt` (22/22) |
| `6E4261DC188C6A1F087656DFDF326E48F9054F2B2CD642A8F9773D3C5F0D06D9` | 116548 | C8 `rust-suite.txt` (581/581) |
| `D4933B50424164BEA41F92DDFFFF16080F54C3FB310EF9B09100487E5D1C622E` | 1058700 | C8 `eslint-full.txt` (0 errors) |
| `9B8E8496CADD0A97C675CC5B4E6ED43B87152AC6C9AEBB88FF95D2BD1A1776E4` | 2840 | C8 `ps1-lint.txt` (19 clean) |
| `C130C2C90C43CD3BBE28A7DA31FB1062399C277893A029725183B2E0F79F8C9B` | 1104 | C8 `prod-snapshot-comparison.json` (no change) |
| `8C1CB26EB7D0F16A7CE46501EFEF20721325838E1FC0BDE00689F80BAC69C434` | 105610 | C8 `build-unbundled.txt` |
| `52CFC4A4A63CFA3B4DB4DAD27F0916ACC06F16939C1FF586515739E46ED00443` | 49157 | C8 `native-standalone-history.json` (29/29) |
| `C33CB70BAA9B15ABE188D5FF91183CBE0623A94ADDE2C4DD73FCBBB74ED389E2` | 7609 | C8 `native-consent-closure.json` (16/16) |
| `7E5F6EDF7EBE81B4CC44C0869D819E1881781184E0752156FDD0DE43B8826AC2` | 327296 | C8 `native-scripted-isolation.json` (26/26) |
| `4AC4CDA065FA88DCA7C4DB18398A1539537B7682EC793BD2C589492C403EB012` | 9311 | C8 `native-local-wait.json` (13/13) |
| `A2DC3B124454EDC29F9E33B94BFD3B2A17A96D9DA816D609773E38146A03F6D4` | 10897 | C8 `native-timeout-deterministic.json` (18/18) |
| `BCE49E8DD005DE7DF0493D68B8D67910EF8E2B5483F220BB4C1F9498268BD5C5` | 30502938 | C8 `full-renderer-unit.txt` (untrimmed parallel run; 2 known consent-timing failures, preserved) |
| `130AFA9518508E327EACFF72C15835A240EF064E4852C9D56CD5763AE8DED03B` | 30499746 | C8 `full-renderer-unit-2.txt` (second untrimmed parallel run; same 2 failures, preserved) |
| `A2DB434836AEB70408D7A56020CDDE40A709636AACC8A887C70C06EFD5F56E54` | 7634 | C8 `eslint-changed.txt` (supporting gate log) |
| `BA8F376EF73BC64EF4252F480D1E423330A25EDB51FFA8A7DB74AE926CEB71B5` | 2166 | C8 `i18n-encoding.txt` (supporting gate log) |
| `F3380E5BCB8B1A3A8867FFC7566554E6A264B4B0532088CF75711C7020BEAA62` | 4898 | C8 `native-standalone-history.txt` (29/29) |
| `F2E02DCAD5E57A77A37C9436FA587ACA7B67AE9963EAA65140F23C37414062A7` | 7184 | C8 `native-consent-closure.txt` (16/16) |
| `6768695D4B6D43EACA075195B3BC650774FEF3DF35BA7F867A82320234A02547` | 13062 | C8 `native-scripted-isolation.txt` (26/26) |
| `A5E55F3C6D987DCB7B0FFC42A3313031CB7CA1D94964A22ABFCCDFFE0B63F900` | 5316 | C8 `native-local-wait.txt` (13/13) |
| `E11B6359A42E2D3E96E770975C71DF8FB96F5F7739E96BEDDF6383847E21D20E` | 7816 | C8 `native-timeout-deterministic.txt` (18/18) |
| `A376302BA0305652647D1DC5F972604EE348D3FF3EFA8E76D7BC7DBE74638840` | 479 | C8 `prod-snapshot-before.json` |
| `A376302BA0305652647D1DC5F972604EE348D3FF3EFA8E76D7BC7DBE74638840` | 479 | C8 `prod-snapshot-after.json` (byte-identical) |
| `C0C8036B008014EC11D819B812581C53DA5032CBB334D473741BE0BC920D0CCE` | 27697309 | C8 `gunnars-notebook.exe` (current acceptance binary) |

(`...` = `docs/acceptance-evidence/2026-10-26-b2-final-remediation`.)

> **C8 evidence set.** The authoritative C8 evidence is
> `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/` minus `preserved-prior/`. Every file in
> that set is listed above; `eslint-changed.txt` and `i18n-encoding.txt` are supporting gate logs
> produced by the same pass and are not entries in `SUMMARY.json`'s `evidenceHashes`. The
> `preserved-prior/` archive is an excluded duplicate/prior-run store (§8.8), not part of the
> authoritative C8 evidence.
>
> **C7 report identity correction.** The C7 report currently hashes to
> `14A764C594D5A767BE969500E6CFCCCDCE92F671DA97DAF3DECD67D8BAF72B0B` at 16,900 bytes. The
> previously recorded `2AA75DD7378CBF7A0A951A80A303876AF4AB69F576CFBFDDA2302B00199F3218`
> (16,636 bytes) is retained here as the earlier identity. The C7 acceptance binary remains
> `ECD411FA87AA31D20E78773D3858737029C02443706D8027F4746BF945119792` (27,696,285 bytes);
> `D8828B993D5CAD6A0100EF157058ABE52C851C437C2CAA666A7363A0358F34FA` is the C7 pre-guard build,
> not an acceptance artifact. The C8 binary is
> `C0C8036B008014EC11D819B812581C53DA5032CBB334D473741BE0BC920D0CCE` and is not presented as C7.
>
> **Standalone-history provenance.** `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json`
> is a mutable path and currently holds the C7 run (`42845B8D...`, 49,156 bytes), which matches the
> C7 `SUMMARY.json`. The earlier `C25F7181...` value recorded in this table was a prior run at that
> path and is superseded by the C7 record; it is not the current file. The C8 run is the separate
> copy `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-standalone-history.json`
> (`52CFC4A4...`, 49,157 bytes). Neither identity was overwritten to make the paths agree; see §6.1.

> Note: the manifest's own hash changes whenever this file is edited; the manifest is identified by
> its path and the report it accompanies, not by a self-hash.

---

## 6. Evidence provenance

| Artifact | Produced by | Environment |
|---|---|---|
| `report-scripted.json` | `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs` | isolated data root; localhost scripted provider; no cloud |
| `atlas-b2-consent-closure.json` | `.e2e-tauri/atlas-b2-consent-closure.mjs` | isolated root; localhost `openai-compatible` endpoint |
| `report-local-wait-native.json` | `.e2e-tauri/atlas-b2-local-wait-status.mjs` | isolated root; real Qwen3.5-4B / llama.cpp |
| `report-timeout-native.json` | `.e2e-tauri/atlas-b2-timeout-reliability.mjs` | isolated root; real Qwen3.5-4B / llama.cpp; **characterization (timeout OR completion)** |
| `report-timeout-deterministic.json` | `.e2e-tauri/atlas-b2-timeout-deterministic.mjs` | isolated root; controlled local backend on 127.0.0.1:8080 |
| `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` | `.e2e-tauri/atlas-b2-standalone-history.mjs` | isolated root/profile; real `/tasks` `/rfis` `/risks` controls; localhost OpenAI-compatible mock; no external inference |
| `regression-before-after.md` | this correction | pre-correction reproduction (11/12 UI, 2/3 controller) + post-correction gates |
| `build-identity.json` | this correction | binary hash + gate summary |

`report-scripted.json`, `atlas-b2-consent-closure.json`, `report-local-wait-native.json`,
`report-timeout-deterministic.json` and `docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json`
were re-run against the **C4** binary on 2026-10-27. `report-timeout-native.json` is the prior
real-Qwen characterization and was not re-run in this pass.

C4 native results: standalone history **29/29**, consent closure **16/16**, deterministic
timeout **18/18**, local wait **13/13**, scripted B2 **26/26**. Every harness reported the
production data and profile roots byte-identical before/after.

**C5 re-run (2026-10-27, C5 binary `70714E0A...5B9B`):** the same five native gates were re-run
and passed **29/29, 16/16, 26/26, 13/13, 18/18**; every harness again reported the production
data and profile roots byte-identical. The focused native A -> B-during-clear probe was
**BLOCKED** (release WebView2 exposes no CDP; page-script instrumentation cannot reach the app's
cached Tauri invoke). No production hook was added; the race is proved by the real-renderer
deferred-persistence suites. Details: `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` §7.

**C6 re-run (2026-10-27, final C6 binary `323BD1DE...8991`):** the five native gates passed
**29/29, 16/16, 26/26, 13/13, 18/18** and every harness reported the production data and profile
roots byte-identical. The new real-component remount suite failed **10/10 before the correction**
and passed **10/10 after**; the focused B2 set passed **97/97**; the final full renderer suite
passed **7,912 / 23 skipped / 0 failed** (464 files passed, 16 skipped); Rust **581 passed / 0
failed / 10 ignored**. The exact native unmount/remount Clear race remains un-instrumentable for
the same CDP/CSP reasons; no production hook was added. Details: `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md`
§8 and `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/SUMMARY.json`. C5 evidence is
preserved under that folder's `preserved-c5/`.

The native harnesses always write to their own canonical paths under
`docs/acceptance-evidence/2026-10-26-*`, so those paths are mutable run outputs. Their current state
is recorded in §6.1: the standalone report holds the C7 run, and the four final-remediation reports
hold the C8 runs. The C6 and C5 hashes in §4 are of the preserved copies under
`docs/acceptance-evidence/2026-10-27-b2-notebook-remount/`; they are not hashes of the current
canonical files.

**C7 re-run (2026-10-27, final C7 binary `ECD411FA...9792`):** the five native gates were run
sequentially against the rebuilt unbundled binary and passed **29/29 (standalone history), 16/16
(consent closure), 26/26 (scripted B2 isolation), 13/13 (local wait), 18/18 (deterministic
timeout/cancellation)**; every harness reported the production data and profile roots
byte-identical. The new Clear-lifecycle suite passed **9/9**; the controlled Clear-after-unmount
isolation failed **2/2 with only the old Clear completion restored** and passed **2/2 after the
byte-for-byte restore**; the focused B2 set passed **123/123**; the full renderer set passed
**7,923 / 23 skipped / 0 failed** (465 files / 7,901 tests with the timing-sensitive consent file
excluded, plus that file alone 22/22); Rust **581 passed / 0 failed / 10 ignored**; ESLint **0
errors**; PowerShell lint **19 clean**.

**C7 timing note (recorded separately, not a product failure):** the default parallel `npm run test`
run on this loaded workstation (65–83 % CPU with Microsoft Teams and Windows SearchHost active)
failed 2 of 7,946 tests, both in the unrelated Global-Atlas consent-timing suite
`b2StandaloneConversation.test.tsx` (`waitForPendingConsent` poll exhausted). That file passes 22/22
alone and 123/123 in the focused set, and no Notebook Clear path is involved. The failing log is
preserved as
`docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/full-renderer-unit-default-parallel.txt`;
the green runs are `full-renderer-unit.txt` and `b2StandaloneConversation-alone.txt`. A single-worker
full run is not a valid suite mode here (tests that share module-level state by design fail when
isolation is removed), so it is not used. Details: `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md`
§6 and `docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle/SUMMARY.json`. C6 evidence remains
under `docs/acceptance-evidence/2026-10-27-b2-notebook-remount/` and is not overwritten. The exact
native unmount/remount Clear race remains un-instrumentable for the same CDP/CSP reasons; no
production hook was added.

**C8 re-run (2026-10-27, C8 binary `C0C8036B...0CCE`, 27,697,309 bytes):** the five native gates
were run sequentially against the rebuilt unbundled binary and passed **29/29 (standalone history),
16/16 (consent closure), 26/26 (scripted B2 isolation), 13/13 (local wait), 18/18 (deterministic
timeout/cancellation)**; every harness reported the production data and profile roots
byte-identical. The new Global pending-Clear suite passed **8/8**; the focused B2/C7/C8 set passed
**131/131**; the full renderer set passed **7,931 / 23 skipped / 0 failed** in the established
two-part form (7,909 passed / 23 skipped / 466 files with the timing-sensitive consent file
excluded, plus that file alone 22/22); the untrimmed parallel run again failed only the same 2
consent-timing tests (7,929 passed / 2 failed), both green alone. Rust **581 passed / 0 failed / 10
ignored**; ESLint **0 errors** (4,562 standing warnings); PowerShell lint **19 clean**. The real
deferred-IPC reproduction showed the pre-fix tree dispatching the turn (1 dispatch, optimistic
bubble true, no warning) and the C8 tree refusing (0 dispatches, no bubble, warning true). Prior
C4/C7 evidence was preserved under `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/preserved-prior/`.
The standalone report was restored to its canonical path; the four final-remediation canonical
paths retain the C8 runs, and the C7 copies remain in the excluded archive. This storage-path detail
does not change any acceptance result; §6.1 records both identities without overwriting either.

Every native harness also wrote a production-integrity comparison; all were byte-identical.

### 6.1 Authoritative C7/C8 evidence and the mutable standalone-history path

The C8 evidence folder is the authoritative C8 record:
`docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/`, excluding `preserved-prior/`. Every
other file in that folder is staged in §8.6. The `SUMMARY.json` `evidenceHashes`, `sourceHashes`,
report hash and binary hash were re-read from the files for this closeout and all match.

`docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json` is written by whichever
native standalone-history harness runs last, so it is a mutable path. It currently holds the **C7**
run:

| Identity | Bytes | SHA-256 | Source |
|---|---|---|---|
| C7 standalone report (current canonical path) | 49,156 | `42845B8D51CD8A5106D6E9089B3631A4DA58AE8F4237325DA8C386B2976E5849` | starts 2026-10-27T15:31:42Z; matches C7 `SUMMARY.json` |
| C8 standalone report | 49,157 | `52CFC4A4A63CFA3B4DB4DAD27F0916ACC06F16939C1FF586515739E46ED00443` | `2026-10-27-b2-c8-global-clear/native-standalone-history.json`, starts 17:54:47Z |
| C6 standalone report | 49,157 | `7CDC5021501D17D10E008E507249BF230F5B9136F99E4A148FE61A9F1F614F30` | `2026-10-27-b2-notebook-remount/standalone-history-report.json` |
| C5 standalone report | 49,157 | `7CCA7BE5EAA741612EF679DECC7FF37966252590372BFA9D1DE33212D693BA54` | `2026-10-27-b2-notebook-remount/preserved-c5/report.json` |

The earlier `C25F718173EC0D3C7A49EAA99613306C3A31945FFFDAC54304C0A5F725A13DBA` value was a prior
run at this same mutable path and is superseded by the C7 record. It is retained in §5 as a
historical identity, not as the current file. **The C7 and C8 versions are both authoritative for
their own passes and neither was overwritten to make the path agree.**

The four mutable report paths under `docs/acceptance-evidence/2026-10-26-b2-final-remediation/`
currently hold the **C8** runs:

| Report | Current canonical (C8) SHA-256 | C7 SHA-256 (preserved only) |
|---|---|---|
| `atlas-b2-consent-closure.json` | `C33CB70BAA9B15ABE188D5FF91183CBE0623A94ADDE2C4DD73FCBBB74ED389E2` | `2CEF62F6F0846B4ED1EAA7919F2526840159ECCB41541496A93EA9078FF6A93A` |
| `report-scripted.json` | `7E5F6EDF7EBE81B4CC44C0869D819E1881781184E0752156FDD0DE43B8826AC2` | `94FF56CE7814B5560F7732D0C0A6D575627B98F3AE1A99336078B6187E4FAE2B` |
| `report-local-wait-native.json` | `4AC4CDA065FA88DCA7C4DB18398A1539537B7682EC793BD2C589492C403EB012` | `98FD39714319CFCDBAC7DF5ABEA2C35278FC1B61A95DF5EEA6E70723CF1E9D93` |
| `report-timeout-deterministic.json` | `A2DC3B124454EDC29F9E33B94BFD3B2A17A96D9DA816D609773E38146A03F6D4` | `D98E85AE6D1F71A91D48FFC49AE14BF97A2F6179241BB9C3B1CA08036D9A3282` |

The C7 copies exist under
`docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/preserved-prior/final-remediation/` and
match the C7 `SUMMARY.json` exactly. That archive is **excluded** from staging (§8.8), so the C7
copies of those four mutable paths are not re-committed; their identities and provenance remain
recorded in the C7 `SUMMARY.json` and in this table. The C8 report's sentence that prior evidence
was restored to its original directories is accurate for the standalone report only; for the four
final-remediation paths the canonical files retain the C8 runs. This is a storage-path
documentation discrepancy, not a missing, altered or unverified acceptance result. No file was
overwritten to resolve it.

The C6 `SUMMARY.json` records the C6-era hashes of
`src/renderer/store/useNotebookChatStore.ts` and
`src/renderer/components/notebook/EnhancedChatPanel.tsx`; C7 later changed both, and the C7 hashes
in §4 are current. The C6 and C7 `SUMMARY.json` files also record their own acceptance binary; the
build-output path now holds the C8 binary. Those historical binary identities are preserved in the
respective summaries and in §1/§5 and are not replaced by the C8 identity.

---

## 7. Commands that produced the evidence

```powershell
npx tsc --noEmit
npx vitest run --reporter=dot
# in src-tauri, with MSYS2 + Cargo on PATH:
cargo test -- --skip export_bindings --test-threads=1
npm run lint
npm run lint:ps1
node .e2e-tauri/atlas-b2-final-remediation-scripted.mjs
node .e2e-tauri/atlas-b2-consent-closure.mjs
node .e2e-tauri/atlas-b2-local-wait-status.mjs
node .e2e-tauri/atlas-b2-timeout-deterministic.mjs
node .e2e-tauri/atlas-b2-standalone-history.mjs
node .e2e-tauri/atlas-b2-timeout-reliability.mjs   # characterization only
```

The native harnesses were run **sequentially** to avoid the shared WebView2 profile lock.

---

## 8. Consolidated staging plan (not executed)

The earlier plan asked release control to decide whether the pre-existing B layer (B) joined this
commit. It must: the C/C2-C8 tree does **not** compile without B (`cloudConsent.ts`,
`CloudConsentBar.tsx`, the project-intelligence imports, the runtime exports). This section is
therefore **one** buildable B2 commit set, reconciled across C, C2, C3, C4, C5, C6, C7, C8 and B.
A path that several layers touched is staged once; the layer tables in §2-§3 record which pass
changed it.

**Stage explicitly. Never `git add -A`. Never `git add -u`.** The commands below use explicit
paths, or a directory whose complete contents are B2 evidence with no X-class member.

### 8.1 Application source (C, C2-C8 and B)

```powershell
git add -- `
  src-tauri/src/commands/ai.rs src-tauri/src/main.rs `
  src/renderer/lib/agentController.ts src/renderer/lib/cloudProviderFactory.ts `
  src/renderer/lib/cloudConsent.ts src/renderer/lib/cloudDestination.ts src/renderer/lib/cloudEndpoint.ts `
  src/renderer/lib/useCloudConsent.ts src/renderer/lib/localModelStatus.ts `
  src/renderer/lib/communications/analysis.ts src/renderer/lib/communications/pipeline.ts `
  src/renderer/lib/communications/reviewNow.ts src/renderer/lib/autonomousAgent/AutonomousAgent.ts `
  src/renderer/lib/rendererToolBridge.ts src/renderer/lib/toolExecutor.ts src/renderer/lib/visionInput.ts `
  src/renderer/lib/atlasRuntime/index.ts src/renderer/lib/atlasRuntime/toolScope.ts `
  src/renderer/lib/atlasRuntime/turnProjectScope.ts src/renderer/lib/atlasRuntime/projectOverviewRoute.ts `
  src/renderer/lib/assistantFinalContent.ts src/renderer/lib/dateOnly.ts `
  src/renderer/lib/conversationIdentity.ts src/renderer/lib/aiPerformanceTracker.ts `
  src/renderer/lib/models.ts src/renderer/lib/ollamaService.ts `
  src/renderer/lib/projectIntelligence/index.ts src/renderer/lib/projectIntelligence/overview.ts `
  src/renderer/lib/projectIntelligence/render.ts src/renderer/lib/projectIntelligence/reviewWatermark.ts `
  src/renderer/lib/projectIntelligence/types.ts src/renderer/lib/registerStatus.ts `
  src/renderer/lib/rfiStatus.ts src/renderer/lib/taskStatus.ts src/renderer/lib/textAiService.ts `
  src/renderer/lib/toolResultPresentation.ts `
  src/renderer/store/useNotebookChatStore.ts src/renderer/store/useGlobalChatClearStore.ts `
  src/renderer/types/agent.ts
```

### 8.2 UI surfaces and i18n

```powershell
git add -- `
  src/renderer/components/ai/ChatInterface.tsx src/renderer/components/ai/CloudConsentBar.tsx `
  src/renderer/components/notebook/EnhancedChatPanel.tsx `
  src/renderer/components/performance/PerformanceMonitor.tsx `
  src/renderer/pages/Notebook.tsx src/renderer/pages/Settings.tsx `
  src/renderer/i18n/locales/en/ai.json src/renderer/i18n/locales/is/ai.json `
  src/renderer/i18n/locales/en/notebook.json src/renderer/i18n/locales/is/notebook.json `
  src/renderer/i18n/locales/en/settings.json src/renderer/i18n/locales/is/settings.json
```

### 8.3 Tests

```powershell
git add -- `
  src/renderer/tests/acceptanceIsolation.test.ts `
  src/renderer/tests/assistantPresentationReliability.test.ts `
  src/renderer/tests/atlasRuntime.test.ts `
  src/renderer/tests/atlasUiProvenanceFifthGate.test.tsx `
  src/renderer/tests/b2AuthorizationCorrection.test.ts `
  src/renderer/tests/b2GlobalChatClearLifecycle.test.tsx `
  src/renderer/tests/b2NotebookClearAfterUnmountIsolation.test.tsx `
  src/renderer/tests/b2NotebookClearIdentityRace.test.tsx `
  src/renderer/tests/b2NotebookClearLifecycle.test.tsx `
  src/renderer/tests/b2NotebookRemountLifecycle.test.tsx `
  src/renderer/tests/b2ProjectHistory.test.ts `
  src/renderer/tests/b2ProjectIsolation.test.ts `
  src/renderer/tests/b2StandaloneConversation.test.tsx `
  src/renderer/tests/claimCheck.test.ts `
  src/renderer/tests/cloudCertificationFixes.test.ts `
  src/renderer/tests/cloudConsent.test.ts `
  src/renderer/tests/cloudConsentTestUtils.ts `
  src/renderer/tests/communicationAnalysisCause.test.ts `
  src/renderer/tests/communicationIntelligence.e2e.test.ts `
  src/renderer/tests/dateOnlyDeadline.test.ts `
  src/renderer/tests/emptyAnswerVisibility.test.ts `
  src/renderer/tests/harnessLifecycle.test.ts `
  src/renderer/tests/historyCompression369.test.ts `
  src/renderer/tests/jarvisFifthGateAuthority.test.ts `
  src/renderer/tests/jarvisFinalH1Continuity.test.ts `
  src/renderer/tests/jarvisH2WriteAuthorityFinal.test.ts `
  src/renderer/tests/jarvisSixthGateH1.test.ts `
  src/renderer/tests/jarvisSixthGateH2.test.ts `
  src/renderer/tests/localRequestOutcome.test.ts `
  src/renderer/tests/projectOverviewController.test.ts `
  src/renderer/tests/projectOverviewGrounding.test.ts `
  src/renderer/tests/projectOverviewRoute.test.ts `
  src/renderer/tests/projectOverviewRouteMatrix.test.ts `
  src/renderer/tests/projectOverviewTool.test.ts `
  src/renderer/tests/rescheduleProject.test.ts `
  src/renderer/tests/reviewWatermarkDurability.test.ts `
  src/renderer/tests/sharedWriteAuthorityBoundary.test.ts `
  src/renderer/tests/stage6ContextBundleCommunicationPath.test.ts `
  src/renderer/tests/stage6DurableRetentionIntegration.test.ts `
  src/renderer/tests/stage6KbScope.test.ts `
  src/renderer/tests/streamCancellation.test.ts `
  src/renderer/tests/streamCancellationRace.test.ts `
  src/renderer/tests/toolScopeCoverage.test.ts `
  src/renderer/tests/turnProjectScope.test.ts
```

### 8.4 Native harnesses

```powershell
git add -- `
  .e2e-tauri/atlas-acceptance-chat-image-live.mjs `
  .e2e-tauri/atlas-acceptance-ordinary-chat-live.mjs `
  .e2e-tauri/atlas-b2-consent-closure.mjs `
  .e2e-tauri/atlas-b2-final-remediation.mjs `
  .e2e-tauri/atlas-b2-final-remediation-scripted.mjs `
  .e2e-tauri/atlas-b2-local-wait-status.mjs `
  .e2e-tauri/atlas-b2-reliability-closeout.mjs `
  .e2e-tauri/atlas-b2-standalone-history.mjs `
  .e2e-tauri/atlas-b2-timeout-deterministic.mjs `
  .e2e-tauri/atlas-b2-timeout-reliability.mjs
```

### 8.5 Documentation

| Document | Layer |
|---|---|
| `docs/ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md` | C |
| `docs/ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md` | C (this file) |
| `docs/ATLAS_B2_PROJECT_ISOLATION_CLOSURE.md` | C2 (+ C3 note) |
| `docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md` | C3 |
| `docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md` | C4/C5/C6/C7 |
| `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md` | C7 |
| `docs/ATLAS_B2_C8_GLOBAL_CLEAR_CLOSURE.md` | C8 |
| `docs/ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md` | B |
| `docs/ATLAS_B2_FINAL_CONSENT_CLOSURE.md` | B |
| `docs/ATLAS_B2_FINAL_RELIABILITY_REMEDIATION.md` | B |
| `docs/ATLAS_B2_RELIABILITY_CLOSEOUT.md` | B |
| `docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md` | B |

```powershell
git add -- `
  docs/ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md `
  docs/ATLAS_B2_FINAL_AUTHORIZATION_MANIFEST.md `
  docs/ATLAS_B2_PROJECT_ISOLATION_CLOSURE.md `
  docs/ATLAS_B2_STANDALONE_IDENTITY_CORRECTION.md `
  docs/ATLAS_B2_FINAL_M1_M2_CLOSEOUT.md `
  docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md `
  docs/ATLAS_B2_C8_GLOBAL_CLEAR_CLOSURE.md `
  docs/ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md `
  docs/ATLAS_B2_FINAL_CONSENT_CLOSURE.md `
  docs/ATLAS_B2_FINAL_RELIABILITY_REMEDIATION.md `
  docs/ATLAS_B2_RELIABILITY_CLOSEOUT.md `
  docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md
```

### 8.6 Authoritative evidence

Stage the complete evidence directories below. None contains an X-class member. The C8 directory is
listed file by file because it also contains the excluded `preserved-prior/` archive.

```powershell
git add -- `
  docs/acceptance-evidence/2026-10-26-b2-final-remediation `
  docs/acceptance-evidence/2026-10-26-b2-standalone-history/report.json `
  docs/acceptance-evidence/2026-10-27-b2-m1-m2-closeout `
  docs/acceptance-evidence/2026-10-27-b2-notebook-remount `
  docs/acceptance-evidence/2026-10-27-b2-c7-clear-lifecycle

# C8 authoritative set: 27 files. preserved-prior/ is deliberately NOT included.
git add -- `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/b2StandaloneConversation-alone.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/build-unbundled.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/eslint-changed.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/eslint-full.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/focused-b2-set.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/full-renderer-unit-2.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/full-renderer-unit-excluding-consent.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/full-renderer-unit.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/global-clear-after.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/global-clear-before.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/i18n-encoding.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-consent-closure.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-consent-closure.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-local-wait.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-local-wait.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-scripted-isolation.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-scripted-isolation.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-standalone-history.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-standalone-history.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-timeout-deterministic.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/native-timeout-deterministic.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/prod-snapshot-after.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/prod-snapshot-before.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/prod-snapshot-comparison.json `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/ps1-lint.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/rust-suite.txt `
  docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/SUMMARY.json
```

Evidence totals: **74 files** - 13 (final-remediation) + 1 (standalone-history) + 2
(m1-m2-closeout) + 17 (notebook-remount, including `preserved-c5`) + 14 (c7-clear-lifecycle) + 27
(C8 authoritative). The source, tests, harnesses and documentation add **117 files**, for **191
staged paths** in total.

### 8.7 D-class documentation intentionally not staged

`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md` and
`docs/ATLAS_RUNTIME_CURRENT_STATE.md` are pre-existing B2 documentation, not C8 source or C8
acceptance evidence. They also carry pre-existing trailing whitespace (`AGENTS.md`/`CLAUDE.md`/
`GEMINI.md`/`README.md`). They are **not** in this commit. If release control wants them in the same
commit, treat them as a separate documentation cleanup and do not mix that cleanup into the C8
acceptance commit.

### 8.8 Explicit exclusions (never staged)

- `src-tauri/target/**` - build output, including the C8 acceptance binary. The binary identity is
  verified in §1/§5 and is not committed.
- `release-archive/**` - installers, rollback backups, RC manifests and `SHA256SUMS`, including
  `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`.
- `node_modules/**` and `.kilo/**` - tooling and cache.
- Generated benchmark reports: `.e2e-tauri/atlas-jarvis-benchmark-report.json`,
  `.e2e-tauri/claude-haiku-5.5-*.json`, `.e2e-tauri/deepseek-configured-*.json`,
  `.e2e-tauri/deepseek-direct-live-report.json`, `.e2e-tauri/deepseek-narrow-live-report.json`,
  `.e2e-tauri/gemini-3.1-flash-lite-*.json`, `.e2e-tauri/glm-5.3-flash-*.json`,
  `.e2e-tauri/mimo-v2.6-flash-*.json`, `.e2e-tauri/qwen3.5-flash-*.json`.
- Unrelated exploratory tooling: `.e2e-tauri/atlas-jarvis-costs.mjs`,
  `.e2e-tauri/deepseek-narrow-live.mjs`.
- Installer/earlier evidence: `docs/acceptance-evidence/2026-10-25-v3.79.37-isolated-installer/**`,
  `docs/acceptance-evidence/2026-10-25-b2-closeout/**` (prior B2 evidence, not the C8 acceptance
  record), `docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md`,
  `docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`.
- **Duplicated C8 archive:** `docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/preserved-prior/**`.
  This is the archive of prior C4/C7 copies, not the authoritative C8 set; see §6.1 for the
  provenance of the C7 copies it contains.
- Any other untracked file outside the lists in §8.1-§8.6.

The existing `docs/acceptance-evidence/2026-10-25-*` X-class exclusion is retained in full. The
prior `2026-10-25-b2-closeout` evidence is therefore **not** staged; the B2 acceptance record in
this commit is the 2026-10-26/27 evidence above. B-layer source, tests, harnesses and documentation
are staged because the tree does not build without them.

### 8.9 Read-only verification before committing

The closeout itself used read-only checks only. After staging, the reviewer should run:

```powershell
git diff --cached --name-only
git diff --cached --check
git -c core.whitespace=cr-at-eol diff --cached --check
npx tsc --noEmit

# expected: no output (no excluded class reached the index)
git diff --cached --name-only | Select-String '^(src-tauri/target/|release-archive/|\.kilo/|node_modules/|\.e2e-tauri/.*\.json$|docs/acceptance-evidence/2026-10-27-b2-c8-global-clear/preserved-prior/)'
```

**Known pre-existing whitespace condition:** the B-layer additions in
`src/renderer/lib/textAiService.ts` and the two `notebook.json` files contain CRLF line endings on
the added lines, so plain `git diff --cached --check` reports "trailing whitespace" on them. With
`core.whitespace=cr-at-eol`, the only remaining finding is a **blank line at EOF in
`src/renderer/lib/textAiService.ts`**. Both are pre-existing B-layer conditions, not C8 changes. Do
not edit product source inside this documentation closeout; if release control requires a clean
check, make it a separate B-layer cleanup commit.

### 8.10 Commit and post-commit

Commit exactly the staged set with the repository's standard message and the `Co-Authored-By`
trailer. **Do not push** until release control authorises it. Do not install, migrate production
data, launch installed production, or rebuild/replace the frozen v3.79.37 installer. Installed
production remains **v3.79.36** and the frozen installer remains untouched (§1, §6).


