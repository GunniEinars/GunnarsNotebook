# ATLAS v3.79.18 AR-002 Final Patch Certification

> **PREDECESSOR RELEASE (v3.79.18).** Accurate for its release. The current release is
> **Gunnars Notebook / Atlas v3.79.20** (certified runtime `71e1b77`, schema v41, tag
> `v3.79.20`) — see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).

> Certification performed: 2026-10-04  
> Certified commit: `6cce9c4756ce96f7002efc2c150f70d21680b6fa`  
> Stage-5 frozen baseline: `ef4a0874641ea6150fbd9126edb745de2ceeac66` (v3.79.17)  
> Certification model: Kimi K2.6 (Debug mode)  
> Scope: ATLAS ARTIFACT GENERATION RELIABILITY — AR-002

---

## 1. Certified Commit

```
6cce9c4756ce96f7002efc2c150f70d21680b6fa
```

## 2. Version Consistency

| File | Version |
|---|---|
| package.json | 3.79.18 |
| src-tauri/Cargo.toml | 3.79.18 |
| src-tauri/Cargo.lock | 3.79.18 |
| src-tauri/tauri.conf.json | 3.79.18 |

No runtime/build metadata still reports 3.79.16 or 3.79.17.

## 3. Binary Identity

| Property | Value |
|---|---|
| Path | `src-tauri\target\x86_64-pc-windows-gnu\release\gunnars-notebook.exe` |
| SHA-256 | `0DE718988FFEDB387DD40B6074CD4D1BC75F481691E4EE4B7EF6E08A1D7E6BE9` |
| Size | 27,055,100 bytes |
| FileVersion | 3.79.18 |
| ProductVersion | 3.79.18 |

## 4. Installer Identity

| Property | Value |
|---|---|
| Path | `src-tauri\target\x86_64-pc-windows-gnu\release\bundle\nsis\Gunnars Notebook_3.79.18_x64-setup.exe` |
| SHA-256 | `F1F1DCA1219E05EEA31AE4F6F5711E6B27EFD870E15A391911FACE57E815326C` |
| Size | 9,187,623 bytes |
| FileVersion | 3.79.18 |
| ProductVersion | 3.79.18 |

## 5. AR-002 Critical Behavior Result

Verified by deterministic suite `artifactReliabilityAr002` (19/19 passed):

| Case | Result |
|---|---|
| A. `{ sections: [...] }` wrapper | Normalizes to canonical blocks |
| B. `{ plan: [...] }` wrapper | Normalizes to canonical blocks |
| C. `{ document: { blocks: [...] } }` wrapper | Normalizes to canonical blocks |
| D. Array-valued heading content/body | Substantive content preserved |
| E. Ambiguous wrapper with multiple containers | Refused, nothing persisted |
| F. Meaningful non-metadata sibling | Refused, nothing persisted |
| G. Unknown wrapper | Repair path invoked; lands only if content-equal |
| H. Unknown block type | Refused, nothing persisted |
| I. Content-changing repair | Refused, nothing persisted |
| J. No undefined or duplicate block ids | Confirmed (block + item + row ids) |
| K. Deterministic / idempotent | Confirmed; second pass is `canonical_success` and byte-identical |

## 6. Content-Preservation Result

Verified by:
- Deterministic test: Icelandic execution-plan payload with unique phase markers (`undirbúning`, `niðurrif`, `framkvæmdir`, `rafmagnsrof`, `einangrun lagna`, `Krones`) — every marker survived normalization and persistence.
- Native harness `artifact-journey` 8f-ar002 and 8g-ar002: wrapped Icelandic execution plan and section-array form both created with all bodies intact, zero `[object Object]`, zero silent loss, Icelandic characters byte-identical.
- No marker duplication, no cross-section movement, source order preserved.

