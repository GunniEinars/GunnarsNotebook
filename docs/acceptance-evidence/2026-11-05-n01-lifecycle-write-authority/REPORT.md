# N-01 — Project lifecycle write authority: correction and acceptance

**Status:** builder acceptance, uncommitted. **No installer, installation, push, tag or production
data write was performed.** Installed production remains v3.79.38-rc.1.

- Branch: `feat/atlas-b2-project-intelligence`
- Baseline HEAD: `370f02ccbbdea25ecef2feadcab536ff3daf5039`
- Baseline tree: `6b89067f7d9915c585a1ae29a0ed87849b589fc5`
- Changed-source binary (unbundled): `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  — SHA-256 `D3ED2E4B92E11317BBF0C9C6CB559FB33460080B4F8FC94B955220C3A97FDDF0`
  (28,498,936 bytes; `npx tauri build --target x86_64-pc-windows-gnu --no-bundle`). This is the
  binary rebuilt after the independent-review correction in §14. The pre-review build was
  `2B016D0B…A12F`; the addendum's earlier `AE77DDF4…AA82` was an intermediate build and is
  superseded.
- Native data root: disposable `%TEMP%\gn_n01_lifecycle_*`; provider: deterministic localhost fixture.

---

## 1. Canonical lifecycle policy

| State | Meaning | Manageable | Readable |
|---|---|---|---|
| absent / `null` / empty / `active` | normal, Atlas may manage | yes | yes |
| `frozen` | parked; Atlas must leave it alone | no | yes |
| `closed` | finished with; Atlas must leave it alone | no | yes |
| any other stored value | `unknown` | **no (fail closed)** | yes |
| project STATUS `archived` / `completed` / `cancelled` | finished | no | yes |

- `project.lifecycle` is the authority column; `project.status` is the PM milestone. Both axes are
  consulted (`isManageableProject`).
- `project_create` accepts only `active|frozen|closed` (case-insensitive, canonicalised), treats
  missing/empty as `active`, and **refuses** anything else before the INSERT. A stored unknown
  value is never rewritten automatically; it fails closed until corrected through
  `project_lifecycle_set`.
- A plain reminder/routine is **allowed** on a parked project (a commitment the user asked Atlas to
  keep is not project management). A Mission and an event Watch are **refused**.
- Global/non-project scheduled intents have no lifecycle to consult and are unaffected.

---

## 2. Write-boundary matrix (source-grounded)

| # | Path | File / function | Lifecycle check immediately before persistence? | Result |
|---|---|---|---|---|
| 1 | RFI monitoring (onboarding + row button) | `lib/autonomousAgent/rfiResolution.ts::startRfiResolutionMonitoring` | **YES (added)** `blockMutationForProjectId`, plus row-project equality | corrected |
| 2 | Deliverable monitoring | `lib/autonomousAgent/deliverableIssuance.ts::startDeliverableIssuanceMonitoring` | **YES (added)** same | corrected |
| 3 | Native scheduled-intent INSERT | `src-tauri/src/commands/operator.rs::scheduled_intent_create` → `enforce_commitment_project_authority` | **YES (added)** for `mission` and `event`; project read + INSERT in separate guard scopes | corrected |
| 4 | Project creation | `src-tauri/src/commands/entities.rs::project_create` | **YES (added)** canonical lifecycle validation before INSERT | corrected |
| 5 | Register writes via tools | `lib/toolExecutor.ts::resolveRegisterTarget` + `blockMutationForRow` | yes (existing) | unchanged |
| 6 | Task/note/event/project handlers | `toolExecutor` handlers (`update_task`, `update_project`, `update_project_profile`, …) | yes (existing) | unchanged |
| 7 | Chat project container | `lib/atlasRuntime/mutationAuthority.ts::authorizeMutation` | **YES (added)** target-vs-binding check for chat **and** non-chat, before a grant is reserved | corrected |
| 8 | Chat grant resolution | `lib/atlasRuntime/chatAuthority.ts::resolveChatMutationAuthority` | UPDATE-only `project` grant; no delete/create | corrected |
| 9 | Mission/Watch tool creation | `toolExecutor` `create_mission` / `watch_for_event` | yes (existing `blockMutationForProjectId`) | unchanged |
| 10 | Proposal apply | `actionProposals.revalidateProposal` / `communications/proposals` | yes (existing revalidation) | unchanged |
| 11 | Deferred Mission evaluation | `intentRunner` | yes (existing deferral on parked projects) | unchanged |
| 12 | Event Watch delivery | `eventTriggers` / `intentRunner` | not applicable: notification-only, and creation is now refused on parked projects | intentionally permitted |
| 13 | Plain reminders/routines | `intentRunner::evaluateRoutineCycle` | no (deliberate) | intentionally permitted |
| 14 | Project lifecycle transition | `entities.rs::project_lifecycle_set` | validates vocabulary; UI-only authority | unchanged |

---

## 3. Reproduction and correction

### 3a. Onboarding Mission bypass (confirmed by P1-03, now replayed)

Before the correction, `startRfiResolutionMonitoring` / `startDeliverableIssuanceMonitoring` called
`ipc.scheduledIntent.create` directly. On a Frozen project that persisted a Mission row; the
evaluator then deferred it and every surface said Saved, but the write had happened.

Regression tests (non-vacuity proved by temporarily removing the renderer gate: the three frozen/
closed/unknown cases failed, then passed when restored):

- `src/renderer/tests/rfiResolution.test.ts` — frozen/closed/`froze`/finished/read-failure, active
  success, cross-project row refusal.
- `src/renderer/tests/deliverableIssuance.test.ts` — the same.
- `src/renderer/tests/monitoringCandidates.test.ts` — the onboarding outcome creates **zero** rows
  on frozen/closed/unknown and carries the truthful message; active still applies.

Rust persistence-boundary tests:

- `commands::operator::n01_commitment_project_authority_tests` — 9 cases: frozen, closed, unknown,
  finished status, missing project, event Watch, active success, reminder allowed, global allowed.

### 3b. `project_create` unchecked lifecycle

Before: `data["lifecycle"]` was stored verbatim (`froze` entered the authority column).

After: canonical vocabulary only; missing/empty = active; invalid rejected before INSERT; no silent
coercion; non-string rejected.

Rust tests: `commands::entities::n01_project_create_lifecycle_tests` — 4 cases, including the
no-row-written assertion and case canonicalisation.

### 3c. Target context vs target project (the audit's 5b/8b failures)

Root cause found in source, not assumed:

- `update_project` / `update_project_profile` are advertised, implemented and handler-lifecycle-
  gated, but no `project` register grant existed, so the mutation authority always refused with
  `NO_MATCHING_GRANT` — the refusal named "request authority" instead of the state.
- The chat authority's context check compared the binding to `context.projectId` (the page) rather
  than accepting the turn's own explicitly named project. That is the recorded false-denial shape.

Correction:

- Bounded **UPDATE-only** `project` grant; `update_project` and `update_project_profile` are
  chat-single-record tools; a `project` grant covers both container families.
- The container identity check runs for **both** origins, before a chat grant is reserved; a
  non-UUID `id` is treated as a project name (as the handlers resolve it).
- The chat context check accepts the turn's own named project as authority evidence; a mismatch
  with no such name is still `PROJECT_MISMATCH`.

Result (native, `lifecycle-ui.mjs`, the audit's own harness):

- `5b-container` — frozen profile update refused, message names **frozen** and "Nothing was changed".
- `5b-switch` — the ACTIVE resolved target applies while the frozen project is refused.
- `8b-container` — closed status change refused, message names **closed** and "Nothing was changed".

The separate N-01 harness proves the converse identity boundary: a FROZEN project's conversation
naming a different ACTIVE project is refused by the **conversation-scope** rule, and neither project
is written. That rule is deliberately not weakened; the user must ask in the target project's
conversation. The synthetic unit case (`n01LifecycleWriteAuthority.test.ts`) proves the lifecycle/
authority layer uses the named target when the binding is the active project (frozen route,
`projectScope` = trusted active).

---

## 4. Native integration acceptance

`.e2e-tauri/n01-lifecycle-authority.mjs` — unbundled changed-source binary, isolated data root and
SQLite, disposable WebView2 profile, deterministic localhost provider.

**33 assertions / 0 failures / PASS.** Evidence: `native-n01-lifecycle.json` beside this report.

Covered:

1. ACTIVE project: onboarding created exactly 2 Missions.
2. FROZEN: onboarding created 0 Missions; the outcome names frozen + "Nothing was changed".
3. CLOSED: onboarding created 0 Missions; the outcome names closed.
4. FROZEN: `scheduled_intent_create` RFI Mission refused at the command boundary.
5. FROZEN: deliverable Mission refused at the command boundary; no partial row.
6. `project_create` rejected `lifecycle: 'froze'` with the valid vocabulary and wrote no row.
7. Explicit ACTIVE target applies (profile written), frozen project untouched.
7b. FROZEN conversation naming an ACTIVE target refused by the conversation-scope identity rule;
   no wrong-project write.
8. CLOSED target: profile update refused, message names closed; no write.
9. Mission naming a nonexistent project refused.
10. Frozen project's registers remain readable (1 RFI, 1 deliverable).
11. Atlas answered a read-only turn on a frozen project; no register write.
12. Reopening restored onboarding (2 Missions).
13. Every lifecycle refusal names the real state and ends "Nothing was changed."
14. No Mission row exists after any refusal.
15. Already-monitored rows are not offered again; 2 Missions, no duplicates.
16. No cloud credential configured; fixture-only provider.
17. Proactive monitoring is OFF (fail-closed default).
18. P1-03 truthfulness: a saved Mission is reported as "saved — not evaluating", never "monitoring".
19. A real process restart preserved the lifecycle and the refusal; the 2 Missions persisted exactly.

Historical harness `.e2e-tauri/lifecycle-ui.mjs` was re-run on the same binary: **every check passed**,
including the audit's three failing assertions (`5b-container`, `5b-switch`, `8b-container`) and the
full freeze/reactivate/close/reopen/restart sequence.

---

## 5. No-partial-write and cross-project isolation

- No Mission row is inserted when the command refuses (Rust INSERT is after the check; the renderer
  check precedes the IPC call).
- Refused profile updates leave `metadata.profile` undefined on both the target and the context.
- A row whose `projectId` disagrees with the Mission's project is refused by the renderer
  (`target-project-mismatch`) before any IPC write.
- A frozen conversation cannot write another project; a mis-targeted `update_project_profile`
  resolves to `PROJECT_MISMATCH` / conversation-scope refusal, never to the wrong row.

---

## 6. P1-03 regression status

Unchanged and green: `atlasMasterPhase01` 66, `commitmentTruthfulness`, the onboarding outcome still
renders "saved — Atlas is not evaluating them yet" with monitoring OFF, and the native run asserts
that phrasing. No commitment-truthfulness surface was modified.

---

## 7. Gates (this working tree)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Changed-file ESLint (`npx eslint …`) | **0 errors** (standing `no-explicit-any` warnings only) |
| Rust N-01 focused tests | **13 passed / 0 failed** |
| Renderer unit — N-01 + P1-03 + lifecycle/authority batch | **all green**: the 6-file N-01/P1-03 batch **187 passed**; the 10-file Mission/Watch/isolation batch **270 passed**; the broader lifecycle/authority/claim suites pass within the full run |
| Native N-01 harness | **33/33 PASS** |
| Historical lifecycle UI harness | **all checks PASS** (0 failures) |
| Mission / Watch / isolation batch (`projectScoping`, `b2ProjectIsolation`, `missionChatAuthority`, `missionStatusAuthority`, `eventWatchAuthority`, `intentRunner`, `reminderAuthorityM1`, `sharedWriteAuthorityBoundary`, `delivery8MissionTypes`, `workingSetProjectIsolation`) | **270 passed / 0 failed** |
| Native launch guard (`npm run test:native-guard`) | **16/16 pass** |
| `sourceEncoding` / `i18nDiscipline` / `atlasPrompt` / `registerStatusParity` / `p1CloudEgressCoverage` | **all green** |
| Full renderer suite (`npx vitest run`, bounded) | **9,190 passed / 5 failed / 25 skipped** (556 files). The 5 failures are **2 pre-existing categories**: `localRequestOutcome.test.ts` 4 × "Timed out waiting for the performance row" under the parallel full run (passes alone — see below), and `markdownIntegrity.test.ts` 1 × the tracked U+000C in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`. No N-01 file failed. |
| Full Rust suite (`cargo test -- --skip export_bindings --test-threads=1`) | see the final-run line below |

