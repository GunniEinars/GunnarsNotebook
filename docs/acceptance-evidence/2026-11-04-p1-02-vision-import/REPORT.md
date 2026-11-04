# P1-02 final closure — non-chat vision and integrated acceptance

Status: **builder acceptance. Local commit only. No push, tag, installer, installation or
production modification.**

Baseline: branch `feat/atlas-b2-project-intelligence`, committed HEAD
`bb88d821954a56ab0e75969340717d2e7e45d399`, tree
`6351f9dd73a2ed4d4b53837ac8e302177be22645`, with the uncommitted P1-02 / P1-02a change set
preserved in the worktree.

## What was wrong

`lib/visionInput.ts::describeImagesForChat` defaulted `allowCloud` to true. A non-chat caller
(`EmailImportDialog`) therefore permitted cloud image description without an applicable feature
consent grant. This was the one named residual in `p1CloudEgressCoverage.test.ts`.

## The correction

- `describeImagesForChat` is **opt-in**. Cloud image description requires ALL of:
  `allowCloud === true`; a NON-EMPTY `allowedRecipients` list; and the recipient-constrained
  `cloudService` a live grant produced. With any missing condition the image is read locally with
  `qwen3-vl`. `getCloudService()` remains ONLY in `cloudNativeVisionAvailable()` as an
  `isConfigured` identity read.
- Chat vision passes the `cloudConsent` grant it already obtained through `featureCloudService`,
  so the grant is re-checked at dispatch and the destination is pinned.
- `EmailImportDialog` obtains its own interactive `vision_import` feature grant (project,
  provider/model/endpoint set, screenshot set) before cloud image description. Denial or no grant
  falls back to local vision; the separate `email_import` analysis request remains its own gate.
- `EmailImportDialog` no longer treats a click on the global consent prompt as an outside
  dismissal (`onInteractOutside` prevented). The native run proved the prompt click used to close
  the modal, losing the pasted email. Close remains available via the X / Escape.
- The coverage guard now classifies `lib/visionInput.ts` as `constrained-authorization` and its
  residual list is empty.

## Native evidence (unbundled build of the changed source)

Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
size 28,361,067 bytes, SHA-256
`5C74847488DB09086DE33271EE1C0893AC2BB95CF1D9590442004649B8461A1E`.

All runs use a disposable `GUNNARS_DATA_DIR`, disposable WebView2 profile and a deterministic
localhost fixture. No external provider, production database, credential or profile is touched.

| Harness | Result | Evidence |
|---|---|---|
| `one-atlas-vision-import-consent.mjs` | **25/25 PASS** | `native-vision-import-consent.json` |
| `p1-02-artifact-repair-consent.mjs` | **10/10 PASS** | `native-artifact-repair-consent.json` |
| `p1-02-photo-vision-consent.mjs` | **11/11 PASS** | `native-photo-vision-consent.json` |
| `one-atlas-feature-consent-acceptance.mjs` | **33/33 PASS** | existing P1-02a evidence (refreshed run) |
| `one-atlas-cloud-consent-modes.mjs` | **45/45 PASS** | existing P1-02 evidence (refreshed run) |
| `one-atlas-cloud-consent-indicator.mjs` | **39/39 PASS** | existing P1-02 evidence (refreshed run) |

### Vision import (real EmailImportDialog + real consent bar)

- Cloud selected, prompt open: **0** provider requests.
- Denial: **0** cloud requests, no `email_intel` row, truthful "keep local / nothing sent" outcome.
- Approval: exactly **1** request, carrying the pasted email AND the authorized image part;
  the imported row is project-bound and stores the analyzed subject.
- Restart: a fresh prompt is required; denial sends **0**.
- Explicit Local (separate process WITHOUT the cloud test-provider override): no prompt,
  **0** cloud requests, truthful local failure because the isolated run provides no Ollama
  endpoint.
- The request-only feature prompt never offers the 30-minute conversation grant.

### Artifact repair (previously "blocked")

A malformed model structure inside an authorized cloud turn:
- denial: **0** provider requests, **0** artifacts stored;
- approval: turn request + **exactly one** repair request, artifact stored, repaired content
  preserved.

### Photo cloud vision (previously "blocked")

The fixed-host limitation was bypassed through the existing isolated `GUNNARS_TEST_PROVIDER`
seam (Rust refuses it on a production root):
- denial: **0** cloud requests, request-only prompt, project-bound;
- approval: **exactly one** request carrying an image part;
- **0** task/risk/RFI writes.

## Provider request counts

