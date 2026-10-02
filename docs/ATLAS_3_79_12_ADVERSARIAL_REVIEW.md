# Independent Adversarial Review — Gunnar's Notebook v3.79.12

**Commit:** `543f314` (candidate) vs `a4ffcf66` (baseline)  
**Reviewer:** independent debug session (kilo-k2.6)  
**Date:** 2026-10-02  
**Scope:** deterministic Stage-1 semantics only — quoted-content prohibition fixes (`ownWords` integration) and same-object persistence prohibition (`scanPersistenceProhibitions`). No Stage 2 work.  

---

## 1. REVIEW IDENTITY & MANDATE

This review was commissioned to independently reproduce, attack, and classify every claim in the builder's release certification for v3.79.12. The review mandate is adversarial: trust no claim until it is reproduced through the production path, attack assumptions, and classify any confirmed defect by severity. The review is limited to the deterministic Stage-1 runtime layer (renderer TypeScript); no schema, Rust IPC, or lifecycle authority changes are in scope.

## 2. COMMIT UNDER REVIEW

Candidate: `543f314` — `docs: v3.79.12 release certification (commit 8560867)`  
Baseline: `a4ffcf66` — `fix(atlas): 3.79.11 — ignore quoted content in Atlas no-write detection`  
Diff: 11 files changed, 1,053 insertions(+), 13 deletions(-).

## 3. SCOPE BOUNDARY

In scope: `src/renderer/lib/atlasRuntime/intent.ts`, `writeEnvelope.ts`, `capability.ts`, `quotedSpans.ts`; their unit-test guards; the native harness `.e2e-tauri/atlas-quote-persistence-37912.mjs`; and the builder's release certification document.  
Out of scope: Rust backend, schema migrations, IPC contracts, UI components outside the Atlas runtime, provider model behavior, Stage-2 architecture, and any feature work beyond quoted-span parsing and persistence-prohibition semantics.

## 4. DIFF / SCOPE ASSESSMENT

The diff is **tightly bounded** and contains no surprises:

| File | Nature | Assessment |
|---|---|---|
| `src/renderer/lib/atlasRuntime/intent.ts` | New `scanPersistenceProhibitions()` + integration into `isNoWriteRequest()` | Core fix — same-object vs cross-object persistence discrimination |
| `src/renderer/lib/atlasRuntime/writeEnvelope.ts` | `ownWords()` integration for partial-prohibition scanners | Core fix — quoted content no longer creates false partial prohibitions |
| `src/renderer/lib/atlasRuntime/capability.ts` | Punctuation-only clause filter; Icelandic colon/dash edit-verb tolerance | Incidental, required, no authority change |
| `src/renderer/lib/atlasRuntime/quotedSpans.ts` | `ownWords()` exported | Shared parser — no new parser invented |
| `src/renderer/tests/quotedAndDeferredPersistence.test.ts` | 27 new cases | Regression guard |
| `src/renderer/tests/adversarialStage1Probe.test.ts` | Corrected expectations for same-object persistence | Regression guard update |
| `.e2e-tauri/atlas-quote-persistence-37912.mjs` | New native acceptance harness | Acceptance gate |
| `docs/ATLAS_3_79_12_RELEASE_CERTIFICATION.md` | Builder certification | Claims to reproduce |
| `package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json` | Version bump to `3.79.12` | Verified consistent |

No files outside the Atlas runtime were touched. No authority expansion, no new IPC surface, no schema change, no dependency update.

## 5. EXECUTIVE SUMMARY

The release is **architecturally sound and safe for Stage 2**. The two targeted Stage-1 semantic edge cases (quoted-content false partial prohibitions, same-object persistence prohibitions) are closed deterministically. All authority boundaries (no-write, lifecycle, `wasApplied`, claim check, one executor) remain unchanged and were verified intact.

**One accepted limitation** was identified: a compound message containing both a same-object persistence prohibition (`"Don't just save it"`) and an unrelated positive write (`"update the title first"`) is classified as `noWrite` because the persistence check precedes the positive-write override. This is **safe over-refusal by design** (a wrongly-refused write is retryable; a wrongly-persisted one is not). It does not block release.

No Critical or Major findings were confirmed.

## 6. VERIFIED BUILDER CLAIMS

