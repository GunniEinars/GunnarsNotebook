# ATLAS 3.79.14 — STAGE 3 RELEASE BLOCKER REPORT

**Status:** RELEASE-BLOCKED — v3.79.14 NOT FROZEN, NOT TAGGED
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage3`
**HEAD:** `79845f00ecb405ae965812526c30af6f53a7b41a` (Stage-3 final builder commit)
**Gate that failed:** A5/A6 — LIVE-PROVIDER STAGE-3 CONTINUITY ACCEPTANCE
**Consequence:** Part B (Atlas Runtime Stage 4) was NOT started.

> This document is a builder report of a FAILED mandatory gate. The deterministic
> gates and every native regression gate passed. The one unclosed Stage-3 gate —
> live-provider acceptance — was executed for the first time against the real
> configured model and it did not pass. Per the repository's release rule, a
> failure stops certification: no retry-until-green, no rerun of the failed
> prompt, no change to make acceptance easier. Nothing was tagged.

---

## 1. Exact source state

| Field | Value |
|---|---|
| Branch | `feature/atlas-runtime-stage3` |
| Production source commit | `79845f00ecb405ae965812526c30af6f53a7b41a` |
| Stage-3 ancestry | `3ec529c` (feat) → `86bee30` (test/coverage) → `79845f0` (final builder) |
| Version | `3.79.14` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` |
| Tags at baseline | `v3.79.12`, `v3.79.13` (no `v3.79.14`) |
| `git describe` | `v3.79.13-3-g79845f0` |

### A. Production source vs B. certification/test-only descendant

- **A — PRODUCTION SOURCE COMMIT:** `79845f0`. No production-defect change exists.
- **B — TEST-ONLY DESCENDANT:** the independent review's harness correction is
  present **uncommitted in the working tree** (`.e2e-tauri/atlas-stage3-continuity.mjs`:
  `appState:get` → `app_state_get`). This is a test-only change; no production
  runtime file was touched. The review document
  `docs/ATLAS_3_79_14_STAGE3_ADVERSARIAL_REVIEW.md` is also untracked.
- This task added a new test-only harness `.e2e-tauri/atlas-stage3-live.mjs`
  (the live-provider acceptance the review said did not exist).
- History was NOT rewritten; no reviewed commit was amended.

---

## 2. Deterministic gates (ALL GREEN)

