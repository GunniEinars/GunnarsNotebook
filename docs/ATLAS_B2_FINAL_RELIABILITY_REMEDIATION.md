# ATLAS B2 — final reliability remediation (R1–R4)

**Status: builder work complete. Ready for an independent native re-review.**
This is not a claim that B2 is finally accepted; the independent reviewer must
re-run the native evidence and reach that verdict.

> **2026-10-26 update:** the remaining hybrid cloud-consent conflict and the
> Notebook local-wait inconsistency are closed in
> [`ATLAS_B2_FINAL_CONSENT_CLOSURE.md`](ATLAS_B2_FINAL_CONSENT_CLOSURE.md). The
> R4 native check is now **13/13 across Global and Notebook Atlas**. §5.3 below
> is superseded by that document.

- Branch: `feat/atlas-b2-project-intelligence`
- HEAD: `8c715e35ac0ab839f109cb7fa4f3290da889153b` (the B2 working-tree layer is uncommitted)
- Installed production: **v3.79.36** (untouched)
- Frozen RC: **v3.79.37** installer (untouched, never executed)
- Built acceptance binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
  - 27,685,392 bytes
  - SHA-256 `8AF0D423287B13807FD17067457C6034B06A606C94332A0FD2A12514A4C0E091`
  - Unbundled (`--no-bundle`); no installer, no installation, no launch of installed production
- No Git commit, push, credential/DPAPI operation, production DB write, Windows security change or
  model download was performed.

The prior B2 work (F1, F2 and the original F3 pre-dispatch cancellation fix) is preserved. The
independent re-review is recorded as NO-GO for the remaining HIGH findings R1–R4; those four are
addressed here.

## 1. Impact map (execution paths and UI surfaces)

| Path | File(s) | Finding |
|---|---|---|
| Local stream watchdog / TTF / load / token / stream timeout | `src/renderer/lib/textAiService.ts` | R2, R3, R1 input |
| Local stream cancellation IPC (existing `sendCancel` / `ai_stream_cancel`) | `textAiService.ts`, Rust `commands/ai.rs` (unchanged) | R2 |
| Controller TTF branch and hybrid/consent fallback | `src/renderer/lib/agentController.ts` | R1 |
| Final chat handoff | `ChatInterface.tsx`, new `assistantFinalContent.ts` | R1 |
| AI requests metrics contract and local rows | `models.ts`, `textAiService.ts`, `ollamaService.ts`, `aiPerformanceTracker.ts`, `cloudProviderFactory.ts` | R3 |
| AI requests panel | `components/performance/PerformanceMonitor.tsx` | R3 |
| Local first-token preparation label | new `localModelStatus.ts`, `ChatInterface.tsx`, `locales/{en,is}/ai.json` | R4 |

Canonical implementations were extended; no parallel cancellation system, metrics pipeline, agent,
executor or state store was introduced.

## 2. Findings, root cause, correction

### R1 — a timeout was silently removed from the final answer

**Root cause.** In `agentController.processMessageStream`'s TTF branch, `fullContent` was reset to
`''` and the timeout notice was only **yielded**. The stream displayed it, then the returned
`AgentResponse.content` was empty; `ChatInterface` replaced the streamed message with that empty
content. The notice was also absent from `ai_conversations`. The generic local-error fallback path
had the same shape: it reset `fullContent`, yielded a notice, and did not persist the notice or the
fallback failure.

**Correction.**
- The timeout notice is now assigned to `fullContent` (and marked app-owned) before it is yielded.
  No-cloud local, cloud-consent, hybrid fallback success and hybrid fallback failure all keep a
  non-empty final body; a fallback that produces no answer appends a truthful line.
- The consent marker remains stream-only; `metadata.cloudConsentRequired` carries the state into
  the final response, and the persisted answer contains no raw marker.
- `isOllamaError` no longer re-reads app-replaced text as a provider error, so an empty-response
  notice is not replaced by a second, less specific one.
- New pure rule `resolveFinalAssistantContent(finalContent, streamedContent)`: a non-empty final
  body wins; an empty/undefined final body must never erase text the user already read.
- `ChatInterface` uses that rule for both the visible message and the shared conversation store.

### R2 — a timeout never cancelled the provider request

**Root cause.** The TTF branch broke the renderer loop and yielded the sentinel without calling
`sendCancel()`. The single llama-server slot stayed busy for the abandoned generation. The UI also
settled as soon as the renderer stopped reading; no fact distinguished UI settlement from the Rust
command having returned.

**Correction.**
- TTF, load, token and stream timeouts now call the existing `sendCancel()` (one promise per
  stream, `armIfAbsent: true`), then `await cancelAndWaitForBackend()` with bounded waits:
  - `signalled` = `ai_stream_cancel` accepted/armed the cancel for THIS stream id;
  - `settled` = the `ai_stream_chat` command returned (Rust dropped the response stream).
- The timeout notice states which fact was observed. It never claims the model was already
  released; it says the server may still take a moment.