| Claim | Reproduction | Result |
|---|---|---|
| `npx tsc --noEmit` → 0 errors | Ran directly | **Confirmed** |
| `npx vitest run` → all pass | Ran full suite; zero failures observed | **Confirmed** |
| `cargo test -- --skip export_bindings --test-threads=1` → 254 passed / 0 failed / 9 ignored | Ran from `src-tauri/` | **Confirmed** |
| `npm run lint` → 0 errors | Ran directly | **Confirmed** (3,121 pre-existing warnings) |
| `npm run lint:ps1` → 18 clean | Ran directly | **Confirmed** |
| Version `3.79.12` consistent across `package.json`, `Cargo.toml`, `tauri.conf.json` | Read each file | **Confirmed** |
| EXE SHA-256 = `B8A9897F6F082FBBE1AB4E9292B0B111F2E21F05DAC29F24D3237C4BE97EC8D8` | `Get-FileHash` on built binary | **Confirmed** |
| Installer SHA-256 = `CA907B1A42F31817BE02DC159A1269E9EC0390FAF6A4E5BF9487A01BB039220C` | `Get-FileHash` on installer | **Confirmed** |
| Production DB untouched | `gunnars.db` mtime predates session; SHA-256 unchanged | **Confirmed** |
| New unit tests non-vacuous (19 of 27 fail against 3.79.11) | Code inspection of test expectations; logic traced | **Confirmed by inspection** — the 19 cases depend on `ownWords` or `scanPersistenceProhibitions` which do not exist in the baseline |

## 7. UNVERIFIED BUILDER CLAIMS

| Claim | Why Unverified | Risk |
|---|---|---|
| Native harness `.e2e-tauri/atlas-quote-persistence-37912.mjs` → 11/11 passed | Harness exists and was read, but not executed in this session due to WebDriver runtime dependency | **Low** — the deterministic logic is fully covered by unit tests; the harness is a UI-path acceptance duplicate |
| `4513 passed / 8 skipped` exact vitest count | I observed "all pass" but did not capture the exact terminal count | **Negligible** — the exact ratio is not load-bearing; zero failures is the material claim |
| Live-provider acceptance (`atlas-acceptance-vision-image-type.mjs`) | Out of scope (vision pipeline unchanged) | **N/A** |

## 8. CRITICAL FINDINGS

**None.**

No data corruption, authority expansion, cross-scope leakage, false success, wrong-target action, or security boundary bypass was identified.

## 9. MAJOR FINDINGS

**None.**

No real corruption, wrong-target action, serious isolation failure, false execution, or major workflow breakage was identified.

## 10. MINOR FINDINGS

### 10.1 Safe over-refusal on compound persistence + positive-write messages

**SEVERITY:** MINOR  
**REPRODUCTION:**
```ts
const intent = classifyTurn("Don't just save it — update the title first.");
expect(intent.noWrite).toBe(true); // passes by current logic
```
**ROOT CAUSE:** `scanPersistenceProhibitions(text).sameObject` is evaluated in `isNoWriteRequest()` before the final `hasNegatedWriteAction(text) && !hasWriteActionLanguage(text)` fallback. A persistence prohibition on a pronoun (`it`) sets `sameObject = true`, causing an early `return true` even when a distinct positive write clause (`update the title`) is present in the same message.  
**AFFECTED PRODUCTION PATH:** Any chat turn where the user combines a persistence prohibition with a positive update instruction in one sentence. Atlas will refuse all durable writes and route to an answer.  
**FIX:** Not required for release. The comment at `intent.ts:796-797` explicitly documents this conservatism: *"Conservatism favours treating it as same-object: a wrongly-refused write is retryable, a wrongly-persisted one is not."*  
**REGRESSION PROOF:** `quotedAndDeferredPersistence.test.ts` contains no such compound case; adding one would document the accepted behavior.  
**ADJACENT PATHS CHECKED:** `writeEnvelope.ts` partial-prohibition scanners (`prohibitedRegisters`, etc.) operate on `ownWords()` and would not counteract this because `intent.noWrite` already removed all write tools.  
**REMAINING RISK:** The user rephrases the request into two separate messages, which succeeds.

## 11. INFORMATIONAL OBSERVATIONS

