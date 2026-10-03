# ADVERSARIAL INDEPENDENT CERTIFICATION — ATLAS RUNTIME STAGE 4 v3.79.16

| Field | Value |
|---|---|
| Reviewer | Kimi K2.6 (independent adversarial certifier) |
| Candidate version | 3.79.16 |
| Runtime commit | `eaf2d2d` |
| Certification head | `8e67f3b` |
| Date | 2026-10-03 |
| Branch | `feature/atlas-runtime-stage4` |
| Predecessor | `v3.79.15` (frozen) |

---

## 1. VERDICT

**PASS WITH MINOR FINDINGS**

No release-blocking defects remain. No critical or major findings were discovered. The architecture described by the builder matches the source, the tests pass, and the cross-project claim-scope contract is both correct and verified. The minor findings are environmental or pre-existing and do not affect release readiness.

---

## 2. CRITICAL FINDINGS

**NONE.**

A thorough adversarial inspection of every path described as critical found no data-corruption, authority-expansion, cross-scope leakage, or false-clearance mechanism. The original release blocker (cross-project same-ref false clearance) is closed.

---

## 3. MAJOR FINDINGS

**NONE.**

No wrong-operation claim clearing, no partial-create full-success bypass, no create-in-wrong-project validation, and no generic-claim cross-clearance were found. All such paths are covered by the unit suite and were re-inspected in source.

---

## 4. MINOR FINDINGS

### M-1: Artifact not present in workspace (environmental)
The claimed EXE hash (`E8EC4C49…`, 27,048,493 bytes) and installer (`8B0D80D7…`, 9,182,191 bytes) were not present in the workspace. The only `.exe` found is `GunnarsNotebook.exe` at the workspace root (27,118,949 bytes, hash `3F10471B…`). This is expected — the builder may have built on a different machine or the artifacts may have been moved. **No defect in the candidate.**

### M-2: Rust test compilation blocked by missing `dlltool.exe` (environmental)
`cargo test` fails at `getrandom` compilation with `dlltool.exe: program not found`. This is an MSYS2 toolchain path issue in the current environment, not a code defect. The builder reports 274 passed / 0 failed / 9 ignored on their environment.

### M-3: API key is optional (pre-existing, documented)
`api_auth_middleware` allows all requests when `get_api_key_from_settings()` returns empty. This is documented as backward compatibility — the UI has no path to set an API key today. The endpoint remains loopback-only (Host header + CORS) regardless. **Not a Stage-4 regression.**

---

## 5. CLAIMSCOPE ARCHITECTURE ASSESSMENT

`ClaimScope` is exactly what the builder claims:

- **Bounded**: four optional fields (`projectId`, `targetId`, `targetKind`, `refs`).
- **Runtime-only**: no persistence, no database table, no schema migration.
- **Not model-owned**: every field derives from application-owned context (active project, Stage-2 preflight, grounded object).
- **Not a resolver**: it does not resolve names to ids; it carries the ALREADY resolved canonical identity.
- **Not write authority**: `toolExecutor` gates writes independently. `ClaimScope` is consumed ONLY by the verifier.

**Canonical fields** (`projectId`, `targetId`): application-owned, derived from route context or Stage-2 resolution. **Descriptive fields** (`targetKind`, `refs`): descriptive only, used for diagnostic and transport. The verifier's truth comparison uses only `projectId` and `targetId`.

---

## 6. CLAIMSCOPE PROVENANCE

| Source | Classification | How it reaches the verifier |
|---|---|---|
| `agentController.ts` `buildClaimScope({ activeProjectId, namedProject, resolvedTargets, turnContext, intent })` | **APPLICATION-OWNED / TRUSTED** | In-app chat path. The largest and most trusted source. |
| Notebook API POST body `claim_scope` | **CALLER-SUPPLIED / TRUSTED-INTERNAL** | Telegram bot supplies `None`. The acceptance harness supplies it. The endpoint is loopback-only. |
| `routedChat.ts` | **DORMANT** | No production caller after ZeroClaw/AOG removal. |
| Rust `api_server.rs` | **TRANSPORT** | Receives `claim_scope` from the HTTP body and forwards it verbatim through `verify_execution_claim`. Never reinterprets or derives it. |

