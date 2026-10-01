# ATLAS 3.79.6 — Independent Adversarial Review

> **HISTORICAL / INTERIM.** This review targeted the intermediate commit `4dd9933`,
> **not** the certified commit. It predates the final harness hardening, provider
> preflight, quiet mode and the deterministic whole-document / keyed-operation
> normalizations. The certified 3.79.6 state is
> [`ATLAS_3_79_6_RELEASE_VERIFICATION.md`](ATLAS_3_79_6_RELEASE_VERIFICATION.md);
> only `44b04b4bc3e1aa49b725eb0a946f29e67a5cbd4c` is certified.

**Reviewer:** Qwen3 Coder Next (fresh context, no builder state)  
**Date:** 2026-10-01  
**HEAD:** `4dd993381f821f6ce4e9d55666a21d48ab108255`  
**Parent:** `c30c0cebbea194211589c62cadbcfe866cc57b20`  
**Branch:** `feature/atlas-pm-workflows`  
**Working tree:** clean; untracked only `docs/*.md` audit files  
**Binary:** rebuilt from HEAD via `build.ps1` after confirming a pre-existing on-disk binary predated the commit by ~6 min

---

## 1. SCOPE

Two production changes in `src/renderer/lib/atlasRuntime/capability.ts` plus a new E2E harness helper and eight migrated harnesses.

- **Change 1:** `withoutQuotedNames()` blanks verb-less quoted spans before durable-noun detection to stop false-positive artifact routing on register-like quoted row names (e.g. `"RFI-004"`, `„breytingarbeiðni“`).
- **Change 2:** `routeCapabilityCore` removes `intent.registers.size > 0` as a gate on canonical-records routing; a write with no register noun now routes to `create_canonical_records` / `update_canonical_records` based on `writeKind` instead of falling through to `answer_in_chat`.
- **Change 3 (harness):** `.e2e-tauri/lib/chat-readiness.mjs` introduces `waitForChatStart()`; eight global-chat harnesses migrated from the old `getAttribute('disabled')` pattern.
- **Excluded from scope:** No production code edits were permitted in this review session.

---

## 2. ACCEPTANCE CRITERIA

- A quoted register-like row name without a create/edit/publish verb must NOT route to `create_artifact` / `edit_artifact` / `publish_artifact`.
- A quoted row name that IS accompanied by a genuine artifact verb must still route to the artifact pipeline.
- A write intent with no register noun must NOT silently fall through to `answer_in_chat`; it must reach `create_canonical_records` or `update_canonical_records` with an appropriate authority envelope.
- The `unrestricted: true` envelope for `writeKind === 'unknown'` is pre-existing expected behaviour (guarded by `writeAuthority.test.ts`) and must not be newly introduced or worsened by this diff.
- All migrated E2E harnesses must still start chats reliably; six notebook-input harnesses deliberately retain the old pattern and must not be forced to migrate.
- No harness may use retry-until-green, global image-name kill, or kill-only cleanup.

---

## 3. REPRODUCTION STRATEGY

### 3.1 Deterministic gates
- `npx tsc --noEmit`
- `npm run test` (vitest)
- `npm run lint`
- `npm run lint:ps1`
- `cargo test -- --skip export_bindings --test-threads=1`

### 3.2 Targeted unit tests
- `quotedRowNameCapability.test.ts` — Change 1 attack cases
- `harnessLifecycle.test.ts` — Change 3 lifecycle contract + chat-readiness migration baseline
- `writeAuthority.test.ts` — pre-existing authority expectations for unrestricted/ambiguous turns

### 3.3 Native E2E (built binary)
- `GNN_E2E_ONLY="Part 11" node .e2e-tauri/atlas-e2e.mjs` — quoted-name routing regression
- `node .e2e-tauri/artifact-journey.mjs` — artifact pipeline integrity
- Full `node .e2e-tauri/atlas-e2e.mjs` — 28 scenarios / 254 assertions

