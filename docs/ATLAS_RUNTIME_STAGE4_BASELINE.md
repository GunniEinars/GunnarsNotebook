# ATLAS RUNTIME — STAGE 4 BASELINE AND MISSION

**Status:** BASELINE READY — NO STAGE-4 PRODUCTION CODE
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage4` (fast-forwarded onto `v3.79.15`)
**Predecessor:** `v3.79.15` (ZeroClaw/AOG removal release), itself built on Atlas Runtime Stage 3, frozen as `v3.79.14`

> This is a working note, not a certificate. It records the exact frozen
> baseline Stage 4 starts from and the mission Stage 4 must satisfy. No runtime
> code is changed by this note.

---

## 1. Frozen baseline

| Field | Value |
|---|---|
| Frozen tag | **`v3.79.15`** (annotated) |
| Tag object SHA | `db14a00ac71819ee438c041e38da37aa07dedde5` |
| Tag target / final certification commit | `a3772dfb766c8874fd1b3d17c54d2fe08aa4440b` |
| Production runtime commit | `f6cc874138278b1867c17036868240eaf2e63654` (**UNCHANGED**; the canonical artifacts are built from it) |
| Removal production commit | `f6cc874` — ZeroClaw/AOG removal, complete |
| Docs/tests/certification-only descendants | `094deda`, `4645358`, `a3772df` |
| Independent adversarial re-review | **PASS WITH MINOR FINDINGS** — critical none, major none, remediation none (first review was REMEDIATION REQUIRED; preserved in `docs/ATLAS_3_79_15_ADVERSARIAL_REVIEW.md`) |
| Stage-4 branch starting SHA | `a3772dfb766c8874fd1b3d17c54d2fe08aa4440b` (fast-forwarded from `de700108`) |
| No unreviewed production change after | `f6cc874` (later commits touch docs, comments and tests only) |
| Version | `3.79.15` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` |

Historical predecessor: Atlas Runtime Stage 3, frozen as `v3.79.14` — tag object
`24b20737c44b3778ee77b92a9501bd25e20b3202`, commit `edcde69517fd0cc794efb210356fdb85d309fdee`,
production source `93fbe14283c62fed713fe8b5e4772fcbda41e993`.

`git merge-base HEAD v3.79.15` = `a3772df` (= HEAD); working tree clean.

---

