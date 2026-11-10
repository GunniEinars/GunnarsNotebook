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

- Dashboard and Calendar **cloud entry points** were not exercised live in this closeout; the
  Notebook dock multi-folder turn and the project-page live turns were.
- Meeting Minutes cloud review remains single-source (multi-source is not implemented).
- The historical U+000C fixture failure in `docs/acceptance-evidence/2026-11-04-full-system-audit/`
  remains identified separately and is not touched here.
- The uncommitted professional file-tool work (PDF annotation) is **NOT** in this candidate.
