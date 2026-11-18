# ONE ATLAS — full-system multi-agent integration & reliability audit

**Date:** 2026-11-04
**Auditor role:** Lead Architect / Integration Engineer / Release Quality Director
**Nature of this report:** builder/audit evidence. It is **not** an independent
certification, not an installer release, and not a claim that unexecuted gates
passed.

---

## 1. Verified source state and baseline provenance

| Item | Verified value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `37112cbbf6019df7712862d7683fe61c4b92decc` ✓ |
| Tree | `ee3db8c4e693b2e07bf5c9e40643614734391a2e` ✓ |
| Status | 8 modified tracked docs; 59 untracked entries; 2 stashes preserved |
| Stash 0 | `gn3796-prior-session-diagnostics` |
| Stash 1 | `Teleport auto-stash` |
| Installed exe | 28,316,060 bytes, SHA-256 `0AAD4713…D12D7`, FileVersion `3.79.38-rc.1` |
| Installed installer | 9,732,693 bytes, SHA-256 `32D076A9…7CE7`, `NotSigned` |
| Production DB | `%APPDATA%\com.gunnar.notebook\database\gunnars.db`, 57,737,216 bytes (not opened/modified) |

**Provenance finding (P1-04).** The archive records HEAD `98c9958` / tree
`ba155c6`, but that tree declares **3.79.37**. The version-consistent commit is
`6bc537d` / tree `5d5c57b` (direct child; adds the documented retention
correction). The archived build-output hash `D51B1B…` differs from the installed
`0AAD47…` at identical byte count; the payload was not extracted, so the exact
binary↔commit relation is **best-supported, not proven**. Full reconciliation:
[`PROVENANCE_ADDENDUM.md`](PROVENANCE_ADDENDUM.md).

---

## 2. Audit binary

