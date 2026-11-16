# Gunnars Notebook / ONE ATLAS — 3.79.42-rc.1 release candidate

Status: **release candidate packaged; installer NOT EXECUTED.** Builder acceptance, not an
independent review and not a production upgrade. The installed application remains
**3.79.41-rc.1** and was not launched, replaced or modified by this candidate.

## Identity

| Field | Value |
|---|---|
| Version (all five owners) | `3.79.42-rc.1` |
| Source branch | `feat/atlas-b2-project-intelligence` |
| Source HEAD | `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9` |
| Source tree | `a618a1d4af6f84c2ca2679027328731eb11f45eb` |
| Worktree clean at record time | no (documentation and earlier acceptance-evidence files only) |
| Build inputs clean at record time | **yes** |
| Target | `x86_64-pc-windows-gnu` |
| Schema | 45 (no migration in this candidate) |
| Signature | **NotSigned** |

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| Standalone executable (`gunnars-notebook-3.79.42-rc.1.exe`) | 28,777,841 | `E4F17F1ED0512CCC43EFB2BFE78F5B8A4109F5DCAE076A0C4029576717470FA0` |
| NSIS installer (`Gunnars Notebook_3.79.42-rc.1_x64-setup.exe`) | 10,005,754 | `D2A97D4F4002807A881ED13CB07F7B399385EFC255010747EEEFC16966937F5A` |
| WebView2 loader (`WebView2Loader.dll`) | 160,320 | `8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C` |

The standalone executable **is not self-contained**: it requires `WebView2Loader.dll` beside it. The
installer bundles that loader (the installed application has the same 160,320-byte file). The
loader was added to this archive after the acceptance run below, so the standalone can be launched
without installing; the executable and installer hashes are unchanged. Launching the standalone
without the loader fails before the window appears.

The standalone executable was built from the committed HEAD before any uncommitted professional
file-tool work was compiled. Two untracked, non-imported test drafts that sat under `src/` during
the build were moved out afterwards so `buildInputsClean` could be recorded honestly; they are not
part of the app bundle. The NSIS installer is the packaged payload of that build.

Embedded `FileVersion` / `ProductVersion`: `3.79.42-rc.1`.

## Native verification used for this candidate

- **Meeting-source live acceptance (DeepSeek Direct, configured route): 39/39.** The owner's natural
  request links the existing Notebook meeting document on the **first** turn, with **zero provider
  requests**; repeat is idempotent; the wrong-project meeting is refused; no byte copy.
  Report: `docs/acceptance-evidence/2026-11-09-meeting-source-live/live-deepseek.json`.
- **Notebook multi-folder live reconciliation (DeepSeek Direct, configured route): 35/35
  application checks, 0 failures.** Both linked Notebook folders cited in the applied plan; one
  update, one new task, no duplicate. Verdict: PASS WITH MODEL-QUALITY GAPS (the conflicting
  recommendation was not proposed, and one claim was corrected by the app). Report:
  `docs/acceptance-evidence/2026-11-09-notebook-reconciliation/live-deepseek-reconciliation.json`.
- **Cross-entry-point live acceptance (DeepSeek Direct, configured route): 43/43 on this RC
  binary.** Dashboard (portfolio consent + project list), Calendar (meeting selected, project
  consent + meeting found), Notebook dock (project source scope across TWO linked folders; both
  documents cited), Project Detail (deterministic overview, a live cloud analysis, and exactly one
  canonical task creation with operation-log read-back). Conversation identities, navigation and
  restart persistence passed; the production database was byte-identical. Report:
  `docs/acceptance-evidence/2026-11-10-one-atlas-entrypoints/live-deepseek-entrypoints-3.79.42-rc.1.json`.
- Focused and full gates recorded in
  `docs/acceptance-evidence/2026-11-10-one-atlas-unified-experience/REPORT.md` and the closeout.

## Installer execution and upgrade

- **NOT RUN.** No disposable Windows environment is available (Hyper-V and Windows Sandbox are
  disabled; WSL is not installed; the only profile is production). Executing the installer against
  the production profile is not authorised.
- The installer is therefore a **packaged artifact with unverified installation behaviour**. Do not
  label installation accepted.
- **Do not install over the owner's current production application.** The installed `3.79.41-rc.1`
  remains untouched until the owner explicitly authorises an upgrade.
- Rollback assumption: the previous production installer `3.79.41-rc.1` remains the installed
  baseline; no schema migration exists in this candidate, so a data-only rollback is compatible.

## What this candidate contains

- Unified Atlas surface context across Dashboard, Project Detail, Notebook and Calendar.
- Project-level Notebook retrieval across every linked folder, with owning-document citations.
- The deterministic first-turn Notebook-document → meeting link (new).
- Keyword retrieval punctuation fix (Rust).
- Meeting Minutes dialog linked-source display.
- No new provider, executor, agent, router, scheduler or schema migration.

## Known limitations

- Dashboard and Calendar cloud entry points **are now exercised live** (43/43, above). The earlier
  closeout's "not exercised" note applied to the previous acceptance run only.
- The RC logs the startup local-model warmup as `request_type: 'chat'` in the AI performance
  ledger. It is a readiness warmup, not a local answer; the live attribution showed the turn's
  `route: 'cloud'` and `reportedModel: 'deepseek-flash'`. The next increment (`3.79.43-rc.1`)
  labels the row `warmup`.
- Installer execution is **NOT RUN** because no disposable Windows environment is available:
  Windows Sandbox is not installed, Hyper-V services are absent, WSL is not installed, and the
  session is non-elevated. The only profile is production. See the owner runbook in this archive.
- Meeting Minutes cloud review remains single-source (multi-source is not implemented).
- The historical U+000C fixture failure in `docs/acceptance-evidence/2026-11-04-full-system-audit/`
  remains identified separately and is not touched here.
- The uncommitted professional file-tool work (PDF annotation) is **NOT** in this candidate. It is
  being prepared as the separate `3.79.43-rc.1` increment.