---

## 8. Adversarial review (builder pass, not an independent certification)

A second, adversarial pass over the diff and the boundary matrix looked for:

- **Renderer-only checks.** The authoritative persistence point is the Rust command; the renderer
  check is defence in depth. A direct `scheduled_intent_create` with a Mission/Watch on a frozen or
  closed project is refused (native step 4/5).
- **Direct IPC bypasses.** `project_create` validates before the INSERT; `scheduled_intent_create`
  validates before the INSERT. No other command creates these rows.
- **Wrong-project lifecycle check.** The tool-executor gate uses the explicit `projectId` first and
  the handlers re-check the resolved row; the container check uses the resolved id/name against the
  app-established binding.
- **TOCTOU.** The renderer re-reads `project:get` before each monitoring write; the Rust command
  reads the project immediately before its INSERT. A freeze between the renderer check and the IPC
  call is caught by Rust.
- **Unknown lifecycle values.** Fail closed in TS (`projectAuthority`) and Rust
  (`enforce_commitment_project_authority`), with a distinct reason; never coerced.
- **Background workers.** Missions are deferred by `intentRunner`; proposals revalidate. Event
  Watches are notification-only and their creation is now refused on parked projects; plain
  reminders remain intentionally permitted.
- **Transitions without authority.** `project_lifecycle_set` is UI-owned and validated; no new
  chat grant can change lifecycle (the project grant is UPDATE-only for the advertised project
  update tools; `project_lifecycle_set` is not a chat tool).
