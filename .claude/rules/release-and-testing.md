---
paths:
  - ".e2e-tauri/**"
  - "scripts/version-consistency.cjs"
  - "scripts/release-provenance.mjs"
  - "build.ps1"
  - "src-tauri/tauri.conf.json"
  - "src-tauri/Cargo.toml"
  - "package.json"
  - "release-archive/**"
  - "docs/RELEASE_PROVENANCE_CONTRACT.md"
---

# Release and testing

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

Current release state (installed version, hashes, gate counts) lives in `docs/APP_STATUS.md`, never here. Contracts: `docs/RELEASE_PROVENANCE_CONTRACT.md` (what an artifact must prove) and `docs/ATLAS_RELEASE_PROCESS.md` (build, review, certify, freeze, immutable tag at the certified runtime commit; use only when the owner asks for a tagged release).

## Key files

| File | Purpose |
|---|---|
| `.e2e-tauri/smoke.mjs` | Native WebView2 harness (`npm run test:e2e:tauri`) and the IPC field pins |
| `.e2e-tauri/lib/test-launch-guard.mjs` | The ONE fail-closed launch guard; `removeDisposableTestRoot()` |
| `.e2e-tauri/lib/launch-isolated-app.mjs` | Direct diagnostic launches (`--data-root <dir> [--exe] [--profile]`) |
| `.e2e-tauri/tests/test-launch-guard.test.mjs` | Guard tests (`npm run test:native-guard`) |
| `.e2e-tauri/neutralise-outbound.mjs` | Strips Telegram keys from a COPY of the real DB; refuses the live path |
| `.e2e-tauri/lib/cloud-consent.mjs` | Reads and clicks the real consent prompt |
| `.e2e-tauri/atlas-acceptance-mailbox.mjs` | Real-mailbox acceptance; request from `GNN_ACCEPT_*` env vars, never committed |
| `scripts/version-consistency.cjs` | The ONE version guard (`npm run version:check`) |
| `scripts/release-provenance.mjs` | `record` / `verify` build manifests |
| `src/renderer/tests/versionConsistency.test.ts` | Guard regression test |
| `release-archive/` | Per-version installers, provenance, rollback, runbooks |
| `docs/APP_STATUS.md` | Current release state; large, lags code: grep it |
| `scripts/deepsweep-scan.mjs` | Reproducible DeepSweep rescan: the extension's rules read as data (never executed), each finding classified |
| `scripts/jev/`, `scripts/needle/` | Benchmark harnesses — experiments, NOT production; nothing in `src/` imports them; live calls are never CI. Verdicts: `ATLAS_JEV_DECISION_BENCHMARK.md`, `ATLAS_NEEDLE3_BENCHMARK.md` (REJECTED) |

## Rules

### Native harness
- Rendering claims need both halves: `registerStatusParity.test.ts` pins vocabulary agreement; only WebView2 shows the chip renders a label, not a raw grey value. A native test writes a row at a previously unreachable status (`under_review`, `withdrawn`, `superseded`, `mitigating`, `revise_resubmit`), asserts the label on screen and that the status survived the write verbatim. (§ The native harness proves what static tests cannot)
- `invoke` returns `any`, so `tsc` cannot check IPC field names. `smoke.mjs` creates a row per register through live IPC and asserts the reference column `entityPreflight` reads (`rfiNo`, `coNumber`, `refNo`, `packageNo`) is non-empty and byte-identical. Add any new reference field a consumer reads to that pin; a drifted name fails silently (how `global_search` rendered `undefined`). (§ The harness pins what tsc structurally cannot)
- `atlas-e2e.mjs` Parts 19-22 (Mission / semantic-event authority) pass only with `GNN_E2E_AUTONOMY=1`, because proactive monitoring is OFF by default and owns the event triggers and the Mission evaluator.
- Do not claim harness coverage of chat turns: `smoke.mjs` runs none. `routeTurn`, `selectTools` and the `chatTools` gate are covered by unit tests and source assertions; the harness proves contracts only.
- Assertions on animating rows must wait for the settled row; WebDriver `getText()` omits clipped text. That race is a harness bug, not a product bug. (§ 3.68.1)
- A harness that borrows the shared WebView2 profile snapshots localStorage before its first write and restores it before the last session quits (`atlas-acceptance-artifacts.mjs`). (§ Harnesses)

