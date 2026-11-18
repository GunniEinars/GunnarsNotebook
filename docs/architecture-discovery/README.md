# Gunnars Notebook — Architecture Discovery (Phase A)

> **Discovery only.** This package records what the repository does as of `404f418f8ed1e599300df372f5ed923af403be94`.
> No product source, developer instruction, database, credential, installer or accepted B2 evidence was modified.
> No build, installer, production launch, mutating harness, cloud call or Git push was performed.

Generated: 2026-10-27
Repository: `C:\Users\goe\Build\GunnarsNotebook`
Branch: `feat/atlas-b2-project-intelligence`
HEAD / B2 baseline: `404f418f8ed1e599300df372f5ed923af403be94` (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`)

---

## 1. Safety state verified before investigation

| Item | Verified value | Method |
|---|---|---|
| Branch | `feat/atlas-b2-project-intelligence` | `git rev-parse --abbrev-ref HEAD` |
| HEAD | `404f418f8ed1e599300df372f5ed923af403be94` | `git rev-parse HEAD` |
| Installed production | v3.79.36, `27,451,415` bytes, SHA-256 `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` | read-only hash of `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Frozen v3.79.37 installer | `9,446,896` bytes, SHA-256 `7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C` | read-only hash of `release-archive\v3.79.37\...setup.exe` |
| Working tree | 7 tracked modifications, 35 untracked entries; **not staged or committed** | `git status --porcelain` |

Installed production and the frozen installer match the recorded identities. Nothing was installed or launched.

### 1.1 Working-tree classes preserved (not modified)

**D-class — tracked documentation changes (7):**

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`
- `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md`
- `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md` (release-control file; X-class by the B2 manifest's own rules even though git tracks it)

**X-class — untracked evidence / release archives (35 entries at baseline):** `release-archive/*` (archived installers and rollback backups), `docs/acceptance-evidence/2026-10-25-*`, `.e2e-tauri/*.json` benchmark reports, and two exploratory harnesses (`deepseek-narrow-live.mjs`, `atlas-jarvis-costs.mjs`). One untracked file is the B2 closeout record itself: `docs/ATLAS_B2_FINAL_ACCEPTANCE_RECORD.md`. It is read-only evidence for this discovery and was not edited.

**Added by this discovery:** one new untracked directory, `docs/architecture-discovery/` (this package). It is documentation, not B2 evidence, and contains no product code or test. The pre-existing 35 untracked entries were not modified.

The D-class files already reflect B2 documentation edits in the working tree. They were read, not changed.

---

## 2. Method and evidence rules

Every substantive claim below is labelled:

- **PROVEN** — directly observed in source code, schema, tests, git state, or a read-only file hash.
- **INFERRED** — a conclusion reasoned from multiple proved facts, but not executed end-to-end in this pass.
- **NOT VERIFIED** — requires a built binary, live provider, real mailbox, installer, or a runtime action that this discovery was forbidden to perform.

The discovery re-used the accepted B2 evidence as historical context but did not repeat the B2 conclusions uncritically. Where source contradicts documentation, both are recorded.

No test suite was re-run. Reported test counts from the B2 closeout are quoted as *reported*, not re-observed, and are marked accordingly.

---

## 3. Deliverables index

| # | File | Covers |
|---|---|---|
| 1 | [`01-architecture-overview.md`](01-architecture-overview.md) | Executive architecture, runtime layers, subsystem boundaries |
| 2 | [`02-pages-and-surfaces.md`](02-pages-and-surfaces.md) | All 23 routes and major UI surfaces |
| 3 | [`03-atlas-execution-pipeline.md`](03-atlas-execution-pipeline.md) | Atlas: input → routing → model → tools → authority → persistence → UI |
| 4 | [`04-jarvis-agents-automation.md`](04-jarvis-agents-automation.md) | JARVIS, autonomous loop, Playbooks, Rules, Skills, watchers, Catch-Up |
| 5 | [`05-tool-catalogue.md`](05-tool-catalogue.md) | All 128 advertised tools, scope, effects, handlers, tests |
| 6 | [`06-data-ownership-and-sync.md`](06-data-ownership-and-sync.md) | Schema, commands, stores, authoritative sources, sync and identity |
| 7 | [`07-test-coverage.md`](07-test-coverage.md) | Unit, guard, Rust and native-harness coverage matrix |
| 8 | [`08-documentation-consistency.md`](08-documentation-consistency.md) | AGENTS/CLAUDE/GEMINI/README/architecture-doc accuracy |
| 9 | [`09-reuse-and-impact.md`](09-reuse-and-impact.md) | Existing infrastructure future capabilities should reuse |
| 10 | [`10-risks-and-technical-debt.md`](10-risks-and-technical-debt.md) | **Demonstrated** defects separated from speculative risk |
| 11 | [`11-b3-readiness.md`](11-b3-readiness.md) | Meeting-minutes→tasks/decisions readiness and actual gaps |
| 12 | [`12-open-questions-and-sequence.md`](12-open-questions-and-sequence.md) | Questions source cannot answer; recommended decision order |

---

## 4. Headline findings

1. **The application is one assistant with one executor, but several orchestration runtimes.** Atlas chat, the autonomous loop, Playbooks, JARVIS, Workflow Rules and Catch-Up are distinct model/flow layers; every canonical write is funnelled through `toolExecutor.ts` (PROVEN).
2. **The current source is materially larger and newer than the root instruction files describe.** `toolExecutor.ts` is 14,041 lines (docs say 5,286); `agentController.ts` is 8,680 (docs say 4,399); `toolSchemas.ts` is 3,499 (docs say 2,022). Schema is **42**; AGENTS/GEMINI say 39 and CLAUDE says 28 (PROVEN).
3. **B2 is implemented and unit-tested at HEAD, but not installed and not independently re-reviewed in this pass.** Installed production remains v3.79.36; the B2 closeout is a builder report. Native acceptance is reported PASS but was not re-run (PROVEN / NOT VERIFIED).
4. **A durable conversation-summary defect is present.** The renderer persists `historySummary`, but Rust `conversation_save`/`conversation_load` neither store nor return it. The B2 history test supplies the value in its mock, so the suite cannot see it (PROVEN by source).
5. **The B3 interface exists as a contract, not a pipeline.** `b3Proposals.ts` defines proposal kinds, evidence validation and dedupe; it has no extractor, tool, UI or apply path, and no canonical decision entity exists (PROVEN).
6. **Two correspondence stores coexist.** `email_intel` (Email Register, loop observation) and `communications` (Atlas ledger, watchers, proposals). They serve overlapping purposes and are not reconciled into one canonical correspondence truth (PROVEN).
7. **Telegram writes are refused by design, not merely unguarded.** The renderer bridge supplies no mutation authority, so model-originated Telegram writes fail closed; reads and chat generation work, and generation now runs a claim verifier in Rust (PROVEN; contradicts older root-doc text that says no claim check exists).

---

## 5. What this discovery did not do

- No `npm test`, `cargo test`, `tsc`, build, native harness, installer or app launch.
- No IPC, database, Settings, credential, DPAPI, salt or encryption operation.
- No cloud/local model call.
- No file under existing source, tests, docs or evidence was edited.
- No Git staging, commit, push, pull, merge, rebase, reset, clean or branch change.

The only writes are the twelve new files in this directory plus this index.