- Cancellation is per stream id; repeated Stops share one cancel promise; a pre-dispatch abort still
  sends no cancel (F3 preserved).
- No Rust source change was made in this R1–R4 pass: the existing F3 stream-control/pre-cancel
  layer already present in the working tree is used.

### R3 — timed-out, cancelled and empty requests were recorded as successes

**Root cause.** `logRequestMetrics` hardcoded `success: true`, and the stream `finally` called it
unconditionally. The AI requests panel therefore reported a timeout as “Tókst”. Cloud stream
wrappers also recorded a consumer-aborted stream as a success (no error in `finally`).

**Correction.**
- `RequestMetrics` gained optional `success` / `errorMessage`; omitting `success` still means
  success, preserving every existing caller's meaning. No schema change or migration.
- The local stream computes the real outcome: cancelled / TTF / load-token-STREAM timeout /
  stream error / empty (no content and no native tool call) are failures with a cause; a normal
  stream and a tool-call-only response are successes.
- Blocking local paths and `ollamaService` no longer record an empty response as success.
- `recordStreamPerformance` has a cancellation outcome that records `success: false` without
  marking the provider unhealthy; it also receives `cancelled: signal.aborted` from every cloud
  stream wrapper.
- The AI requests panel shows the failed badge and the cause as its tooltip.

### R4 — the local wait displayed invented activity

**Root cause.** While waiting for the first token, `ChatInterface` rotated “Baking…”, “Honking…”,
“Vibing…” every few seconds. On the CPU model the real state is prompt processing / first-token
latency, which can be minutes.

**Correction.**
- `localModelStatus.ts` is the one label decision: local + no first token + not cancelling →
  “Local model is processing this message — waiting for its first token. On CPU this can take
  several minutes.”; warming up → “Loading model...”; cancelling → “Cancelling…”; cloud/hybrid →
  the existing generic indicator (the UI cannot prove which backend answered).
- No percentages, no rotated invented activity; Stop remains enabled and works.
- English and Icelandic strings added; no unrelated agent/worker status behavior changed.

## 3. Tests (PASS/FAIL)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** — 0 errors |
| `npm run test` | **PASS** — 7,757 passed / 23 skipped / 0 failed (455 files passed, 16 skipped) |
| Rust `cargo test -- --skip export_bindings --test-threads=1` | **PASS** — 579 passed / 0 failed / 10 ignored |
| `npm run lint` | **PASS** — 0 errors (4,386 standing warnings) |
| `npm run lint:ps1` | **PASS** — 19 clean |
| `sourceEncoding.test.ts` | **PASS** |
| New R1 suite (`projectOverviewController` R1 block) | **PASS** — 6/6 |
| New R2/R3 suite (`localRequestOutcome`) | **PASS** — 10/10 |
| New final-content / R4 label suite | **PASS** — 9/9 |
| F3 cancellation regressions (`streamCancellation`, `streamCancellationRace`) | **PASS** — 23/23 together with the accounting suite |
| Before/after proof (temporary reverts) | R1 **FAIL before / PASS after**; R2 **FAIL before / PASS after**; R3 **FAIL before / PASS after**; R4 **3 FAIL before / PASS after** |

The full-suite cold-import isolation test now carries an explicit 120 s bound. Its subject is “did
the App import fire operational IPC?”, not machine-load import speed; it measured 30.2 s under a
fully parallel run and 16 s alone. The first two full runs with the default 30 s ceiling reported
only that timing failure; the third run with the explicit bound is green.

## 4. Native acceptance (exact binary, isolated data, real model)

### A. Timeout reliability — `atlas-b2-timeout-reliability.mjs` → **18/18 PASS**

Isolated `GUNNARS_DATA_DIR`, private WebView2 profile, real Qwen3.5-4B on llama.cpp build 10453.
The measured facts:

- Long local turn accepted (42,745-char prompt, filling the local context budget).
- TTF timeout settled at **276,829 ms** with a **480-character** actionable notice.
- The final answer and the persisted `ai_conversations` assistant message both contain:
  “The local AI model did not respond in time… I stopped waiting and asked the local backend to
  cancel the request; the server may take a moment to free the model.”
- llama.cpp task **2** received the actual cancel:
  - `4.47.318.117 W srv stop: cancel task, id_task = 2`
  - `5.17.329.795 I slot release: id 0 | task 2 | stop processing: n_tokens = 5155`
  - **Actual release after cancel: 30,012 ms.**
- UI settlement was **29,468 ms before** that release. The answer says the server may still be
  finishing; it does not claim release. This is a real limitation, reported rather than hidden.
- The AI-requests row for the timed-out turn:
  `llamacpp / qwen3.5:4b / chat / success=false / "Local model produced no first token within 276s."`
- No cloud provider was used.
- Follow-up **large** local request in the same application process: **7,766-char prompt**,
  completed in **209,373 ms**, non-empty Icelandic answer, on a new llama task (task 98).
- Production data roots byte-identical before/after.

