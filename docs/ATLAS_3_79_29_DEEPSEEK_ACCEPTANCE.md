# v3.79.29 — DeepSeek V4.1 Flash 1017 document-edit compatibility

**Date:** 2026-10-21
**Version:** 3.79.29
**Capability test version:** 9
**Schema:** unchanged (v42; no migration)
**Installed Personal Pilot:** unchanged; v3.79.29 is **built and committed, not installed**.

---

## 1. Proven root cause

The document-edit compatibility probe did not model the production document turn.

1. `artifactEditCases` built its tool subset through `caseToolSelection(user)` —
   with no `documentTurn` argument. Production's `selectTurnTools` therefore
   classified the turn as an ordinary conversation and **omitted `edit_artifact`**
   from the advertised schema. The probe advertised **9 tools and no edit tool**
   while instructing the model to call `edit_artifact`.
2. `classifyMissingCall` decided an empty completion from TEXT alone. A correct,
   tool-only reply (`content: ""`, `finish_reason: "tool_calls"`) was therefore
   recorded as **`empty_response`**, hiding both the model's real action and the
   probe's own advertisement defect.
3. Gemini passed the defective probe by calling an unadvertised tool, which made
   the probe look healthy and masked the missing advertisement.

DeepSeek behaved correctly: it used the tools it was actually offered.

## 2. Final fix (retained and verified)

- **`caseToolSelection(user, documentTurn = false)`** now forwards the flag to
  production's `selectTurnTools`; `selectDocumentTools` passes `true` for the
  document probes. The artifact-edit probes now advertise **11 native schemas,
  including `edit_artifact`**.
- **`classifyMissingCall(completion, calls)`** treats any actual tool call —
  textual or provider-native — as a call, never as `empty_response`. Only a
  completion with no text **and** no call is empty.
- **Provider identity capture.**
  - OpenRouter chat and stream surface the provider's own `model` and `id`.
  - Gemini Direct surfaces `modelVersion` / `responseId`.
  - The shared OpenAI-compatible core (DeepSeek Direct, custom endpoints)
    surfaces `model` / `id`.
  - A response that states no model stays **absent**; the requested model is
    never substituted. The record aggregates `verified`, `unverified` or
    `mismatch` and lists the provider-reported models.
- **OpenRouter attribution.** Both renderer generation paths and the Rust client
  send `HTTP-Referer`, `X-OpenRouter-Title` and `X-Title` (the older alias).
  `Authorization`, request bodies and existing behaviour are unchanged.
- **Capability test version 9**, with V9 Phase A/B/C1 deterministic coverage.
- A test-only narrow-acceptance seam can run exactly selected dimensions/cases
  with a hard provider-call cap, an identity-mismatch abort, an authorization
  abort and a content-free audit. It is inert during ordinary verification.
- IPC argument logging now redacts provider-key fields, so a Settings save can
  never print a credential.

