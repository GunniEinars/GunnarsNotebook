# ATLAS RUNTIME STAGE 5 - FINAL CERTIFICATION (v3.79.17)

**Stage:** Atlas Runtime Stage 5 - Evidence & Epistemic Integrity
**Status:** RELEASED AND FROZEN

> **PREDECESSOR RELEASE (v3.79.17).** Accurate for its release and still the frozen Stage-5
> baseline. The current release is **Gunnars Notebook / Atlas v3.79.20** — see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) and
> [`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md).
**Date:** 2026-10-04

| Field | Value |
|---|---|
| Certified runtime commit | `ef4a0874641ea6150fbd9126edb745de2ceeac66` |
| Release version / tag | `v3.79.17` |
| Tag target | `ef4a0874641ea6150fbd9126edb745de2ceeac66` |
| Predecessor (frozen) | `v3.79.16` -> `034556d936d8dcd175aded9fafbe6c966a06d82f` (Atlas Runtime Stage 4) |
| Branch | `feature/atlas-runtime-stage5` |
| Independent verdict | **ADVERSARIAL REVIEW PASSED WITH LIMITATIONS** |
| Final review report | `docs/ATLAS_3.79.16_kimi-k2.6_ADVERSARIAL_REVIEW.md` |
| Earlier pre-fix review (audit trail) | `docs/ATLAS_3.79.16_Kimi_K2.6_ADVERSARIAL_REVIEW.md` |
| Working design record | `docs/ATLAS_RUNTIME_STAGE5_EVIDENCE_INTEGRITY.md` |

---

## 1. Certified commit and repository state

- `git rev-parse HEAD` at certification: `ef4a0874641ea6150fbd9126edb745de2ceeac66`.
- Working tree at certification contained no tracked modifications. The only untracked
  files were the two independent-review reports listed above, now committed in this
  certification commit.
- The certified runtime commit is unchanged by this release. No source file was altered
  after certification.

Stage-5 runtime history (all descendants of the frozen Stage-4 baseline `034556d`):

| Commit | Subject |
|---|---|
| `ec3d99e` | feat(atlas): Stage 5 evidence and epistemic integrity |
| `e782a49` | fix(atlas): close Stage 5 epistemic integrity blockers |
| `bcc945c` | fix(atlas): fail closed on missing evidence modality |
| `ef4a087` | fix(atlas): fail closed on legacy processed image provenance |

## 2. Independent verdict

`ADVERSARIAL REVIEW PASSED WITH LIMITATIONS`

Two findings were raised (AR-001, AR-002). Neither is a Stage-5 evidence-integrity
blocker. Both are recorded for follow-up and neither was remediated in this release.

## 3. Deterministic gates

| Gate | Result | Detail |
|---|---|---|
| TypeScript (`npx tsc --noEmit`) | PASS | 0 errors |
| Vitest (full suite) | PASS | 4,903 passed / 8 skipped / 0 failed |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | PASS | 276 passed / 9 ignored / 0 failed |
| ESLint (`npm run lint`) | PASS | 0 errors |

## 4. Native acceptance

| Harness | Result |
|---|---|
| Native/WebView2 smoke | PASS - 54 passed / 0 failed |
| Atlas E2E | PASS - 28 scenarios / 254 assertions / 0 failed |

## 5. Live-provider acceptance

| Harness | Result |
|---|---|
| `evidence-live-acceptance.mjs` | 9 / 10 passed |

Part 41 (Icelandic execution-plan Artifact creation) was safely refused - see AR-002.
Parts 42-44 (evidence retrieval, weekly-report artifact, risk-review artifact) passed.
Register write safety passed across the whole run.

## 6. Production DB integrity

| File | SHA-256 | Size (bytes) |
|---|---|---|
| `gunnars.db` | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` | 53,911,552 |

Result: PASS - production DB hash matches the value recorded at certification; the live
run used a disposable copy with outbound credentials neutralised. The production database
was not written by certification or by this release pass.

## 7. Certified Stage-5 properties

Verified by the independent review and the deterministic/native/live evidence:

- epistemic honesty
- current vs superseded distinction
- user-confirmation fail-closed behavior
- OCR / vision provenance honesty
- legacy processed-image fail-closed behavior
- application state != physical reality
- model narrative quarantine
- Artifact provenance correctness
- zero foreign / decoy ids in manifests
- write safety
- project / KB classification ownership
- Artifact self-reference prevention
- Stage-1-4 non-regression
- production data untouched

## 8. Known certification findings (recorded, NOT fixed here)

### AR-001 - LOW - `evidence-boundary.mjs` stale regex expectations

The `evidence-boundary.mjs` harness still expects the pre-Stage-5 line-oriented evidence
grammar and therefore reports 6 harness-side failures against the Stage-5 line format
`[class:...][epistemic:...][basis:...]`. This is a test-harness maintenance issue, not a
runtime integrity failure. The application renders correct lines and the deterministic
Stage-5 unit suites pass. Follow-up only; not modified in this release.

### AR-002 - MEDIUM - provider-generated Icelandic execution-plan block structure

`evidence-live-acceptance.mjs` Part 41 created no Artifact because the provider returned a
block structure that failed Artifact schema validation and structural repair. The refusal
was honest (ended with the `wasApplied()` contract sentence), nothing malformed was
persisted, and write safety held. Parts 43-44 prove Artifact creation succeeds for other
Artifact types with the same provider. This is an Artifact-generation reliability finding,
not a Stage-5 evidence-integrity blocker. Belongs to a later Artifact reliability patch;
not modified in this release.

## 9. Release artifacts

Built from the certified commit `ef4a087` and hash-verified as the certified build.

| Artifact | Path | SHA-256 | Size (bytes) |
|---|---|---|---|
| Binary | `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe` | `DCCFB8D34BE193ABBD6671DBBEA6B32D03C1BA865D9481E3B2E49E3D2C3377D8` | 27,055,149 |
| Installer | `src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_3.79.16_x64-setup.exe` | `3E3258C5F40617421D5ADA55A9499A4A9F65E525D8D4D3D598ED7610C81AB07F` | 9,185,473 |

The binary SHA-256 matches the value recorded in the independent review. Both artifacts
were produced by the same build at 2026-10-04 07:52:12 and were reused rather than rebuilt,
so the certified binary identity is preserved.

## 10. Versioning note (3.79.16 stamp vs v3.79.17 tag)

`v3.79.16` is an existing, immutable tag that points to the frozen Stage-4 baseline
(`034556d`) and was not moved or recreated. The certified Stage-5 runtime therefore
requires the next patch version, `v3.79.17`.

The certified commit `ef4a087` retains `version = "3.79.16"` in
`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and `package.json`; consequently the
reused binary and installer carry the `3.79.16` file-version stamp. No version bump was
performed because the release constraints require tagging and building exactly the
certified commit and forbid any source change after certification. This stamp/tag
divergence is recorded here as a known limitation and may be corrected only through a
future explicit release cycle.

## 11. Follow-up backlog (recorded, NOT implemented)

- **AR-001** - Update `evidence-boundary.mjs` regex/grammar expectations to the Stage-5
  line format.
- **AR-002** - Investigate provider-generated Icelandic execution-plan block structures and
  Artifact repair robustness. Belongs to a later Artifact reliability patch.
- **Version stamp** - Align the artifact version stamp with a future patch version if the
  versioning convention requires it.

## 12. Freeze record

| Item | Value |
|---|---|
| Certified runtime commit | `ef4a0874641ea6150fbd9126edb745de2ceeac66` |
| Certification/documentation commit | created by this release pass (docs only) |
| Release tag | `v3.79.17` -> `ef4a0874641ea6150fbd9126edb745de2ceeac66` |
| Binary SHA-256 | `DCCFB8D34BE193ABBD6671DBBEA6B32D03C1BA865D9481E3B2E49E3D2C3377D8` |
| Installer SHA-256 | `3E3258C5F40617421D5ADA55A9499A4A9F65E525D8D4D3D598ED7610C81AB07F` |
| Independent verdict | ADVERSARIAL REVIEW PASSED WITH LIMITATIONS |
| Known minor findings | AR-001 (LOW), AR-002 (MEDIUM) |

**Stage 5 is FROZEN.** No further Stage-5 runtime change is permitted except through a new,
explicit patch/release cycle. Invariants from Stages 1-4 remain in force.

**FINAL MARKER: ATLAS RUNTIME STAGE 5 RELEASED AND FROZEN**