No external network provider was contacted. Every counted request targeted the local fixture.
The harnesses record counts:
- vision import: 1 approved cloud request; 0 on every denial/restart/local case.
- artifact repair: 2 approved requests (turn + repair), 1 of them a repair; 0 on denial.
- photo vision: 1 approved cloud request; 0 on denial.
- feature consent: 1 + 2 cloud requests on the two approved feature/JARVIS cases; 0 on denials.
- consent modes: 4 / 1 / 0 per documented mode, exactly as accepted in P1-02.
- indicator: 1 provider request per approved route as accepted in P1-02.

## Tests and hygiene

- `npx tsc --noEmit` — 0 errors.
- Full renderer suite: **9,132 passed / 25 skipped / 1 failed (553 files)**. The single failure is
  the known, unrelated `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`
  U+000C control character (`markdownIntegrity.test.ts`). The file was NOT rewritten (unrelated
  user/audit document).
- Focused suites (vision routing, P1-02 consent/coverage/background authority, artifact repair,
  photo, JARVIS) all pass.
- Changed-file ESLint: 0 errors.
- `sourceEncoding.test.ts` and `i18nDiscipline.test.ts`: pass.
- No whitespace normalization was applied; no unrelated file was edited.
- Known pre-existing full-suite conditions remain: parallel-load sensitivity and two existing
  test-file CRLF warnings.

## JARVIS / background regression

`one-atlas-feature-consent-acceptance.mjs` E/F exercised JARVIS start authorization on the final
binary: prompt denial => 0 cloud requests and a truthful refusal; approval => 2 cloud requests to
the authorized recipient. The P1-02a background planner remains local unless a caller supplies a
live project-and-recipient-bound authorization (unchanged).

`atlas-jarvis-phase-b.mjs` was attempted and stopped at its first chat turn because that older
harness does not answer the consent prompt (it predates P1-02). That is a harness gap, not a
product regression; the JARVIS authorization contract is natively covered by the feature-consent
E/F scenarios above. The full Phase B harness is therefore **NOT re-run** in this increment.

## Independent egress review and the two paths it found

A separate read-only reviewer re-inspected the complete P1-02/P1-02a diff and every outbound AI
dispatch boundary (chat, feature services, vision/import, artifact repair, JARVIS, autonomous
planning, fixed-host providers, provider fallback, explicit Local, restart, diagnostics). It
confirmed the renderer gate holds and found TWO production Rust paths that never consult it:

1. **`src-tauri/src/ingest_worker.rs`** selected cloud vision for notebook image/PDF ingest from
   `ai_provider` + a configured key alone, with no grant or prompt. Uploaded bytes could leave.
2. **`src-tauri/src/api_server.rs`** used `call_ai_chat` for Telegram / Notebook API follow-up
   turns, sending the Notebook system prompt (all project names and ids) and the previous action
   result to OpenRouter/Gemini when the provider was `openrouter`/`hybrid`/`gemini`. This also
   contradicted the endpoint's own local-only contract.

Both are corrected in this increment, fail-closed, with no new permission store:

- **Ingest** now has `INGEST_CLOUD_VISION_AUTHORIZED = false` at the job. A background worker has
  no consent channel, and a provider selection is not consent, so image/PDF bytes stay local until
  an explicit per-document grant exists. The cloud picker and its unit tests are retained for that
  future path.
- **The Notebook/Telegram chat turn is local-only again, including every follow-up.** The
  follow-up now calls the same local `inference_backend` backend as the first turn. The cloud
  routing helper (`call_ai_chat`) was removed rather than left reachable.

Renderer result: no bypass found. Application scope: no known unaudited external-AI content egress
path after these two corrections. The full renderer coverage inventory remains renderer-only; the
two Rust paths above are now fail-closed and are recorded here rather than represented as covered
by that guard.

## Remaining limitations

- Fake model only: this proves the application contract, never model quality.
- Fixed-host providers (OpenRouter, Gemini, DeepSeek) are not contacted. Gemini Direct live
  acceptance remains NOT VERIFIED (unchanged from P1-02).
- Photo denial falls back to local vision, whose only endpoint is the fixed Ollama port; the
  isolated run has none, so the native denial assertion is "no cloud" plus a truthful local
  failure rather than a successful local reading.
- Exact local email-import success in Explicit Local is not natively exercised for the same reason.
- **Cloud vision during Notebook ingest is deliberately OFF** until an explicit, per-document
  user grant exists. Uploaded images/PDFs use local `qwen3-vl`; if local vision is unavailable the
  ingest fails truthfully instead of sending bytes. This is a capability limitation, not an
  egress exception.
- The Telegram / Notebook API chat turn is local-only for both the first turn and every follow-up;
  cloud chat generation there is not implemented (unchanged contract, now enforced).
- The installed production remains the previously installed build; this binary is an unbundled,
  changed-source acceptance build. No installer was produced.

## Verdict

`P1-02 CLOUD EGRESS CONSENT CLOSED` for the audited application scope.