### Isolated launches (test-launch guard)
- Every native/dev launch goes through `lib/test-launch-guard.mjs`. The launch call sets isolation explicitly (`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` / `WEBVIEW2_USER_DATA_FOLDER`; inherited values are stripped). The root must be positively disposable (under OS temp or carrying `.gn-e2e-disposable`). The production data root, production WebView2 profile, their ancestors, and blank/relative/malformed paths are refused before any process starts. Never start a built binary with the variable as a shell command prefix (a failed prefix falls back to production). (§ Alternative cloud-model acceptance)
- Direct diagnostics use `launch-isolated-app.mjs`; destructive cleanup uses `removeDisposableTestRoot()`, never raw `rmSync`. Run `npm run test:native-guard` after touching the guard.
- Live-provider native runs use the memory-only `GUNNARS_TEST_PROVIDER` (`gemini|openrouter|deepseek|openai-compatible`), `GUNNARS_TEST_PROVIDER_KEY`, optional `GUNNARS_TEST_PROVIDER_MODEL`; the production root is refused. Never read, copy or move the production credential or encryption salt into a test root.
- Native consent tests use the real prompt and button (`lib/cloud-consent.mjs`).

### Outbound neutralisation
- A copy of the real DB carries the live Telegram token, chat id and allowlist. Every harness booting such a copy calls `neutraliseOutbound()` first: it removes `telegram*` preference keys from the COPY, throws rather than continue with outbound live, and refuses the live `com.gunnar.notebook\database\gunnars.db`. Never pass the live path. A test must never reach a real person. (§ 3.68.1)
- Real-mailbox and live-model runs are read-only against Outlook; hash the production DB before and after and report byte-identical.

### Lint gate
- `npm run lint` exits 0 errors; the standing `no-explicit-any` warnings are not suppressed. "Green except pre-existing failures" is not green: fix them. A suppression needs a comment saying why. `npm run lint:ps1` stays clean (ASCII only). (§ Lint is green)

### Version identity (five owners)
- Declared: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`. Derived: `package-lock.json` (root and `packages[""]`), `src-tauri/Cargo.lock`. Bump together. App version and Windows FileVersion/ProductVersion are derived; never add a hand-kept version string. (§ P1-04 release provenance)
- `scripts/version-consistency.cjs` runs from `npm run version:check`, from `build.ps1` before compilation (mismatch refuses to build) and from `versionConsistency.test.ts`. Do not bypass it.
- The Tauri identifier stays `com.gunnar.notebook`. An RC is distinguished by version, binary hash, source identity and test metadata, never by changing installation identity or data paths. (§ Version identity)

### Release provenance
- After a build: `node scripts/release-provenance.mjs record --out docs/acceptance-evidence/<dir>/build-provenance.json --acceptance <REPORT.md>`; check with `verify <manifest.json>` (changed hash is an error, source drift a warning). Recording refuses when owners disagree.
- Record `worktreeClean` and `buildInputsClean` separately with dirty paths. Never present a dirty build input as a clean commit-derived artifact; packaging does not clean it. Never commit an artifact as evidence for another source state. Claim no byte-for-byte reproducibility and no signature (`NotSigned` as is). Historical provenance is at most "best-supported".
- A manifest naming an installer says `build.packaged: true`, `build.bundle: "nsis"`, `build.configuration: "release, bundled (NSIS)"`. An unbundled exe is not described as an installer.

### Release-candidate and installer reporting
- Builder acceptance is not independent certification or a release; say so.
- Report installer execution as **NOT RUN** unless it ran; never infer it from a hash check. Say when a packaged payload hash is derived (deterministic 3-byte NSIS marker) rather than extracted. An unsigned installer is expected.
- A consolidation RC with no behaviour change names its only source delta (the five-owner bump) and says live-model gates were not re-run when the source is unchanged.
- Install, push and tag each need explicit owner authorisation. Before a production install: full verified backup (all checks true, DB hash and counts recorded, installers kept); confirm the archive installer SHA-256 matches; per-user install, no elevation; installed exe must equal the standalone plus exactly the documented 3-byte NSIS marker; production DB and settings preserved; installed acceptance on disposable or copied data. Without a disposable profile, say file placement was exercised on the authorised machine after the verified backup. Archive to `release-archive/v<version>/`, evidence to `docs/acceptance-evidence/`.
- "Production remains vX" in old notes describes its own date; current state is `docs/APP_STATUS.md`.

## Known limitations

- No disposable Windows environment (Hyper-V, Windows Sandbox, VM and WSL all unavailable), so isolated installer acceptance cannot run.
- `atlas-e2e.mjs` does not restore the WebView2 profile it borrows (verified: no restore logic).
- Live Gemini Direct is unverified; it needs a separately authorised disposable key via `GUNNARS_TEST_PROVIDER`.
