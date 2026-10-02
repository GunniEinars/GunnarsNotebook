# Gunnars Notebook v3.79.8 — Release Certification

## Version & Commit
- **Version:** 3.79.8
- **Certification commit:** `93652e7`
- **Branch:** `feature/atlas-pm-workflows`
- **Base commit (pre-review):** `27a2abae62a0712bb786686a70093b5d95014f09`

## Scope
Post-build hardening and independent adversarial review of the v3.79.8 release candidate.

## Defect Found & Fixed

### MEDIUM: Missing `append`/`save`/`persist` in `PROHIBITED_WRITE_PATTERNS`
- **Location:** `src/renderer/lib/atlasRuntime/capability.ts:788`
- **Root cause:** New write verbs (`append`, `save`, `persist`) were added to positive routing patterns (`EDIT_WORK_PRODUCT_PATTERNS`, `APPEND_PATTERNS`) in this release but omitted from the negation filter `PROHIBITED_WRITE_PATTERNS`. This allowed negated forms (e.g. "Do not append...", "Don't save this") to survive `positiveRequestText()` and be routed to `edit_artifact` instead of being refused as a write intent.
- **Fix:** Added `append|save|persist` to the `PROHIBITED_WRITE_PATTERNS` regex.
- **Regression proof:** `adversarial_v3_79_8.test.ts` — 46 cases covering whole-document echo, structural reference resolution, intent routing adversarial, ordered insert/move, and vision provenance. All pass.

## Test Results

| Gate | Result | Details |
|------|--------|---------|
| `npx tsc --noEmit` | **PASS** | 0 errors |
| `npm run test` (vitest) | **PASS** | 4347 passed / 8 skipped / 0 failed |
| `cargo test -- --skip export_bindings --test-threads=1` | **PASS** | 254 passed / 0 failed / 7 ignored |
| `npm run lint` | **PASS** | 0 errors, 3091 pre-existing warnings |
| `npm run lint:ps1` | **PASS** | 18 scripts parse clean |
| Native artifact journey (`artifact-journey.mjs`) | **PASS** | 93 assertions / 0 failures |
| Native project-library journey | **PASS** | 70 assertions / 0 failures |
| Native smoke test (`smoke.mjs`) | **PASS** | Full lifecycle, register status, multi-project isolation, document library, search IPC, entity-preflight, communications ledger, Atlas Commitments/Routine/Deliverable/Pulse/Onboarding, freeze/reactivate/close/reopen with audit trio |
| Production DB immutability | **PASS** | `gunnars.db`, `gunnars.db-wal`, `gunnars.db-shm` byte-identical before and after certification |

## Release Artifacts

| Artifact | Path | SHA-256 |
|----------|------|---------|
| Windows executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | `6B0D12BB32B0B1FC67E9337E566D5E11A1073F08A724BBA8422BFEBD87A9C5DE` |
| NSIS installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.8_x64-setup.exe` | `73B8C970519E7C0941A62701523BC104BCBB9F6B094651040766F24F09CD2A94` |

## Production Database Integrity

| File | SHA-256 |
|------|---------|
| `gunnars.db` | `173CC9E64189EE2A028B3F1074A40DF631F1834C4181F5173736F5C982A44D8F` |
| `gunnars.db-wal` | `E54D8D4F860F157A04890D1F9B349488045E8E4554EFFA1543E1210562CBB513` |
| `gunnars.db-shm` | `2D6AD22AC472D43DBEEC7A46F50CBAC553BA0C9858D2F8E7484DEF9434C3E2C9` |

**Status:** Unchanged across the entire certification process. No write occurred.

## Live Gemini Acceptance Gate

**WAIVED.** The live Gemini acceptance gate (Icelandic named artifact edit, open-document edit, realistic field edit, English named artifact edit, multi-document zero-write) **cannot be executed** because no `GEMINI_API_KEY` or equivalent cloud provider credential is configured in this environment. Only `ZEROCLAW_API_KEY=local-key` is present.

This is an **operational limitation**, not a product defect. The gate is documented as required by `gemini_icelandic_acceptance` and `live_acceptance_gate` project memory. Certification proceeds with a declared waiver.

## Files Changed Since Pre-Review Commit

| File | Change |
|------|--------|
| `src/renderer/lib/atlasRuntime/capability.ts` | Added `append\|save\|persist` to `PROHIBITED_WRITE_PATTERNS` |
| `src/renderer/tests/adversarial_v3_79_8.test.ts` | New — 46 adversarial regression tests |
| `docs/ATLAS_3_79_8_ADVERSARIAL_REVIEW.md` | New — independent adversarial review report |

## Review Documents

- **Adversarial review:** `docs/ATLAS_3_79_8_ADVERSARIAL_REVIEW.md`
- **Builder report:** `docs/ATLAS_3_79_8_BUILDER_REPORT.md` (if produced)
- **This certification:** `docs/ATLAS_3_79_8_RELEASE_CERTIFICATION.md`

## Certification Authority

- **Reviewer model:** `moonshotai/kimi-k2.6`
- **Date:** 2026-10-02
- **Independent from builder:** Yes (different model family and session)

## Verdict

**CERTIFIED WITH WAIVED LIVE ACCEPTANCE.**

All deterministic gates pass. The one MEDIUM defect found was fixed, regression-tested, and committed. The release binary and installer were rebuilt post-remediation and their SHA-256 fingerprints are recorded above. The live Gemini acceptance gate is unavailable due to missing provider credentials; this is explicitly waived and must be completed before final production deployment.