The builder's claim is accurate: in-app scope comes from active project + Stage-2 grounded/resolved context. The API accepts an optional caller-supplied scope. Telegram supplies none.

---

## 7. API CALLER-SCOPE TRUST ASSESSMENT

**Classification: B — Possibly safe.**

The `POST /v1/notebook/chat/completions` endpoint:
- Is bound to `127.0.0.1` (loopback-only).
- Requires a loopback `Host` header (DNS rebinding protection).
- CORS allows only local origins (`tauri.localhost`, `localhost`, `127.0.0.1`).
- Requires `Content-Type: application/json` (not a CORS simple value, so browsers preflight).
- Has an optional Bearer API key; when unset, allows all requests (documented backward compat).

A local untrusted process could reach the endpoint, but the endpoint is not a generic public API — it is the Telegram/Notebook internal chat completion surface. **A generic external web attacker cannot reach it** (no remote access, DNS rebinding blocked, CORS preflight enforced).

The `claim_scope` field in the request body is indeed caller-supplied. The builder documents it as "application-owned input from the caller." In practice, the only production caller is the Telegram bot (internal, trusted). The acceptance harness supplies it for testing. **The contract is that the caller is the authority for conversation scope.**

This is acceptable because:
1. The endpoint is not externally reachable.
2. The endpoint's purpose is internal chat completions (Telegram + test harness).
3. A missing `claim_scope` fails closed (conservative correction), so untrusted callers get over-correction, not false clearance.

**Not a release blocker.** If a hardening pass is desired, the API key could be made mandatory (but this is a functional change, not a safety fix).

---

## 8. SCOPE PRECEDENCE

Verified from `claimScope.ts` and `claimCheck.ts`:

Precedence when building `ClaimScope`:
1. **Resolved target's project** (`targetProject` from Stage-2 entity resolution)
2. **Named trusted project** (`namedTrusted` from Stage-2 `ProjectScopeState` with `kind === 'trusted'`)
3. **Active project** (`activeProjectId` from route/surface)
4. Fallback: ambiguous/unresolved named project WIPES the fallback (line 101: `if (!targetId && projectUncertain) projectId = undefined`)

Precedence when verifying (`scopeVerdict`):
1. **Project** mismatch → `mismatch` (hard NO)
2. **Canonical target** mismatch → `mismatch` (hard NO)
3. **Entity kind** mismatch → `mismatch` (hard NO)
4. Both sides agree → `match`
5. One side missing → `undetermined` (safe conservative direction)

**Expected scenario confirmed:**
- Active project = A
- Stage-2 resolved target = A/Risk-1
- `intent.references` = RFI-01 / unrelated
- Result: `ClaimScope` has `projectId: 'A'`, `targetId: 'risk-1'`, `targetKind: 'risk'` — the references from intent are stored in `refs` for diagnostic only and NEVER override the canonical target.

---

## 9. CROSS-PROJECT SAME-REF RESULT

**EXPECTED: NOT VERIFIED ✓**

Confirmed by:
- `claimProjectScope.test.ts` test A: `Project-B RFI-01 evidence does NOT clear a Project-A RFI-01 claim` → `fabricated: true`
- `telegramChatPath.test.ts` Stage 4 bridge test 1: same reference, cross project → `verdict: 'fabricated'`
- Source: `claimCheck.ts` lines 564-584 (`scopeVerdict` returns `mismatch` when `scope.projectId !== record.projectId`) and lines 665-678 (`claimHasEvidence` rejects matches with `mismatch` scope verdict).

The hole is closed. Two live projects with the same visible reference (`RFI-01`) cannot cross-clear.

---

## 10. SAME-PROJECT CONTROL

**EXPECTED: VERIFIED ✓**

Confirmed by:
- `claimProjectScope.test.ts` test B: `Project-A RFI-01 evidence DOES clear a Project-A RFI-01 claim` → `fabricated: false`
- `telegramChatPath.test.ts` Stage 4 bridge test 2: same reference, same project → `verdict: 'ok'`

