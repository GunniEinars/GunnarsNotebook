# 07 — Test and Integration Coverage Matrix

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> Counts are the file/attribute inventory measured at HEAD. The B2 closeout's pass counts are quoted as **reported**, not re-run in this discovery.
> Native harnesses require a built binary (and often live providers or the real mailbox); they are not part of `npm test`.

---

## 1. Test layers

| Layer | Count | How it runs | What it proves |
|---|---|---|---|
| Renderer unit/guard tests | **483 files** | `npm run test` (Vitest, jsdom, `src/renderer/tests/**/*.test.ts[x]`) | pure rules, controller wiring with mocked IPC, source-shape guards |
| Rust tests | **592** `#[test]`/`#[tokio::test]` attributes | `cargo test -- --skip export_bindings --test-threads=1` | SQL migrations, commands, real on-disk SQLite, backup/restore drills |
| Native WebView2 harnesses | **87** `.mjs` (83 acceptance + 4 support) | `node .e2e-tauri/*.mjs` against a built binary | boot → IPC → Rust → SQLite → DOM; some drive real providers/mailbox |
| Live provider tests | `.live.test.ts` group | env-gated; skipped without keys | real provider request/response shape and tool calling |
| Benchmarks | `*.bench.test.ts`, `scripts/benchmarks` | not CI | model capability evidence, not release gates |

**Reported by B2 closeout (not re-observed here):** 7,625 renderer tests passed / 23 skipped (461 files; 445 passed, 16 skipped); 573 Rust passed / 0 failed / 10 ignored.

`vite.config.ts` uses `pool: 'vmThreads'` (Windows), 30 s timeouts for whole-tree guards, and includes `.live.test.ts` (those skip themselves without env).

---

## 2. Coverage by subsystem

Counts are *test files whose name matches the category*; categories overlap, so they do not sum to 483.