- **Read-only blocking.** Native steps 10/11 prove registers and chat remain available on a frozen
  project.
- **Less-visible paths.** `project_update` ignores lifecycle changes; `project_create` is the only
  creator; no migration rewrites stored values.

No serious bypass was found in this pass. **This is a builder adversarial pass; an independent
reviewer has not certified it.**

---

## 9. Documentation updates

- `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`: N-01 section (policy, boundaries, evidence, limits).
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md`: N-01 authority section.
- `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`: N-01 addendum.
- `docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md`: N-01 addendum.
- `docs/acceptance-evidence/2026-11-04-full-system-audit/N-01-ADDENDUM.md`: finding correction.
- `README.md`: not materially affected (no user-facing feature or setup change).
- Historical evidence and unrelated dirty files were preserved.

---

## 10. Remaining lifecycle risks / limits

- An **unrecognised stored lifecycle** is preserved (no automatic production rewrite) and fails
  closed; correcting it requires a supported transition. This is deliberate.
- **Plain reminders/routines** on parked projects remain allowed; if a future change makes them
  project-management writes, they must join the same gate.
- The **event Watch delivery path** is notification-only today. If a watch action ever gains a
  write, it must re-check lifecycle at effect time.
- **Cross-project chat** is refused by the conversation-scope rule. That is intentional; a request
  about another project must be asked in that project's conversation. The lifecycle gate itself is
  target-based (proved by the synthetic unit case).
- A direct **out-of-band SQLite edit** can still write any lifecycle value; the app never trusts it
  for protected writes.
- No independent review/certification; native coverage uses a deterministic fixture model.

---

## 11. Git/worktree state and gates

The changes are **uncommitted**. Two pre-existing stashes are preserved
(`gn3796-prior-session-diagnostics`, `Teleport auto-stash`). Unrelated dirty and untracked files
(release archives, prior acceptance evidence, benchmark reports, and a pre-existing modification to
`release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`) are untouched. Production SQLite/WebView2
data, credentials, the installed v3.79.38-rc.1 application, the approved logo, P1-01/P1-02/P1-03
corrections and historical evidence were not modified.

Changed tracked files: `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md`,
`docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`,
`docs/ATLAS_B2_C7_CLEAR_LIFECYCLE_CLOSURE.md`, `src-tauri/src/commands/entities.rs`,
`src-tauri/src/commands/operator.rs`, six renderer components/lib files and three test files.
New files: `.e2e-tauri/n01-lifecycle-authority.mjs`, `src/renderer/tests/n01LifecycleWriteAuthority.test.ts`,
this report and `native-n01-lifecycle.json`, and
`docs/acceptance-evidence/2026-11-04-full-system-audit/N-01-ADDENDUM.md`.

`git diff --check` exits **0** (trailing-whitespace gate clean).

Full-suite results are appended below when the bounded runs complete:

- Renderer: **9,190 passed / 5 failed / 25 skipped (556 files, 143 s)**.
  - `localRequestOutcome.test.ts` — 4 × `Timed out waiting for the performance row` under the
    parallel full run. This is the repository's tracked load-sensitive category; the file passes
    alone (recorded below).
  - `markdownIntegrity.test.ts` — 1 × the **pre-existing** U+000C at
    `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`, explicitly
    tracked by the mission. Not introduced or edited here.
  - No N-01 test failed.
- Rust: **752 passed / 0 failed / 11 ignored / 66 filtered (`export_bindings`)** on the final full
  run after the last null-tolerant mapping tweak (211 s).
- The `localRequestOutcome.test.ts` file passes **10/10 alone** (6.7 s), confirming the four
  full-run failures were the tracked load-sensitive category, not a product regression.

---

## 12. Recommended next release correction

- Independent adversarial review of this diff and the matrix above (a reviewer, not the builder).
- If accepted, bump all five version owners together and produce the audit baseline before any NSIS
  package; do not reuse the v3.79.38-rc.1 identity for a changed binary.
- Consider extending the same persistence-boundary check to any future project-bound commitment
  action that gains a write effect (today: event Watch delivery is notification-only).

---

## 13. Verdict

**Superseded by §14** (the second-context review found and corrected a real check-then-act gap). The
builder's original verdict is preserved: "N-01 LIFECYCLE AUTHORITY ACCEPTED — for the implemented
scope, on builder evidence; the independent adversarial-review gate remains outstanding."

---

## 14. Second-context adversarial review and correction (2026-11-05)

**This is a second-context builder review, not independent certification.** The reviewer authored
the correction in §14.3, so it cannot be called an independent review of its own change.

### 14.1 Baseline verified

- Branch `feat/atlas-b2-project-intelligence`; HEAD `370f02ccbbdea25ecef2feadcab536ff3daf5039`;
  tree `6b89067f7d9915c585a1ae29a0ed87849b589fc5` — all as expected.
- Both stashes preserved (`gn3796-prior-session-diagnostics`, `Teleport auto-stash`); unrelated
  dirty/untracked files untouched; production SQLite/WebView2, installed v3.79.38-rc.1, credentials,
  logo assets and historical evidence untouched.
- The pre-review binary's SHA-256 was re-read from disk: `2B016D0B…A12F`, matching the report and NOT
  the addendum's `AE77DDF4…AA82`; that addendum line is corrected.

### 14.2 Boundary review (source-grounded)

Confirmed sound:

- **One production writer for `scheduled_intents`.** A recursive search finds four INSERT sites,
  all test fixtures; `scheduled_intent_create` is the only production creator.
- `enforce_commitment_project_authority` applies only to Mission/event-Watch, reads `name`,
  `lifecycle`, `status`, and fails closed on missing, frozen, closed, unrecognised and finished
  states. `null`/empty lifecycle remains the schema's Active default.
- `project_create` validates and canonicalises before the INSERT; `project_update` CARRIES the
  lifecycle and audit trio unchanged; `project_lifecycle_set` is the single validating transition.
- Both monitoring doors call `blockMutationForProjectId` AND require the target row's `projectId`
  to equal the Mission's project before any IPC write.
- `toolExecutor.update_project` / `update_project_profile` re-resolve, re-check turn scope and
  re-read lifecycle on the RESOLVED project; `create_mission` / `watch_for_event` carry the same
  gate; plain reminders deliberately do not.
- `intentRunner` re-reads the project on every Mission evaluation and DEFERS on a parked/unknown
  project; proposal apply revalidates lifecycle (existing).
- `containerIdentityMatches` accepts a UUID exactly equal to the binding, or a name equal to the
  app-established binding name; `name` is never read as a selector (it is a rename). A
  model-supplied id with no user-named authority is refused by the grant/project checks.
- The chat context check now permits the turn's own app-resolved named project; it never widens to
  a project the message did not name, and the conversation-scope identity rule still refuses a
  frozen conversation writing another project.

### 14.3 REPRODUCED DEFECT — time-of-check/time-of-use at the persistence boundary

**Confirmed from source and reproduced deterministically.** The first pass read the project in its
own mutex scope and then called `database::execute` for the INSERT — two separate acquisitions. A
concurrent `project_lifecycle_set` committing `frozen` between them is invisible to the read (WAL
snapshot) and lands before the INSERT, so a Mission the policy refuses is persisted anyway.

- Deterministic reproduction: a second real SQLite connection takes `BEGIN IMMEDIATE` and writes
  `frozen` without committing; the command is started; the freeze commits ~200 ms later.
- **Against the pre-fix shape the regression test fails**: `a Mission row was persisted on a frozen
  project` (`git`-verified non-vacuity — the read-then-insert version was temporarily reinstated and
  the test failed, then passed again when the correction was restored).
- `active` was still a legitimate write in the same test, so the correction cannot pass by refusing
  everything.

**Correction (smallest compatible):** `enforce_commitment_project_authority` now takes the caller's
`&rusqlite::Connection`, and `scheduled_intent_create` runs the check and the INSERT inside ONE
`database::with_transaction` (`BEGIN IMMEDIATE`). The write lock is held across the read, so a
concurrent freeze cannot interleave. No new policy engine, no schema change, no second writer.
Rust regression: `commands::operator::n01_commitment_toctou_tests` (2 cases).

### 14.4 Historical lifecycle failures reconciled (`lifecycle-ui.mjs`)

Re-run on the corrected binary; **all checks pass**, including the three the full-system audit
recorded. The reason for each is now explicit in the output:

| Check | Historical result | Corrected result | Why |
|---|---|---|---|
| `5b-container` | refused, but named request authority | refused, names **frozen** + "Nothing was changed." | the `project` UPDATE grant exists, so the mutation authority reaches the lifecycle gate |
| `5b-switch` | ACTIVE resolved target did not apply | applies while the frozen project is refused | the context check accepts the turn's app-resolved named target |
| `8b-container` | refused, wrong reason | refused, names **closed** + "Nothing was changed." | same grant + the container target check for both origins |

The separate N-01 harness's `7b-cross-conversation` refusal is the **conversation-scope identity
rule**, not a lifecycle refusal: a frozen conversation cannot write a different project, and nothing
was written to either project. That rule is deliberately not weakened.

### 14.5 P1-03 native fixture corrected (a consequence of the policy, not a regression)

The P1-03 harness seeded an unrecognised lifecycle through `project_create { lifecycle: 'froze' }`
and armed a Mission on it. N-01 correctly refuses BOTH now, so the fixture contradicted the
corrected policy. It now: creates the project Active, arms the Mission, corrupts the stored value
out-of-band (a direct SQLite edit — the only door left for an untrusted value), asserts the
projection reads **Saved — project state unknown**, and asserts a NEW Mission on that state is
refused at the command boundary. The frozen-setup assertion accepts the truthful
"could not be added … frozen … Nothing was changed." outcome and additionally asserts the Mission
count did not increase.

- Evidence written to `p1-03-regression/` (redirected); the historical
  `2026-11-04-p1-03-native/` report is **not modified**.
- **83/83 PASS** on the corrected binary (81 original assertions + 2 N-01 additions).

### 14.6 Gates (this review, corrected binary)

| Gate | Result |
|---|---|
| Baseline/HEAD/tree | as specified; both stashes present |
| `npx tsc --noEmit` | **0 errors** |
| Changed-file ESLint | **0 errors** (standing `no-explicit-any` warnings only) |
| Rust focused N-01 | **15/15** (`n01_project_create_lifecycle_tests` 4, `n01_commitment_project_authority_tests` 9, `n01_commitment_toctou_tests` 2) |
| Rust full (`--skip export_bindings --test-threads=1`) | **754 passed / 0 failed / 11 ignored / 66 filtered** |
| Renderer N-01 + authority batch | **194 passed** (7 files) |
| Renderer lifecycle/Mission/isolation batch | **341 passed** (13 files) |
| Guard batch (`sourceEncoding`, `i18nDiscipline`, `uiDiscipline`, `noSelfRecursiveHelpers`, `atlasPrompt`, `registerStatusParity`, `p1CloudEgressCoverage`) | **89 passed** |
| Native N-01 harness | **33/33 PASS** |
| Native `lifecycle-ui.mjs` | **all checks PASS** (`lifecycle-ui-transcript.log`) |
| Native P1-03 truthfulness | **83/83 PASS** (`p1-03-regression/`) |
| Native launch guard | **16/16 pass** |
| Full renderer (`npx vitest run`) | **9,193 passed / 2 failed / 25 skipped** — see below |

Full-renderer failures, both kept visible and not "fixed" by editing unrelated files:

1. `markdownIntegrity.test.ts` — the **pre-existing** U+000C at
   `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md:122:52`. Tracked and
   deliberately untouched.
2. `b2GlobalChatClearLifecycle.test.tsx` — one assertion under parallel full-run load; the file
   passes **8/8 alone** (`localRequestOutcome.test.ts` also passes **10/10** alone). This is the
   repository's documented load-sensitive category; no N-01 file failed.

Note on a transient full-Rust failure: the first full run reused a stale debug binary because
`Copy-Item` restored the corrected source with an older mtime than the temporary pre-fix compile.
Forcing a rebuild (touching the source) produced 754/0. The release binary was unaffected: it was
built from the corrected source after the restore, and the native harnesses ran on it.

### 14.7 Remaining authority risks (not blockers)

- **Register writes rely on the renderer gate.** Native register commands (`rfi_update`, `task_update`,
  …) do not consult lifecycle themselves. Every Atlas path goes through `toolExecutor`, which does;
  a direct IPC call from trusted renderer code is outside the model authority model. Extending the
  native gate to every register would be a broad architectural change (a second policy engine) and
  is deliberately not done. The N-01 defect was an APP door bypassing the executor, which is fixed.
- **Out-of-band SQLite edits** can still write any lifecycle value; the app reads them fail-closed.
- **Plain reminders/routines** remain allowed on parked projects by design; if they ever gain a
  project-management effect they must join the same gate.
- **Event Watch delivery** is notification-only; a future write effect must re-check lifecycle.
- **Cross-project chat** stays refused by the conversation-scope rule (intentional).
- Fixture model only; live model quality is not claimed. No independent (third-party) certification.

### 14.8 Verdict

**N-01 LIFECYCLE AUTHORITY CLOSED** for the implemented scope, on second-context builder evidence,
after reproducing and correcting a real persistence-time-of-check/time-of-use gap. Not claimed as an
independent certification.