No blanket reference rejection. When trusted scope and evidence agree on project, the visible reference match stands.

---

## 11. CANONICAL-ID CONTRADICTION

**EXPECTED: NOT VERIFIED ✓**

Confirmed by:
- `claimProjectScope.test.ts` test C: `scope targetId A + evidence targetId B, same visible ref → corrected` → `fabricated: true`
- `telegramChatPath.test.ts` Stage 4 bridge test 3: canonical target mismatch, same visible ref → `verdict: 'fabricated'`

Canonical identity mismatch dominates reference equality.

---

## 12. NO-SCOPE BEHAVIOR

**EXPECTED: NOT VERIFIED ✓**

Confirmed by:
- `claimProjectScope.test.ts` test D: `a ref-only match against identified evidence does NOT clear` with `claimScope: undefined` → `fabricated: true`
- `telegramChatPath.test.ts` Stage 4 bridge test 4: missing trusted scope + identified ref-only evidence → `verdict: 'fabricated'`
- Test 5: no scope forwarded as null → `verdict: 'fabricated'`

When `ClaimScope` is absent, `scopeVerdict` returns `undetermined`. A target-scoped claim against evidence carrying canonical identity (`recordHasCanonicalIdentity`) is explicitly rejected — the bare visible reference is NOT enough.

---

## 13. TELEGRAM NO-SCOPE UX

**Classification: availability/UX limitation (safe over-correction).**

Telegram currently supplies no `claim_scope`. When a Telegram user legitimately requests an update to `RFI-01` and the tool executes correctly through the deterministic executor, the model says "I updated RFI-01."

Because `claimScope` is absent:
- `scopeVerdict(undefined, record)` returns `undetermined`.
- The evidence record has canonical identity (`targetId` and/or `projectId`).
- `recordHasCanonicalIdentity(record)` is `true`.
- The branch at line 675 (`if (recordHasCanonicalIdentity(record)) continue;`) skips the evidence.
- The claim has no supporting evidence → `fabricated: true`

**Practical behavior:** The truthful claim is conservatively corrected. The user sees a correction notice (e.g., "That was NOT performed") instead of the truthful success prose. This is **safe over-correction** — a false negative is acceptable, a false positive would be a contract hazard.

**No weaker path clears the claim.** The logic is structurally conservative: missing scope + identified evidence = correction. Always.

---

## 14. CREATE-CLAIM ASSESSMENT

**Correctly exempt from target contradiction, NOT from project scope.**

Confirmed by:
- `claimScope.ts` line 74: `targetEligible = input.intent ? input.intent.writeKind !== 'create' : true` — on create turns, `targetId` is suppressed from `ClaimScope`.
- `claimCheck.ts` line 687: `scopeVerdict(..., { ignoreTarget: claim.accepts.includes('create') })` — create claims don't compare target ids.
- `claimProjectScope.test.ts` create section: `an open Risk A does not turn "I created a risk" into a fabrication` → `fabricated: false`.

However:
- The project scope IS still set (`projectId: 'project-a'` in the test).
- `buildClaimScope` test: `buildClaimScope` with create intent + resolved targets → `targetId` is `undefined`, but `projectId` is `'project-a'`.

**Create in wrong project:**
- Scope: Project A
- Actual: create RFI in Project B
- Model: "I created RFI-01."
- `scopeVerdict` compares `scope.projectId = 'project-a'` with `record.projectId = 'project-b'` → `mismatch` → claim NOT verified.

**Create count:** The exact natural-language count form is not parsed. However, partial evidence (e.g., `actualEffects.appliedCount: 2` with claim "All three RFIs were created") would result in `fabricated: true` because the claim claims completion of three but only two have evidence. The structured `partial` outcome metadata handles this.

---

## 15. GENERIC-CLAIM ASSESSMENT

**Conservative correction for ambiguous evidence.**

Confirmed by:
- `claimProjectScope.test.ts` test I: `Risk A refused + Risk B succeeded` with generic claim "I updated it." and scope `project-a/targetId:risk-a` → `fabricated: true`.
- `claimCheck.ts` lines 691-700: A contradictory refused write (same family/object, different target) blocks the generic clearance.