## 3. Deterministic gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Unit suite | **7,087 passed / 22 skipped / 0 failed** (7,109) |
| Rust (`--skip export_bindings --test-threads=1`) | **548 passed / 0 failed / 10 ignored** |
| ESLint | **0 errors** (4,017 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **19 scripts clean** |
| Source encoding | **valid UTF-8** (including the new harnesses) |

## 4. Live acceptance — the real application, the configured OpenRouter connection

No credential was copied, exported or logged. The app used its normal data root
and normal Settings configuration; the harness read provider/model booleans only.

### 4a. DeepSeek V4.1 Flash 1017 — narrow edit gate (release binary 3.79.29)

Model: `deepseek/deepseek-v4.1-flash-1017` (OpenRouter)
Cases: `edit-paragraph`, `edit-checklist`

| Check | Result |
|---|---|
| `edit_artifact` advertised | **yes** — 11 native schemas |
| Model selected the required tool | **yes** — `edit_artifact` for both |
| Tool arguments valid | **yes** — both patches applied |
| Exact expected result read back | **yes** — `executionReached` + `readbackReached` |
| Channel | native (`finish_reason: tool_calls`, `responseChars: 0`) |
| Provider identity | **verified** for both cases |
| Provider-reported model | `deepseek/deepseek-v4.1-flash-1017` |
| Generation ids | `gen-1792607769-g5Enf6QhwxCyp32jDcvl`, `gen-1792607772-8mBVi4GbV7caWUH53LiJ` |
| Provider requests | **2** (ceiling 15 runner + 1 reserve = ≤16 session) |
| Tokens | 33,356 input / 288 output |
| Provider-reported cost | **$0.00259** |
| Budget/mismatch/auth stop | none — `completed` |

### 4b. DeepSeek V4.1 Flash 1017 — full six dimensions (release binary 3.79.29)

All six dimensions verified: `conversation`, `tool_use`, `tool_result_followup`,
`canonical_read`, `artifact_create`, `artifact_edit`.

Both document-edit cases remain **provider-verified** on the same run. The
record-level aggregate is **`unverified`** because the conversation and follow-up
probe paths do not carry per-case provider metadata; the record **discloses** that
rather than substituting the requested model. No `mismatch` occurred, and the
only reported provider model is `deepseek/deepseek-v4.1-flash-1017` — never
Gemini. Requests: 19; reported cost: **$0.02232**.

Per-case identity: 7 of 12 cases verified (tool selection, both canonical reads,
both artifact creations, both artifact edits); 5 (conversation + four follow-ups)
record no identity. This is a probe-record limitation, not a functional failure.

### 4c. Gemini 3.1 Flash-Lite regression (working build, same production path)

`google/gemini-3.1-flash-lite` via OpenRouter: **all six dimensions verified**;
both document-edit cases verified; provider models only Gemini; no mismatch; 12
requests, reported cost **$0.04863**. This confirms the document-turn fix does
not privilege DeepSeek and does not regress the documented primary.

### 4d. Integrity

- The probes use synthetic in-memory `PROBE_DOCUMENT` / `PROBE_PROJECT` data.
- No Work Product, project, task, note, event, meeting or register row was
  created, modified or deleted by the acceptance.
- The only durable writes are the normal compatibility record in `app_state` and
  the app's AI-request ledger.
- The operator's original provider/model (`openrouter / openrouter /
  google/gemini-3.1-flash-lite`) was restored through the normal Settings path
  after the runs.
- No production database copy, encryption-salt copy/read/hash, DPAPI operation or
  credential export was performed. The installed Personal Pilot was not
  installed, upgraded or modified.

## 5. Release artifacts (Windows GNU x86_64)

| Artifact | Size | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 27,413,703 | `E635E93128F39FD457579E416310AE33EAB11F485931B3504F5C54B64021CB80` |
| `Gunnars Notebook_3.79.29_x64-setup.exe` (NSIS) | 9,343,186 | `041944E6A41FEFA2221866022A5D4C67045DF7EEDF59D1DE9363D3019D90252B` |

The installed Personal Pilot remains **27,409,004 bytes, SHA-256
`C895945F01A033754C315887ED932038ED629B53EC18A57279EE4580F25603CC`**, unchanged.

**Installation over the Personal Pilot requires separate operator approval.**

## 6. Limitations / disclosures

- Conversation and follow-up capability cases do not thread the provider-reported
  identity into their per-case record; the aggregate is therefore `unverified`
  and is shown as such. The six functional dimensions and the two document-edit
  cases are verified.
- Live model evidence is for the OpenRouter route only; DeepSeek Direct uses its
  canonical `deepseek-flash` id, not the vendor-prefixed id tested here.
- The full Gemini run was executed on the 3.79.28 working build that contains the
  same compatibility logic; the final 3.79.29 binary was live-verified with the
  narrow and full DeepSeek suites. The attribution-header change is additive and
  covered deterministically for both renderer and Rust paths.