| Subsystem | Files | Representative guards | What is covered | What is not |
|---|---|---|---|---|
| Atlas runtime / intent / routing / tools | ~99 | `atlasRuntime`, `routing`, `atlasCapability`, `toolSelection`, `entityPreflight`, `toolInvariant`, `toolScopeCoverage`, `atlasPrompt`, `promptBudget`, `instructionBoundary`, `writeEnvelope` | deterministic decisions, subsetting, prompt budgets, identity coverage | real model choosing correctly on every phrasing |
| Claim / write authority / lifecycle | (same) | `claimCheck`, `claimBoundary*`, `writeAuthority*`, `mutationAuthority*`, `mutationProvenance`, `fieldProvenance*`, `projectWriteAuthority*`, `sharedWriteAuthorityBoundary`, `projectLifecycleAuthority` | the app refuses unauthorised/unsupported writes; claims corrected | every runtime surface (Telegram bridge writes are intentionally refused) |
| Tool executor / registers | ~58 | `crudAcceptanceMatrix`, `registerTargeting`, `registerStatusParity`, `targetResolution`, `confirmationHonesty`, `deleteContract`, `deleteIntegrityInventory`, `updateDiff`, `batchTaskUpdate` | resolution, refusals, no-op detection, read-back, status vocabularies | every one of 128 handlers line-by-line; long-tail handlers rely on schema/scope guards |
| JARVIS | 21 | `jarvisPhaseB`, `jarvisWorkerReliability`, `jarvisAttemptAccounting`, `jarvisLocalTransport`, `jarvisOfflineSecurity`, all gate suites | planner, workers, concurrency, pause/resume/cancel, approvals, restore, offline transport, authority | live provider performance; installed offline lane (RC only) |
| Artifacts / Work Products | 45 | `artifactDomain369`, `artifactEditOps`, `artifactPublish`, `artifactQualityGate`, `artifactNormalize`, `artifactContentPreservation`, `artifactRepair*`, `workProductQuality` | strict ids, whole-patch refusal, content fingerprint sequence, repair bounds, publish transaction | live model shape coverage for every provider |
| Communications / mail / assistant | ~29 | `communicationIntelligence.e2e`, `communicationSearch`, `communicationAssociation`, `communicationFindings`, `communicationProposals`, `progressiveSearch`, `assistantIdentity`, `assistantOpenLoops`, `assistantWorkingMemory`, `inboxWatcher`, `calendarWatcher` | exactly-once, association, evidence validation, proposals, search coverage | real Outlook/Graph parity (Classic COM only) |
| Registers (RFI/CO/risk/submittal/transmittal/procurement/coordination/deliverables) | ~30 | `rfiStatus`, `riskStatus`, `registerStatusParity`, `coordinationHeatmap`, `procurement`, `deliverableIssuance`, `rfiNumberBackfill`, `registerListGrounding` | status predicates, vocabulary parity, dates/money, chains | page DOM behaviour (native harness only) |
| Notebook / knowledge / RAG / vision | ~42 | `visionPipeline`, `visionProviderRouting`, `visionRevisionTraceability`, `notebookTemplates`, `searchReachability`, `costEstimate`, `stage5*`, `stage6KbScope` | retrieval scope, ingestion, vision routing/history, templates | xlsx semantic chunking (not implemented) |
| Data / backup / migrations | ~10 | `stage6DurableRetentionSqlite`, Rust `backup::*`, `migration_drill_*` (ignored), `durableState` | whole-DB backup coverage, restore idempotency, assertion chain, schema drill | install/upgrade path (BLOCKED, no disposable environment) |
| Automation / Playbooks / autonomy | ~20 | `autonomySafety`, `atlasAutoPause`, `playbookQuarantine`, `playbookApproval`, `playbookResume`, `repeatGuard`, `intentRunner`, `loopInvariants`, `loopToolReachability` | fail-closed defaults, quarantine, approval cards, cadence, repeat suppression | automatic Playbook execution (quarantined) |
| Cloud / models / settings | ~32 | `cloudConsent`, `cloudFallback`, `cloudProviders`, `cloudErrors`, `modelPicker`, `modelCatalogCache`, `reasoningBound`, `settingsCoverage` | consent binding, fallback, catalogue identity/price, settings reachability | provider billing truth; live rate-limit behaviour |
| Project / lifecycle / visibility | ~47 | `projectLifecycle`, `projectLifecycleAuthority`, `projectVisibility`, `projectOverview*`, `projectProfile`, `b2*` | fail-closed lifecycle, parked projects, B2 roll-up, isolation, Clear lifecycle | native B2 acceptance re-run |
| UI / i18n / formatting | ~16 | `uiDiscipline`, `i18nDiscipline`, `localeDiscipline`, `dateFormat`, `currencyFormat`, `noSelfRecursiveHelpers`, `settingsToggleRow` | no Intl locale dependence, no self-recursion, export discipline | visual/DOM quality of every page |
| Security / isolation | ~17 | `sandboxEnforcement`, `b2ProjectIsolation`, `fileWriteContainment`, `exportSecurity`, `domSinks`, `sourceEncoding`, `zeroclawRemoval` | CSP/export escaping, path containment, source encoding, project isolation | installer/Windows boundary |

---

## 3. B2-specific coverage (implemented at HEAD)

| Test | Assertion focus |
|---|---|
| `projectOverview.test.ts` | pure roll-up ground truth; deterministic; no percentage; cross-project drop; explicit unknowns |
| `projectOverviewTool.test.ts` | real `preflightProject` + real executor; named project wins; refusal on ambiguity/cross-project/failed reads |
| `projectOverviewController.test.ts` | deterministic route end-to-end through the controller; no model on six shapes |
| `projectOverviewRouteMatrix.test.ts` | route matrix for ordinary status questions |
| `projectOverviewGrounding.test.ts` | model-facing text contains ids/unknowns |
| `projectIntelligenceB3.test.ts` | B3 contract validation + absence of extractor/tool |
| `b2ProjectIsolation.test.ts` | real executor: `whats_next` / `list_contacts` cannot leak project B |
| `b2ProjectHistory.test.ts` | per-project transcript isolation (uses a mock for summary persistence — see D-01) |
| `turnProjectScope.test.ts` | precedence, invalid fail-closed, conversation mismatch |
| `toolScopeCoverage.test.ts` | every advertised tool classified |
| `b2AuthorizationCorrection.test.ts` | consent grants, recipients, fallback, egress scope |
| `b2StandaloneConversation.test.tsx`, `b2Notebook*Clear*`, `b2GlobalChatClearLifecycle` | identity, Clear races, remount, late saves |
| `reviewWatermarkDurability.test.ts` | review mark is durable and advances only on completion |
| `streamCancellation*`, `localRequestOutcome`, `emptyAnswerVisibility` | Stop, local wait states, empty-answer visibility |

