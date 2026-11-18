# Installation readiness — ONE ATLAS 3.79.40-rc.1

**Date:** 2026-11-06
**Scope:** final installation readiness for the owner's existing 3.79.39-rc.1 installation.
**Installer execution:** **NOT RUN** (no disposable Windows environment).
**Verdict:** **`3.79.40-rc.1 READY FOR OWNER-CONTROLLED INSTALLATION TEST`**.

This is a builder verification, not an independent review or a successful-install claim. No
installer was executed, no production data was migrated, and no source or binary was changed.

## A. Candidate integrity and provenance

| Item | Verified value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Final HEAD | `3c5a7eae82b665bea8f2d9c5948f50d37ee9946a` |
| Final tree | `324a1199d155dc6b516580e6848553bfb2f06def` |
| Build source HEAD (provenance) | `6f87ed33e0535a1dababad9b4e1de460e8266384` |
| Build source tree (provenance) | `4d9659a6e4b50193dc32a6a218d7b7e8d8db757a` |
| Version owners | all six agree on `3.79.40-rc.1` (`npm run version:check`) |
| Installer | `Gunnars Notebook_3.79.40-rc.1_x64-setup.exe` |
| Installer bytes | 9,951,687 |
| Installer SHA-256 | `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579` |
| Standalone build output SHA-256 | `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` |
| Packaged/installed exe SHA-256 | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| Packaged/installed exe bytes | 28,693,836 |
| FileVersion / ProductVersion | `3.79.40-rc.1` / `3.79.40-rc.1` |
| Signature | **NotSigned** (installer and payload) |
| Schema | 45 |
| NSIS mode | `currentUser`; `RequestExecutionLevel user`; no elevation |

**Source drift is evidence-only.** `git diff 6f87ed3..3c5a7ea` contains AGENTS/CLAUDE/GEMINI, release
documentation, acceptance evidence and the release archive only. No `src/`, `src-tauri/`, build
script, manifest, dependency or other build input changed after the build.

**Package contents were independently inspected without executing the installer.** A 7-Zip NSIS
extraction reports `Type = Nsis`, `SubType = NSIS-3 Unicode`, `Method = LZMA:23`; it contains
`gunnars-notebook.exe` (28,693,836 bytes, version `3.79.40-rc.1`, NotSigned). The extracted file is
`333A7B2C…F752E8AE`.

**Hash distinction (corrected metadata).** The standalone output and the packaged exe differ by
exactly three bytes at offset 20,470,085, inside the Tauri bundle-type string:
`BUNDLE_TYPE_VAR_UNK` → `BUNDLE_TYPE_VAR_NSS`. Applying those three bytes to the standalone output
reproduces the packaged SHA-256 exactly. The prior human-readable metadata called `D9ED7385…` the
"bundled" executable; that was a labelling error. `D9ED7385…` is the pre-bundle build output, and
`333A7B2C…` is what the installer contains and what will be installed. The previous accepted
3.79.39 release used the same convention (build payload `6960FE8B…`, installed exe `9DA1D3F3…`, and
the extracted 3.79.39 payload equals the installed exe). No binary was changed. Evidence:
`release-archive/v3.79.40-rc.1/PACKAGED_PAYLOAD_VERIFICATION.md`.

**Installer layout matches the prior release.** `installMode=currentUser`, `RequestExecutionLevel
user`, `InstallDir $LOCALAPPDATA\Gunnars Notebook`; the package carries `uninstall.exe` and the Start
Menu plugin. The current install is at `C:\Users\goe\AppData\Local\Gunnars Notebook`, with the Start
Menu launcher at `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk`.

## B. Disposable installation environment

No disposable Windows environment exists on this machine:

- Windows Sandbox executable absent.
- WSL not installed (`wsl --status`: not installed).
- Hyper-V not usable in this non-admin session (`vmms` absent; `vmcompute` stopped); no VirtualBox,
  VMware or QEMU installation found.
- The only user profiles are the production profile and system/service profiles.
- The session is not elevated.

Therefore the installer was **not executed**. This is reported as **`INSTALLER EXECUTION NOT
VERIFIED`**, not as a pass. Installing over the owner's production application was not used as a
workaround.

## C. Release-critical native acceptance

All runs used an isolated data root and WebView2 profile; production data roots were compared
before/after. The deterministic provider was `.e2e-tauri/fake-model-server.mjs` unless stated.

| Gate | Result | Notes |
|---|---|---|
| `one-atlas-cloud-fixture-acceptance.mjs` on the **installer payload** | **34/34** | Cloud routing, consent, native tool call + continuation, write exactly once, durable attribution, denial, restart, explicit Local |
| `one-atlas-batch-task-planning.mjs` on the payload | **76/76** | Reviewable plan, one approval applies exactly, duplicate/impossible/ambiguous/Frozen/cross-project/injection refusals, durable replay |
| `one-atlas-durable-weekly-report.mjs` on the payload | **30/30** | Generate → save → reopen from project and Notebook → restart → revision 2 → revision 1 unchanged → idempotent retry → no publication → project without Notebook → denied consent sends nothing |
| `one-atlas-briefing-acceptance.mjs` on the payload | **39/39** | EN/IS briefing, recorded decisions, commitments with truthful status, failed-read honesty, zero provider calls, restart |
| `smoke.mjs` on the standalone build | **PASS** | Boot → IPC → Rust → SQLite → DOM; register vocabularies; search contracts; communications ledger; commitments; Pulse; onboarding; lifecycle; unknown-state fail-closed |
| `lifecycle-ui.mjs` on the standalone build | **all checks** | Freeze/reactivate/close/reopen through real controls, persistence, Atlas refused on Frozen/Closed, exactly once when Active |
| Focused cloud routing/consent unit tests | **119/119** | `defaultCloudRoute`, `aiRouting`, `cloudProviders`, `cloudConsent`, `cloudFallback` |
| v45 migration drill on a fresh production copy | **1/1** | See section D |