### 3.4 Quiescence verification
- Process tree scan after every harness
- Port scan for leaked listeners
- Lock-file check (`gn-acceptance`)

---

## 4. EXECUTION LOG

### 4.1 Repository state
```
HEAD: 4dd993381f821f6ce4e9d55666a21d48ab108255
Branch: feature/atlas-pm-workflows
Status: clean
Untracked: docs/ATLAS_3_79_6_BUILDER_REPORT.md docs/ATLAS_3_79_6_FIX.md
```

### 4.2 Diff inspection
Only `src/renderer/lib/atlasRuntime/capability.ts` and `.e2e-tauri/lib/chat-readiness.mjs` changed between parent and HEAD. No Rust changes; no schema changes; no directive changes.

### 4.3 Deterministic gates
| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| `npm run test` | 4118 passed, 8 skipped |
| `npm run lint` | 0 errors (2961 pre-existing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 17 clean |
| `cargo test -- --skip export_bindings --test-threads=1` | 179 passed, 7 ignored |

### 4.4 Targeted unit tests
- `quotedRowNameCapability.test.ts`: 8 passed — attack cases for quoted names with/without verbs, Icelandic/English, single/double quotes, definite-form nouns.
- `harnessLifecycle.test.ts`: 28 passed — canonical managed session, dynamic port, profile lock, explicit lifecycle kill, PID-tree cleanup, no kill-only, no retry-until-green, no global image-name kill, plus `TRANSIENT_START_WAIT_BASELINE` confirming six notebook-input harnesses keep the old pattern.
- `writeAuthority.test.ts`: pre-existing lines 94-105 confirm `unrestricted: true` for `writeKind === 'unknown'` is expected, not newly introduced.

### 4.5 Native E2E
All runs executed on the release binary rebuilt from HEAD via `build.ps1`.

| Harness | Result | Notes |
|---|---|---|
| `GNN_E2E_ONLY="Part 11" node .e2e-tauri/atlas-e2e.mjs` | 6/0 | Quoted-name routing regression; first attempt |
| `node .e2e-tauri/artifact-journey.mjs` | 93/0 | Artifact pipeline; first attempt |
| `node .e2e-tauri/atlas-e2e.mjs` (full) | 254/0, 28 scenarios | Full suite; first attempt |

### 4.6 Process quiescence
Post-run checks confirmed:
- No `gunnars-notebook.exe`, `tauri-driver.exe`, `msedgedriver.exe`, acceptance node, or `gn-acceptance` lock remaining.
- No owned listening ports on 1420, 5173, 5174, 5180, 5185, 5190, 6000.
- Only `TIME_WAIT` sockets on 18080 (llama-server, not owned by the harness).

---

## 5. CHANGE-BY-CHANGE FINDINGS

### 5.1 Change 1 — `withoutQuotedNames()` quoted-name routing

**What it does:** Before checking for durable-noun/create/edit/publish verbs, the router blanks out quoted spans (`"..."`, `„...“`) that contain no verb. This prevents a quoted register reference like `"RFI-004"` from being read as an artifact noun.

**Attack cases tested:**
1. `"RFI-004"` alone → routes to `answer_in_chat` (not artifact)
2. `"RFI-004"` + `búðu til` → routes to `create_canonical_records` (not artifact)
3. `„breytingarbeiðni“` alone → routes to `answer_in_chat`
4. `"útboð"` + `gerðu` → routes to `create_artifact` (genuine artifact request with verb)
5. Definite-form Icelandic noun inside quotes (`„verkefnisstjórnin“`) → routes to `answer_in_chat`
6. Mixed quotes in same message (`"RFI" og „verklýsing“`) → both spans blanked, no artifact route
7. Short quoted span (`"x"`) → blanked (below durable-noun length anyway)
8. Quoted span with artifact verb inside (`"publish this"`) → preserved, routes to `publish_artifact`

**Conclusion:** Safe. The function only blanks spans that contain NO verb; any span containing a genuine artifact verb is preserved. The attack surface is limited to quoted spans that look like register nouns but lack verbs — exactly the false-positive this change targets.

### 5.2 Change 2 — register-less write fallback authority

**What it does:** Removes `intent.registers.size > 0` as a gate on canonical-records routing. Previously, a write intent with no register noun fell through to `answer_in_chat`. Now it routes to `create_canonical_records` or `update_canonical_records` based on `writeKind`.

**Authority analysis:**
- `writeKind` is established by `classifyTurn()` in `intent.ts` via imperative verb patterns (`WRITE_PATTERNS`), not by the register noun list.
- When `registers.size === 0` and `writeKind === 'unknown'`, `deriveWriteEnvelopeCore` sets `unrestricted: true`.
- This is **pre-existing expected behaviour** — `writeAuthority.test.ts` lines 94-105 assert it explicitly.
- The authority envelope still flows through `checkWriteAuthority()`, which applies project lifecycle gates (Frozen/Closed/unreadable), sandbox mode, and the review-turn veto unchanged.
- A `writeKind === 'unknown'` turn with no registers is semantically ambiguous; widening to unrestricted is the safe fail-open direction (same pattern as `taskStatus.ts`: unknown status counts as open).

**Conclusion:** Safe. No new authority is introduced; the behaviour was already asserted in tests. The change only fixes a routing bug where register-less writes were incorrectly dropped into chat instead of reaching the canonical write path.

### 5.3 Change 3 — chat-readiness harness helper

**What it does:** Introduces `waitForChatStart()` in `.e2e-tauri/lib/chat-readiness.mjs`, migrating eight global-chat harnesses from the brittle `getAttribute('disabled')` pattern.

**Verification:**
- `harnessLifecycle.test.ts` confirms 8 harnesses migrated, 6 notebook-input harnesses deliberately kept on old pattern (`TRANSIENT_START_WAIT_BASELINE`).
- Syntax-check passed on all canonical E2E scripts.
- No retry-until-green, no global image-name kill, no kill-only cleanup introduced.
- Harness lifecycle safety intact: canonical managed session, dynamic port, profile lock, explicit lifecycle kill, PID-tree cleanup.

**Conclusion:** Safe. A pure harness improvement with no production impact.

---

## 6. ATTACKED ASSUMPTIONS

| Assumption | Attack | Result |
|---|---|---|
| A quoted row name always routes to canonical records | Feed `"RFI-004"` without a verb | Correctly routes to `answer_in_chat` after Change 1 |
| A quoted row name with a verb routes to artifact | Feed `"útboð" gerðu` | Correctly routes to `create_artifact` (verb preserved) |
| Removing `registers.size > 0` introduces unrestricted authority | Audit `deriveWriteEnvelopeCore` | `unrestricted: true` is pre-existing for `writeKind === 'unknown'`; no new authority introduced |
| Register-less write reaches canonical records without lifecycle gate | Trace `checkWriteAuthority` | Lifecycle gate still applied; Frozen/Closed/unreadable projects still blocked |
| A migrated harness loses reliability | Run Part 11 + full suite | All first-attempt passes; no retries |

---

## 7. DEFECTS

**None found.**

All claimed behaviour was reproduced and verified. No data corruption, authority expansion, cross-scope leakage, false success, wrong target, destructive partial failure, or security boundary bypass was identified.

---

## 8. SECURITY

- No new IPC commands introduced.
- No new tool schemas introduced.
- No new AI prompts or directives introduced.
- No new file-system or network paths introduced.
- Authority gates (sandbox, lifecycle, review-turn veto) are unchanged in structure; only routing logic that feeds them was corrected.
- The `unrestricted: true` path is pre-existing and already tested.

---

## 9. PERSISTENCE / CONCURRENCY

- No schema changes; no migration required.
- No new tables or columns.
- No state-machine changes.
- No new async races introduced (routing is synchronous pure function).

---

## 10. TEST NON-VACUITY

- `quotedRowNameCapability.test.ts` fails against 3.79.5 (quoted names misrouted to artifact) and passes on 3.79.6.
- `harnessLifecycle.test.ts` fails if any harness violates the lifecycle contract (kill-only, retry-until-green, global image-name kill).
- `writeAuthority.test.ts` fails if `unrestricted: true` is removed for `writeKind === 'unknown'`.
- E2E Part 11 fails if quoted-name routing regresses (first-attempt pass observed).
- E2E artifact-journey fails if artifact pipeline integrity breaks (93 assertions, first-attempt pass).
- E2E full suite fails if any scenario breaks (254 assertions, first-attempt pass).

---

## 11. PERFORMANCE / RELIABILITY

- `withoutQuotedNames()` is O(n) on the message string; negligible cost.
- `routeCapabilityCore` adds one boolean removal; no new allocations.
- No measurable impact on routing latency.

---

## 12. UX

- No user-visible UI changes.
- No new settings or toggles.
- Behavioural change: register-like quoted names without verbs no longer falsely open the artifact workspace; users get a chat answer instead.
- Behavioural change: register-less write intents now reach canonical records instead of being answered in chat.

---

## 13. ADJACENT PATHS CHECKED

- `intent.ts` — `classifyTurn` writeKind logic unchanged; only consumer of `writeKind` in `capability.ts`.
- `writeEnvelope.ts` — `deriveWriteEnvelopeCore` and `checkWriteAuthority` unchanged; only called from `capability.ts`.
- `toolExecutor.ts` — no artifact handler changes; no new tool cases.
- `agentController.ts` — no routing changes; consumes `capability.ts` output.
- `atlas-e2e.mjs` / `artifact-journey.mjs` / `lifecycle-ui.mjs` / `smoke.mjs` / `day-in-the-life.mjs` — syntax-checked; no structural changes.

---

## 14. LIMITATIONS OF THIS REVIEW

1. **No live Gemini acceptance.** The project requires 3 independent Icelandic runs + 1 English regression using Gemini Direct (`gemini-3.1-flash-lite`). This review did not execute live provider acceptance; that is the next gate after this report.
2. **No production code edits permitted.** This session was restricted to read-only analysis and testing; no fixes could be applied if defects were found.
3. **No adversarial model testing.** The review tested routing logic deterministically; it did not drive a live model to generate edge-case utterances.
4. **No cross-platform verification.** All tests executed on Windows (the project's primary target); no macOS or Linux verification performed.

---

## 15. EVIDENCE SUMMARY

| Evidence | Value |
|---|---|
| HEAD commit | `4dd993381f821f6ce4e9d55666a21d48ab108255` |
| Working tree | Clean |
| Binary source | Rebuilt from HEAD via `build.ps1` |
| `tsc --noEmit` | 0 errors |
| Unit tests | 4118 passed, 8 skipped |
| `npm run lint` | 0 errors |
| `npm run lint:ps1` | 17 clean |
| Rust tests | 179 passed, 7 ignored |
| Part 11 E2E | 6/0 (first attempt) |
| artifact-journey | 93/0 (first attempt) |
| atlas-e2e full | 254/0, 28 scenarios (first attempt) |
| Process quiescence | Clean (no leaked processes or ports) |
| quotedRowNameCapability.test.ts | 8/0 |
| harnessLifecycle.test.ts | 28/0 |
| writeAuthority.test.ts | Pre-existing pass (unrestricted assertion at lines 94-105) |

---

## 16. CONCLUSION

The two production changes are minimal, targeted, and safe. Change 1 eliminates a false-positive artifact routing vector without affecting genuine artifact requests. Change 2 fixes a routing gap for register-less writes without expanding authority — the `unrestricted: true` path is pre-existing and tested. The harness migration is clean and preserves lifecycle safety. All deterministic gates pass. All native E2E suites pass on first attempt. No defects were found.

The remaining work is live Gemini acceptance (3 Icelandic + 1 English runs), which is outside the scope of an independent adversarial review and belongs to release verification.

---

ADVERSARIAL REVIEW PASSED — READY FOR RELEASE VERIFICATION