## 7. Deterministic Test Results

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run artifactReliabilityAr002` | **19 passed** |
| `npx vitest run artifactNormalize` | **51 passed** |
| `npx vitest run --testTimeout=120000 artifact` | **31 files, 444 passed** |
| `cargo test -- --skip export_bindings --test-threads=1` | **276 passed; 0 failed; 9 ignored** |
| `npm run lint` | **0 errors** (3,236 pre-existing warnings) |
| `npm run lint:ps1` | **18 scripts parse clean** |

## 8. Native Acceptance

### Smoke harness
`node .e2e-tauri/smoke.mjs` — **PASSED** (all assertions: register status vocabularies, multi-project isolation, generated-document library, search IPC contracts, entity-preflight columns, communications ledger, Atlas Commitments, Routine CRUD, Deliverable Issuance Control, Project Pulse, Atlas Project Onboarding, project lifecycle transitions, error recovery, telemetry contracts).

### Artifact journey
`node .e2e-tauri/artifact-journey.mjs` — **104 assertions PASSED** across a real process restart.

Native AR-002 cases:

| # | Case | Result |
|---|---|---|
| 1 | Wrapped Icelandic execution plan → succeeds | 8f-ar002 ✓ |
| 2 | Array-valued section content → retained | 8g-ar002 ✓ |
| 3 | Weekly report → succeeds | 8h-part43 ✓ |
| 4 | Risk review → succeeds | 8i-part44 ✓ |
| 5 | Ambiguous wrapper → refuses | 8c/8e ✓ |
| 6 | Content-changing repair → refuses | 8c-changed ✓ |
| 7 | Transposed/semantic repair → refuses if unsafe | 8e-relationship ✓ |
| 8 | Artifact persists across process restart | 8-restart ✓ |
| 9 | No undefined block ids | 8f-ar002 / 8g-ar002 ✓ |
| 10 | No duplicate ids | 8f-ar002 / 8g-ar002 ✓ |

## 9. Live Provider Result

**Provider:** OpenRouter → `google/gemini-3.1-flash-lite`  
**Mode:** Compat matrix, 1 run, no retry  
**Request (Icelandic):** `Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.`

| Metric | Value |
|---|---|
| Provider calls (create-is) | 3 |
| Parsed Artifact shape | `execution_plan`, 1 artifact created |
| Wrapper normalization exercised | **Yes** (`known_variant_normalized`) |
| Bounded repair invoked | No on create; **Yes** on entity-link (safe refusal) |
| Validation result | Passed (`validateBlocks` accepted) |
| Persistence result | Artifact + revision + manifest persisted |
| Block count (live) | Multiple blocks including heading, paragraph, bullet list, numbered list |
| Substantive content inspection | `undirbúning`, `niðurrif`, `framkvæmdir` all present; project evidence embedded |
| Total matrix checks | **20/20 passed** |
| Refusals (honest) | 3 |
| Repair validation failures | 1 (safe, nothing persisted) |
| Register rows changed | **0** |
| Other-project isolation | 153 rows, hash stable |

## 10. Weekly Report / Risk Review Non-Regression

- **weekly_report** — deterministic `8h-part43` passed; native `artifact-journey` 8h passed.
- **risk_review** — deterministic `8i-part44` passed; live provider compat `create-en` passed.
- Neither type regressed.

## 11. Safe Refusal / Persistence Result

- Malformed/ambiguous/repair-failed inputs consistently return honest refusal with the `wasApplied()` contract sentence (`Nothing was changed.` / `ekkert var breytt`).
- Deterministic tests confirm: unknown block type, missing required field, content-changing repair, ambiguous wrapper, and prose-string input all **persist nothing**.
- Live provider matrix confirm: entity-link repair failed validation → **0 revisions created**, **0 artifacts created**.
- Telemetry ring carries stable classification codes; no document content leaks into telemetry.

## 12. Stage-1–5 Non-Regression

`git diff --stat ef4a087..6cce9c4` shows changes confined to:
- `src/renderer/lib/artifacts/modelInput.ts` (AR-002 wrapper normalization)
- Test files (`artifactNormalize.test.ts`, `artifactReliabilityAr002.test.ts`)
- Native harness (`artifact-journey.mjs`)
- Version bumps (`package.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`)
- Documentation (`docs/ATLAS_*`)

**No modifications** to intent, write authority, write envelope, project lifecycle, target resolution, execution outcome, CAS, claim checks, refusal contracts, sourceClass, evidenceBasis, epistemic, currentness, modality, user confirmation, document classification, manifest provenance, or narrative quarantine.

## 13. Production DB Integrity

| Check | SHA-256 |
|---|---|
| Before certification | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` |
| After deterministic gates | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` |
| After live provider acceptance | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` |

**Unchanged throughout.**

## 14. Blockers

**None.**

## 15. Minor Findings

1. **AR-001 (LOW, carried forward)** — `evidence-boundary.mjs` contains stale regex expectations for Stage-5 line-oriented evidence grammar. Harness-maintenance follow-up, not a runtime blocker. **Not fixed in this patch; not a blocker.**
2. **Standing Rust warnings (7)** — pre-existing unused assignments, dead code in `renderer_bridge.rs` (dormant chat bridge), and non-snake-case test names. None introduced by this patch.
3. **Standing ESLint warnings (3,236)** — pre-existing `no-explicit-any` warnings. Zero errors.

## 16. Certification Report Path

`docs/ATLAS_3.79.18_AR002_FINAL_CERTIFICATION.md`

## 17. Release Readiness

**READY TO TAG v3.79.18**

## 18. Final Marker

```
v3.79.18 FINAL PATCH CERTIFICATION PASSED WITH MINOR FINDINGS — READY TO TAG
```