Native B2 harnesses exist (`atlas-b2-*.mjs`). The B2 closeout reports PASS; they were **not re-run** here.

---

## 4. Rust coverage shape

- Command modules carry focused unit tests, often with a real on-disk SQLite (`commands::registers::contact_extraction_tests`, `commands::artifacts`, `commands::knowledge`, `database::concurrency_tests`, `backup::*`).
- Migration drills (`migration_drill_*`, `restore_drill`, `xlsx_drill`, `real_database` drills) are `#[ignore]` and require a copy path env var. They are evidence when run, not CI.
- `--test-threads=1` is required: register e2e tests share the global connection and race under parallel execution.

This discovery did not run `cargo test` (forbidden mutating native/database actions). The B2 report's 573-pass figure is the latest available evidence.

---

## 5. Native harness matrix (selected)

| Area | Harness |
|---|---|
| Smoke / boot / core pages | `smoke.mjs` |
| Atlas chat E2E | `atlas-e2e.mjs`, failure injection, routine skill, stage2/3/4 |
| Project lifecycle | `lifecycle-ui.mjs` (real controls, restart) |
| Artifacts/Work Products | `artifact-journey.mjs`, `atlas-acceptance-artifacts.mjs` (live) |
| JARVIS | `atlas-jarvis-phase-b.mjs`, `atlas-jarvis-live-deepseek.mjs` (live), offline lane harnesses |
| Autonomy safety / pause | `atlas-autonomy-safety.mjs`, `atlas-auto-pause.mjs` |
| Playbook approval | `atlas-playbook-approval.mjs` |
| Human approval | `atlas-master-final-approvals.mjs`, `atlas-master-acceptance.mjs` |
| B2 | `atlas-b2-timeout-deterministic.mjs`, consent closure, local wait, reliability, standalone history, scripted remediation |
| Model picker | `settings-model-picker.mjs` |
| Real mailbox | `atlas-acceptance-mailbox.mjs` (request from env) |
| Isolation | `isolated-data-root.mjs`, `graceful-quit.mjs` |
| Performance | `perf-large-project.mjs` |
| Working day | `day-in-the-life.mjs` |

Harnesses that boot a copy of the real database must run `neutralise-outbound.mjs` first (removes live Telegram credentials). This is a safety prerequisite, not a test assertion.

---

## 6. What is *not* adequately covered

1. **Installer / upgrade.** No disposable Windows environment; the isolated installer acceptance is BLOCKED. The upgrade path is UNVERIFIED.
2. **Live provider behaviour for every provider/model.** `.live.test.ts` skips without keys; model selection and tool calling on the installed build are not continuously proven.
3. **Page-level DOM regressions.** 14+ operational pages have no page-named component test; native harnesses cover a subset, not every tab/dialog.
4. **Telegram end-to-end.** `telegramChatPath` pins the source path; a live bot write is refused by design, so "write via Telegram" is not a working capability to test.
5. **Communications against Graph/New Outlook.** Only Classic Outlook COM is implemented; no parity test is possible.
6. **Cross-page cache coherence.** No global cache exists; the test suite does not simulate two mounted surfaces with a UI-originated write that does not emit `DATA_CHANGED_EVENT`.
7. **Full 128-tool handler semantics.** Scope classification is complete; behavioural coverage of the long tail is not.

---

## 7. How to interpret a green suite

The repository's own documented lessons apply:

- A **mock that disagrees with its Rust command** certifies the bug (`search:global` historical case; D-01 current case).
- A **fixture with an invented status** proves nothing (`deliverable: 'issued'` historical case).
- A **pure function passing** is not the feature working (model picker historical case).
- **Native acceptance** is the only layer that exercises boot → IPC → Rust → SQLite → DOM.

Therefore: unit green means the rules hold; it does not mean the built app works end-to-end.