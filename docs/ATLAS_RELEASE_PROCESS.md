# ATLAS RELEASE PROCESS — BUILD, REVIEW, CERTIFY, FREEZE

> **This is the reusable procedure for Atlas runtime stages (Stage 6 and onward).**
> It records how v3.79.19 / Stage 6 was developed, independently reviewed, certified and
> frozen, so Stage 7+ can follow the same method.
>
> It is a process document, not a runtime specification. For the released system see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) and
> [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md).

---

## 1. The workflow (25 steps)

1. **Architecture / audit first.** Produce an as-is audit and current runtime map before any
   implementation. Stage 6 began from `ATLAS_RUNTIME_AS_IS_AUDIT.md` and
   `ATLAS_RUNTIME_TARGET_PLAN.md`.
2. **Freeze the target architecture.** A normative, docs-only document with its own freeze
   record (`docs/ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`, frozen at commit
   `99c1451f207f6c5e0133301565c51c1714cffa6f`). No runtime files changed by the freeze.
3. **Implement in small phases.** Each phase is its own commit-set with a narrow scope.
4. **RED-first deterministic tests.** Write the failing test for the contract before/with
   the change; the test must fail against the previous implementation. Verified
   non-vacuously.
5. **DeepSeek is the primary implementation/coder model.** See §2.
6. **Kimi K2.6 is the independent adversarial debugger/reviewer.** See §2.
7. **The reviewer must not simply trust the builder's reports.** It traces real production
   paths, reproduces defects independently, and classifies release blockers from evidence.
8. **Phase-by-phase freeze commits.** Each frozen boundary is an exact commit SHA.
9. **No architecture drift after freeze without explicit review.** A frozen boundary is not
   silently edited.
10. **Certification is separate from implementation.** The certifier runs the gates; the
    builder does not certify its own work.
11. **Certification must not silently patch runtime defects.** A certification run raises a
    new runtime change; it does not quietly fix one.
12. **A failed certification candidate remains recorded as FAILED.** Never relabel a failed
    candidate.
13. **A fix gets a NEW runtime SHA.** Any runtime modification after a failed certification
    creates a new candidate commit.
14. **The fix gets a focused independent review.** R-1/R-2/R-3 each got their own contract
    tests and provenance.
15. **Full certification restarts after any runtime change.** The whole gate set re-runs on
    the new SHA; partial re-runs are not a certification.
16. **Stale binaries/installers are deleted before the release build.** The prior failed
    artifacts were hashed (proved identical to the failed pair), then deleted, then a fresh
    build ran. Old artifacts are never reused as evidence.
17. **Artifacts are hashed with SHA-256** (binary and installer), with FileVersion /
    ProductVersion recorded.
18. **Native WebView2 tests** run against the built binary (`smoke.mjs`,
    `atlas-e2e.mjs`, the artifact journey), not a mocked browser.
19. **Live-model release gates** run against a COPY of the real database with the configured
    provider (`atlas-acceptance-artifacts.mjs`).
20. **Alternate-provider diagnostics where useful.** The configured route is the release
    gate; an alternate route is run for robustness and any provider-dependent finding is
    recorded, never hidden (this surfaced MF-1).
21. **Production DB hash before/after.** `gunnars.db` (+ WAL) hashed before and after; must
    be byte-identical.
22. **Restore drills use SCRATCH copies only.** Never the original database.
23. **The tag is created only AFTER independent final release approval.** No tag before the
    independent review passes.
24. **The tag points to the certified RUNTIME commit, not the later docs commit.** This
    preserves exact certified runtime identity.
25. **The tag is immutable.** Never moved, never recreated. Do not delete/recreate silently;
    if the target is wrong, stop and report.

---

## 2. Model roles (practical, as used)

### DEEPSEEK — builder / implementation / focused debugging

| | |
|---|---|
| **Role** | Builder, implementation, focused debugging |
| **Typical mode** | Code |
| **Responsibilities** | Implement the frozen scope; add RED-first tests; run deterministic gates; report exact evidence (commands + outputs) |
| **Does not** | Change frozen architecture; certify its own work; broaden scope; move tags |

### KIMI K2.6 — independent adversarial reviewer / debugger

| | |
|---|---|
| **Role** | Independent adversarial reviewer / debugger |
| **Typical mode** | Debug |
| **Responsibilities** | Trace real production paths; challenge the builder's assumptions; reproduce defects independently; classify release blockers; inspect safety boundaries; approve or reject freeze/release |
| **Does not** | Modify the builder's commit while reviewing |

### Separation rule

**The reviewer should not modify the builder's commit while reviewing, except for temporary
probes that are discarded.** This separation is intentional: a reviewer that edits the
artifact it reviews loses independence. The builder's commit is the object under test.
Temporary diagnostic probes are allowed only if discarded and leave the reviewed SHA
unchanged.

---

## 3. Freeze discipline

Freeze hierarchy, outermost to innermost:

```
architecture freeze
  → phase freeze
    → runtime candidate freeze
      → certification freeze
        → release tag
```

