# N-01 addendum — project lifecycle write authority

**Added:** 2026-11-05 (uncommitted). **Supersedes:** the N-01 observation recorded in
`FINDINGS_REGISTER.md` and the P1-03 limitations.

## Original findings

1. **P1-03 native reproduction:** `startRfiResolutionMonitoring` /
   `startDeliverableIssuanceMonitoring` persist through `ipc.scheduledIntent.create`, bypassing the
   tool-executor lifecycle gate. A Mission row was written on a FROZEN project; the evaluator
   deferred it and every surface truthfully said Saved, but the write had occurred.
2. **Full-system audit N-01:** `project_create` stored a raw `lifecycle` value (e.g. `froze`).
3. **Full-system audit N-01 (5b/8b):** `lifecycle-ui.mjs` failed three assertions: a frozen/closed
   container write was refused but named request authority instead of the state, and
   `update_project_profile` aimed at an ACTIVE resolved target did not apply.

## Root causes

- Two deterministic doors wrote through the native command, not the ONE executor.
- `project_create` persisted whatever string the caller supplied.
- `update_project` / `update_project_profile` were advertised, implemented and handler-gated but had
  no `project` chat grant, so the mutation authority refused before the lifecycle gate could speak.
- The chat authority compared the binding to the page project rather than accepting the turn's own
  explicitly named project.

## Correction

- Renderer doors reuse `blockMutationForProjectId` and check the row's project agrees with the
  Mission's project.
- `scheduled_intent_create` enforces the rule at the INSERT boundary
  (`enforce_commitment_project_authority`), for Missions and event Watches only. Reminders/routines
  and global intents are untouched.
- `project_create` validates/canonicalises `active|frozen|closed`, defaults missing/empty to active,
  refuses anything else.
- A bounded UPDATE-only `project` chat grant exists; container identity is checked for both origins
  before a grant is reserved; the chat context check accepts the turn's own named target.
- No schema migration, no new cloud grant, no second policy engine, no production-data rewrite.

## Verification

- Rust focused: **13/13** (`n01_project_create_lifecycle_tests`,
  `n01_commitment_project_authority_tests`).
- Renderer focused: `n01LifecycleWriteAuthority` 11/11; the N-01 cases in
  `rfiResolution`/`deliverableIssuance`/`monitoringCandidates`; the non-vacuity of the renderer gate
  was proved by removing it and watching the frozen/closed/unknown cases fail.
- Native, unbundled changed-source binary, isolated data root:
  `.e2e-tauri/n01-lifecycle-authority.mjs` **33/33 PASS**. (Builder build `2B016D0B…A12F`; the
  earlier `AE77DDF4…AA82` recorded here was an intermediate build and is superseded. The
  second-context review rebuilt and re-ran on `D3ED2E4B…DDF0`.)
- Historical `.e2e-tauri/lifecycle-ui.mjs`: **all checks PASS**, including the three audit failures.

## Second-context review (2026-11-05)

**A real time-of-check/time-of-use gap was found in the first correction and CLOSED.**
`enforce_commitment_project_authority` read the project in its own mutex scope and the INSERT ran in
a second acquisition, so a concurrent `project_lifecycle_set` committing `frozen` between them
persisted the Mission anyway. Reproduced deterministically with a second real SQLite connection
holding an uncommitted `BEGIN IMMEDIATE`; the regression test failed against the pre-fix shape.

Correction: the check and the INSERT now run inside ONE `database::with_transaction`
(`BEGIN IMMEDIATE`), so the write lock is held across the read. Rust
`commands::operator::n01_commitment_toctou_tests` (2 cases). Full Rust **754/0/11 ignored**;
renderer N-01/authority **194**, lifecycle/Mission **341**, guards **89**; native N-01 **33/33**,
lifecycle UI **all pass**, P1-03 truthfulness **83/83**, launch guard **16/16**; full renderer
**9,193 passed / 2 failed / 25 skipped** (the known U+000C historical doc, and one load-sensitive
chat-clear assertion that passes 8/8 alone).

The P1-03 native fixture that seeded `project_create { lifecycle: 'froze' }` was corrected — the
policy now refuses it and refuses a Mission on an unknown state, so the fixture corrupts the stored
value out-of-band and asserts the fail-closed projection plus the command-boundary refusal.

Full report:
`docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/REPORT.md` §14.

## Residual

- An unrecognised stored lifecycle is preserved and fails closed; no automatic rewrite.
- Plain reminders/routines remain allowed on parked projects by design.
- Event Watch delivery is notification-only; any future write effect must re-check lifecycle.
- Cross-project chat remains refused by the conversation-scope identity rule (not weakened).
- Native register writes still rely on the renderer gate (unchanged architecture).
- **Second-context builder review, not independent certification.**
