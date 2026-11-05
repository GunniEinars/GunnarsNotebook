# P1-04 - release provenance, version integrity and baseline readiness

**Date:** 2026-11-05
**Type:** builder evidence. This is not an independent certification and not a
release authorisation.
**Installed production:** `v3.79.38-rc.1`, unchanged. Nothing was installed,
upgraded, tagged, pushed or deployed. No NSIS installer was built.

---

## 1. Verified baseline

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD at start | `3cda107e8e07c702e51559d1640fc8cdfcad44bf` |
| Tree at start | `78e9503840dcfda6aac16c0b177acbe1eaf411fc` |
| Working tree | 1 pre-existing modified doc + untracked evidence (preserved) |
| Stashes | both preserved (`gn3796-prior-session-diagnostics`, `Teleport auto-stash`) |
| Installed release | `3.79.38-rc.1`, schema 44 |
| Production DB | not opened for write; no production data was modified |

The pre-existing dirty file
`release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md` was preserved
untouched, as were every untracked evidence/archive path.

## 2. Historical installed-release provenance

The original archive's `BUILD_METADATA.txt` records source HEAD `98c9958` /
tree `ba155c6`. That commit declares **3.79.37**, so it cannot be the source of
a binary that reports `3.79.38-rc.1`. The version-consistent commit is
`6bc537d` / tree `5d5c57b` (direct child; contains the documented retention
change). This was already established in
`docs/acceptance-evidence/2026-11-04-full-system-audit/PROVENANCE_ADDENDUM.md`
and is **not modified here**.