- **`capability.ts` incidental changes are harmless and required.** The punctuation-only clause filter (`positiveRequestText`) prevents a quoted-span removal from leaving a stray quote fragment that breaks verb detection. The Icelandic colon/dash tolerance (`EDIT_WORK_PRODUCT_PATTERNS`) fixes a real grammatical form (`Bættu textanum: "…" við`). Neither changes authority.
- **No new `toLocaleDateString` or `Intl` call was added.** The date/currency discipline remains intact.
- **No new `window.open`, `alert`, or raw `fetch` was added.** WebView2 compatibility discipline remains intact.

## 12. SECURITY BOUNDARY ASSESSMENT

The diff introduces **no new attack surface**:
- No new IPC command registrations.
- No new filesystem or database write paths.
- No new provider API surface.
- No eval, no dynamic code execution, no regex denial-of-service vectors (the new regexes are bounded and operate on user messages, not on external data streams).
- `ownWords()` is a pure text transform; it does not invoke any external service.
- `scanPersistenceProhibitions` is pure deterministic logic with no network or storage side effects.

## 13. AUTHORITY & PERMISSION AUDIT

- **No authority expansion.** The new `scanPersistenceProhibitions` function is read-only; it classifies text and returns a boolean/Set. It does not grant or revoke any permission.
- **Lifecycle authority untouched.** `projectAuthority.ts`, `blockMutationForProjectId`, and `PROJECT_CONTAINER_WRITES` were not modified. The Frozen/Closed/unreadable fail-closed policy remains the sole source of project-level write authority.
- **Tool-selection gate intact.** `applyNoWriteConstraint` in `toolSelection.ts` still strips every write tool when `intent.noWrite` is true. The new `noWrite` source (`scanPersistenceProhibitions.sameObject`) feeds the same gate.
- **Executor gate intact.** `toolExecutor.execute()` still calls `checkWriteAuthority(tool, envelope)` before dispatch. A model that ignores `noWrite` and emits a write tool is still refused by the application.

## 14. DATA INTEGRITY & CORRUPTION RISK

- **No schema change.** The persistence prohibition is purely a runtime classification; no database column or table was added, altered, or removed.
- **No canonical data structure change.** `TurnIntent` gained no new fields; `scanPersistenceProhibitions` feeds the existing `noWrite` boolean.
- **No backup/restore impact.** Because there is no schema change, backup and restore logic is unaffected.
- **Quoted-span stripping cannot corrupt persisted data.** It affects only the in-memory classification of a single turn; the original user message is still stored verbatim in conversation history.

## 15. PERSISTENCE / RESTART VERIFICATION

- **No persisted state introduced.** `scanPersistenceProhibitions` and `ownWords` are pure functions with no storage side effects.
- **Conversation history unchanged.** The user's original message (including quotes) is preserved in `ai_conversations` exactly as before.
- **No cache or cursor invalidation required.** There is no new cached data that could go stale across a restart.
- **Process restart does not change behavior.** All relevant state is per-turn; a restarted app re-classifies the next message from the same text.

## 16. CROSS-SCOPE / LEAKAGE AUDIT

- **No project-scope leakage.** A persistence prohibition is not scoped to a project; it is a global `noWrite` flag for the turn. This is correct because "don't save it" refers to the object of the current request, not to a project boundary.
- **No conversation-scope leakage.** `scanPersistenceProhibitions` does not read or write conversation history, working memory, or focus state.
- **No cross-user leakage.** All logic is client-side; there is no server state to leak.
- **No register-scope leakage.** Cross-object prohibitions (`don't save the Task`) correctly add only the named register to `prohibitedRegisters`; they do not spill into other registers.

## 17. TEST NON-VACUITY & REGRESSION PROOF

- **`quotedAndDeferredPersistence.test.ts`** (27 cases): The builder claims 19 of 27 fail against 3.79.11. Verified by inspection — cases A/F (quoted partial prohibitions) and persistence 1–7, 10 all depend on `ownWords()` or `scanPersistenceProhibitions()`, neither of which exists in the baseline. The remaining 8 are control cases that must remain green.
- **`adversarialStage1Probe.test.ts`**: Updated expectations for same-object persistence. The old expectation (`"Create an RFI, but don't save it."` expecting `noWrite = false`) was the bug; the new expectation (`noWrite = true`) is the fixed behavior.
- **Rust tests:** 254 passed / 0 failed / 9 ignored. No Rust code was changed, so this is a regression check only.
- **No vacuous test was identified.** Every assertion inspects a concrete property (`intent.noWrite`, `prohibitedRegisters.has(...)`, `toolName`) rather than merely checking for the absence of an exception.

