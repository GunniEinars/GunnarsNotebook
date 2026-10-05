# ATLAS RUNTIME STAGE 6 — v3.79.19 FINAL RELEASE REVIEW

> **Reviewer:** Kimi K2.6 (independent adversarial reviewer / debugger)
> **Review type:** Final independent release review before tagging
> **Runtime under review:** `af7a08029c801a51d5db469c9b8ef2c0ac7947d4`
> **Certification docs commit:** `ac90e1b`
> **Version:** `3.79.19`
> **Date:** 2026-10-05

This record documents the **independent** final release review. It is separate from the
builder's certification. The reviewer does not modify the builder's commit while reviewing
(except temporary, discarded probes); see [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) §2.

---

## 1. Scope

The review adjudicates whether the Stage-6 certification result on runtime `af7a0802`
supports creating the immutable `v3.79.19` release tag, with the frozen Stage-6
architecture and the known-findings list as the reference.

---

## 2. What was verified independently

| Item | Result |
|---|---|
| Certified runtime SHA matches the candidate required for release | PASS — `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Certification docs commit present and docs-only relative to runtime | PASS — `ac90e1b` (diff vs `af7a0802` touches only `docs/ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`) |
| Fix ancestry present | PASS — R-1 `dc2cb8a`; R-2/R-3 `df43aef`; cleanup `af7a080` are ancestors of the certified runtime |
| Failed candidate history preserved | PASS — candidate `0efe294` and its failed artifact hashes remain recorded as FAILED |
| Runtime diff vs failed candidate touches no schema/migration/ContextBundle/Rust | PASS — `editOps`/`modelInput`/`repair`/`capability`/`claims`/`intent`/`toolSchemas` only |
| Version surfaces | PASS — `package.json`, `Cargo.toml`, `tauri.conf.json` = `3.79.19` |
| Production DB unchanged | PASS — `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` before == after |
| No tag existed before review | PASS |
| Binary / installer identity | PASS — binary `960EC594…`, installer `E4C59F28…`, distinct from all four previously failed hashes |

## 3. Gate review

| Gate | Result |
|---|---|
| Stage-6 deterministic | 444/444 |
| Pre-existing deterministic | 4,925 passed / 8 skipped |
| Artifact reliability | 518/518 |
| Rust | 293 passed / 0 failed / 10 ignored |
| Native WebView2 smoke | 54/54 |
| Native atlas-e2e | 255/255 |
| Live compat matrix (configured route) | 25/25 |
| Live Stage-6 journey (configured route) | 47/47 |
| Backup / restore drills (scratch copy) | 4/4 |
| Production DB | unchanged |
| Local live smoke | PASS |

## 4. R-1 / R-2 / R-3 adjudication

- **R-1 (write authority):** the released predicate `isExistingEntityAttachRequest` is
  defined once and consumed by both routing and `explicitCanonicalAsks`; the executor
  independently checks the write envelope. On the configured route, `compat-entity-link`
  created **0** register rows and refused honestly. **Resolved for release.**
- **R-2 (artifact list-item edit contract):** `update_list_item` is advertised and
  deterministic (31/31); B-edit applied on try 1/1. **Resolved for release.**
- **R-3 (shorten routing / claim honesty):** `stytta` routes to edit; comparative `styttri`
  is not an edit; completed `Ég hef stytt…`/`Ég stytti…` are claims; future/suggestion forms
  are not completed claims. **Resolved for release.**

## 5. Findings

**Blocking:** none.

**Non-blocking:**

- **MF-1 (MEDIUM, non-blocking, NOT FIXED):** on the **alternate** OpenRouter route, an
  ambiguous project-less artifact request can cause the model to `list_projects`, choose a
  real canonical project, name it, and create the artifact there. The app's behaviour is
  canonical/lifecycle-safe (the project is resolved from an explicit model-supplied id via
  the authorized explicit-project path) and the configured route passed K-1 with 0
  artifacts. Preferred future policy: an ambiguous project-less artifact write should
  require a user-specified project, an active project, or explicit user confirmation after
  project resolution. **This must be carried forward, not claimed fixed.**
- MF-3 / MF-4 / MF-5 (informational): transient `-shm` index; intermittent configured-route
  local fallback on two journey turns; `-wal` left from a prior session — none affect the
  certified runtime or the production DB hash.

## 6. Verdict

The certified runtime `af7a0802` passes every release gate the configured release route
governs, preserves the frozen Stage-6 architecture and invariants, keeps all failed
candidate history, and carries one honestly-recorded, provider-dependent non-blocking
finding (MF-1). The tag must point at the certified runtime commit, not at the later docs
commit.

---

**FINAL VERDICT: STAGE 6 v3.79.19 FINAL RELEASE REVIEW PASSED WITH NON-BLOCKING FINDINGS — APPROVED TO TAG**