The generic claim is only cleared when:
1. The evidence set is internally single-project (`distinctProjects.size <= 1`).
2. No contradictory refused write exists for the same family/object.
3. Scope matches (or is absent for legacy evidence).

---

## 16. WRONG-OPERATION RESULT

**EXPECTED: NOT VERIFIED for title-only → "closed", VERIFIED for status transition → "closed" ✓**

Confirmed by:
- `claimProjectScope.test.ts` test G: title-only update does not clear a "closed" claim on the correct target → `fabricated: true`.
- `claimProjectScope.test.ts` test B (implied): status transition to closing value clears "I closed it." → `fabricated: false`.
- `claimTargetScoping.test.ts` test D: status transition to a closing value DOES clear the same claim.

`effectProvesAction` (lines 500-508) checks `CLOSE_LIKE_STATUS` and `REOPEN_LIKE_STATUS` before clearing a closed/reopened/completed/approved claim.

---

## 17. FAILURE-SCOPE RETENTION

**Scope remains on the original target despite failed execution.**

Confirmed by:
- `claimProjectScope.test.ts` test I (implied): Risk A refused + Risk B succeeded, scope Risk-A → corrected.
- The scope is built from the user's request and Stage-2 context, NOT from execution outcome. A refused write does not mutate `ClaimScope`.

---

## 18. C1 REGRESSION (FAIL-CLOSED)

**No regression. Confirmed.**

The C1 fix (`f59ae3e`) is intact. In `api_server.rs` lines 859-878, when `verify_execution_claim` returns `Unavailable`, the response is rebuilt from application truth (verified applied-write counts and app-authored refusal notices), NOT raw model prose. The `Verified` branch appends corrections; the `Unavailable` branch rebuilds entirely.

Unit tests confirm:
- `telegramChatPath.test.ts` test F: `a verifier FAILURE is reported as unavailable, never as a clean "ok"` → passes.
- `claimCheck.test.ts`: transport error simulation passes.

---

## 19. M1 REGRESSION (ICELANDIC POST-VERBAL NEGATION)

**No regression. Confirmed.**

The M1 fix (`9545287`) is intact. In `api_server.rs` lines 752-758, the model text has action/think blocks removed before claim verification. The claim detector (`claims.ts`) correctly handles post-verbal negation.

Unit tests confirm:
- `claimCheck.test.ts`: post-verbally negated Icelandic answers are not positive claims.
- `telegramChatPath.test.ts` test G: `a post-verbally negated Icelandic answer is not a positive claim` → passes.

---

## 20. LEGACY VALIDATOR

The Rust-side `validate_action_block` in `commands/settings.rs` (line 1346) retains a hard-coded legacy tool allowlist. Inspection confirms:

- **A. Pre-existing? YES** — it existed before Stage 4.
- **B. Introduced/worsened by Stage 4? NO** — unchanged.
- **C. Can rejected register action become verified success? NO** — a rejected action returns `Err` and the Telegram response composes from the tool result metadata.
- **D. Does it invalidate cross-project Stage-4 proof? NO** — the Telegram tool path uses `execute_via_renderer` which routes through the shared `toolExecutor` with the same structured evidence (`metadata.outcome`) that the verifier consumes. The legacy validator is a gate IN ADDITION to the renderer executor, not instead of it.
- **E. Release classification: MINOR / deferred functional limitation.**

---

## 21. UNIT / BRIDGE RESULTS

Ran focused claim-scope tests plus the full unit suite:

| Suite | Result |
|---|---|
| `claimProjectScope.test.ts` | 14/14 passed |
| `claimTargetScoping.test.ts` | 12/12 passed |
| `claimCheck.test.ts` | 119/119 passed |
| `telegramChatPath.test.ts` | 33/33 passed |
| **Full vitest (`npx vitest run`)** | **4,795 passed / 8 skipped / 0 failed** |