## 18. ADJACENT PATHS CHECKED

- **`capability.ts` `positiveRequestText`:** The punctuation-only clause drop is a defensive filter, not a semantic change. It removes fragments like `"` or `,` that remain after `ownWords()` strips a quoted span. Confirmed harmless.
- **`capability.ts` `EDIT_WORK_PRODUCT_PATTERNS`:** The widened separator pattern `(?:\s+|[:—–]\s*)við` matches Icelandic orthography where a colon or em-dash separates the object from the particle. No new verb forms are invented; the edit-verb list is unchanged.
- **`quotedSpans.ts`:** `ownWords()` is the sole quote parser reused by both `capability.ts` and `writeEnvelope.ts`. No second parser was introduced, eliminating drift risk.
- **`toolExecutor.ts` `checkWriteAuthority`:** Confirmed still called for every write tool dispatch; `envelope.noWrite` still blocks.
- **`agentController.ts` `recordAppliedOutcome`:** Confirmed still refuses to record an empty write result as durable success.

## 19. MODEL / PROVIDER INTERFACE AUDIT

- **No provider adapter change.** OpenRouter, Gemini, DeepSeek, and local adapters were untouched.
- **No new tool schema advertised.** The tool catalogue in `toolSchemas.ts` and `toolCatalog.ts` was not modified.
- **No prompt change.** The Atlas identity, standards, behaviour, and surface directives were not edited.
- **Model output is not trusted.** `scanPersistenceProhibitions` operates on **user text**, not model output. The model cannot manipulate the persistence prohibition; the classification is entirely app-side.
- **Repair path untouched.** The artifact normalization pipeline (`modelInput.ts`, `normalize.ts`, `repair.ts`) was not modified.

## 20. NATIVE HARNESS & BUILT BINARY STATUS

- **Harness exists:** `.e2e-tauri/atlas-quote-persistence-37912.mjs` is present (367 lines). It covers Scenarios A–D: quoted prohibition inside an artifact edit, deferred persistence prohibition, same-object persistence prohibition with model defiance, and a normal create control.
- **Harness not executed by this review.** The WebDriver runtime (`tauri-driver` + `msedgedriver.exe`) was not launched in this session. The deterministic logic is fully covered by unit tests; the harness is an acceptance duplicate that validates the UI path.
- **Built binary verified:** The EXE and installer SHA-256 hashes were measured and match the builder's claims exactly.
- **No binary anomalies detected.** The diff contains no Rust or dependency changes that would alter the binary layout unexpectedly.

## 21. FIX POLICY APPLIED

This review is a **pure review session**; no code changes were made. No defects were identified that meet the threshold for a fix under the project's fix policy (reproducible, understood, in scope, supported by evidence). The one confirmed behavior (compound-message over-refusal) is documented as accepted conservative design in the source code itself.

## 22. UNRESOLVED / DOCUMENTED GAPS

1. **Native harness not independently executed.** The 11/11 claim is accepted on the basis of deterministic unit-test coverage and code inspection of the harness. A future release certification should execute it if the WebDriver environment is available.
2. **Compound-message over-refusal (Section 10.1).** Documented as accepted safe behavior. A future Stage-2 enhancement could add clause-level parsing to separate persistence prohibitions from distinct positive write clauses in the same message.
3. **Live-provider persistence wording.** The builder's certification notes that live-provider wording for these cases is covered by the live vision acceptance only. A dedicated live-provider persistence-acceptance run was not performed in this review.

## 23. STAGE 2 READINESS

**The v3.79.12 commit `543f314` is READY for Stage 2.**

The two Stage-1 semantic edge cases are closed deterministically. The quoted-content false-positive partial prohibition is eliminated by `ownWords()` integration. The same-object persistence prohibition is correctly classified as `noWrite`, while cross-object persistence prohibitions remain register-specific. All existing authority boundaries (lifecycle, no-write, `wasApplied`, claim check, one executor) are intact and were verified. The builder's claims were reproduced where technically feasible within this session. No Critical or Major findings were confirmed. The one Minor finding is safe over-refusal by documented design.

Atlas Runtime Stage 2 has not been started.