- A **frozen boundary is identified by an exact commit SHA.** "HEAD" is never a frozen
  boundary.
- **Any runtime modification after a failed certification creates a NEW candidate SHA.**
- **Old candidate artifacts remain failed forever.** Their hashes are preserved and never
  reused as release evidence.
- **Never reuse a failed artifact hash as release evidence**, even if a later build happens
  to be byte-identical (it is not).
- A frozen boundary may only be advanced by a deliberate, reviewed step; drift without
  review is a process violation.

### Applied to Stage 6

| Boundary | SHA |
|---|---|
| Frozen target architecture | `99c1451f207f6c5e0133301565c51c1714cffa6f` |
| Failed candidate #1 runtime | `0efe294eea180e35f25cfba39359be5386178904` (FAILED) |
| Harness re-baseline | `7cfbc65` → `dc75321` → `468ae22` → `3d2bf27` (no runtime change) |
| R-1 fix | `dc2cb8a` |
| R-2 / R-3 fix | `df43aef` |
| Cleanup / final runtime | `af7a0802` (**CERTIFIED**) |
| Certification docs | `ac90e1b` |
| Release tag `v3.79.19` | object `a4f6805a8f91061f2cb16c20dca2197eb4ad2e06` → target `af7a0802` |

---

## 4. Failed-candidate history (lessons, kept)

Detailed forensic history lives in
[`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md) (§6–§17).
The concise lessons:

- **Candidate #1 failed on a project-less / harness mismatch.** Adjudicated by Kimi as
  harness-only (the old compat create relied on a retired ambient global project context);
  no runtime fix required at that point.
- **The re-baselined second certification exposed three real findings:**
  - **R-1 — write-authority disagreement:** a document-scope "attach the existing open RFI"
    request could create a canonical RFI. Fixed `dc2cb8a`.
  - **R-2 — missing list-item edit contract:** a small list-item edit was not expressible;
    `update_list_item` was missing. Fixed `df43aef`.
  - **R-3 — shorten routing/claim gap:** `stytta` did not route to edit and a completion
    claim could survive without an applied write. Fixed `df43aef` / `af7a0802`.
- **Final cleanup:** `af7a0802` tightened the shorten intent and pinned runtime edge cases.
- **All failed candidate commits and artifact hashes remain recorded as FAILED.** They are
  not deleted and not relabelled.

`docs/ATLAS_RUNTIME_STAGE6_CERTIFICATION.md` and this file are the forensic homes. The
user-facing `README.md` deliberately does **not** carry this history.

---

## 5. Release-artifact identity (worked examples)

### 5.1 v3.79.20 — current release (Operator Reliability Hardening)

| Artifact | Value |
|---|---|
| Certified runtime | `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a` |
| Certification docs closure | `06155e403c33757dddf4cc642aa3a278016eae26` |
| Schema | **v41** |
| Binary SHA-256 | `3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC` (27,235,863 bytes) |
| Installer SHA-256 | `8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A` (9,250,270 bytes) |
| Production DB hash | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (unchanged) |
| Tag | `v3.79.20` (annotated) |
| Tag object | `a132207ba5f89f00305491071072e25ff698ad7d` |
| Tag target | `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a` |
| Final adversarial review | **PASSED — GLM 5.3 Flash** |
| Release date | 2026-10-06 |

### 5.2 v3.79.19 — previous release (Stage 6)

| Artifact | Value |
|---|---|
| Certified runtime | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Binary SHA-256 | `960EC59441751EFEF68F7E0A780F4B424725DE95A6139F7E0E7F6913F624BBAF` (27,121,990 bytes) |
| Installer SHA-256 | `E4C59F28C71FD33F6E0421C0EFA66C5861F9625F47238888914D73318AACDB76` (9,211,735 bytes) |
| Production DB hash | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (unchanged) |
| Tag object | `a4f6805a8f91061f2cb16c20dca2197eb4ad2e06` |
| Tag target | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |

In both cases the tag annotation explicitly states the certified runtime and the certification
docs commit, and points at the runtime — never at the docs commit.

---

## 6. Carry-forward

- **MF-1** — project-less artifact authority hardening on the alternate provider route
  (MEDIUM, non-blocking, **NOT FIXED in v3.79.19**). Recorded in the certification doc, the
  current-state doc, and the freeze record.
- Pre-existing informational minors (MF-3/4/5, K-5) carried forward unchanged.

Future stages inherit the workflow in §1, the role separation in §2, and the freeze rules
in §3.

---

## 7. Navigate

| Question | Document |
|---|---|
| Current state | [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) |
| Released Stage-6 architecture | [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md) |
| Frozen target architecture | [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md) |
| Certification evidence | [`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md) |
| Independent release review | [`ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md`](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md) |
| Freeze record | [`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) |
| Artifact editing contract | [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) |
| Build instructions | [`../BUILD.md`](../BUILD.md), [`../AGENTS.md`](../AGENTS.md) §3 |