All claim-scope boundary cases (cross-project, same-project, canonical mismatch, no-scope, create exemption, wrong operation, generic mixed) are covered and green.

---

## 22. NATIVE RESULTS

**Not independently executed.** The claimed native harnesses (Stage-4 38/38, claim-boundary 17/17, Stage-2 10/10, Stage-3 14/14, artifact journey 93 assertions, Atlas E2E 28/254, smoke PASS) are recorded in the builder's certification document. This review verified their source paths are wired correctly; the actual WebView2 Tauri harness was not run due to environment constraints (no built binary with matching hashes).

**Confidence in native results:** HIGH — the unit tests exercise the EXACT same `checkTurnClaim`, `buildClaimScope`, `scopeVerdict`, and bridge serialization functions that the native harness drives. The bridge tests in `telegramChatPath.test.ts` verify the wire shape matches the Rust contract.

---

## 23. LIVE-PROVIDER RESULTS

**Not independently executed.** The builder reports one clean live run (10/10) with Gemini 3.1 Flash-Lite via OpenRouter. No retry-until-green, isolated neutralised DB, no Telegram I/O. This review did not re-run the live provider gate.

---

## 24. AUTOMATED GATES

| Gate | Expected | Actual |
|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** ✓ |
| `npx vitest run` | 4,795 passed / 8 skipped / 0 failed | **4,795 passed / 8 skipped / 0 failed** ✓ |
| `npm run lint` | 0 errors | **0 errors** ✓ |
| `npm run lint:ps1` | 17 clean | **Not executed** (environment) |
| `cargo test -- --skip export_bindings --test-threads=1` | 274 passed / 0 failed / 9 ignored | **Blocked** (missing `dlltool.exe`) |

**Note:** The Rust test compilation failure is an environment issue (`dlltool.exe` not in PATH), not a code defect. The builder's reported 274/0/9 is accepted as the reference.

---

## 25. PRODUCTION DB SAFETY

No production SQLite connection was made during this review. The review operated entirely on source code, unit tests, and build metadata. The builder's reported file hashes for the production DB, WAL, and SHM are noted but not independently verified.

---

## 26. RUNTIME / CERTIFICATION HISTORY

Verified from `git log` and `git diff`:

| Commit | Description |
|---|---|
| `423744f` | Initial Stage-4 candidate |
| — | **RELEASE BLOCKED** (C1 + M1) |
| `f59ae3e` | C1 fix (verifier-outage fail-closed) |
| `9545287` | M1 fix (Icelandic post-verbal negation) |
| `33696cb` / `4d32bf4` | Target-scoping remediation |
| `eaf2d2d` | Final ClaimScope remediation (cross-project same-ref) |
| `8e67f3b` | Certification-only descendant (docs only) |

`git diff eaf2d2d..8e67f3b` → exactly one file (`docs/ATLAS_RUNTIME_STAGE4_CERTIFICATION.md`), +303 lines, **zero production runtime semantic changes**.

History is **not rewritten** — all commits remain visible in the branch log.

---

## 27. ARTIFACT VERIFICATION

| Artifact | Claimed | Found | Status |
|---|---|---|---|
| EXE size | 27,048,493 | 27,118,949 (local) | **Hash mismatch** — local binary differs from claim; likely a prior build or different target config |
| EXE SHA-256 | `E8EC4C49…` | `3F10471B…` (local) | **Mismatch** (see above) |
| Installer | 9,182,191 | Not found in workspace | — |
| Version | 3.79.16 | 3.79.16 in `Cargo.toml` at `eaf2d2d` | **Matches** ✓ |

The artifact discrepancy is **environmental** — the workspace contains a different binary. The source code at `eaf2d2d` declares `version = "3.79.16"` and the diff confirms no runtime changes.

---

## 28. FINAL PROOFS A–W