### B. Local-wait status — `atlas-b2-local-wait-status.mjs` → **7/7 PASS**

The real built app, while the first token was pending, displayed exactly:

> Local model is processing this message — waiting for its first token. On CPU this can take
> several minutes.

No percentage, no “Baking/Honking/Vibing”; Stop was available (“Stop generation”, enabled) and
clicking it settled the turn. Production data roots byte-identical.

### C. F1/F2/F3 regression — `atlas-b2-final-remediation-scripted.mjs` → **19/19 PASS**

Includes: the deterministic overview routes only where intended; the three independent
reproductions are not hijacked; no business register write; pre-dispatch Stop creates zero llama
tasks and does not advance the bookmark; a dispatched local request is cancelled; the immediate
next local request succeeds; the only provider traffic is localhost; production untouched.

Evidence files:
`docs/acceptance-evidence/2026-10-26-b2-final-remediation/`
- `report-timeout-native.json` (18/18)
- `report-local-wait-native.json` (7/7)
- `report-scripted.json` (19/19)
- `regression-before-after.md`
- `report-timeout-native-run1.json`, `report-timeout-native-run2.json`,
  `report-timeout-native-pre-rebuild.json` (preserved earlier attempts, including the
  stderr-buffering observation race)

## 5. Remaining limitations and policy conflicts

1. **Backend release is not UI settlement.** llama.cpp released the cancelled task **30.0 s** after
   the cancel log and **29.5 s** after the UI settled. The timeout answer says the server may still
   be finishing. A user who immediately sends another local request may wait for the release; the
   next request completed correctly in this run. This is a property of llama.cpp's one-slot server,
   not a second cancellation path.
2. **A load/token/stream timeout also cancels.** This changes the backend lifecycle for those
   paths, not just TTF; it is intentional (the request is abandoned).
3. **Hybrid fallback policy — CLOSED in the final consent closure.** A user who selects
   **Hybrid** may have a turn routed local by `routeTurn`; the TTF fallback now asks through the
   shared content-bound bar and sends nothing if it is denied or expires. A one-request grant
   covers the retry; "Allow for this conversation (30 min)" is the explicit broad scope. See
   [`ATLAS_B2_FINAL_CONSENT_CLOSURE.md`](ATLAS_B2_FINAL_CONSENT_CLOSURE.md). A local-only
   (`ollama`) selection still offers cloud only after a timeout and only when credentials exist.
4. **The automatic cloud fallback remains.** R5 forbids removing/altering it silently; it is
   preserved and only its timeout notice/fallback-failure text is now persisted.
5. **No new timeout limits, model downloads, cancellation frameworks or duplicate executors.**
6. **Cloud vision and other providers were not re-accepted live.** R1–R4 were exercised on the
   local llama.cpp path (the reported failure) plus unit-level cloud cancellation accounting; the
   cloud chat transports were not live-run in this build.
7. **Native acceptance is single-machine.** The pinned local model path is machine-specific; no
   second Windows installation was used and the v3.79.37 installer remains unexecuted.

## 6. Independent reviewer handoff

Re-run, against binary SHA-256
`8AF0D423287B13807FD17067457C6034B06A606C94332A0FD2A12514A4C0E091` (or a fresh build of the
current tree):

```bash
npx tsc --noEmit
npm run test
npm run lint
npm run lint:ps1
# Rust, from a shell with MSYS2 + cargo on PATH:
cargo test --manifest-path src-tauri/Cargo.toml -- --skip export_bindings --test-threads=1
node .e2e-tauri/atlas-b2-final-remediation-scripted.mjs   # F1/F2/F3, 19/19
node .e2e-tauri/atlas-b2-timeout-reliability.mjs           # R1–R3, 18/18
node .e2e-tauri/atlas-b2-local-wait-status.mjs             # R4, 13/13 (Global + Notebook)
```

Reviewer checks that matter:
- Confirm the timeout answer is non-empty, persisted, and not replaced by the final handoff.
- Confirm `stop: cancel task` + `release` for the SAME task id in the llama log, and that the
  answer does not claim release before that line.
- Confirm the metrics row is `success=false` with a cause, and a normal turn is `success=true`.
- Confirm Stop is available and works while the local label is shown.
- Confirm F1/F2/F3 remain 19/19 and production data is untouched.
- Confirm no production install, no credential operation, no cloud spend.

## 7. B2 readiness recommendation

**READY FOR INDEPENDENT NATIVE RE-REVIEW — NOT FINAL ACCEPTANCE.**

All three remaining HIGH findings (R1 timeout persistence, R2 provider cancellation, R3 outcome
accounting) and R4 are demonstrably closed by builder tests, a before/after revert proof, and a
native run against the exact built binary with real llama.cpp evidence. Normal local operation
still works (timeout turn, follow-up large successful turn, scripted F1/F2/F3, local-wait UI).
The remaining release delays and the hybrid fallback policy conflict are documented above and
must be reviewed, not hidden.