## 2. Deterministic baseline (re-run on the frozen v3.79.15 tree, 2026-10-03)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **4,693 passed / 8 skipped / 0 failed** (271 files passed, 2 skipped) |
| `cargo test -- --skip export_bindings --test-threads=1` | **255 passed / 0 failed / 9 ignored** |
| `npm run lint` | **0 errors** (3,176 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | **18 clean** |

**Rerun vs reused:** the deterministic gates above were **re-run** on the final
certification tree during the v3.79.15 freeze bookkeeping (a documentation-only
change; results are identical to the independently reviewed candidate).
Native and live-provider acceptance were **reused** from the reviewed run — no
native WebView2 or live-provider run was performed for this docs-only tag.

---

## 3. Native baseline (recorded from the reviewed v3.79.15 run)

Recorded by the reviewed removal candidate and its independent review. They were
**not** re-run in this docs-only freeze task.

| Native gate | Recorded result |
|---|---|
| `smoke.mjs` | PASSED |
| claim-boundary harness | 17/17 |
| day-in-the-life | PASSED |
| `atlas-e2e.mjs` | 28 scenarios / 254 assertions |

---

## 4. Live-provider baseline

No new live-provider run was performed for `v3.79.15` — a removal plus
documentation release with no runtime change. The Stage-3 live evidence remains
the last live baseline: real Gemini Direct (`gemini-3.1-flash-lite`), 4 runs
(3 Icelandic + 1 English) at 17/17. Full record: `docs/ATLAS_RUNTIME_STAGE3_CERTIFICATION.md`
§27 and `docs/ATLAS_3_79_14_STAGE3_INDEPENDENT_ADVERSARIAL_REVIEW.md`.

---

## 5. Artifact baseline (canonical v3.79.15 hashes)

| Artifact | Path | Bytes | Version | SHA-256 |
|---|---|---|---|---|
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,010,012 | 3.79.15 | `1F394FDF8C4311828C40C313BF04F738FE846944E6DEEDCC020EBEC38DF8E4DE` |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.15_x64-setup.exe` | 9,166,844 | 3.79.15 | `F592CF356EEC3299A4B86D2EC706D55F5D80B0E2050A3BE802301F2B1C6FC3C3` |

**Provenance (truthful):** these artifacts correspond to the **runtime commit
`f6cc874`**. The release tag `v3.79.15` includes later docs/tests/certification-only
commits (`094deda`, `4645358`, `a3772df`). No runtime source changed after `f6cc874`,
so no rebuild was required; the independent reviewer explicitly accepted the
`runtime source SHA + docs/tests-only certification descendant tag` release model.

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

### Release facts carried into Stage 4

- **ZeroClaw/AOG removal is complete.** `/aog`, the AOG cockpit, the
  `zeroclaw_gateway_*` commands, the `POST /v1/chat/completions` route and the
  `AOG_SYSTEM_PROMPT` are gone; `zeroclawRemoval.test.ts` and
  `api_server::security_tests` guard the removal.
- **Telegram runtime is UNCHANGED.** No Telegram, provider or Atlas runtime
  behaviour changed in v3.79.15.
- **Telegram action execution is deterministic and shared.** Telegram action
  blocks run through `execute_via_renderer(..., "telegram")` → the one
  `toolExecutor`, so target resolution and `wasApplied()` apply.
- **Telegram textual claim verification is a KNOWN GAP** — evidenced and
  documented, deferred to Stage 4 (see §7).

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

## 7. HIGH-PRIORITY Stage-4 audit item — CROSS-SURFACE CLAIM-VERIFICATION PARITY

**Priority:** HIGH (first-class verification/recovery problem for Stage 4).

**Evidence (v3.79.15, evidenced and re-verified):**

- Telegram chat **generation** currently runs:

  `Notebook API` → **local inference backend** (Rust resolves the backend directly).

- Telegram chat **text** therefore does **not** pass through:

  `routedChat` / `checkTurnClaim`.

- Telegram **tool actions** do run through:

  `execute_via_renderer(..., "telegram")` → `toolExecutor`.

- `renderer_bridge::chat_via_renderer` and the renderer-side `routedChat`
  bridge are **dormant** (their only caller was the retired AOG endpoint); the
  dormant code is retained as deferred technical debt and must not be removed
  until Stage 4 decides its fate.

**Known failure mode:**

A model can theoretically emit a textual claim such as *"I updated the task."* (or
its Icelandic equivalent) **without producing an action block**. In that case
**no renderer claim verifier currently checks the textual claim before Telegram
receives it**, so a claim of a change that never happened could be presented to
the PM on the surface they use from site. (The in-app chat and the autonomous
loop are covered by `atlasRuntime/claimCheck.ts`; Telegram's *tool* path is
guarded by `toolExecutor`/`wasApplied`.)

**Stage-4 objective:**

Determine the cleanest **APPLICATION-OWNED** way to ensure Telegram cannot present
an unverified execution claim — without weakening the one-executor invariant or
introducing a second architecture.

**Do NOT assume the solution is "route all Telegram chat through the renderer."**
Stage 4 must compare architectural options, including:

- a shared surface-independent claim verifier (one semantic verifier all surfaces call);
- Rust-side use of a common semantic verifier;
- renderer routing (the dormant bridge), including whether it is viable at all;
- a normalized semantic result / claim contract shared across surfaces;
- another deterministic, application-owned boundary.

**Evaluate every option against:**

- Telegram availability when app/window state changes;
- local/offline reliability;
- renderer lifecycle dependency (Telegram must not depend on the renderer being alive);
- provider routing (cloud-primary users must not silently get the local 4B);
- the **one-executor** invariant;
- Stage-1 authority (no-write must hold);
- Stage-2 grounding (what does this refer to);
- Stage-3 continuity (what does that prior result/proposal refer to);
- **no false success** (a refusal/claim must never read as done);
- **no duplicate architecture** (one assistant, one router, one executor).

**Solve the invariant, not the historical implementation.** The invariant is:
*no surface may present an unverified execution claim as fact.* The historical
implementation (renderer routing) is one candidate, not the answer.

---

## 8. Baseline rules

- Production runtime is frozen at `f6cc874` (released as `v3.79.15`). Do not
  modify it on this branch except through reviewed Stage-4 work.
- Stage-4 work branches from `v3.79.15`, never from an older untagged commit.
- The dormant renderer chat router (`chat_via_renderer`, `routedChat`) is **not**
  removed here; its disposition is a Stage-4 decision.
- No Stage-4 claim checker is added here; this note only records the gap.
- This note changes no runtime code.