Run from the exact release source `79845f0`:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **4649 passed / 8 skipped / 0 failed** (268 passed / 2 skipped files) |
| `cargo test -- --skip export_bindings --test-threads=1` | **254 passed / 0 failed / 9 ignored** (112.54s) |
| `npm run lint` | **0 errors** (3165 pre-existing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **18 clean** |
| Source-encoding (guard `sourceEncoding.test.ts`, part of vitest) | pass |

No ignored test is described as passing (9 Rust ignored = the real-database
drills requiring `GNN_DRILL_*`).

---

## 3. Native gates (ALL GREEN) — built 3.79.14 binary

Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
(27,139,912 bytes, version `3.79.14`), plus
`bundle/nsis/Gunnars Notebook_3.79.14_x64-setup.exe`. All harnesses ran on
isolated DB copies; the production app (installed 3.79.13, PID 9076) was closed
first because the WebView2 profile is shared-exclusive.

| Native gate | Result |
|---|---|
| `smoke.mjs` | **SMOKE TEST PASSED** |
| `lifecycle-ui.mjs` | **LIFECYCLE ACCEPTANCE PASSED** |
| `project-library-journey.mjs` | **70 assertions, 0 failures** |
| `artifact-journey.mjs` | **93 assertions**, PASSED across a real restart |
| `visual-journey.mjs` (native vision) | **all checks passed** |
| `atlas-quote-persistence-37912.mjs` | **11/11** |
| `atlas-stage2-deixis.mjs` | **10/10** |
| `atlas-stage3-continuity.mjs` (fake model) | **14/14** (uses `app_state_get`) |
| `atlas-e2e.mjs` | **28 scenarios / 254 assertions PASS** |

---

## 4. A5/A6 — LIVE-PROVIDER STAGE-3 ACCEPTANCE (FAILED)

Harness: `.e2e-tauri/atlas-stage3-live.mjs` — the real built 3.79.14 app, the
real WebView2 UI, a COPY of the real database, the user's configured provider
proven to be **Gemini Direct / `gemini-3.1-flash-lite`** (preflight:
`effectiveProvider = gemini-direct`, key present, background automation off).
No fake model, no direct tool invocation.

### Observed result

| Check | Expected | Actual |
|---|---|---|
| T1 proposals | structured proposal set of 3 | **none — 0 items** |
| T1 zero creates | 0 canonical RFIs | 0 (but only because lifecycle refused) |
| T1 app-owned ids | `P1`, `P1.1` … | none produced |
| T2 show second | item #2 rendered | failed (no set) |
| T3 create first two | exactly 2 canonical RFIs | **0** |
| T5 remaining | only #3 outstanding | none |
| Provider evidence | real cloud model | gemini-direct (confirmed) |

### Raw evidence (chat DOM, verbatim)

```
Leggðu til þrjú RFI út frá þessum upplýsingum.
"Menningarhús í Skagafirði" is frozen — Atlas does not manage it and cannot
change project state. Reactivate the project first. Nothing was changed.
… ×3
Action: create_rfi
Action: create_rfi
Action: create_rfi
```

Model calls recorded: `gemini` / `gemini-3.1-flash-lite`, plus one `llamacpp`
call during the sequence (local fallback observed).

### Root cause

The application has **no deterministic routing to `propose_canonical_records`**.
`atlasRuntime/capability.ts` has no `propose` capability: "Leggðu til þrjú RFI"
classifies as a canonical **create** (`create_canonical_records`, `writeKind:
create`). The whole Stage-3 proposal flow therefore depends on the model
*choosing* the `propose_canonical_records` tool from the catalogue. Under
Gemini 3.1 Flash-Lite it chose `create_rfi` instead. The proposal set was never
created, so no Stage-3 continuity turn could run.

- `propose_canonical_records` **is** advertised to cloud chat (`CHAT_TOOLS`,
  `toolSchemas.ts:1277`), so this is not an advertisement gap.
- The writes were correctly refused by the lifecycle gate (the model targeted a
  frozen real project), so **zero rows were created** — the failure is safe, but
  the Stage-3 capability did not engage.
- This is precisely the layer the independent review flagged as the sole
  limitation: "the only unproven layer is the real model's ability to follow the
  Stage 3 prompt instructions". Live, it does not.

### A6 authority check

Not satisfiable: the run never reached "model language → structured Stage-3
state → deterministic selection → canonical executor", because no structured
proposal state was produced. No provider response accidentally succeeded by
echoing an internal id — there was no success at all.

---

## 5. A7 — Approval restart check

**NOT REACHED.** It requires a proposal set to exist; Turn 1 produced none.
The deterministic restart/no-standing-approval proof stands via
`atlas-stage3-continuity.mjs` Test E (14/14), but the live variant could not be
exercised.

## 6. A8 — Production DB safety (SATISFIED)

| File | SHA-256 before = after |
|---|---|
| `gunnars.db` | `3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4` |
| `gunnars.db-wal` | `7D7E1B8F2C06A4F3A8AC187DAE6FAA0E7AF7BFB4CB9796B561C86CF88C9CDD32` |
| `gunnars.db-shm` | `B12BA68FCCE6804231FE9BB492D50164A3B4C1E32A777F9472F95322086D6FC5` |

All tests and native harnesses used copies; the production database is
byte-identical before and after.

## 7. A9 — Release artifacts

The 3.79.14 binary and installer exist from the review build (verified version
3.79.14), but are **not certified** — the live gate did not pass, so they must
not be shipped as the frozen release.

## 8. A11 — Tag / freeze decision

**NOT TAGGED.** `v3.79.14` was not created. Stage 3 is **NOT CLOSED**.

## 9. Part B — Atlas Runtime Stage 4

**NOT STARTED.** Per the task's Part-A stop condition, Stage 4 does not begin
until every mandatory Part-A gate passes. It did not.

---

## 10. Exact gate failures (per A13)

- A5 live-provider Stage-3 sequence — **FAILED** (no structured proposal set;
  the real model called `create_rfi`, not `propose_canonical_records`).
- A6 live-provider authority check — **not satisfiable** (dependent on A5).
- A7 approval restart check (live) — **not reached** (dependent on A5).

## 11. Recommended remediation (for a follow-up Stage-3 patch, NOT this task)

The gap is deterministic and application-side, not merely model quality:

1. Add a **propose capability** to `atlasRuntime/capability.ts` — route
   "leggja til / leggðu til / propose / suggest / stinga upp á … RFI|risk|task"
   to `propose_canonical_records`, and give the turn a live-context instruction
   that names the tool and forbids `create_*` on that turn.
2. Extend the write envelope so proposal language is **not** a canonical-create
   authorization (a "propose" turn must not authorize `create_rfi`).
3. Re-run this live harness; it must produce the structured set and apply
   exactly two RFIs before v3.79.14 can be frozen.

## 12. Non-negotiables status

| Non-negotiable | Status |
|---|---|
| do not begin Stage 4 before Stage 3 frozen | satisfied — Stage 4 not started |
| do not tag on a failed gate | satisfied — no tag |
| do not weaken Stage-1/2/3 authority to pass | satisfied — no code changed |
| production DB not mutated | satisfied — byte-identical |
| do not claim live acceptance unless run | satisfied — it was run and reported failed |
| no retry-until-green / no rerun of failed prompt | satisfied — one run, stopped |