| Artifact | Bytes | SHA-256 | Source identity |
|---|---|---|---|
| Installed exe `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` | 28,316,060 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` | **UNKNOWN / best-supported `6bc537d`**, not proven |
| Archived rc.1 installer | 9,732,693 | `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7` | same best-supported baseline |
| Recorded standalone build output | 28,316,060 | `D51B1B2566F4E8630AF6F1D09BCF35F65853E12990BB00ECD8720EF628D963A0` | not retained in the archive |

The installed exe and the recorded standalone output differ at three bytes
(the documented NSIS `NSS` bundle marker). The payload was not extracted, so
the installer-to-commit relation remains **best-supported, not proven**. This
increment does not rewrite the historical archive.

## 3. Version-owner matrix

| # | Owner | Kind | Consumed by | Guarded |
|---|---|---|---|---|
| 1 | `package.json` `version` | declared | npm, `atlasCapability/runner.ts` (`import { version as APP_VERSION }`) | yes |
| 2 | `package-lock.json` `version` | derived | lockfile tooling | yes |
| 3 | `package-lock.json` `packages[""].version` | derived | lockfile tooling | yes |
| 4 | `src-tauri/Cargo.toml` `[package] version` | declared | Cargo crate metadata | yes |
| 5 | `src-tauri/Cargo.lock` `gunnars-notebook` | derived | Cargo lock | yes |
| 6 | `src-tauri/tauri.conf.json` `version` | declared | Tauri bundle + Windows FileVersion/ProductVersion | yes |

There is no hand-maintained runtime version string: the renderer imports
`package.json`, and Windows metadata derives from `tauri.conf.json`.

`scripts/version-consistency.cjs` reads all six values (five files), compares
declared owners, requires derived owners to follow, and exits non-zero on any
mismatch or missing value. It is wired into:

- `npm run version:check`;
- `build.ps1` before `tauri build` (a mismatch refuses to compile);
- `src/renderer/tests/versionConsistency.test.ts` (real repo + three failing
  fixture shapes).

## 4. Next-version decision

**Chosen: `3.79.39-rc.1`.**

Rationale:

- `3.79.38-rc.1` is the installed release and must never be reused for a
  changed binary.
- `3.79.37` was a prepared candidate that was never executed; it is lower than
  the installed version and cannot be reused.
- The source delta since the installed baseline contains security/authority,
  Mission/Watch truthfulness, lifecycle authority and consent changes. That
  warrants a patch increment rather than another `-rc.2` under the same patch.
- `3.79.39-rc.1` is greater than the installed `3.79.38-rc.1` under both
  SemVer and Windows numeric comparison, avoiding prerelease-ordering ambiguity
  in NSIS.
- The product name and reverse-DNS identifier are unchanged:
  `Gunnars Notebook`, `com.gunnar.notebook`. No user-data path changes.

No NSIS installer was built. The installer-upgrade path remains **UNVERIFIED**.

## 5. Exact version-owner changes

All five owners moved from `3.79.38-rc.1` to `3.79.39-rc.1`:

- `package.json`
- `package-lock.json` (both occurrences)
- `src-tauri/Cargo.toml`
- `src-tauri/Cargo.lock`
- `src-tauri/tauri.conf.json`

`package.json` also gained `"version:check"`.

## 6. Version-mismatch guard results

`node scripts/version-consistency.cjs` on the final tree:

```
declared package.json = 3.79.39-rc.1
derived  package-lock.json#version = 3.79.39-rc.1
derived  package-lock.json#packages[""].version = 3.79.39-rc.1
declared src-tauri/Cargo.toml [package] = 3.79.39-rc.1
derived  src-tauri/Cargo.lock gunnars-notebook = 3.79.39-rc.1
declared src-tauri/tauri.conf.json = 3.79.39-rc.1
Version consistency OK: 3.79.39-rc.1
```

The regression test proves the guard FAILS on:

- a declared owner mismatch (`tauri.conf.json=1.2.4` vs `1.2.3`);
- a stale derived lockfile (`Cargo.lock=1.9.9` vs `2.0.0`);
- a missing owner (no `version` in `tauri.conf.json`).

## 7. Source-to-artifact manifest contract

`scripts/release-provenance.mjs` implements `record` and `verify`. See
`docs/RELEASE_PROVENANCE_CONTRACT.md` for the field contract and the dirty
policy.

Recorded fields include: manifest version, application name/identifier/version,
all version owners, branch/HEAD/tree, `worktreeClean` and `buildInputsClean`
separately, dirty paths, toolchain (Node/Rust/Cargo) and target, build command,
artifact path/bytes/SHA-256, embedded Windows FileVersion/ProductVersion, an
icon pixel comparison against `src-tauri/icons/icon.ico`, schema version,
branding hashes, acceptance-evidence paths, packaging configuration and known
exclusions.

Dirty handling: the P1-04 build ran with **no dirty build inputs**. The
pre-existing modified release-archive manifest and untracked evidence/docs are
listed in `dirtyPaths` and are not build inputs. The manifest therefore records
`worktreeClean: false` and `buildInputsClean: true`; the binary is attributed to
the committed HEAD/tree with the unrelated dirty paths named.

## 8. Unbundled Windows build

Two unbundled builds were made; neither produced an installer.

### 8.1 Part A baseline (committed P1-04 source)

| Item | Value |
|---|---|
| Source HEAD | `1851469796c1c12e0f0e04904d82efbe1f214da7` |
| Source tree | `e4482443219bbc41b3196c0a96def037fdbb3973` |
| Version | `3.79.39-rc.1` |
| Command | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` |
| Target | `x86_64-pc-windows-gnu` |
| Bytes | 28,498,954 |
| SHA-256 | `BA2A33675CF8475FF49DF8D94B568007DBD31232422B09046166292A542C1213` |
| FileVersion / ProductVersion | `3.79.39-rc.1` / `3.79.39-rc.1` |
| Icon | extracted 32x32; **0 pixel mismatches** against `icon.ico` |
| Schema target | 44 (no migration added) |
| Manifest | `build-provenance.json` |

### 8.2 Part B hygiene rebuild (used for native checks)

| Item | Value |
|---|---|
| Source HEAD | `500611f8dce011da2b3e7f0da3569b58a52d7784` |
| Source tree | `583536544760672a787ad75b5b198b9ec7aa0652` |
| Bytes | 28,498,954 |
| SHA-256 | `E9BADFC961E673E2A2E307747B28FDE12FD8BDFF73978501181C4F8B04928772` |
| FileVersion / ProductVersion | `3.79.39-rc.1` / `3.79.39-rc.1` |
| Icon | matches `icon.ico` (0 mismatches) |
| Manifest | `build-provenance-part-b-hygiene.json` |

**Artifact-retention limitation:** the shared target path now holds the Part B
build. The Part A executable was hashed and its manifest verified at build
time, but it was not retained before the rebuild, so re-running
`release-provenance.mjs verify build-provenance.json` now reports an artifact
hash mismatch at that path (the expected "the file is no longer the recorded
artifact" result). The Part B manifest verifies cleanly. This is recorded
rather than hidden; a release process must archive each executable beside its
manifest.

The build emitted only the repository's standing warnings (Vite dynamic/static
import chunk notices, two unknown CSS `task` properties, Rust warnings). No
build failure.

## 9. Part B - regression hygiene

### B1. Startup-smoke copy

