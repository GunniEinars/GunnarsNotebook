# P1-04 status addendum (2026-11-05)

This addendum records the correction status. The original discovery record
(`MASTER_REPORT.md` section 1, `PROVENANCE_ADDENDUM.md` and
`RELEASE_GO_NO_GO.md`) is preserved unchanged.

## Original finding (unchanged)

The installed `v3.79.38-rc.1` archive recorded source HEAD `98c9958` / tree
`ba155c6`, but that tree declares `3.79.37`. The version-consistent baseline is
`6bc537d` / tree `5d5c57b`. The source had continued to change while still
declaring `3.79.38-rc.1`, so a new build would have been indistinguishable from
the installed one.

## Correction status

`P1-04 RELEASE PROVENANCE ACCEPTED` for the provenance/version contract, with
the historical origin of the installed binary still **best-supported, not
proven**. Builder evidence only; not independently certified.

Implemented locally:

- All five version owners moved to **`3.79.39-rc.1`** (declared:
  `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`;
  derived: both lockfiles).
- `scripts/version-consistency.cjs` refuses a mismatch; wired into
  `npm run version:check`, `build.ps1` and `versionConsistency.test.ts`.
- `scripts/release-provenance.mjs record|verify` writes and validates the
  source-to-artifact manifest (source, dirty state, toolchain, artifact hash,
  Windows version, icon comparison, schema, acceptance evidence).
- Contract: `docs/RELEASE_PROVENANCE_CONTRACT.md`.
- Unbundled build from committed HEAD `1851469` / tree `e448244`: 28,498,954
  bytes, SHA-256 `BA2A33675CF8475FF49DF8D94B568007DBD31232422B09046166292A542C1213`,
  FileVersion/ProductVersion `3.79.39-rc.1`, icon matches `icon.ico`, schema 44.
- No NSIS installer was built, installed or executed. Production remains
  `v3.79.38-rc.1`.

## What is still not proven

- That the installed rc.1 binary was produced from `6bc537d`.
- That the archived installer payload is byte-identical to any recorded build.
- Byte-for-byte reproducibility of the new build.
- Any installer, upgrade or rollback behaviour for `3.79.39-rc.1`.

## Part B hygiene (same increment, separate commit)

- `.e2e-tauri/smoke.mjs` now asserts the approved P1-03 copy "Already saved".
  Native smoke PASS.
- The real Atlas sidebar now owns `id="ai-assistant-panel"`, matching the
  header's existing `aria-controls`. Native header/sidebar 17/17 PASS.

Evidence: `docs/acceptance-evidence/2026-11-05-p1-04-release-provenance/`.