**Known harness nondeterminism (recorded, not hidden).** `one-atlas-new-project-workflow.mjs` scored
**54/62**, then **60/62**, on the installer payload, and **60/62** on the standalone control. The
first run lost the first task turn to a fixture-queue race; the later runs lost the document-review
follow-up and therefore the text sources in that one answer. Direct retrieval returned both tender
dates in every run; task/risk/decision/profile/report/isolation/restart checks passed whenever they
executed; no write was reported as applied when it was not. This is an acceptance-harness timing
limitation, not a stable product write failure. The deterministic release gates above are green.

**Live DeepSeek was not run.** No disposable provider key or authorised isolated credential was
supplied. Fixture results prove the application contract, not live model quality. No live call was
made and no production credential was copied.

## D. Schema 44 → 45 migration

A fresh `VACUUM INTO` copy of the production database (schema 44, `integrity_check = ok`, SHA-256
`6633671A…2848CA`) was migrated through the production `init_database` path.

| Check | Before | After |
|---|---|---|
| `user_version` | 44 | **45** |
| `integrity_check` | ok | **ok** |
| Foreign-key violations | 0 | **0** |
| Projects / tasks / notes | 2 / 100 / 39 | **2 / 100 / 39** |
| Knowledge-base documents / assets | 124 / 110 | **124 / 110** |
| Chunks / chunk embeddings / questions | 371 / 371 / 1,839 | **371 / 371 / 1,839** |
| Ingest jobs / communications | 110 / 137 | **110 / 137** |
| Artifacts / revisions / publications | 0 / 0 / 0 | **0 / 0 / 0** |
| RFIs / change orders / risks / meeting minutes | 36 / 12 / 15 / 8 | **36 / 12 / 15 / 8** |
| `assets` admits `'document'` | false | **true** |
| Asset indexes | 3 | **3** |
| Second boot | — | **no-op, still 45, counts unchanged** |

The v45 SQL rebuilds only `assets`; it does not read or write `settings`. Provider/model settings and
encrypted credentials are therefore not touched by the migration.

## E. Production preservation and rollback readiness

- Installed application remains **3.79.39-rc.1**, exe SHA-256
  `9DA1D3F3…DF1814`, schema 44, unchanged.
- Production DB remains SHA-256 `6633671A…2848CA`, schema 44, `integrity_check = ok`, 0 FK
  violations, 2 projects / 100 tasks / 124 documents / 110 assets / 137 communications / 0 artifacts.
- No production app launch, settings write, schema migration, credential operation, installer run or
  file change was performed by this verification.
- Existing rollback material: 3.79.39 installer
  `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe` (SHA-256
  `5B5C3C18…EAFD7`), and the pre-3.79.39 backup at
  `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824` (1.28 GB).
- A **fresh pre-3.79.40 database snapshot is required** before installing; the pre-3.79.39 backup is
  not a 3.79.40 rollback point. The exact procedure is in
  `release-archive/v3.79.40-rc.1/OWNER_UPGRADE_RUNBOOK.md`; `ROLLBACK.md` records the hash
  distinction and the mandatory restore order.

## F. Git / worktree / stash state

- Branch `feat/atlas-b2-project-intelligence`; HEAD `3c5a7eae82b665bea8f2d9c5948f50d37ee9946a`;
  tree `324a1199d155dc6b516580e6848553bfb2f06def`.
- Both stashes are preserved: `stash@{0}` (`gn3796-prior-session-diagnostics`, 5 files) and
  `stash@{1}` (`Teleport auto-stash`, 14 files).
- All unrelated dirty and untracked files are preserved. The dirty tracked paths are documentation
  only (`docs/ARCHITECTURE_GUIDE.md`, `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`).
  The untracked test probes under `src/renderer/tests/` are test-only and were not part of the
  bundle.
- This verification added only release/evidence documentation and the read-only
  `check-upgrade-state.py` helper. No production source, Rust, build input or binary was changed.

## Remaining limitations / blockers

1. **Installer execution is NOT VERIFIED** — no disposable environment.
2. The installer is **unsigned**; SmartScreen may warn. No signing is claimed.
3. `one-atlas-new-project-workflow.mjs` is nondeterministic in its fixture layer (exact results
   above); the deterministic release gates are green and no write was falsely reported.
4. Live DeepSeek model quality was not re-run; fixture evidence is not live-model proof.
5. Side-by-side installation/upgrade and uninstall behaviour are unverified for the same reason as
   (1); rollback is prepared but not exercised against production.

## Verdict

**`3.79.40-rc.1 READY FOR OWNER-CONTROLLED INSTALLATION TEST`**

The installer is precisely identified, the package contents are the accepted build plus the
deterministic 3-byte NSIS marker, the schema 44 → 45 migration is non-destructive on a real copy,
and the release-critical application gates pass on the packaged payload. Installation itself remains
an explicit owner action, not an accepted installation.
