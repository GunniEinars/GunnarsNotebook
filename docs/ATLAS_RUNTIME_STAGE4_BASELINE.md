# ATLAS RUNTIME — STAGE 4 BASELINE AND MISSION

**Status:** BASELINE READY — NO STAGE-4 PRODUCTION CODE
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage4` (branched from `v3.79.14`)
**Predecessor:** Atlas Runtime Stage 3, frozen as `v3.79.14`

> This is a working note, not a certificate. It records the exact frozen
> baseline Stage 4 starts from and the mission Stage 4 must satisfy. No runtime
> code is changed by this note.

---

## 1. Frozen baseline

| Field | Value |
|---|---|
| Frozen tag | **`v3.79.14`** (annotated) |
| Tag object SHA | `24b20737c44b3778ee77b92a9501bd25e20b3202` |
| Tag target / certification commit | `edcde69517fd0cc794efb210356fdb85d309fdee` |
| Production source SHA | `93fbe14283c62fed713fe8b5e4772fcbda41e993` |
| Production remediation commit | `93fbe14` |
| Test-only commit | `f735aeb` |
| Certification/docs/harness commit | `0f1e92d` |
| Final certification/freeze commit | `edcde69` (the tag target) |
| Stage-4 branch starting SHA | `edcde69517fd0cc794efb210356fdb85d309fdee` |
| No unreviewed production change after | `93fbe14` (descendants touch tests/docs only) |
| Version | `3.79.14` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` |

`git merge-base HEAD v3.79.14` = `edcde69517fd0cc794efb210356fdb85d309fdee` (= HEAD);
working tree clean at branch creation.

---

## 2. Deterministic baseline (re-run on the frozen tree, 2026-10-03)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **4,687 passed / 8 skipped / 0 failed** (269 files passed, 2 skipped) |
| `cargo test -- --skip export_bindings --test-threads=1` | **254 passed / 0 failed / 9 ignored** |
| `npm run lint` | **0 errors** (3,172 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **18 clean** |

Focused Stage-3 suite: `atlasStage3ProposalRouting` + `workflowProposals` +
`workflowPersistence` + `workflowContinuity` = **109 passed**.

---

## 3. Native baseline (recorded from the verified remediation run)

These native harnesses were run on the built 3.79.14 binary during the Stage-3
remediation verification. They were **not** re-run in the freeze bookkeeping task
(no WebView2 drivers/binary run was performed there); they are the recorded
baseline, not a fresh run.

| Native gate | Recorded result |
|---|---|
| `smoke.mjs` | PASSED |
| `lifecycle-ui.mjs` | PASSED |
| `project-library-journey.mjs` | 70 assertions, 0 failures |
| `artifact-journey.mjs` | 93 assertions, across a real restart |
| `visual-journey.mjs` (native vision) | all checks passed |
| `atlas-quote-persistence-37912.mjs` | 11/11 |
| `atlas-stage2-deixis.mjs` | 10/10 |
| `atlas-stage3-continuity.mjs` (fake model, restart) | 14/14 |
| `atlas-e2e.mjs` | 28 scenarios / 254 assertions |

---

## 4. Live-provider baseline

Real Gemini Direct (`gemini-3.1-flash-lite`), real WebView2 UI, isolated fresh DB
copy, no fake model, no direct proposal-tool invocation:

| Run | Language | Checks |
|---|---|---|
| 1 | Icelandic | 17/17 |
| 2 | English | 17/17 |
| 3 | Icelandic | 17/17 |
| 4 | Icelandic | 17/17 |

All runs: zero canonical writes on the proposal turn, exactly two intended
canonical writes after explicit apply, duplicate prevention verified. Full
record: `docs/ATLAS_RUNTIME_STAGE3_CERTIFICATION.md` §27 and
`docs/ATLAS_3_79_14_STAGE3_INDEPENDENT_ADVERSARIAL_REVIEW.md`.

---

## 5. Artifact baseline (canonical v3.79.14 hashes)

| Artifact | Path | Bytes | Version | SHA-256 |
|---|---|---|---|---|
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,140,936 | 3.79.14 | `D41FC88A500956E0F64D3A5E429725576CA127E7AA83B43CD10DB3795457F223` |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.14_x64-setup.exe` | 9,199,569 | 3.79.14 | `442BFEA87586A12A510D57D80E0FFCB1FC92092DF43E6B13C89573C9DFBFCAB7` |

---

## 6. Stage-4 mission record

**ATLAS RUNTIME STAGE 4 — VERIFIER + SEMANTIC FAILURE RECOVERY**

The architectural progression the programme is following:

| Stage | Question the application must answer |
|---|---|
| Stage 1 | **AM I ALLOWED TO WRITE?** (deterministic write / no-write authority) |
| Stage 2 | **WHAT DOES THIS REFER TO?** (current-object grounding, deixis, named targets) |
| Stage 3 | **WHAT DOES THAT PRIOR RESULT / PROPOSAL REFER TO?** (structured cross-turn continuity) |
| **Stage 4** | **WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?** (verifier + semantic failure recovery) |

Stage 4 focuses on:

- semantic success/failure results
- verifier / read-back normalization
- stale targets
- revision conflicts
- ambiguity
- not-found
- partial success
- provider failure
- evidence unavailable
- safe recovery
- no hidden mutation retries
- truthful success reporting

### Standing constraints carried into Stage 4

- One Atlas identity and one executor; no second agent, router or memory.
- Stage-1/2/3 authority (no-write, named/current target, project/conversation
  isolation, `proposalOnly`) remains authoritative and must not be weakened.
- A refusal is never reported as success; success is never claimed before
  authoritative read-back.
- No hidden retry of a failed mutation; recovery must be explicit and truthful.

### Note on the older plan document

`docs/ATLAS_RUNTIME_TARGET_PLAN.md` labels a "Stage 4 — Durable workflow
continuation" and "Stage 5 — Verifier strengthening & normalized results" from an
earlier placeholder numbering. The Stage-4 mission above is the operative one for
this branch; any reconciliation of the plan document happens in a dedicated
Stage-4 spec, not here.

---

## 7. Baseline rules

- Production code is frozen at `v3.79.14`. Do not modify it on this branch except
  through reviewed Stage-4 work.
- Stage-4 work branches from `v3.79.14`, never from an older untagged commit.
- This note changes no runtime code.