| Item | Value |
|---|---|
| Command | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` |
| Source | frozen HEAD `37112cb` / tree `ee3db8c` |
| Result | success, 9m 52s |
| Path | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Bytes | 28,330,908 |
| SHA-256 | `AE564D01F9AD6B6EF7755535192C48C8502306DFD5AD8F49144ABAF401D7C633` |
| FileVersion | `3.79.38-rc.1` |
| Warnings | pre-existing: Vite chunk/CSS warnings; 8 Rust warnings (unused `chat_via_renderer`, `tool_catalog`, `is_ready`, etc.) |
| Bundling | **none** (no NSIS) |

All native gates below used this single binary; it was not switched between
stages.

---

## 3. Nine agent findings summaries

Full reports are in [`agent-reports/`](agent-reports/).

| Agent | Scope | Headline result |
|---|---|---|
| **A1** | SQLite / persistence | Schema v44 and most controls verified; restore can leave `foreign_keys=OFF` on an early failure (P2-08); scheduled backup lacks fsync and records copy failure poorly (P2-11); dangling FK count not surfaced (P2-12). |
| **A2** | RAG / ingestion | PDF/image are semantically indexed; DOCX/XLSX/MD/TXT are keyword-only (P2-14); explicit KB search is not project-scoped (P2-15); restore drops embeddings with no re-embed (P2-16); citations are not app-verified (P2-21). |
| **A3** | Memory / context | Durable transcripts, working set, ContextBundle and state grounding exist; rolling summary is dead (P2-24); focus is shared across projects and the `search_communications` shortcut can return another project's message (P2-23); portfolio turns lose the snapshot (P2-22). |
| **A4** | Atlas / cloud / authority | Mutation authority, executor ordering, resolution and claim checks are strong; **consent does not cover feature-level egress (P1-02)**; JARVIS substitutes DeepSeek Direct (P2-26); gate admits unadvertised writers (P2-27). |
| **A5** | JARVIS / Missions / Watches | Worker/parent boundaries, approval reconciliation and restart fail-closed are verified; **commitments are reported armed while monitoring is off (P1-03)**; toast/push delivery is not confirmed (P2-02); partial creation can be reported `notApplied` (P2-03); approval durability can silently degrade (P2-04). |
| **A6** | Telegram / HTTP / external | Telegram/Catch-Up writes are fail-closed and claim-verified; **the approval channel is not identity-bound (P1-01)**; direct `/v1/*` routes bypass lifecycle (P2-01); Telegram sends no API auth header (P2-28). |
| **A7** | UI / nav / i18n | One briefing, nav/route map and several load-failure fixes verified; Email/CO/Transmittal/Notebook/Risk turn failures into empty states (P2-29/P2-30); the silent-catch guard is vacuous (P2-31); many components are not localized (P2-32). |
| **A8** | Security / authority | Path, export, mutation-authority and isolation controls are strong; **custom-endpoint key is stored in plaintext localStorage (P2-05)**; "DPAPI" claim is false (P2-06); approval replay after restart is possible (P2-07). |
| **A9** | Integration / release | Dependency graph mapped; startup/recovery gaps (P2-33/P2-35); **release baseline/provenance not reconciled (P1-04)**; no IPC parity guard; many restart interactions untested. |

---

## 4. Test execution results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** (0 errors) |
| Full renderer unit | **PARTIAL** — 9,060 passed / 24 failed / 25 skipped of 9,109; 4 files failed in parallel, **all 4 pass individually (78/78)** — load/import flakiness, not assertion failures |
| Full ESLint | **FAIL** — 1 test-only `prefer-const` at `meetingExtractionRealModel.benchmark.test.ts:147`; 5,150 warnings |
| `npm run lint:ps1` | **PASS** — 19 scripts clean |
| Full Rust (single-threaded) | **PASS** — 707 passed / 0 failed / 11 ignored / 66 filtered, 278.77 s |
| Native smoke | **PASS** — `EXITCODE=0`, "SMOKE TEST PASSED" |
| Cloud consent modes | **PASS** — 45/45, `EXITCODE=0` |
| Active consent indicator | **PASS** — 39/39, `EXITCODE=0` |
| Event Watch authority | **PASS** — 38/38, `EXITCODE=0` |
| Grounded state answers | **PASS** — 51/51, `EXITCODE=0` |
| Lifecycle UI | **FAIL** — 3 assertions, `EXITCODE=1` (two refusal-specificity, one resolved-target write) |
| Mission / Watch / RFI / Meeting / RAG / Memory / HTTP / i18n / crash-recovery / backup drill | **NOT TESTED** this audit |

A passing unit test is not acceptance; unexecuted gates are recorded as NOT
TESTED in [`TEST_MATRIX.md`](TEST_MATRIX.md).

---

## 5. Cross-system E2E results

| Scenario | Result | Basis |
|---|---|---|
| E2E-01 Document intelligence | **NOT TESTED** | no import→index→retrieve→answer→restart run; source finding P2-14/P2-16/P2-21 |
| E2E-02 Memory & continuity | **NOT TESTED** | source findings P2-22/P2-23/P2-24; no native continuity run |
| E2E-03 Meeting → verified action | **NOT TESTED** | source only; native meeting harness not run |
| E2E-04 Mission lifecycle | **NOT TESTED** | source verified architecture; commitment honesty defect P1-03 |
| E2E-05 Event Watch | **PASS (native)** | `.e2e-tauri/event-watch-authority.mjs` 38/38, exit 0: creation, notification-only, dedup, restart, cancellation, project binding. |
| E2E-06 Cloud-first Atlas | **PARTIAL** | consent contract natively verified (45/45 + 39/39); **no live provider call**; feature-egress gap P1-02 |
| E2E-07 External access | **NOT TESTED** | source: Telegram writes fail-closed; approval identity defect P1-01 |
| E2E-08 Reliability/restart | **PARTIAL** | native smoke reload/lifecycle/commitment persistence passed; hard crash/offline not tested |
| E2E-09 Project lifecycle | **FAIL** | native lifecycle harness: 3 assertions failed — frozen/closed writes refused but refusal names request authority instead of the lifecycle state; an active-project profile write from a frozen-project conversation did not apply. See N-01. |
| E2E-10 Consent & revocation | **PASS (contract)** | 45/45 modes + 39/39 indicator, fixture provider; wall-clock expiry not waited |
| E2E-11 Backup/recovery | **NOT TESTED** | source controls verified; drill not re-run |
| E2E-12 UI/data consistency | **PARTIAL** | smoke wrote registers and asserted render; note/time-entry change events missing (P2-37/P3) |

No E2E scenario is claimed as fully passed unless the row says PASS.

---

## 6. Confirmed findings by severity

- **P0:** none confirmed.
- **P1:** P1-01 Telegram approval identity; P1-02 consent not covering feature
  egress (photo, artifact repair, others); P1-03 Missions/Watches reported armed
  while inert; P1-04 release provenance/baseline.
- **P2:** 35 source findings plus the native lifecycle regression (N-01) and the
  two test/release-hygiene findings (F-TEST-01, F-LINT-01).
- **P3:** ~38 consolidated findings.

Each P1 was re-read by the Lead Architect at the cited lines. No P1 is
runtime-reproduced except where a gate ran; none is certified by its own finder.

---

## 7. Suspected / unverified risks

- Telegram approval bypass (P1-01) is source-proven but **not live-tested**.
- Artifact repair/photo egress reachability (P1-02) is source-proven; the full
  13-site audit is source-only.
- Migration open-transaction (P2-09) and PDF chunk collapse (A2-F5) need fault
  injection / a real PDF.
- Approval replay after a failed delete + restart (P2-07) needs runtime.
- Startup bridge race (P2-34) needs a native timing test.
- Consent grant hash collision (A8-F10) is theoretical within the 30-min TTL.

---

## 8. Database / backup / restore

- Schema **v44**; WAL, `busy_timeout`, `foreign_keys=ON`; migration retry
  helper present; v43/v44 use statement-list migration.
- Backup coverage **derived** from `sqlite_master` with named exclusions;
  restore additive/idempotent; FK-dependent rows retried until stable; artifact
  three-level chain test exists.
- **Not re-run:** the real-database restore drill. **Not tested:** power-loss,
  scheduled-backup fsync, file-companion failure visibility.
- Risks: embeddings excluded with no re-embed (P2-16); early `import_backup`
  failure can leave FK off (P2-08); dangling FK count not surfaced (P2-12);
  scheduled writer lacks fsync (P2-11).

---

## 9. RAG and memory integration

- RAG: PDF/image semantic; office text keyword-only; scope is fail-closed on the
  automatic path, **not** on the explicit `search_knowledge_base` tool; citations
  are supplied, not verified; deletion and restore leave derived state behind.
- Memory: durable transcripts, working set, focus, open loops and assertions
  exist; **no semantic/vector memory**; rolling summary is dead; focus/date
  shortcut can cross projects; stored context is not current DB truth but a 30 s
  cache can be treated as such.

---

## 10. Atlas / DeepSeek / consent / authority

- Chat routing and consent are correctly ordered and fail closed.
- Mutation authority, project authority, target resolution, read-back and claim
  checks are strong and source-verified.
- **Consent is not universal:** feature services bypass it; artifact repair can
  use an unauthorised fallback.
- **No live provider call** was made this audit; live DeepSeek/OpenRouter/Gemini
  quality is NOT TESTED here. The audit did not copy or decrypt production keys.

---

## 11. Mission / Watch / JARVIS

- Read-only workers, parent-only writes, approval reconciliation, restart
  fail-closed, event dedup/re-arm, Playbook quarantine and human approval are
  implemented and source-verified.
- **Operational honesty defect:** Missions/Watches are created and promised while
  proactive monitoring is off (default, fail-closed) (P1-03).
- Notification delivery is not confirmed; a failed push can lose the in-app
  record (P2-02). Approval persistence failure can withdraw a decision silently
  (P2-04). Native JARVIS workday was NOT TESTED this audit.

---

## 12. Telegram / API reality

- Telegram chat generation uses the local backend; **writes are fail-closed**
  (`NO_MATCHING_GRANT`), and the reply text is claim-verified.
- **Approval callbacks are not identity-bound** (P1-01).
  *Superseding status (2026-11-04): corrected in the working tree, uncommitted and not installed:
  inbound push-target registration is allowlist-gated; delivery binds actor, chat and project; a
  callback consumes that binding before queueing; legacy unbound approvals fail closed. Evidence:
  [`../2026-11-04-p1-01-telegram-approval-identity/REPORT.md`](../2026-11-04-p1-01-telegram-approval-identity/REPORT.md).*
- Direct `/v1/tasks|transmittals|email-register` routes bypass Atlas authority,
  lifecycle and approval (P2-01).
- Telegram sends no API auth header; latent 401 with a configured key (P2-28).
- Operator `/atlas/turn` is token-gated, loopback-only, constant-time compare;
  headless high-impact approval remains a limitation.

---

## 13. Native UI and localization

- One morning briefing; nav/route parity; Settings spinner/error; RfiLog
  failure/Retry; lifecycle dialog as a sibling of the menu; switch `id` forwarded
  — verified in source and, for the lifecycle/commitment surfaces, in smoke.
- Failure-as-empty remains on Email/CO/Transmittal/Notebook/Risk (P2-29/P2-30);
  the silent-catch guard is vacuous (P2-31); several components and aria labels
  are not localized (P2-32); a mojibake arrow is user-visible (P3).
- No new screenshots were produced for this audit; prior screenshots are not
  evidence for this pass. The consent harnesses produced 8 screenshots each under
  their original dated folders.

---

## 14. Restart and offline recovery

- Native smoke: reload, lifecycle persistence, commitment UI persistence and
  error recovery passed.
- **Not tested:** hard crash/power loss, WAL recovery, mid-ingest kill,
  migration failure, provider outage, llama-server death mid-generation,
  approval reconciliation after a failed delete, backup-restore first boot.
- Startup risks: no-backend UI (P2-33), migration failure not surfaced (P2-35),
  silent API bind failure (P3), foreign :8080 accepted (P3).

---

## 15. Missing capabilities and accepted restrictions

- No semantic conversation memory; no rolling summary producer.
- DOCX/XLSX/MD/TXT are not semantically indexed.
- Telegram chat turn is local-backend and does not use the renderer chat router;
  Telegram writes are intentionally fail-closed.
- Direct API routes are intentionally non-Atlas but lack lifecycle enforcement.
- Cloud consent does not cover feature services (defect, not an accepted
  restriction).
- Offline JARVIS is read-only analysis; no local writes.
- Automatic Playbook execution remains quarantined.
- Proactive monitoring is opt-in and fail-closed.

---

## 16. Current-source vs installed-release gap

- Installed baseline (best-supported): `6bc537d` / tree `5d5c57b` (v3.79.38-rc.1).
- Current source: `37112cb` / tree `ee3db8c` (also declares 3.79.38-rc.1).
- `git diff --stat 6bc537d 37112cb` spans the phase A/B consent-indicator,
  grounded-state, consent-copy, Mission/Watch/RFI authority, meeting-proposal and
  briefing increments. The installed app does **not** contain them.
- The installed application was not launched or modified. Production data,
  credentials and WebView2 profile were untouched.

---

## 17. Canonical Markdown consistency review

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md` carry uncommitted audit-related
  appendices; they were preserved, not rewritten.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` and
  `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md` were read, not modified.
- Documentation drift found: `AiAuditPanel` documented as mounted but absent
  (A7-F9); `history_summary`/`buildAssistantContext` documented as active but
  dead/unused (A3); "DPAPI" documented but not implemented (P2-06); the archived
  source identity is wrong (P1-04).
- Historical evidence folders were rewritten by the native consent harnesses; they
  are restored to their committed state after the audit (see §19).

---

## 18. Final decision

**NO-GO** for building the next integrated Windows release candidate until the
four P1 findings are closed, the native lifecycle regression (N-01) is resolved,
and the mandatory native gates are executed. No P0 data-loss/corruption was found,
and the core authority design is strong; the blockers are an approval-identity
bypass, a consent-egress gap, silent inert commitments, release-provenance
inconsistency, a native lifecycle acceptance failure, and unexecuted acceptance.

Details and conditions: [`RELEASE_GO_NO_GO.md`](RELEASE_GO_NO_GO.md).

---

## 19. Prioritized correction plan (with ownership)

| Order | Finding | Owner (module) | Correction | Required regression |
|---|---|---|---|---|
| 1 | P1-01 Telegram approval identity | `telegram_bot.rs` + renderer approval drain | Allowlist before persisting push target; bind callback `from.id` to the approval; reject unbound callbacks. | Native Telegram approval harness; blocked sender cannot approve. |
| 2 | P1-03 Commitment honesty | `toolExecutor` mission/watch handlers | Read the live autonomy decision; refuse or state dormancy truthfully. | Monitoring OFF → dormant reply, no promise. |
| 3 | P1-02 Feature consent egress | `cloudProviderFactory` call sites, `artifacts/repair.ts`, `photoDocumentationService.ts` | Route through `authorizeCloudDispatch` with recipients; bind repair to the turn grant. | Denied grant → zero requests; repair cannot use an unauthorised fallback. |
| 4 | P1-04 Provenance/baseline | release process | Non-destructive archive addendum; bump five owners; build candidate only from a recorded tree. | Version/provenance consistency check. |
| 4b | N-01 Lifecycle native regression | `instructionWriteGate` / `mutationAuthority` / lifecycle copy | Decide resolved-target contract; restore the intended authority and truthful refusal reason; update harness only with owner approval if the cross-project tightening is intentional. | Lifecycle harness green; focused resolved-target unit. |
| 5 | P2-08/P2-11/P2-12 restore | `commands/system.rs`, `scheduled_backup.rs` | FK restore in a guard; fsync; surface copy errors and dangling FKs. | Failure-injection restore/backup tests. |
| 6 | P2-14/P2-15/P2-16 RAG | `ingest_worker.rs`, `knowledge.rs`, `toolExecutor.ts` | Add text-office ingest; scope explicit KB search; re-embed job. | Cross-project KB refusal; restore→re-embed. |
| 7 | P2-05/P2-06 credentials | `useAiSettingsStore.ts`, `encryption.rs` | `partialize`; hold custom key in memory only; correct/replace encryption. | Persist-state contains no key; plaintext re-encrypts. |
| 8 | P2-23/P2-24 memory | `workingMemory.ts`, `toolExecutor.ts`, summary producer | Key focus by storage id; project-check the shortcut; restore or remove the summary. | Cross-project shortcut refusal; summary survives restart. |
| 9 | P2-29/P2-30/P2-31 UI load/guards | register pages, `uiDiscipline` | Failure panel + Retry; fix the catch-body parser. | Rejected read shows error, not empty. |
| 10 | Test hygiene | test config | Make the full suite reproducible; fix the ESLint error. | One-run green. |
| 11 | All P3 | per finding | Cleanup after the P1/P2 work. | Per-finding. |

---

## 20. One recommended next bounded implementation task

**Harden Telegram approval authority (P1-01) as a single, isolated increment.**

Scope: in `telegram_bot.rs`, move the push-target persistence *after*
`is_sender_allowed`, and record the originating allowlisted chat/user id with the
approval result; reject any callback whose `from.id` is not the bound identity.
Add a native regression that proves a non-allowlisted sender can neither set the
push target nor resolve an approval. Do not change write authority, do not enable
any new capability, and do not touch the other P1s in the same increment.

This is the narrowest change that removes an unintended-execution path, and it is
independently verifiable with the existing Telegram harness.

---

## Evidence index

- `PROVENANCE_ADDENDUM.md`
- `FINDINGS_REGISTER.md`
- `INTEGRATION_MATRIX.md`
- `TEST_MATRIX.md`
- `RELEASE_GO_NO_GO.md`
- `agent-reports/A1…A9`
- `gate-*.log`, `native/gate-*.log`
- `build-audit.log`

**Operational note:** the native consent harnesses write their reports into their
original dated folders (`docs/acceptance-evidence/2026-11-03-cloud-consent-*`).
Those tracked files were restored to their committed state after the run; the
audit's own copies are the gate logs in this folder.
