# Offline JARVIS — sixth-gate H1/H2/M1 remediation (development tree, 2026-10-24)

**Status: implemented and verified in the development working tree. NOT installed,
launched, native-accepted, live-provider accepted or pushed. Installed production
remains v3.79.36. No independent PASS is claimed.**

> **Update 2026-10-24 — H2 superseded.** A focused H1/H2/M1 review kept H2 at
> HIGH after reproducing five embedded-directive bypasses. The final policy
> requires an explicit write directive at the LEAD of the instruction; see
> [`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
> The H2 description below records the sixth-gate state, not the final one.

Review preserved: [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).

## H1 — Notebook Extract Tasks: selected canonical project

- `src/renderer/lib/notebookTurnOperation.ts`
  - `buildNotebookOperationPrompt(operation)` no longer accepts or embeds a project
    display name. The action example contains no `projectId`; the prompt states
    that the application binds the selected project.
  - `bindNotebookOperationToolCall()` is the typed-operation execution boundary:
    only `create_task`; a missing/blank `projectId` is bound to the selected
    canonical id; the same canonical id is accepted; any other id or display name
    is refused with the `wasApplied()` contract sentence.
- `src/renderer/pages/Notebook.tsx` — passes the selected canonical id only.
- `src/renderer/lib/agentController.ts`
  - Reads the selected project before inference and requires the returned row id
    to equal the typed id; lifecycle gate runs there too.
  - Builds a trusted `projectScope` for the operation and overrides ambient
    `projectId` at the main dispatch and follow-up executor contexts.
  - `namedProjectId`/`namedProjectName`, mutation authority binding, grants and
    restricted envelope all use the selected project.
  - Typed operations bypass the ambient-project regex CRUD fast path.
  - Forbidden tool calls are refused before the executor.

Real controller + real executor matrix (synthetic IPC), selected B / ambient A:

| Case | Result |
|---|---|
| A. model omits `projectId` | one `create_task`, project B |
| B. canonical B id | one `create_task`, project B |
| C. canonical A id | refused; zero task writes |
| D. display name `"Project B"` | refused; zero task writes |
| E. `delete_project` / `publish_artifact` / `create_event` | refused; zero writes |
| F. missing / frozen selected project | refused before inference |
| G. malformed typed operation | refused before inference |
| H. Notebook panel with ambient A + operation B | operation carries B; controller/executor retain B |

Recorded layer agreement for A/B: `context.projectId` = B,
`context.projectScope.projectId` = B, `context.namedProjectId` = B,
`mutationAuthority.projectBinding` = B, envelope register = `task`, synthetic
`task:create.projectId` = B.

## H2 — Icelandic pasted content

- `src/renderer/lib/jarvis/instructionBoundary.ts`
  - NFKC + BOM/zero-width normalization before matching.
  - Icelandic email/directive labels (`Frá`, `Til`, `Dagsetning`, `Viðtakandi`,
    `Viðtakendur`, `Efni`, `Svar`, `Sent`, `Afrit`, `Falið afrit`, `Fyrirmæli`,
    `Kerfi`, `Aðstoðarmaður`, `Notandi`, `Viðhengi`, `Heimild`) plus English
    variants, case/whitespace tolerant.
  - An explicit workflow directive found AFTER an analysis/summarization lead is
    treated as CONTENT, not authority. This covers the unlabelled short email and
    the `Efni:`-after-command shape. The earliest boundary wins.

Evidence (real controller): Icelandic `Frá:` email, `Efni:` after injection,
unlabelled short email, English fake `User request:`, and quoted/fenced/multiple
emails all produced zero JARVIS starts and zero task writes. A legitimate
explicit Icelandic task request still created the task; `JARVIS: greindu þessi
skjöl` remains a valid analysis request and planned no action step.

## M1 — restored state visibility

- `src/renderer/lib/jarvis/engine.ts`
  - Explicit `JarvisRestorePhase` (`unloaded` / `restoring` / `ready`).
  - `ensureLoaded` performs every integrity, attribution, approval and
    authorization check before `ready`; `emit()` is inert until then.
  - `list()`/`get()` return nothing while not ready. `getRestorePhase()` /
    `isRestoring()` expose the restoring state.
  - Internal `allRuns()` is used by persistence/reconciliation so a checkpoint
    during restore cannot persist an empty set.
  - `reconcileAwaitingApprovalsLoaded()` is the internal, already-loaded half;
    the public method awaits load first. This removes the self-await deadlock.
- `src/renderer/store/useJarvisStore.ts` and
  `src/renderer/components/ai/JarvisWorkflowPanel.tsx` render an explicit
  restoring notice instead of a run or an empty panel.

Asynchronous evidence (delayed `agent_log_list`): before release, no subscriber
saw `completed`/`applied`, `get`/`list` exposed nothing, no synthesis claim was
visible and no tool executed. Matching attestation released → verified completed
run. Missing attestation, rejected IPC and a fresh engine restart → failed /
refused with synthesis withheld, never a temporary success.

## Ledger limitations (unchanged and explicit)

`agent_action_log` is ordinary SQLite, not cryptographically authenticated. A
compromised renderer or database editor can forge or delete records;
`agent_log_clear` can delete JARVIS attestations; lost attestations cause
conservative failure on restoration. No tamper-proof state is claimed. No
migration, DPAPI, key store or schema change was introduced.

## Regression evidence

- Focused: H1 9/9, H2 8/8, M1 4/4, fifth-gate authority 22/22, UI provenance 4/4.
- Full renderer unit suite: **7,447 passed / 22 skipped / 0 failed** (430 files
  passed, 15 skipped).
- Rust: **571 passed / 0 failed / 10 ignored** (`--skip export_bindings
  --test-threads=1`).
- `npx tsc --noEmit`: 0 errors.
- ESLint: 0 errors.
- `lint:ps1`: 19 clean.
- Source encoding and Markdown integrity are part of the full unit suite.

## Not verified

Native WebView2 acceptance, a live provider run, an installer, installation, a
production first launch, production DB/Settings access, DPAPI/credential
operations, model download and push are **NOT RUN / NOT PERFORMED**.