`smoke.mjs` expected `/Already monitoring/i`. The approved P1-03 truthful copy
is **"Already saved"** (`project:setupAlready` in both locales). Only the stale
assertion and its log line were changed; production wording was not reverted.

Native result: the full startup smoke **PASSED**, including
`already saved ✓ (no checkbox on owned rows; truthful outcome shown)`.

### B2. Atlas header accessibility

The header button already carried `aria-controls="ai-assistant-panel"`; the
real `role="complementary"` sidebar had no id. The sidebar now owns that exact
stable id. Button appearance, placement, `aria-expanded`, Open/Close labels and
toggle behaviour are unchanged; no second panel or header rebuild was added.

Native result: `header-avatar-removal.mjs` **17/17 PASS**, including
`atlas-opens-panel` and `atlas-closes-panel` in both states. Screenshots and the
report were re-run on the Part B binary and copied to `part-b/`; the historical
`2026-11-05-header-avatar-removal/` folder was restored to its committed state.

## 10. Tests and gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npm run version:check` | **PASS** |
| `versionConsistency.test.ts` | **4/4** (real repo + three failure fixtures) |
| `atlasPanelAccessibility.test.tsx` | **3/3** |
| `oneAtlasBranding.test.tsx` | **9/9** |
| `uiDiscipline.test.ts` | **7/7** |
| `sourceEncoding.test.ts` | **4/4** |
| `i18nDiscipline.test.ts` | **6/6** |
| Changed-file ESLint (`Layout.tsx`, panel test) | **0 errors** (1 standing `no-explicit-any` warning in the test's `IS_REACT_ACT_ENVIRONMENT` line, matching existing tests) |
| `npm run lint:ps1` | **19 scripts clean** |
| Native startup smoke | **PASS** |
| Native header/sidebar | **17/17 PASS** |
| Part A provenance manifest verify | **OK at build time** |
| Part B provenance manifest verify | **OK** |

Not run in this increment: full renderer suite, full Rust suite, full ESLint,
restore drill, installer build/install/upgrade/rollback, live provider turn.
These remain release gates.

## 11. Adversarial review (builder self-review; not independent)

| Claim | Evidence | Status |
|---|---|---|
| All version owners agree on `3.79.39-rc.1` | guard output; test fixtures | **PROVEN** |
| The Part A binary was built from `1851469` with clean build inputs | manifest recorded after the commit; `buildInputDirtyPaths: []` | **PROVEN** |
| The embedded Windows version is `3.79.39-rc.1` | `VersionInfo` read from the exe | **PROVEN** |
| The approved icon is embedded | 32x32 pixel match against `icon.ico` | **PROVEN at 32x32 only**; other sizes not compared |
| The startup smoke now matches truthful copy | native smoke PASS with `already saved` | **PROVEN** |
| `aria-controls` names a real element | unit test + native toggle; sidebar id present | **PROVEN** |
| Installed rc.1 came from `6bc537d` | version consistency + direct-child content | **BEST-SUPPORTED, not proven** |
| The installer payload equals the archived standalone build | hashes differ; payload not extracted | **UNKNOWN** |
| The Part A and Part B binaries are byte-identical | different hashes; expected from the Layout change | **NOT claimed** |
| Builds are byte-for-byte reproducible | no repeated-build experiment | **NOT claimed** |

Self-review corrections made before closeout: `public/` was added to the
provenance recorder's build-input set (Vite copies it into the bundle), and the
header harness comment was corrected now that the panel owns the id.

## 12. Documentation updated

- `docs/RELEASE_PROVENANCE_CONTRACT.md` (new).
- This report and the two manifests.
- `README.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` - P1-04 pointer.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` - P1-04 section.
- `docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md` - P1-04 addendum.
- `docs/acceptance-evidence/2026-11-04-full-system-audit/P1-04-STATUS.md` (new).

## 13. Remaining release blockers (not cleared by P1-04)

P1-04 establishes provenance and version identity. It does **not** make the
Windows release GO.

- Native register-authority limitations and unverified boundaries.
- Document Deletion & RAG/Memory Cleanup (not started).
- Backup/restore drill on a current-schema copy.
- Full integration / restart / crash / offline scenario matrix.
- Full renderer suite and full ESLint cleanliness.
- Installer build, installation, upgrade from rc.1 and rollback validation.
- Live-provider acceptance on the release's actual route.
- Any remaining audit findings that affect release safety.

The next NSIS build remains blocked until those gates are satisfied or
explicitly accepted through the established release process.