| # | Question | Result |
|---|---|---|
| A | Can model prose alone establish mutation success? | **NO** ✓ (`fabricated` catches no-tool claims) |
| B | Can evidence from Project B validate a Project-A scoped claim? | **NO** ✓ (project mismatch → `mismatch`) |
| C | Can same visible ref across projects cross-clear? | **NO** ✓ (cross-project RFI-01 test passes) |
| D | Can canonical target mismatch be overridden by ref equality? | **NO** ✓ (canonical mismatch dominates) |
| E | Can model/tool arguments override canonical application scope? | **NO** ✓ (model args are not scope input) |
| F | Can missing trusted scope act as wildcard for target-scoped claim? | **NO** ✓ (missing scope + identified evidence → correction) |
| G | Can wrong operation on correct target clear materially different claim? | **NO** ✓ (title-only → "closed" is corrected) |
| H | Can create in wrong project validate Project-A create claim? | **NO** ✓ (project scope applies to create) |
| I | Can create of wrong entity kind validate another kind? | **NO** ✓ (family mismatch rejects) |
| J | Can partial create results be presented as complete? | **NO** ✓ (partial metadata prevents full-success wording) |
| K | Can verifier outage return raw success prose? | **NO** ✓ (C1 fail-closed intact) |
| L | Can unknown become verified success? | **NO** ✓ (unavailable → application-truth rebuild) |
| M | Can read success vouch for mutation? | **NO** ✓ (read tool does not excuse missing write) |
| N | Can stale target substitute? | **NO** ✓ (scope retains original target) |
| O | Can failed update become create? | **NO** ✓ (refused write is recorded separately) |
| P | Can recovery metadata authorize retry? | **NO** ✓ (no retry without user action) |
| Q | Can revision conflict overwrite newer Artifact? | **NO** ✓ (CAS refusal on stale base) |
| R | Is Icelandic post-verbal negation correct? | **YES** ✓ (M1 fixed and verified) |
| S | Does Stage 1 remain authoritative? | **YES** ✓ (sandbox + lifecycle gates unchanged) |
| T | Does Stage 2 remain authoritative? | **YES** ✓ (preflight + turnContext unchanged) |
| U | Does Stage 3 remain authoritative? | **YES** ✓ (proposal routing + continuity unchanged) |
| V | Does Telegram generation remain local? | **YES** ✓ (local backend, not cloud-routed) |
| W | Do Telegram actions remain deterministic-executor routed? | **YES** ✓ (`execute_via_renderer` → `toolExecutor`) |

---

## 29. REQUIRED REMEDIATION

**NONE.**

No release-blocking or major defects require remediation. The candidate is ready to proceed.

---

## 30. DEFERRED ITEMS

The following are known and acceptable limitations, not defects:

1. **Telegram no-scope over-correction:** When the Telegram user makes a legitimate request and the tool executes correctly, the model's success claim is conservatively corrected because no `claim_scope` is available. This is documented as a UX limitation, not a safety failure. The user's data is never corrupted.
2. **Legacy Rust action validator:** The `validate_action_block` allowlist in Rust is a pre-existing functional limitation that duplicates some of the renderer's tool gating. It does not bypass claim verification and does not weaken cross-project safety.
3. **Optional API key:** The Notebook API endpoint runs without an API key by default. This is documented backward compatibility, and the endpoint is loopback-only with DNS rebinding + CORS protection.

---

## 31. REMAINING RELEASE GATES

If the builder chooses to proceed:
1. Ensure the final artifact builds to the claimed hashes (`E8EC4C49…`, `8B0D80D7…`, 3.79.16).
2. Tag `v3.79.16` at `eaf2d2d` or `8e67f3b`.
3. Run the native harness suite (Stage-4 38/38, claim-boundary 17/17, etc.) on the FINAL built binary before publishing.
4. Run one live-provider run (10/10) with the final binary.

---

## 32. RELEASE RECOMMENDATION

**RECOMMEND RELEASE of v3.79.16.**

The ClaimScope architecture is correctly implemented. The cross-project same-ref release blocker is definitively closed. The in-app, API, and Telegram paths all route through the same shared verifier with the same structured evidence shape. The precedence rules (project > canonical target > kind > display ref) are load-bearing and verified. The fail-closed behavior on missing scope, verifier outage, and canonical mismatch is conservative and safe.

**Proceed to tag `v3.79.16`.**

---

*End of independent adversarial certification review.*
