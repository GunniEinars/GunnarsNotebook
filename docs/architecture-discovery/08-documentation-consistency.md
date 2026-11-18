# 08 — Documentation and IDE Instruction Consistency

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> Read-only assessment. No instruction file was modified.
> **Version assessed:** the working-tree versions of `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md` and `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md` (these are the D-class B2 edits, which differ from HEAD). Source facts are from HEAD `404f418`.
> Files inspected: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `docs/AGENTS.md`, `docs/PROJECT_RULES.md`, `docs/PROJECT_CONTEXT.md`, `src-tauri/CLAUDE.md`, `README.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md`, `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `docs/ATLAS_B2_FINAL_ACCEPTANCE_RECORD.md`, `.claude/settings.json`.

---

## 1. What is accurate and valuable

- The **one assistant / one executor / one identity** doctrine matches the code.
- The **`wasApplied()` truth rule**, refusal sentence, target resolution, project lifecycle, cloud consent, artifact edit/publish, JARVIS parent-only writes, Playbook quarantine, and fail-closed autonomy defaults are all reflected in source.
- The build rules (MSYS2, `build.ps1`, no `cargo clean`, ASCII `.ps1`, `--test-threads=1`, `gen:bindings`) are precise and match the repository's actual constraints.
- The database/backup/restore lessons, Icelandic encoding rules, date/money formatters, and the "a mock that disagrees with its command certifies the bug" principle are real and still relevant.
- `README.md` is the most current top-level document: installed v3.79.36 identity, v3.79.37 RC archived/unexecuted, B2/B3 state, personal single-machine policy.

The problem is not the doctrine. It is **scale, duplication and stale facts** in the three root files.

---

## 2. Measured root-file drift

| File | Lines | SHA-256 prefix |
|---|---|---|
| `AGENTS.md` | 5,974 | `941201DB34EAB377` |
| `CLAUDE.md` | 6,037 | `FD1CE4E7E250D90B` |
| `GEMINI.md` | 5,514 | `B6D06D119546891E` |

Pairwise differing lines:

- AGENTS vs CLAUDE: **1,501**
- AGENTS vs GEMINI: **650**
- CLAUDE vs GEMINI: **923**

The header of all three says *"release notes are kept identical in all three"*. They are not. The files are near-duplicates with independent drift — the worst shape for an instruction source, because an agent may read any one and get a different rule.

---

## 3. Exact discrepancies (source vs documentation)

| # | Document claim | Source fact | Class |
|---|---|---|---|
| DOC-01 | AGENTS/GEMINI line 81: `SQLite via Tauri plugins — schema v39` | `rusqlite` bundled (`Cargo.toml:36`); schema **42** | **Both wrong** |
| DOC-02 | CLAUDE line 162: `SQLite via Tauri plugins — schema v28` | same | **Both wrong (older)** |
| DOC-03 | AGENTS/CLAUDE/GEMINI line ~1483/2027: `toolSchemas.ts` advertises **127** tools, **104** local, 23 cloud-only | **128 / 105 / 23** (B2 added `get_project_overview`, local). The baseline was correct when written. | Stale after B2 |
| DOC-04 | `toolExecutor.ts` (5286), `agentController.ts` (4399), `toolSchemas.ts` (2022), `database.rs` (2630), `Settings.tsx` (2995), `Notebook.tsx` (1677) | 14,041 · 8,680 · 3,499 · 3,859 · 3,260 · 1,928 | Stale scale list |
| DOC-05 | `src-tauri/CLAUDE.md` module table: entities 1958, registers 2490, knowledge 3379, finance 2184, ai 1647, system 1500, settings 1843; database 2608, telegram_bot 2420, api_server 2100, ingest_worker 1639, main 630 | 2,605 · 2,964 · 6,306 · 2,250 · 1,950 · 2,050 · 2,665; 3,859 · 2,818 · 4,208 · 2,970 · 1,092 | Stale scale table |
| DOC-06 | `ProjectDetail` has **19 tabs** (line 3371/3740) | **23** tabs | Stale |
| DOC-07 | Telegram chat turn "does not pass through `claimCheck`" / "never runs `checkTurnClaim`" (multiple places) | `api_server.rs:842` calls `verify_execution_claim` (`renderer_bridge.rs:417`), which imports the renderer claim verifier | **Contradicted by source** |
| DOC-08 | "No workers / no worker pool" in §0 and CLAUDE invariant 13 | JARVIS Phase B multi-worker (3 workers) is implemented and installed in production | **Direct conflict** |
| DOC-09 | "The next phase is PM workflow on `feature/atlas-pm-workflows`" | Actual branch is `feat/atlas-b2-project-intelligence`; B2/B3 are the active work | Stale planning instruction |
| DOC-10 | `AiAuditPanel` "now mounted once in `Layout.tsx`" | `AiActionsPanel` in the header owns the consolidated surface; `AiAuditPanel` no longer exists as a component | Stale after UI consolidation |
| DOC-11 | `ATLAS_RUNTIME_CURRENT_STATE.md`: "Living Brief is transient … there is no `project_briefs` table" | `project_briefs` table exists (`database.rs:1186`), Rust `project_brief_save/load`, used by `ProjectBrief.tsx`, `DashboardInsights`, `observationLayer` | **False** |
| DOC-12 | Header: "release notes are kept identical in all three" | 650–1,501 differing lines | **False** |
| DOC-13 | `src-tauri/CLAUDE.md` module table omits `proposals.rs`, `communications.rs`, `artifacts.rs`, `assistant_memory.rs`, `activity.rs`, `assertions.rs`, `operator.rs` (and under-describes `jarvis_local.rs`) | Eight modules are unlisted | Incomplete guidance |
| DOC-14 | `.claude/settings.json` allowlist contains `src-tauri/src/commands.rs` (no longer exists) and v3.9.x `sed` commands against `docs/BUILD_STATUS.md` | Historical permissions only | Stale tooling config |
| DOC-15 | Several sections refer to schema v42 in release notes while the stack table says 39/28 | Internal contradiction | Inconsistent |
| DOC-16 | `docs/AGENTS.md` defines a conflict order (root AGENTS > PROJECT_RULES > PROJECT_CONTEXT) while every root file claims to be the "single source of truth" | Three competing precedence models | **Conflicting instruction** |
| DOC-17 | `docs/PROJECT_CONTEXT.md` says it contains "factual, up-to-date information" but its own header marks it **HISTORICAL / SUPERSEDED**, points at v3.79.20 / schema 41, and describes a pre-Atlas Ollama product | Stale, self-contradictory | Misleading if read without the header |
| DOC-18 | `docs/PROJECT_RULES.md` says "the rules take precedence" over a request, while `docs/AGENTS.md` says root AGENTS is first | Ambiguous precedence for conflicts | Conflicting instruction |
| DOC-19 | `src-tauri/CLAUDE.md` says every new command needs a typed `ipc.ts` wrapper; many existing commands are invoked through `tauriAdapter` directly | Rule is stricter than practice | Accurate as a rule; not a current-state description |

> Numbering note: **DOC-nn** here means a documentation discrepancy. **D-nn** in docs #06/#10 means a code defect.

---

## 4. Conflicting instructions (highest risk)

### 4.1 "No workers" vs installed JARVIS workers

`AGENTS.md:18` says *"Do not add a router, an assistant, an executor, a Skill engine, intelligence tiers, or a worker pool."*
`CLAUDE.md:55` invariant 13 says *"No workers. No blanket Mission permissions."*

The installed application contains a **worker pool** (`lib/jarvis/worker.ts`; up to 3 read-only workers) and the release notes in the same files describe it (v3.79.34/35). An agent following §0 literally would treat existing production architecture as forbidden, or attempt to remove it. The later release-notes sections are the accurate current state; §0 is frozen historical doctrine that was not reconciled with the JARVIS releases.

**This is the most consequential documentation conflict.**

### 4.2 Telegram claim verification

The root files retain the pre-Stage-4 limitation statement in several places. Source shows the verifier is wired. The *correct* current statement is:

- Telegram **generation** runs the local backend (not the renderer router).
- Telegram **tool execution** goes through the renderer bridge with **no mutation authority**, so writes are refused.
- A textual execution claim is now checked by `verify_execution_claim` in Rust, using the same renderer verification module.

The docs describe the first half correctly and the third half incorrectly.

### 4.3 Branch and phase

§0 says architecture development is closed and the next phase is PM workflows on `feature/atlas-pm-workflows`. The actual repository has since delivered Atlas Foundation stages, PM workflows, project lifecycle, Ambient Atlas, the Work Product workspace, JARVIS, and B2. The branch is `feat/atlas-b2-project-intelligence`. The instruction is historical, not current.

### 4.4 "Single source of truth" vs three files

All three files claim to be the single source. They are independent copies. `CLAUDE.md` §0 is longer than AGENTS/GEMINI §0, and release notes differ. There is no generated/verified common core.

---

## 5. Missing architectural guidance

1. **No current architecture index.** `ATLAS_RUNTIME_CURRENT_STATE.md` is the closest, but it mixes historical release records with current state and contains the `project_briefs` falsehood. There is no document that simply lists the 23 routes, 128 tools, 373 commands, schema 42 and the runtime matrix.
2. **No B2 section in the root docs.** B2 files exist under `docs/`, but AGENTS/CLAUDE/GEMINI do not describe the deterministic project-overview route, the consent/egress correction, the standalone conversation identity, or the Clear lifecycle as current architecture.
3. **No B3 contract pointer.** `b3Proposals.ts` and `projectIntelligenceB3.test.ts` are not mentioned in the root instructions; an agent could rebuild the contract.
4. **No maintenance rule for the scale list.** The line-count list is regenerated manually and is already 2–3× wrong. It should be generated, or deleted.
5. **No ownership map for the duplicate stores** (`email_intel` vs `communications`, `agent_action_log` vs `atlas_activity`). Without a stated owner, future work can extend the wrong one.
6. **No current tool-count owner.** The count is stated in prose and drifts with each tool.
7. **No single precedence model.** Root AGENTS/CLAUDE/GEMINI each claim supremacy; `docs/AGENTS.md` defines a different order; `docs/PROJECT_RULES.md` says the rules win. A future agent cannot tell which instruction governs a conflict.

---

## 6. Proposed documentation reconciliation plan (not executed)

1. **Freeze §0 as history** and add a dated "current architecture" pointer at the top of each root file.
2. **Choose one canonical instruction file** (suggest `CLAUDE.md`) and make AGENTS/GEMINI *thin adapters* that link to it with only tool-specific preamble — or generate all three from one source. Do not hand-maintain three 5–6 k-line copies.
3. **Replace hand-written scale tables** with a generated block (routes, tools, commands, schema, test files) produced by a read-only script; mark the generation date and commit.
4. **Correct the current-state facts**: schema 42, rusqlite, 128/105/23 tools, 23 tabs, Telegram verifier + no-write bridge, `project_briefs` existence, `AiActionsPanel`, actual branch.
5. **Reconcile "no workers"** explicitly: either amend §0 to permit the existing JARVIS worker pool, or state that JARVIS is an exception with its own contract. Silence is the dangerous option.
6. **Add a store-ownership table** for correspondence, activity, memory, settings and conversations.
7. **Add a B2 current-architecture section** and a B3-contract pointer.
8. **Clean `src-tauri/CLAUDE.md`** module table and remove stale line counts.
9. **Audit `.claude/settings.json`** allowlist; remove permissions for non-existent paths/commands.
10. **Resolve the nested instruction layer**: either delete `docs/AGENTS.md`/`docs/PROJECT_RULES.md`/`docs/PROJECT_CONTEXT.md` as superseded, or make them explicit appendices with no precedence claim. `PROJECT_CONTEXT.md` already declares itself historical; its opening "up-to-date" sentence should be removed.
11. **Keep `README.md` as the release-identity page**; it is the most accurate and should be linked from the three agent files rather than duplicated.

Any such change is a separate, authorised documentation task. This discovery does not perform it.

---

## 7. Documentation verdict

**Accurate doctrine, stale facts, duplicated source, and two direct contradictions (workers; Telegram claim verification).** The repository is not lacking architecture knowledge — it is lacking a maintained, single, current index of it. The release notes are rich historical evidence; they are not a reliable description of HEAD.